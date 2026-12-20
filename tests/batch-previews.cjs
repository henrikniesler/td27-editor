'use strict'
// Multi-kit integration tests. No ports, files, real instruments or audio endpoints.
const { fixture } = require('./capture-midi.cjs')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const source = fs.readFileSync(path.join(__dirname, '../ui/kit-previews.js'), 'utf8')
const velocities = [16, 32, 48, 64, 80, 96, 112, 127]
const original = 37
const routes = { input: 'test', inputPair: 0 }

function studio(opts = {}) {
  const f = fixture({ slot: original })
  const kits = new Map([[original, f.device]])
  const disk = new Map()
  const programs = [],
    log = [],
    shots = [],
    sessions = [],
    calls = []
  let slot = original,
    session,
    armed,
    receive,
    scanning,
    insideBatch = false
  const sendNote = f.link.send

  // Give each slot the same snare, its own name and no other audible voices.
  function device(i) {
    if (!kits.has(i)) {
      const data = f.run('relocate(snapshot,' + original + ',' + i + ')')
      const k = f.kits[i]
      f.put(data[k.c], 0, f.makeKit(i)[k.c].slice(0, 12))
      for (let z = 0; z < 24; ++z) {
        data[k.common[z]][7] = 0
        if (z !== 1) f.put(data[k.inst[0][z]], 0, f.pack(4, 0))
      }
      kits.set(i, data)
    }
    return kits.get(i)
  }
  function snapshot(i) {
    return JSON.stringify({ format: 'TD27-Studio/1', slot: i, source: 'module', blocks: device(i) })
  }
  function register(snap) {
    let entry = Array.from(disk.values()).find((item) => item.snapshot === snap)
    if (!entry) {
      entry = { key: 'take' + disk.size, snapshot: snap, masks: Array(24).fill(0), updated: disk.size }
      disk.set(entry.key, entry)
    }
    return entry
  }
  f.link.request = async (addr, n) => {
    assert(f.link.busy && !f.link.arm)
    if (addr === 0) return [slot]
    // Estimation may query other slots by address. Actual recording must
    // still read the physically selected slot.
    const sourceSlot = scanning ? scanning.slots.get(addr) : slot
    assert(f.kits[sourceSlot]?.all.includes(addr))
    assert.equal(f.lookup(addr).len, n)
    if (scanning) {
      assert(insideBatch && f.S.kit === original)
      scanning.unread.delete(addr)
      if (opts.failReadAt === sourceSlot && addr === f.kits[sourceSlot].m) throw Error('Read failed')
    }
    return device(sourceSlot)[addr].slice()
  }
  f.link.send = (bytes) => {
    assert(!scanning, 'estimate must not send Program Change, notes or parameter writes')
    assert(f.link.busy && !f.link.arm && insideBatch)
    if ((bytes[0] & 240) === 192) {
      assert(!session && !armed)
      assert.equal(bytes[0] & 15, f.link.ch)
      programs.push(bytes[1])
      if (!opts.ignorePC) slot = bytes[1]
      return
    }
    assert(armed && session && slot === f.S.kit)
    assert.equal(session.snapshot, snapshot(slot))
    const zone = f.captureKitZones()[armed.zone]
    assert.equal(bytes[1], zone.note)
    if ((bytes[0] & 240) === 144) {
      assert.equal(bytes[2], armed.velocity)
      shots.push([slot, armed.zone, bytes[2]])
    }
    sendNote(bytes) // existing fixture rejects any writes
  }
  function audio(m) {
    calls.push(m.op)
    switch (m.op) {
      case 'index':
        // A fresh object graph represents exactly what made it to disk.
        return { catalog: structuredClone([...disk.values()].reverse()), free: opts.free ?? 1e11 }
      case 'estimateInfo':
        assert.equal(m.input, 'test')
        assert.equal(m.inputPair, 0)
        return { rate: opts.rate ?? 48000, hardLinks: opts.hardLinks ?? true, free: opts.free ?? 1e11 }
      case 'batchBegin':
        assert(!insideBatch)
        insideBatch = true
        return
      case 'batchEnd':
        assert(insideBatch && !session && !armed)
        insideBatch = false
        return
      case 'session':
        assert(insideBatch && !session)
        assert.equal(m.snapshot, snapshot(slot))
        sessions.push(slot)
        session = register(m.snapshot)
        return { key: session.key }
      case 'arm':
        assert(session && !armed)
        opts.armTimes?.push(u.state.batch.remaining)
        armed = { zone: m.zone, velocity: m.velocity, start: f.events.length }
        return
      case 'finish':
        assert.deepEqual(armed, { zone: m.zone, velocity: m.velocity, start: f.events.length - 2 })
        assert.equal(f.events.at(-1)[0] & 240, 128)
        armed = undefined
        if (opts.silent || (opts.silentFirst && shots.length === 1)) return 'silent'
        return
      case 'save': {
        assert(!armed)
        if (opts.saveMs) opts.clock.advance(opts.saveMs)
        const bit = velocities.indexOf(m.velocity)
        assert(bit >= 0)
        assert.equal(session.masks[m.zone] & (1 << bit), 0, 'never overwrite a recording')
        session.masks[m.zone] |= 1 << bit
        if (shots.length === opts.stopAfter) receive({ data: { type: 'usbClose' } })
        return 'saved'
      }
      case 'reuse': {
        assert.equal(m.snapshot, snapshot(slot))
        const target = register(m.snapshot)
        for (const row of m.sources) {
          const donor = disk.get(row.key)
          assert.equal(JSON.parse(donor.snapshot).slot, row.slot)
          assert.equal(donor.masks[row.zone] & row.mask, row.mask)
          assert.equal(target.masks[row.zone] & row.mask, 0)
          target.masks[row.zone] |= row.mask
        }
        return { key: target.key, masks: target.masks.slice() }
      }
      case 'end':
        session = armed = undefined
        return
      default:
        assert.fail('Unexpected audio command ' + m.op)
    }
  }
  Object.assign(f.context, {
    rehearsalLog: {
      count() {},
      native() {},
      event: (key, facts, status, step) => log.push({ key, ...structuredClone(facts), status, step }),
    },
    performance: opts.clock || performance,
    viActive: () => false,
    setTimeout(cb, ms) {
      if (ms >= 20000) return // RPC watchdogs do not fire on this healthy bridge
      queueMicrotask(() => {
        opts.clock?.advance(ms)
        cb()
      })
    },
    chrome: {
      webview: {
        addEventListener(type, cb) {
          assert.equal(type, 'message')
          receive = cb
        },
        postMessage(m) {
          assert.equal(m.cmd, 'usbAudio')
          if (m.op === 'save' && opts.failAt === shots.length) {
            queueMicrotask(() =>
              receive({ data: { type: 'usbReply', request: m.request, error: 'Disk full' } }),
            )
            return
          }
          const result = audio(m)
          queueMicrotask(() => receive({ data: { type: 'usbReply', request: m.request, result } }))
        },
      },
    },
  })
  const u = f.run(source + '\n;usbStudio')
  async function estimate(slots, update = () => {}) {
    const before = f.run('kitSnapshot()'),
      stored = structuredClone(disk),
      start = calls.length
    const addresses = new Map(slots.flatMap((i) => f.kits[i].all.map((addr) => [addr, i])))
    scanning = { slots: addresses, unread: new Set(addresses.keys()) }
    try {
      const prediction = await u.estimateBatch(routes, slots, update)
      if (prediction) {
        assert.equal(scanning.unread.size, 0, 'all selected kit blocks must be read')
        assert.deepEqual(Array.from(prediction.slots), slots)
        assert.deepEqual(
          Array.from(prediction.rows, (r) => r.slot),
          slots,
        )
        for (const count of ['sounds', 'takes', 'reused', 'seconds', 'bytes']) {
          assert.equal(
            prediction[count],
            prediction.rows.reduce((sum, row) => sum + row[count], 0),
          )
        }
      }
      return prediction
    } finally {
      scanning = undefined
      assert(!insideBatch && !u.state.estimating && !u.state.running && !f.link.busy && !f.link.arm)
      assert.equal(slot, original)
      assert.equal(f.S.kit, original)
      assert.equal(f.run('liveKit'), original)
      assert.equal(f.run('kitSnapshot()'), before)
      assert.deepEqual(disk, stored)
      for (const item of u.state.catalog) {
        assert.equal(item.snapshot, disk.get(item.key)?.snapshot, 'no simulated recording in live catalog')
        assert.deepEqual(Array.from(item.masks), disk.get(item.key).masks)
      }
      const ops = calls.slice(start)
      assert(ops.every((op) => ['index', 'estimateInfo', 'batchBegin', 'batchEnd'].includes(op)))
      assert.equal(ops.filter((op) => op === 'batchBegin').length, 1)
      assert.equal(ops.filter((op) => op === 'batchEnd').length, 1)
    }
  }
  async function run(slots, update = () => {}, prediction) {
    try {
      await u.recordBatch(routes, slots, update, prediction)
      assert.equal(slot, original)
      assert.equal(f.S.kit, original)
      return u.state.batch
    } finally {
      assert(!insideBatch && !u.state.running && !f.link.busy && !f.link.arm)
      assert.equal(f.writes.length, 0)
      assert.equal(
        calls.filter((c) => c === 'batchBegin').length,
        calls.filter((c) => c === 'batchEnd').length,
      )
    }
  }
  return { f, u, run, estimate, shots, programs, sessions, disk, device, log, seed: (i) => register(snapshot(i)) }
}

