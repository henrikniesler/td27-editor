'use strict'
// node tests/capture-midi.cjs [path/to/testDump.json]
// In-memory TD-27. No MIDI ports, audio devices or persistent storage.
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm')
const scripts = ['names', 'params', 'engine', 'editor', 'capture-midi'].map(
  (name) =>
    new vm.Script(fs.readFileSync(path.join(__dirname, '..', 'ui', name + '.js'), 'utf8'), {
      filename: name + '.js',
    }),
)
function fixture({ device, prefs = {}, slot = 99, ports = ['in', 'out'], dump } = {}) {
  const events = [],
    writes = [],
    reads = []
  const context = vm.createContext({
    setTimeout(cb) {
      queueMicrotask(cb)
    },
    clearTimeout() {},
    requestAnimationFrame() {
      return 1
    },
    console,
    render() {},
    renderStatus() {},
    document: {
      querySelector() {
        return null
      },
      querySelectorAll() {
        return []
      },
    },
    localStorage: {
      getItem(key) {
        return prefs[key] ?? null
      },
      setItem(key, val) {
        prefs[key] = val
      },
    },
  })
  context.window = context
  for (const script of scripts) script.runInContext(context)
  const run = (s) => vm.runInContext(s, context)
  const api = run(
    '({link,S,makeKit,kits,lookup,join7,put,pack,val,fields,emptyBlock,subset,beginCaptureMidi,captureKitZones,captureZoneAudible,captureMidiReady})',
  )
  const { link, S, makeKit, kits, lookup, join7, put, pack, fields, subset } = api
  const k = kits[slot],
    common = k.common[0],
    inst = k.inst[0][0],
    v = k.v[0][0]
  if (!device && !dump) {
    device = makeKit(slot)
    // An edited KICK preset with a separate sub layer and a non-global MIDI channel.
    put(device[inst], 0, pack(4, 5))
    for (const f of fields(v, device)) put(device[v], f.o, pack(f.n, f.max))
    device[common][7] = 1
    device[k.m][140] = 3
  }
  if (dump) device = subset(dump, k.all)
  const sync = () => {
    context.snapshot = structuredClone(device)
    run('db=hw=snapshot')
  }
  sync()
  S.kit = slot
  run('liveKit=S.kit;S.live=true;link.verified=link.opened=true;link.revision=2')
  link.capturePorts = ports
  link.request = async (a, n) => {
    assert(link.busy)
    reads.push(a)
    if (a === 0) return [slot]
    const b = lookup(a)
    assert(k.all.includes(b.addr))
    assert.equal(a, b.addr)
    assert.equal(n, b.len)
    return Array.from(device[a])
  }
  link.send = (bytes) => {
    assert(link.busy)
    if (![128, 144].includes(bytes[0] & 240)) {
      writes.push(Array.from(bytes))
      assert.fail('Only MIDI notes may be sent outside the read request helper')
    }
    events.push(Array.from(bytes))
  }
  return { ...api, run, k, common, inst, v, prefs, context, events, writes, reads, device, sync }
}
module.exports = { fixture }

