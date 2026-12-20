'use strict'
// End-to-end MIDI transaction + capture scheduler, with a simulated USB audio bridge.
const { fixture } = require('./capture-midi.cjs')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path')
const source = fs.readFileSync(path.join(__dirname, '../ui/kit-previews.js'), 'utf8')
function setup(mode = 'ok', slot = 99) {
  const f = fixture({ slot })
  const original = structuredClone(f.device)
  const messages = [],
    log = [],
    copied = [],
    shots = []
  let receive,
    marked,
    count = 0
  Object.assign(f.context, {
    rehearsalLog: {
      count() {},
      native() {},
      event: (key, facts, status, step) => log.push({ key, ...structuredClone(facts), status, step }),
    },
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
          messages.push(m.op)
          const r = { type: 'usbReply', request: m.request }
          if (m.op === 'reuse') {
            assert(!f.link.arm)
            const masks = Array(24).fill(0)
            for (const row of m.sources) {
              assert.equal(masks[row.zone] & row.mask, 0)
              masks[row.zone] |= row.mask
              copied.push({ ...row })
            }
            if (mode === 'missing') masks[0] = 0
            r.result = { key: 'demo', masks }
          }
          if (m.op === 'session') {
            r.result = { key: 'demo' }
            if (mode === 'switch') f.S.kit--
          }
          if (m.op === 'arm') {
            assert(f.captureKitZones()[m.zone].reason === '')
            shots.push(m.zone)
            marked = [m.zone, m.velocity, f.events.length]
          }
          if (m.op === 'finish') {
            assert.deepEqual(marked, [m.zone, m.velocity, f.events.length - 2])
            assert.equal(f.events.at(-2)[2], m.velocity)
            assert.equal(f.events.at(-1)[0] >> 4, 8)
            count++
            if (mode === 'quiet' || (mode === 'retry' && count === 1)) r.result = 'silent'
          }
          if (m.op === 'save') {
            if (mode === 'error') r.error = 'Disk error'
            else r.result = 'saved'
            if (mode === 'close' && count === 2) receive({ data: { type: 'usbClose' } })
          }
          queueMicrotask(() => receive({ data: r }))
        },
      },
    },
  })
  const {
    usbStudio: u,
    kitTakePlan: plan,
    kitNearest: nearest,
  } = f.run(source + '\n;({usbStudio,kitTakePlan,kitNearest})')
  const masks = Array(24).fill(0)
  return { f, original, messages, u, masks, plan, nearest, copied, shots, receive, log }
}
function previous(f, key = 'previous', masks = Array(24).fill(255)) {
  return { key, snapshot: f.run('kitSnapshot()'), slot: f.S.kit, masks }
}
async function selective() {
  const { f, u, shots, copied, log } = setup()
  const { k } = f
  const base = previous(f)
  u.state.catalog = [base]
  const change = (a, i) => {
    f.device[a][i] ^= 1
    f.sync()
  }
  const check = (a, i, zones) => {
    change(a, i)
    const p = u.planCapture()
    assert.deepEqual([...new Set(p.takes.map((x) => x.zone))], zones)
    assert.equal(p.reused, (24 - zones.length) * 8)
    change(a, i)
    assert.equal(u.planCapture().takes.length, 0)
  }
  check(k.inst[0][1], 18, [1])
  check(k.v[0][1], 2, [1])
  check(k.inst[1][1], 18, []) // disabled sub
  check(k.inst[1][0], 18, [0])
  check(k.common[7], 14, [7])
  check(k.pad[1], 1, [1, 2])
  check(k.pad[8], 1, [15, 16, 17])
  check(k.inst[0][23], 18, [23]) // AUX3 split rim independent of head
  check(k.pad[11], 1, [22, 23])
  check(k.c, 50, [9, 10])
  check(k.c, 37, [1, 2])
  check(k.m, 116 + 4, [4])
  check(k.c, 0, [])
  check(k.c, 43, [])
  const all = Array.from({ length: 24 }, (_, i) => i)
  for (const a of [k.eq, k.comp, k.room, k.oh]) check(a, 0, all)
  check(k.c, 31, all)
  assert.equal(u.planCapture('replace').takes.length, 192)
  assert.equal(u.planCapture('redo', 4).takes.length, 8)
  change(k.inst[0][1], 18)
  const p = u.planCapture()
  assert.equal(p.takes.length, 8)
  assert.equal(u.previewKit().masks[1], 0)
  assert.equal(u.previewKit().origins[2][7], 'previous')
  assert.equal(u.planCapture('all').takes.length, 8)
  await u.record({}, p, () => {})
  assert.deepEqual(shots, Array(8).fill(1))
  assert.equal(copied.length, 23)
  assert(copied.every((s) => s.zone !== 1 && s.mask === 255))
  assert.equal(u.state.inherited, 184)
  assert.equal(log[0].key, 'wav.recorded')
  assert.equal(log[0].step, '5.5')
  assert.equal(log[0].status, 'pass')
  assert.equal(log[0].zone, 1)
  assert.equal(log[0].saved, 8)
  assert.equal(log[0].reused, 184)
  assert.deepEqual(log[0].velocities, [127, 112, 96, 80, 64, 48, 32, 16])
  assert(!JSON.stringify(log).includes('previous'))
  assert(!f.link.arm && !f.writes.length)
  assert.equal(u.planCapture().takes.length, 0)
  assert(u.matchingKit().masks.every((m) => m === 255))
  assert.equal(u.state.catalog.length, 2)
  change(k.inst[0][1], 18)
  assert.equal(u.matchingKit(), base)
  assert.equal(u.planCapture().takes.length, 0)
  console.log(
    'PASS | 8 snare strikes, 184 carried over, no writes, shared pad, split, sub, MIDI, room & master scope',
  )
}
async function revisions() {
  {
    const { f, u, messages, shots } = setup()
    u.state.catalog = [previous(f)]
    f.device[f.k.c][0] = 65
    f.sync()
    const p = u.planCapture()
    assert(p.reuseOnly)
    await u.record({}, p, () => {})
    assert(!messages.includes('session') && !messages.includes('arm') && !shots.length)
    assert.equal(u.state.inherited, 192)
    assert.equal(u.state.catalog.length, 2)
  }
  {
    const { f, u } = setup()
    const masks = Array(24).fill(0)
    masks[1] = 255
    u.state.catalog = [previous(f, 'partial', masks)]
    f.device[f.k.v[0][1]][3] ^= 1
    f.sync()
    assert.equal(u.planCapture().takes.length, 8)
    assert.equal(u.planCapture('all').takes.length, 192)
    const current = previous(f, 'exact', Array(24).fill(0))
    current.masks[1] = 192
    u.state.catalog = [current, ...u.state.catalog]
    assert.equal(u.planCapture().takes.length, 6)
    assert.equal(u.planCapture('one', 2).takes.length, 8)
    u.state.catalog = [{ ...current, slot: 0, snapshot: JSON.stringify({ slot: 0, blocks: {} }) }]
    assert.equal(u.planCapture().takes.length, 192)
  }
  {
    const { f, u } = setup()
    const other = previous(f, 'old')
    f.device[f.k.c][43] ^= 1
    f.sync()
    const recent = previous(f, 'recent', Array(24).fill(240))
    f.device[f.k.v[0][1]][3] ^= 1
    f.sync()
    u.state.catalog = [recent, other]
    const p = u.planCapture()
    assert.equal(p.reused, 184)
    assert.equal(p.sources.length, 46)
    assert.deepEqual(Array.from(u.previewKit().origins[0]), [
      ...Array(4).fill('old'),
      ...Array(4).fill('recent'),
    ])
    assert.equal(u.previewKit().masks[1], 0)
    assert(!u.planCapture('replace').sources.length)
    assert(!u.planCapture('redo', 0).sources.some((s) => s.zone === 0))
  }
  {
    const { f, u } = setup()
    const { k } = f
    f.put(f.device[k.common[3]], 24, f.pack(4, -100))
    f.device[k.common[3]][28] = 2
    f.sync()
    u.state.catalog = [previous(f)]
    f.device[k.fx[1]][1] ^= 1
    f.sync()
    assert.deepEqual([...new Set(u.planCapture().takes.map((t) => t.zone))], [3])
  }
  {
    const { f, u } = setup()
    const original = previous(f, 'before')
    f.device[f.k.v[0][1]][3] ^= 1
    f.sync()
    const partial = previous(f, 'partial')
    partial.masks[1] = 192
    f.device[f.k.v[0][7]][3] ^= 1
    f.sync()
    u.state.catalog = [partial, original]
    const p = u.planCapture()
    assert.equal(p.reasons[1], 'pending')
    assert.deepEqual(
      Array.from(p.takes, (t) => t.zone),
      [...Array(6).fill(1), ...Array(8).fill(7)],
    )
  }
  {
    const { f, u, shots } = setup('missing')
    u.state.catalog = [previous(f)]
    f.device[f.k.inst[0][1]][18] ^= 1
    f.sync()
    await assert.rejects(
      u.record({}, u.planCapture(), () => {}),
      /changed on disk/,
    )
    assert.equal(shots.length, 0)
    assert(!f.link.busy && !u.state.running)
  }
  console.log(
    'PASS | metadata-only silent reuse, partial history, resume, multi-version selection, MFX, missing-file guard',
  )
}
// Relocate an actual snapshot to another kit's SysEx address range.
function donor(f, slot, mask = 255, edit = () => {}) {
  const blocks = f.run(`relocate(db,S.kit,${slot})`)
  const k = f.kits[slot]
  blocks[k.c][1] = 65 + slot
  edit(blocks, k)
  const masks = Array(24).fill(0)
  masks[1] = mask
  return {
    key: 'slot' + slot,
    slot,
    masks,
    snapshot: JSON.stringify({ format: 'TD27-Studio/1', slot, source: 'module', blocks }),
  }
}
async function crossKit() {
  const first = setup('ok', 0)
  await first.u.record({}, first.u.planCapture('one', 1), () => {})
  const recorded = first.u.matchingKit()
  assert.equal(first.shots.length, 8)
  for (const slot of [1, 2, 3, 4]) {
    const { f, u, shots, messages, copied } = setup('ok', slot)
    const kit = f.run(`relocate(${recorded.snapshot}.blocks,0,S.kit)`)
    Object.assign(f.device, kit)
    f.device[f.k.c][0] = 65 + slot
    f.device[f.k.v[0][3]][2] ^= 1 // a different tom
    f.sync()
    u.state.catalog = [{ ...recorded, key: 'original' }]
    const full = u.planCapture()
    assert(!full.baseline)
    assert.equal(full.takes.length, 184)
    assert(full.takes.every((t) => t.zone !== 1))
    assert.equal(u.planCapture('redo', 1).takes.length, 8)
    assert.equal(u.planCapture('redo', 1).sources.length, 0)
    assert.equal(u.planCapture('replace').takes.length, 192)
    assert.equal(u.planCapture('one', 2).sources.length, 0)
    const one = u.planCapture('one', 1)
    assert(one.reuseOnly && one.reused === 8)
    assert.deepEqual(Array.from(u.previewKit().origins[1]), Array(8).fill('original'))
    await u.record({}, one, () => {})
    assert.deepEqual(copied, [{ key: 'original', zone: 1, mask: 255, slot: 0 }])
    assert(!messages.includes('session') && !shots.length && !f.events.length)
    assert.equal(u.matchingKit().masks[1], 255)
    assert(!u.planCapture('one', 1).reuseOnly)
  }
  console.log('PASS | five kits, one snare, eight strikes total, no extra audio session or MIDI notes')

  const { f, u } = setup()
  const check = (edit, expected) => {
    u.state.catalog = [donor(f, 0, 255, edit)]
    assert.equal(u.planCapture('one', 1).reused, expected, String(edit))
    assert.equal(u.planCapture('one', 1).takes.length, 8 - expected)
  }
  check((b, k) => {
    b[k.inst[1][1]][18] ^= 1 // inactive sub
    b[k.inst[0][1]][10] ^= 1 // inactive transient
    b[k.v[0][1]][29] ^= 1 // outside snare V-Edit fields
    b[k.eq][2] ^= 1 // disabled master EQ
    b[k.comp][1] ^= 1 // disabled master compressor
    b[k.pad[1]][2] ^= 1 // disabled pad compressor
    b[k.common[1]][14] ^= 1 // disabled pad EQ
    b[k.common[1]][28] = 3 // no MFX send
    b[k.c][43] ^= 1
    b[k.c][49] ^= 1 // no tempo sync
    b[k.m][117] ^= 1
    f.put(b[k.m], 4, f.pack(4, 119)) // still unambiguous
    b[k.v[0][2]][1] ^= 1 // rim
  }, 8)
  check((b, k) => f.put(b[k.m], 4, f.pack(4, 128)), 0)
  check((b, k) => f.put(b[k.m], 4, b[k.m].slice(8, 12)), 0)
  for (const test of [
    (b, k) => (b[k.inst[0][1]][3] ^= 1),
    (b, k) => (b[k.v[0][1]][2] ^= 1),
    (b, k) => (b[k.v[0][1]][6] ^= 1), // snare tuning
    (b, k) => (b[k.inst[0][1]][7] ^= 1), // level
    (b, k) => (b[k.common[1]][1] ^= 1), // pan
    (b, k) => (b[k.common[1]][7] ^= 1),
    (b, k) => (b[k.common[1]][2] ^= 1),
    (b, k) => (b[k.pad[1]][1] ^= 1),
    (b, k) => (b[k.c][31] ^= 1),
    (b, k) => (b[k.eq][0] ^= 1),
    (b, k) => (b[k.comp][0] ^= 1),
    (b, k) => (b[k.room][0] ^= 1),
    (b, k) => (b[k.oh][0] ^= 1),
  ])
    check(test, 0)

  const all = donor(f, 9)
  all.masks.fill(255)
  u.state.catalog = [all]
  assert(u.planCapture().reuseOnly)
  assert.equal(u.planCapture().reused, 192)
  assert.equal(u.planCapture('one', 23).reused, 8)
  const before = previous(f)
  f.device[f.k.v[0][1]][6] ^= 1
  f.sync()
  u.state.catalog = [donor(f, 5), before]
  const changed = u.planCapture()
  assert(changed.reuseOnly && changed.reused === 192)
  assert.equal(changed.sources.find((s) => s.zone === 1).slot, 5)
  f.device[f.k.v[0][1]][6] ^= 1
  f.sync()
  const local = previous(f, 'local', Array(24).fill(0))
  local.masks[1] = 3
  f.device[f.k.c][0] ^= 1
  f.sync()
  const exact = previous(f, 'current', Array(24).fill(0))
  exact.masks[1] = 1
  const older = donor(f, 1)
  const newer = donor(f, 2, 15)
  u.state.catalog = [newer, older, local, exact]
  const p = u.planCapture('one', 1)
  assert(p.reuseOnly && p.reused === 7)
  assert.equal(p.baseline.key, 'local')
  assert.deepEqual(Array.from(u.previewKit().origins[1]), [
    undefined,
    'local',
    'slot2',
    'slot2',
    ...Array(4).fill('slot1'),
  ])
  u.state.catalog = [newer]
  assert.deepEqual(
    Array.from(u.planCapture('one', 1).takes, (t) => t.velocity),
    [127, 112, 96, 80],
  )
  f.device[f.k.common[1]][28] = 1
  f.put(f.device[f.k.common[1]], 24, f.pack(4, -100))
  const fx = f.device[f.k.fx[0]]
  fx[0] = 0
  fx[1] = 1
  f.put(fx, 6, f.pack(4, 1)) // delay synced to tempo
  f.device[f.k.c][45] = 0
  f.sync()
  check(() => {}, 0)
  f.device[f.k.c][45] = 1
  f.sync()
  check(() => {}, 8)
  check((b, k) => (b[k.c][49] ^= 1), 0)
  check((b, k) => (b[k.fx[0]][1] ^= 1), 0)
  f.device[f.k.inst[0][1]][8] = 1
  f.sync()
  check(() => {}, 0)
  console.log('PASS | cross-kit sound, MIDI, tempo and sample guards, source priority and partial velocities')
}
async function librarySwitch() {
  const { f, u, receive, log } = setup()
  const requests = []
  f.context.chrome.webview.postMessage = (message) => requests.push(message)
  f.context.atob = atob
  const reply = (m, result) => receive({ data: { type: 'usbReply', request: m.request, result } })
  const entry = previous(f, 'same-kit')
  const folder = (name) => ({ folder: name, catalog: [structuredClone(entry)], free: 1e9 })
  const initial = u.index()
  reply(requests.shift(), folder('Laptop'))
  await initial
  const heard = []
  const ctx = {
    currentTime: 0,
    decodeAudioData: async (bytes) => ({
      id: new Uint8Array(bytes)[0],
      duration: 1,
      length: 1,
      numberOfChannels: 2,
    }),
    createBufferSource: () => ({
      start() {
        heard.push(this.buffer.id)
      },
      stop() {},
      connect: () => ({ connect() {} }),
    }),
    createGain: () => ({ gain: { setValueAtTime() {}, linearRampToValueAtTime() {} } }),
  }
  const hit = () => u.play(ctx, {}, { kit: u.matchingKit(), zone: 1, velocity: 80 })
  const oldHit = hit()
  const oldRead = requests.shift()
  const slowScan = u.index()
  const outdated = requests.shift()
  const pick = u.pickFolder(false)
  const picker = requests.shift()
  assert.equal(picker.op, 'pickFolder')
  reply(picker, { folder: 'Shared', token: 'native' })
  const changed = u.changeFolder((await pick).token, true)
  const change = requests.shift()
  assert.equal(change.op, 'changeFolder')
  assert.equal(change.token, 'native')
  assert.equal(change.copy, true)
  assert.equal(change.folder, undefined)
  reply(change, { ...folder('Shared'), copied: 8 })
  assert.equal((await changed).copied, 8)
  reply(outdated, folder('Laptop'))
  await slowScan
  assert.equal(u.state.folder, 'Shared')
  const newHit = hit()
  reply(oldRead, 'AQ==')
  await oldHit
  reply(requests.shift(), 'Ag==')
  await newHit
  await hit()
  assert.deepEqual(heard, [2, 2])
  const refresh = u.index()
  reply(requests.shift(), folder('Shared'))
  await refresh
  const synced = hit()
  reply(requests.shift(), 'Aw==')
  await synced
  assert.deepEqual(heard, [2, 2, 3])
  assert.deepEqual(log.map((e) => e.key), heard.map(() => 'wav.started'))
  assert(log.every((e) => e.velocity === 80 && e.library && e.step === '3.8'))
  f.S.live = false
  await u.play(ctx, {}, { kit: u.previewKit(), zone: 1, velocity: 82 })
  assert.equal(log.at(-1).step, '3.9')
  assert(log.at(-1).offline && !log.at(-1).library)
  assert.equal(log.at(-1).velocity, 80)
  assert(!/same-kit|Laptop|Shared/.test(JSON.stringify(log)))
  f.S.live = true
  const lost = u.index()
  reply(requests.shift(), { catalog: [], free: 0, folder: 'Shared', folderError: 'Offline drive' })
  await lost
  await assert.rejects(u.estimateBatch({}, [1]), /Offline drive/)
  await assert.rejects(u.recordBatch({}, [1]), /Offline drive/)
  await assert.rejects(
    u.record({}, u.planCapture(), () => {}),
    /Offline drive/,
  )
  assert.equal(requests.length, 0)
  assert.equal(f.events.length, 0)
  console.log(
    'PASS | library switch ignores stale reads and scans, refresh reloads WAVs and offline drives block capture',
  )
}
async function monitorLog() {
  const { f, u, log, receive } = setup()
  const actions = {}
  const panel = { addEventListener(type, cb) { actions[type] = cb } }
  f.context.location = { protocol: 'file:' }
  f.context.document.querySelector = (q) => q === '#usbPanel' ? panel : null
  f.context.localStorage.setItem('studio.usbRoute', JSON.stringify({
    input: 'Private', output: 'asio:Private', inputPair: 0, outputPair: 2, volume: 18,
  }))
  const calls = []
  f.context.chrome.webview.postMessage = ({ request, op }) => {
    calls.push(op)
    const result = { rate: 48000, input: 'Private', output: 'Private' }
    receive({ data: { type: 'usbReply', request, result } })
  }
  f.run(fs.readFileSync(path.join(__dirname, '../ui/usb.js'), 'utf8'))
  for (const online of [true, false]) {
    actions.click({ target: { closest: () => ({ dataset: { usb: 'toggle' } }) } })
    await new Promise(setImmediate)
    assert.equal(u.state.online, online)
    const e = log.at(-1)
    assert.equal(e.key, online ? 'usb.started' : 'usb.stopped')
    assert.equal(e.step, online ? '3.4' : '3.5')
    assert(e.asio && e.rate === 48000 && e.volume === 18)
    assert.equal(e.inputFirstChannel, 1)
    assert.equal(e.outputFirstChannel, 5)
  }
  assert.deepEqual(calls, ['on', 'off'])
  assert(!JSON.stringify(log).includes('Private'))
  console.log('PASS | USB monitor start and stop, ASIO channel pairs, private device labels omitted')
}
async function run() {
  await monitorLog()
  await librarySwitch()
  await crossKit()
  await selective()
  await revisions()
  const { u, masks, plan, nearest, f, original } = setup()
  assert.equal(plan(masks).takes.length, 192)
  assert.equal(nearest(0, 127), 0)
  assert.equal(nearest(255, 1), 16)
  assert.equal(nearest(255, 107), 112)
  assert.equal(nearest(128, 12), 127)
  assert.equal(nearest(132, 67), 48)
  assert.equal(nearest(255, 120), 127)
  const queue = plan(masks)
  await u.record({}, queue, () => {})
  assert.equal(u.state.done, 192)
  assert.equal(f.events.length, 384)
  assert(u.matchingKit().masks.every((byte) => byte === 255))
  assert(!f.link.arm && !f.writes.length)
  assert.equal(plan(u.matchingKit().masks).takes.length, 0)
  assert.equal(plan(u.matchingKit().masks, 23, true).takes.length, 8)
  assert.deepEqual(structuredClone(f.device), original)
  const exact = u.matchingKit()
  f.run('db[K().inst[0][0]][3]++')
  assert.equal(u.matchingKit(), undefined)
  f.run('db[K().inst[0][0]][3]--')
  assert.equal(u.matchingKit(), exact)
  console.log(
    'PASS | 24 x 8 complete takes, arm before MIDI, note off before save, mask and velocity selection',
  )
  for (const mode of ['error', 'close', 'quiet', 'retry', 'switch']) {
    const { f, original, u, plan, masks, messages, log } = setup(mode)
    const result = u.record({}, plan(masks, 3), () => {})
    if (['close', 'retry'].includes(mode)) await result
    else
      await assert.rejects(
        result,
        mode === 'error' ? /Disk error/ : mode === 'quiet' ? /No signal/ : /confirmed kit/,
      )
    assert.equal(messages.at(-1), 'end')
    assert.equal(log.at(-1).status, mode === 'retry' ? 'pass' : mode === 'close' ? 'warn' : 'fail')
    assert.equal(log.at(-1).saved, mode === 'retry' ? 8 : mode === 'close' ? 2 : 0)
    if (mode === 'quiet') assert.equal(log.at(-1).missing, 3)
    assert(!JSON.stringify(log).includes('Disk error'))
    assert(!u.state.running && !f.link.busy && !f.link.arm && !f.writes.length)
    assert.deepEqual(structuredClone(f.device), original)
    if (mode === 'switch') assert.equal(f.writes.length, 0)
    if (mode === 'close') {
      assert.equal(u.matchingKit().masks[3], 192)
      assert.equal(plan(u.matchingKit().masks, 3).takes.length, 6)
    }
    if (mode === 'quiet') {
      assert.equal(messages.filter((x) => x === 'finish').length, 6)
      assert(!messages.includes('save'))
    }
    if (mode === 'retry') assert.equal(u.matchingKit().masks[3], 255)
    if (mode === 'error') assert.equal(u.matchingKit().masks[3], 0)
  }
  console.log('PASS | capture fault, close, resume, silence, retry, kit change during preflight')
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