async function estimates() {
  {
    const regular = await studio().estimate([0, 2])
    const higher = await studio({ rate: 96000 }).estimate([0, 2])
    const fallback = await studio({ rate: 0 }).estimate([0, 2])
    const low = await studio({ free: 1024 }).estimate([0, 2])
    assert(!regular.insufficient && !regular.assumedRate && regular.hardLinks)
    assert(regular.bytes > 0 && regular.seconds > 0)
    assert(regular.copyBytes > 0)
    assert.equal(higher.rate, 96000)
    assert(higher.bytes > regular.bytes)
    assert.equal(fallback.rate, 48000)
    assert(fallback.assumedRate)
    assert.equal(fallback.bytes, regular.bytes)
    assert.equal(low.free, 1024)
    assert(low.insufficient)
    const copied = await studio({ hardLinks: false }).estimate([0, 2])
    assert(!copied.hardLinks)
    assert.equal(copied.bytes, regular.bytes + regular.copyBytes)
    const cymbals = studio()
    for (const i of [0, 2]) {
      const { f } = cymbals
      const main = f.kits[i].inst[0]
      f.put(cymbals.device(i)[main[1]], 0, f.pack(4, 0))
      f.put(cymbals.device(i)[main[11]], 0, f.pack(4, 367)) // crash has a longer recording window
    }
    const long = await cymbals.estimate([0, 2])
    assert.equal(long.takes, regular.takes)
    assert(long.seconds > regular.seconds && long.bytes > regular.bytes)
    console.log('PASS | estimate rate, 48 kHz fallback, hard links, copy overhead and low disk space')
  }
  {
    const t = studio({ hardLinks: false })
    const existing = t.seed(9)
    existing.masks[1] = 255
    existing.sizes = Array.from({ length: 24 }, () => Array(8).fill(0))
    existing.sizes[1] = velocities.map((v) => 44 + v * 4000)
    const estimate = await t.estimate([3])
    assert.equal(estimate.takes, 0)
    assert.equal(estimate.sounds, 0)
    assert.equal(estimate.reused, 8)
    assert.equal(
      estimate.copyBytes,
      existing.sizes[1].reduce((a, b) => a + b, 0),
    )
    console.log('PASS | copies of existing takes use measured WAV sizes')
  }
  {
    const t = studio()
    const stopped = await t.estimate([0, 3, 7], (i, n, slot) => {
      if (slot === 3) t.u.state.stopping = true
    })
    assert.equal(stopped, null)
    assert.equal((await t.estimate([0, 3])).takes, 8)
    const failed = studio({ failReadAt: 3 })
    await assert.rejects(failed.estimate([0, 3, 7]), /Read failed/)
    assert.equal((await failed.estimate([0, 7])).takes, 8)
    console.log('PASS | cancelled or failed scan leaves no phantom hits and can be retried')
  }
  {
    const t = studio(),
      slots = [0, 2]
    const prediction = await t.estimate(slots)
    assert(t.u.estimateValid(prediction, routes, slots))
    assert(!t.u.estimateValid(prediction, { ...routes, input: 'other' }, slots))
    assert(!t.u.estimateValid(prediction, { ...routes, inputPair: 1 }, slots))
    assert(!t.u.estimateValid(prediction, routes, [0, 3]))
    assert(!t.u.estimateValid(prediction, routes, [2, 0]))
    t.device(0)[t.f.kits[0].v[0][1]][6] ^= 1
    await assert.rejects(t.run(slots, undefined, prediction), /Calculate again/)
    assert(!t.shots.length && !t.sessions.length && !t.disk.size)
    assert.deepEqual(t.programs, [0, original])
    assert(!t.u.estimateValid(prediction, routes, slots))
    console.log('PASS | changed routing, kit selection, order or snare tuning invalidates the plan')
  }
  {
    const t = studio()
    t.seed(8).masks[1] = 255
    const prediction = await t.estimate([3])
    t.disk.clear()
    await assert.rejects(t.run([3], undefined, prediction), /Calculate again/)
    assert(!t.shots.length && !t.sessions.length && !t.disk.size)
    console.log('PASS | missing donor prevents unexpected recording after estimation')
  }
  {
    const t = studio()
    // Same pad and MIDI note. Acoustic and electronic voices remain distinct.
    for (const i of [1, 2]) t.f.put(t.device(i)[t.f.kits[i].inst[0][1]], 0, t.f.pack(4, 199))
    const selected = [0, 1, 2]
    const plan = await t.estimate(selected)
    assert.equal(plan.sounds, 2)
    assert.equal(plan.takes, 16)
    assert.equal(plan.reused, 8)
    const actual = await t.run(selected, undefined, plan)
    assert.equal(plan.takes, actual.saved)
    assert.equal(plan.reused, actual.reused)
    console.log('PASS | acoustic and electronic snares on the same note require separate takes')
  }
  {
    const t = studio()
    const donor = t.seed(9)
    donor.masks[1] = 15
    const prediction = await t.estimate([3])
    assert.equal(prediction.takes, 4)
    donor.masks[1] = 240 // same number missing, different velocities
    await assert.rejects(t.run([3], undefined, prediction), /Calculate again/)
    assert(!t.shots.length && !t.sessions.length)
    console.log('PASS | changed velocity set invalidates a same-count plan')
  }
  for (const change of [{ free: 1024 }, { rate: 96000 }, { hardLinks: false }]) {
    const endpoint = {},
      t = studio(endpoint)
    const prediction = await t.estimate([3, 5])
    Object.assign(endpoint, change)
    await assert.rejects(t.run([3, 5], undefined, prediction), /Calculate again/)
    assert(!t.programs.length && !t.shots.length && !t.sessions.length)
  }
  console.log('PASS | disk space, sample rate and link support rechecked before first Program Change')
}

