'use strict'
// Multi-kit integration tests. No ports, files, real instruments or audio endpoints.
const { fixture } = require('./capture-midi.cjs')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const source = fs.readFileSync(path.join(__dirname, '../ui/kit-previews.js'), 'utf8')
const velocities = [16, 32, 48, 64, 80, 96, 112, 127]
const original = 37

function studio(opts = {}) {
  const f = fixture({ slot: original })
  const kits = new Map([[original, f.device]])
  const disk = new Map()
  const programs = [],
    shots = [],
    sessions = [],
    calls = []
  let slot = original,
    session,
    armed,
    receive,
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
    assert(f.kits[slot].all.includes(addr))
    assert.equal(f.lookup(addr).len, n)
    return device(slot)[addr].slice()
  }
  f.link.send = (bytes) => {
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
        return { catalog: structuredClone([...disk.values()].reverse()), free: 1e11 }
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
        armed = { zone: m.zone, velocity: m.velocity, start: f.events.length }
        return
      case 'finish':
        assert.deepEqual(armed, { zone: m.zone, velocity: m.velocity, start: f.events.length - 2 })
        assert.equal(f.events.at(-1)[0] & 240, 128)
        armed = undefined
        return
      case 'save': {
        assert(!armed)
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
    performance,
    viActive: () => false,
    setTimeout(cb, ms) {
      if (ms < 20000) queueMicrotask(cb)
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
  async function run(slots, update = () => {}) {
    try {
      await u.recordBatch({ input: 'test', inputPair: 0 }, slots, update)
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
  return { f, u, run, shots, programs, sessions, disk, device, seed: (i) => register(snapshot(i)) }
}

async function main() {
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
    const once = await t.run([7, 7])
    assert.equal(once.completed, 1)
    assert.deepEqual(t.programs, [7, original])
    console.log('PASS | invalid selections rejected before MIDI, duplicate slots visited once')
  }
  {
    const t = studio()
    const slots = [0, 2, 7, 36, 99]
    const first = await t.run(slots)
    assert.equal(first.phase, 'finished')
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
    assert.equal(first.saved, 8)
    assert.equal(first.reused, 32)
    assert.equal(first.completed, 5)
    assert.equal(first.missing, 0)
    assert.equal(t.disk.size, 5)
    for (const entry of t.disk.values()) assert.equal(entry.masks[1], 255)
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
    const first = await t.run([1, 3])
    assert.equal(first.phase, 'stopped')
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
    await assert.rejects(t.run([0, 3, 7]), /Disk full/)
    assert.equal(t.u.state.batch.phase, 'error')
    assert.equal(t.u.state.batch.saved, 9)
    assert.deepEqual(t.programs, [0, 3, original])
    assert.equal(t.seed(0).masks[1], 255)
    assert.equal(t.seed(3).masks[1], 128)
    console.log('PASS | disk error preserves previous kit and partial hit set, no advance after failure')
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
