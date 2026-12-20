'use strict'
// Use the real packet parser and preview resolver without opening MIDI or audio.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const commands = []
const ctx = vm.createContext({
  setTimeout,
  clearTimeout,
  document: { addEventListener() {}, querySelector: () => null },
  chrome: { webview: { addEventListener() {}, postMessage: (m) => commands.push(m) } },
  kitInstruments: { enabled: true, get: () => ({ name: 'Private' }) },
})
ctx.window = ctx
const run = (s) => vm.runInContext(s, ctx)
for (const name of [
  'names',
  'params',
  'engine',
  'editor',
  'visual',
  'routing',
  'layout',
  'capture-midi',
  'kit-previews',
  'live',
  'rehearsal-checks',
]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', name + '.js'), 'utf8'), ctx, {
    filename: name + '.js',
  })
}
const { S, link, k, setup, packet, join7, put, pack, noteAt, vi, layout, db, snapshot } = run(`
  prep()
  render = renderStatus = () => {}
  layout.rows[0].name='Private'
  put(db[K().c],0,encodeName('Private',12))
  ;({ S, link, k:K(), setup, packet, join7, put, pack, noteAt, vi, layout, db, snapshot:kitSnapshot() })
`)
const usb = ctx.usbStudio.state
const entry = { slot: 0, snapshot, masks: Array(24).fill(255), key: 'Private' }
const bank = setup[1]
const moduleData = { 0: [0], [k.m]: db[k.m].slice(), [k.c]: db[k.c].slice(), [bank]: [3] }
const requests = []
let after, cancel
link.send = (bytes) => {
  const addr = join7(bytes.slice(8, 12))
  requests.push({ command: bytes[7], addr })
  const block = moduleData[addr]
  if (!block || bytes[7] !== 17 || block.length !== join7(bytes.slice(12, 16)))
    return link.pending.fail(Error('Private error'))
  if (after?.(addr) === false) return link.pending.fail(Error('Private timeout'))
  for (let n = 0; n < block.length; n += 128)
    link.msg(packet(link.dev, 18, addr + n, block.slice(n, n + 128)))
}
async function inspect() {
  requests.length = 0
  const report = {}
  await ctx.rehearsalChecks.run(
    (key, status, en, de, facts) => {
      assert(!report[key] && ['pass', 'warn', 'fail', 'skip'].includes(status))
      assert(en && de && typeof facts === 'object')
      report[key] = { status, en, de, ...structuredClone(facts) }
    },
    () => cancel,
  )
  assert(!JSON.stringify(report).includes('Private'))
  assert.deepEqual(commands, [])
  assert(requests.every(({ command }) => command === 17))
  return report
}
async function test() {
  let r = await inspect()
  assert.equal(requests.length, 0)
  for (const key of ['safety', 'connection', 'current', 'bank', 'map', 'preview'])
    assert.equal(r[key].status, 'skip')
  assert.deepEqual(r.layout.split, [20])
  assert.equal(r.instrument.linked, true)
  Object.assign(usb, { indexReady: true, catalog: [entry] })
  r = await inspect()
  assert.equal(r.preview.required, 104)
  assert.equal(r.preview.available, 104)
  assert.equal(r.preview.status, 'pass')
  entry.masks[1] = 126
  entry.masks[21] = 0
  entry.masks[2] = 0 // This hidden rim isn't part of the layout.
  r = await inspect()
  assert.equal(r.preview.status, 'warn')
  assert.equal(r.preview.available, 94)
  assert.deepEqual(r.preview.zones.find((z) => z.zone === 1).missing, [16, 127])
  usb.folderError = 'Private'
  vi.state = 'ready'
  vi.name = 'Private'
  r = await inspect()
  assert.equal(r.preview.status, 'warn')
  assert(!r.preview.zones)
  assert.equal(r.instrument.status, 'pass')
  assert.equal(r.playback.status, 'warn')
  vi.state = 'stopped'
  usb.folderError = ''
  entry.masks.fill(255)
  run('hw=db; S.live=link.opened=link.verified=true; liveKit=0; link.revision=2')
  const before = JSON.stringify(db)
  r = await inspect()
  assert.deepEqual(
    requests.map((p) => p.addr),
    [0, k.c, k.m, bank, k.c, k.m, bank, 0],
  )
  for (const key of ['connection', 'safety', 'bank', 'current', 'map']) assert.equal(r[key].status, 'pass')
  assert.equal(r.connection.channel, 10)
  assert.equal(r.connection.deviceId, 17)
  assert.equal(r.bank.bank, 4)
  assert.equal(r.current.kit, 1)
  assert.equal(r.connection.replies, 8)
  assert.equal(JSON.stringify(db), before)
  assert(!link.arm && !link.pending && !link.busy)

  db[bank] = [1]
  assert.equal((await inspect()).bank.status, 'warn')
  delete db[bank]
  moduleData[bank] = [8]
  assert.equal((await inspect()).bank.status, 'fail')
  moduleData[bank] = [3]
  moduleData[k.c][0]++
  assert.equal((await inspect()).current.status, 'fail')
  moduleData[k.c][0]--
  put(moduleData[k.m], noteAt[21], pack(4, 29))
  put(moduleData[k.m], noteAt[3], pack(4, 128))
  r = await inspect()
  assert.equal(r.map.status, 'fail')
  assert.deepEqual(r.map.off, [3])
  assert.deepEqual(r.map.ambiguous, [20, 21])
  const prior = db[k.m]
  db[k.m] = moduleData[k.m].slice()
  r = await inspect()
  assert.equal(r.map.status, 'warn')
  assert.deepEqual(r.preview.skipped, [3, 20, 21])
  db[k.m] = prior
  moduleData[k.m] = prior.slice()
  moduleData[0] = [1]
  assert.equal((await inspect()).connection.status, 'fail')
  assert.equal(requests.length, 1)
  moduleData[0] = [0]

  for (const [start, reset] of [
    ['link.arm=true', 'link.arm=false'],
    ['link.busy=true', 'link.busy=false'],
    ['link.cancel=true', 'link.cancel=false'],
    ['liveKit=3', 'liveKit=0'],
    ['queuedKit=0', 'queuedKit=undefined'],
    ['usbStudio.state.running=true', 'usbStudio.state.running=false'],
    ['learnSession={}', 'learnSession=null'],
    ['window.groove={active:true}', 'window.groove=null'],
    ['window.rehearsalPads={active:true}', 'window.rehearsalPads=null'],
    ['link.verified=false', 'link.verified=true'],
  ]) {
    run(start)
    const armed = link.arm
    assert.notEqual((await inspect()).connection.status, 'pass')
    assert.equal(requests.length, 0)
    assert.equal(link.arm, armed)
    run(reset)
  }
  after = (a) => a !== k.m
  assert.equal((await inspect()).connection.status, 'fail')
  assert.equal(requests.length, 3)
  after = (a) => {
    if (a === bank) moduleData[k.m][3]++
  }
  assert.equal((await inspect()).connection.status, 'fail')
  moduleData[k.m] = prior.slice()
  after = (a) => {
    if (a === bank) moduleData[0][0] = 4
  }
  assert.equal((await inspect()).connection.status, 'fail')
  moduleData[0][0] = 0
  after = () => run('guard++')
  assert.equal((await inspect()).connection.status, 'fail')
  assert.equal(requests.length, 1)
  after = () => {
    cancel = true
  }
  assert(!(await inspect()).connection)
  assert.equal(requests.length, 1)
  assert.deepEqual(await inspect(), {})
  cancel = false
  after = undefined
  const first = inspect()
  const second = []
  await ctx.rehearsalChecks.run((key, status) => second.push([key, status]))
  assert.deepEqual(second, [['connection', 'skip']])
  assert.equal((await first).connection.status, 'pass')
  assert.equal(JSON.stringify(db), before)
  assert(!link.arm && !link.pending && !link.busy)
  console.log(
    'PASS | read-only rehearsal checks, double RQ1, split map, WAV index, stale session, cancel and privacy',
  )
}
test().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