async function remainingTime() {
  const selecting = [],
    midTake = []
  let now = 0,
    start,
    returning
  const clock = {
    now: () => now,
    advance(ms) {
      if (ms > 5000) {
        const batch = t.u.state.batch,
          before = batch.remaining
        now += 3000
        midTake.push(before - batch.remaining)
        ms -= 3000
      }
      now += ms
    },
  }
  const t = studio({ clock }),
    slots = [0, 2, 7]
  // Snare only, then snare plus a new crash, then both inherited.
  for (const i of [2, 7]) t.f.put(t.device(i)[t.f.kits[i].inst[0][11]], 0, t.f.pack(4, 367))
  const plan = await t.estimate(slots)
  const result = await t.run(
    slots,
    () => {
      const { phase, index, remaining } = t.u.state.batch
      assert(Number.isFinite(remaining) && remaining >= 0)
      start ??= remaining
      if (phase === 'selecting') selecting[index] ??= remaining
      if (phase === 'returning') returning ??= remaining
    },
    plan,
  )
  assert.equal(result.saved, 16)
  assert.equal(result.reused, 24)
  assert(Math.abs(start - plan.seconds) <= 1)
  assert(selecting[0] > selecting[1] && selecting[1] > selecting[2])
  assert(selecting[1] >= plan.rows[1].seconds - 1, 'later kits remain in the countdown')
  assert(selecting[2] > 0 && returning > 0, 'allow time for reuse and the return to the original kit')
  assert(
    midTake.length === 8 && midTake.every((delta) => Math.abs(delta - 3) <= 1),
    'count down between progress events',
  )
  assert.equal(result.remaining, 0)
  console.log(
    'PASS | whole-run countdown across long hits, borrowed recordings and return to the original kit',
  )
  async function sampleAttempts(saveMs) {
    let ms = 0
    const armTimes = []
    const clock = { now: () => ms, advance: (delta) => (ms += delta) }
    const trial = studio({ clock, armTimes, saveMs, silentFirst: true })
    const plan = await trial.estimate([0])
    const run = await trial.run([0], undefined, plan)
    assert.equal(run.saved, 8)
    assert.equal(armTimes.length, 9)
    assert(Math.abs(armTimes[0] - armTimes[1]) < 1, 'a silent retry keeps the full next-hit budget')
    return armTimes
  }
  const normal = await sampleAttempts(0)
  const slow = await sampleAttempts(2000)
  assert(slow[3] > normal[3], 'slower saves increase the forecast for remaining strikes')
  console.log('PASS | silent retry preserves subsequent hits and measured disk delays increase the forecast')
}