async function normal() {
  const f = fixture(),
    initial = structuredClone(f.device),
    onVoice = f.link.onVoice,
    onEdit = f.link.onEdit
  assert.equal(f.link.arm, false)
  assert.equal(f.captureMidiReady(), '')
  const zones = f.captureKitZones()
  assert.equal(zones.length, 24)
  const tx = await f.beginCaptureMidi()
  assert.equal(f.link.busy, true)
  assert.deepEqual(f.reads, [0, ...f.k.all, 0])
  await assert.rejects(f.beginCaptureMidi())
  for (const z of zones) {
    assert.equal(z.reason, '')
    for (const velocity of [16, 32, 48, 64, 80, 96, 112, 127]) {
      await tx.hit(z.zone, velocity, async () => f.events.push('armed'))
      await tx.verify()
      assert.deepEqual(f.events.splice(0), [
        'armed',
        [144 + z.channel, z.note, velocity],
        [128 + z.channel, z.note, 64],
      ])
    }
  }
  assert.equal(zones[0].channel, 3)
  assert.equal(zones[23].channel, 9)
  for (const v of [-1, 0, 128, 64.5, undefined]) await assert.rejects(tx.hit(0, v))
  for (const z of [-1, 24, 1.5, undefined]) await assert.rejects(tx.hit(z, 99))
  await assert.rejects(
    tx.hit(0, 127, async () => {
      throw Error('audio fault')
    }),
    /audio fault/,
  )
  assert.equal(f.events.length, 0)
  await tx.restore()
  assert.equal(f.link.onVoice, onVoice)
  assert.equal(f.link.onEdit, onEdit)
  assert(!f.link.arm && !f.link.busy)
  assert.deepEqual(structuredClone(f.device), initial)
  assert.deepEqual(f.prefs, {})
  assert.deepEqual(f.writes, [])
  await tx.restore()
  await assert.rejects(tx.hit(0, 127))
  await assert.rejects(tx.verify())
  console.log('PASS | 24 current kit zones, 192 note pairs, unarmed and no writes')
}
async function eligibility() {
  const f = fixture(),
    { k, device: d, put, pack } = f
  const set = (a, o, n) => put(d[a], o, pack(4, n))
  set(k.m, 0, 128)
  set(k.m, 4, 48) // same MIDI channel and note as Tom 1 head
  set(k.m, 16, 50) // cross-stick alias collides with Tom 1 rim
  set(k.m, 52, 46) // closed and open bow have the same note
  set(k.inst[0][6], 0, 0) // main instrument OFF
  set(k.inst[0][7], 4, -601) // volume muted
  set(k.inst[0][8], 0, 0)
  d[k.inst[0][8]][8] = 1 // user sample slot 1, index 0
  set(k.inst[0][20], 0, 0)
  set(k.inst[1][20], 0, 1)
  d[k.common[20]][7] = 1
  d[k.common[20]][8] = 4 // switched sub only
  set(k.common[20], 9, 90)
  f.sync()
  const zones = f.captureKitZones()
  assert.match(zones[0].reason, /OFF/)
  for (const zone of [1, 3, 4, 9]) assert.match(zones[zone].reason, /Ambiguous/)
  for (const zone of [6, 7]) assert.match(zones[zone].reason, /Muted/)
  assert.equal(zones[8].reason, '')
  assert.equal(zones[20].reason, '')
  assert.equal(f.captureZoneAudible(d, k, 20, 64), false)
  assert.equal(f.captureZoneAudible(d, k, 20, 96), true)
  f.link.arm = true
  const tx = await f.beginCaptureMidi()
  for (const zone of [0, 1, 3, 4, 6, 7, 9]) await assert.rejects(tx.hit(zone, 96))
  await assert.rejects(tx.hit(20, 64))
  await tx.hit(20, 96)
  await tx.hit(21, 80)
  assert.deepEqual(f.events, [
    [153, 29, 96],
    [137, 29, 64],
    [153, 30, 80],
    [137, 30, 64],
  ])
  await tx.restore()
  assert.equal(f.link.arm, true)
  set(k.c, 28, -601)
  f.sync()
  await assert.rejects(f.beginCaptureMidi(), /No playable/)
  assert.deepEqual(f.writes, [])
  console.log(
    'PASS | disabled and ambiguous notes, aliases, split rims, muted and switched layers, user slot 1',
  )
}
async function safety() {
  const f = fixture()
  for (const key of ['verified', 'opened', 'revision']) {
    const saved = f.link[key]
    f.link[key] = key === 'revision' ? 1 : false
    await assert.rejects(f.beginCaptureMidi())
    f.link[key] = saved
  }
  f.device[f.k.room][0] ^= 1
  await assert.rejects(f.beginCaptureMidi(), /changed/)
  assert(!f.link.busy)
  f.sync()
  const tx = await f.beginCaptureMidi()
  await tx.hit(20, 127)
  f.device[f.k.inst[1][20]][9] ^= 1
  await assert.rejects(tx.verify(), /changed/)
  await tx.restore()
  assert(!f.link.busy)
  assert.deepEqual(f.writes, [])
  console.log('PASS | session checks, full initial read, changed sub layer rejected')
}
async function interrupted() {
  for (const mode of [
    'unplug',
    'slot',
    'edit',
    'pc',
    'note',
    'aftertouch',
    'cancel',
    'ports',
    'channel',
    'beforeNote',
    'error',
  ]) {
    const f = fixture(),
      tx = await f.beginCaptureMidi()
    if (mode === 'unplug') f.run('guard++;link.opened=false')
    if (mode === 'slot') {
      f.link.request = async () => [0]
      f.run('loadKit=()=>{}')
    }
    if (mode === 'edit') f.link.onEdit(f.k.c, [44])
    if (mode === 'pc') f.link.onVoice([201, 99])
    if (mode === 'note') f.link.onVoice([159, 100, 100])
    if (mode === 'aftertouch') f.link.onVoice([169, 38, 127])
    if (mode === 'cancel') f.link.cancel = true
    if (mode === 'ports') f.link.capturePorts = ['other', 'other']
    if (mode === 'channel') f.link.ch = 0
    if (mode === 'error')
      f.link.request = async () => {
        throw Error('timeout')
      }
    if (mode === 'beforeNote')
      await assert.rejects(
        tx.hit(0, 127, async () => {
          f.link.cancel = true
        }),
      )
    await assert.rejects(tx.verify())
    await assert.rejects(tx.hit(0, 127))
    await tx.restore()
    assert(!f.link.busy)
    assert.deepEqual(f.events, [])
    assert.deepEqual(f.writes, [])
  }
  console.log('PASS | 11 interruption cases, no stray notes or writes')
}
if (require.main === module)
  (async () => {
    await normal()
    await eligibility()
    await safety()
    await interrupted()
    if (process.argv[2]) {
      const { join7 } = fixture()
      const dump = Object.fromEntries(
        JSON.parse(fs.readFileSync(process.argv[2], 'utf8')).blocks.map(({ address, data }) => [
          join7(address),
          data,
        ]),
      )
      let ran = 0
      for (let slot = 0; slot < 100; slot++) {
        const f = fixture({ slot, dump })
        if (f.captureMidiReady()) continue
        const tx = await f.beginCaptureMidi()
        const z = f.captureKitZones().find((z) => !z.reason)
        const velocity = f.captureZoneAudible(f.device, f.k, z.zone, 127) ? 127 : 1
        await tx.hit(z.zone, velocity)
        await tx.verify()
        await tx.restore()
        assert.deepEqual(f.writes, [])
        ran++
      }
      assert(ran > 0)
      console.log('PASS | ' + ran + ' kit fixtures read without changes')
    }
  })().catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