async function main() {
  await estimates()
  await remainingTime()
  {
    const t = studio(),
      { f } = t
    const names = new Map(f.kits.map((k, i) => [k.c, i]))
    f.link.request = async (addr, n) => {
      assert(f.link.busy && !f.link.arm)
      const slot = names.get(addr)
      assert(names.delete(addr), 'each kit common block should be read once')
      assert.equal(n, f.lookup(addr).len)
      return t.device(slot)[addr].slice()
    }
    await t.u.batchNames()
    assert(!names.size && !t.programs.length && !t.shots.length)
    assert.equal(f.S.kit, original)
    assert(f.run('kits.every(k=>full(k.c,db[k.c]))'))
    assert(!f.link.busy)
    console.log('PASS | 100 kit names read without changing the active kit')
  }
  {
    const t = studio()
    for (const invalid of [[], [-1], [1, 100], [1.1], ['0']])
      await assert.rejects(t.run(invalid), /valid kit slots/)
    assert(!t.programs.length && !t.shots.length)
    const once = await t.run([7, 7], () => assert.equal(t.u.state.batch.remaining, null))
    assert.equal(once.completed, 1)
    assert.deepEqual(t.programs, [7, original])
    console.log('PASS | invalid selections rejected before MIDI, duplicate slots visited once')
  }
  {
    const t = studio()
    const slots = [0, 2, 7, 36, 99]
    const prediction = await t.estimate(slots)
    assert.equal(prediction.sounds, 1)
    assert.equal(prediction.takes, 8)
    assert.equal(prediction.reused, 32)
    assert.deepEqual(
      Array.from(prediction.rows, (r) => r.takes),
      [8, 0, 0, 0, 0],
    )
    assert(prediction.rows.every((r) => r.title && r.unavailable === 23))
    const first = await t.run(slots, undefined, prediction)
    assert.equal(first.phase, 'finished')
    assert.equal(t.log[0].key, 'batch.estimate')
    assert.equal(t.log[0].step, '5.2')
    assert.equal(t.log[0].seconds, prediction.seconds)
    assert.equal(t.log[0].bytes, prediction.bytes)
    assert.equal(t.log[0].takes, 8)
    assert.equal(t.log.at(-1).key, 'batch.result')
    assert.equal(t.log.at(-1).status, 'pass')
    assert(t.log.at(-1).restored)
    assert.equal(t.log.at(-1).reused, 32)
    assert(!JSON.stringify(t.log).includes('"title"'))
    assert.equal(first.restored, true)
    assert.deepEqual(t.programs, [...slots, original])
    assert.deepEqual(
      t.shots,
      velocities
        .slice()
        .reverse()
        .map((v) => [0, 1, v]),
    )
    assert.deepEqual(t.sessions, [0])
    assert.equal(first.saved, prediction.takes)
    assert.equal(first.reused, prediction.reused)
    assert.equal(first.completed, 5)
    assert.equal(first.missing, 0)
    assert.equal(t.disk.size, 5)
    for (const entry of t.disk.values()) assert.equal(entry.masks[1], 255)
    const repeat = await t.estimate(slots)
    assert.equal(repeat.sounds, 0)
    assert.equal(repeat.takes, 0)
    assert.equal(repeat.reused, 0)
    assert.equal(repeat.bytes, 0)
    assert.equal(repeat.seconds, 0)
    const second = await t.run(slots)
    assert.equal(second.skipped, 5)
    assert.equal(second.saved, 0)
    assert.equal(second.reused, 0)
    assert.equal(t.shots.length, 8)
    assert.deepEqual(t.sessions, [0])
    console.log('PASS | 5 kits, 8 snare strikes, 32 inherited, 5 already complete on rerun')
  }
  {
    const t = studio()
    // Older, compatible revision: a "changes only" plan would miss the gaps.
    t.seed(1).masks[1] = 0x80
    t.device(1)[t.f.kits[1].c][43] ^= 1
    t.seed(1).masks[1] = 0xf0
    t.device(4)[t.f.kits[4].v[0][1]][6] ^= 1 // tuning changed
    t.f.put(t.device(5)[t.f.kits[5].inst[0][1]], 0, t.f.pack(4, 0)) // entirely silent
    const plan = await t.estimate([1, 4, 5, 6])
    assert.equal(plan.sounds, 2)
    assert.equal(plan.takes, 12)
    assert.equal(plan.reused, 8)
    assert.deepEqual(
      Array.from(plan.rows, (row) => row.takes),
      [4, 8, 0, 0],
    )
    assert.equal(plan.rows[2].unavailable, 24)
    const result = await t.run([1, 4, 5, 6])
    assert.deepEqual(t.sessions, [1, 4])
    assert.deepEqual(
      t.shots.slice(0, 4).map((s) => s[2]),
      [64, 48, 32, 16],
    )
    assert.equal(result.saved, 12)
    assert.equal(result.reused, 8)
    assert.equal(result.skipped, 1)
    assert.equal(result.completed, 4)
    assert.equal(result.results[2].status, 'skipped')
    console.log('PASS | partial kit, different tuning, silent kit, matching later kit')
  }
  {
    const t = studio({ stopAfter: 2 })
    const first = await t.run([1, 3], undefined, await t.estimate([1, 3]))
    assert.equal(first.phase, 'stopped')
    assert.equal(t.log.at(-1).status, 'warn')
    assert.equal(t.log.at(-1).saved, 2)
    assert.equal(first.remaining, null)
    assert.deepEqual(t.programs, [1, original])
    assert.equal(first.saved, 2)
    assert.equal(t.seed(1).masks[1], 0xc0)
    const resumed = await t.run([1, 3])
    assert.equal(resumed.saved, 6)
    assert.equal(resumed.reused, 8)
    assert.equal(t.shots.length, 8)
    assert.equal(t.seed(3).masks[1], 255)
    console.log('PASS | stop after take and resume without duplicates')
  }
  {
    const t = studio()
    t.seed(1).masks[1] = 255
    const result = await t.run([2, 4], () => {
      if (t.u.state.phase === 'prepare') t.u.state.stopping = true
    })
    assert.equal(result.phase, 'stopped')
    assert.equal(result.completed, 0)
    assert.equal(result.results[0].status, 'stopped')
    assert.equal(t.disk.size, 1)
    assert.deepEqual(t.programs, [2, original])
    assert(!t.sessions.length && !t.shots.length)
    console.log('PASS | stop while verifying a reuse-only kit leaves it pending')
  }
  {
    const t = studio({ failAt: 10 })
    t.device(3)[t.f.kits[3].v[0][1]][6] ^= 1
    const plan = await t.estimate([0, 3, 7])
    await assert.rejects(t.run([0, 3, 7], undefined, plan), /Disk full/)
    assert.equal(t.u.state.batch.phase, 'error')
    assert.equal(t.u.state.batch.remaining, null)
    assert.equal(t.u.state.batch.saved, 9)
    assert.equal(t.log.at(-1).status, 'fail')
    assert.equal(t.log.at(-1).saved, 9)
    assert(!JSON.stringify(t.log).includes('Disk full'))
    assert.deepEqual(t.programs, [0, 3, original])
    assert.equal(t.seed(0).masks[1], 255)
    assert.equal(t.seed(3).masks[1], 128)
    console.log('PASS | disk error preserves previous kit and partial hit set, no advance after failure')
  }
  {
    const t = studio({ silent: true })
    await assert.rejects(t.run([0]), /No signal/)
    assert.equal(t.u.state.batch.saved, 0)
    assert.equal(t.log.at(-1).status, 'fail')
    assert.equal(t.log.at(-1).saved, 0)
    assert.equal(t.log.at(-1).missing, 3)
    console.log('PASS | fatal silence counts three missing hits and zero saved files')
  }
  {
    const t = studio({ ignorePC: true })
    await assert.rejects(t.run([0, 2]), (error) => error.code !== 'ERR_ASSERTION')
    assert.equal(t.u.state.batch.phase, 'error')
    assert(!t.programs.includes(2))
    assert(!t.shots.length && !t.sessions.length && !t.disk.size)
    console.log('PASS | rejected Program Change prevents any strike, recording or later kit')
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
