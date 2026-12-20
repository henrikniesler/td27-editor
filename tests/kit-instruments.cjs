'use strict'
// Real kit selection and shared-file RPCs, simulated VST3 and TD-27.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const entry = (name, revision = 'old') => ({
  kind: 'slot',
  name,
  revision,
  updated: Date.now(),
  instrument: { name: 'Drums' },
})
const slots = new Map(['001', '002', '100'].map((name) => [name, entry(name)]))
const calls = [],
  listeners = [],
  timers = new Map(),
  prefs = {}
let held,
  hold = false,
  accept = true,
  stale = false,
  serial = 0

function host(m) {
  calls.push(m)
  assert.equal(m.cmd, 'studioFiles')
  const respond = (result, error) =>
    queueMicrotask(() =>
      listeners.forEach((f) => f({ data: { type: 'studioReply', request: m.request, result, error } })),
    )
  const previous = slots.get(m.name)
  if (m.op === 'slots')
    return respond({
      folder: 'Sync',
      entries: m.name ? [previous].filter(Boolean) : [...slots.values()],
      skipped: 0,
    })
  if (m.op === 'cancelSlot') {
    held?.()
    held = null
    return respond(true)
  }
  if (stale || (previous?.revision || '') !== m.revision) return respond(null, 'Stale')
  if (m.op === 'saveSlot') {
    slots.set(m.name, entry(m.name, 'new'))
    return respond(slots.get(m.name))
  }
  assert(previous)
  if (m.op === 'removeSlot') return respond(slots.delete(m.name))
  assert.equal(m.op, 'recallSlot')
  assert.deepEqual(Object.keys(m).sort(), [
    'cmd',
    'lang',
    'latency',
    'name',
    'op',
    'request',
    'revision',
    'volume',
  ])
  if (hold) {
    held = () => respond(null, 'Superseded')
    return
  }
  respond(true)
}
const context = vm.createContext({
  console,
  structuredClone,
  queueMicrotask,
  localStorage: { getItem: (k) => prefs[k] ?? null, setItem: (k, v) => (prefs[k] = v) },
  chrome: { webview: { postMessage: host, addEventListener: (_, cb) => listeners.push(cb) } },
  document: { querySelector: () => null, querySelectorAll: () => [], addEventListener() {} },
  confirm: () => accept,
  setTimeout(fn, ms) {
    if (context.vi.state === 'ready') assert(ms <= 20, 'avoidable delay for running instrument')
    timers.set(++serial, fn)
    return serial
  },
  clearTimeout(id) {
    timers.delete(id)
  },
  paintInstrument() {},
  addEventListener() {},
  vi: { state: 'ready', name: 'Drums', volume: 14, latency: 20 },
  usbStudio: { state: {} },
})
context.window = context
const run = (s) => vm.runInContext(s, context)
for (const name of [
  'names',
  'params',
  'engine',
  'visual',
  'editor',
  'routing',
  'layout',
  'studio',
  'kit-instruments',
]) {
  const filename = name + '.js'
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', filename), 'utf8'), context, { filename })
}
run(`render=renderStatus=toast=()=>{}
  layout=positionedLayout(defaultLayout(5,5))
  prep()`)
const { S, link, vi, kitInstruments: api } = run('({S,link,vi,kitInstruments})')
const select = (i) => run('loadKit(' + i + ',true)')
const recalls = () => calls.filter((m) => m.op === 'recallSlot').map((m) => m.name)
async function flush() {
  for (const [id, fn] of timers) {
    timers.delete(id)
    fn()
  }
  await new Promise((resolve) => setImmediate(resolve))
}
async function test() {
  const pads = run('JSON.stringify(layout)')
  await api.refresh()
  assert(api.ready && api.enabled)
  assert.equal(api.get(99).name, '100')
  assert.deepEqual(recalls(), [])
  link.send = () => assert.fail('Unexpected MIDI write')
  await select(1)
  await select(2)
  await select(99)
  await flush()
  assert.deepEqual(recalls(), ['100'])
  assert.equal(calls.filter((m) => m.op === 'slots').at(-1).name, '100')
  assert.equal(api.get(1).name, '002', 'refreshing one slot keeps the other indicators')
  await select(99)
  await select(2)
  await flush()
  assert.deepEqual(recalls(), ['100'])
  await api.save()
  assert.equal(api.get(2).name, '003')
  accept = false
  await api.remove()
  await api.save()
  assert.equal(calls.filter((m) => m.op === 'saveSlot').length, 1)
  assert.equal(calls.filter((m) => m.op === 'removeSlot').length, 0)
  accept = true
  await api.remove()
  assert(!api.get(2))
  assert.equal(slots.size, 3)
  api.setEnabled(false)
  await select(1)
  await flush()
  assert.equal(prefs['studio.followKitVst'], 'false')
  assert.deepEqual(recalls(), ['100'])
  await api.recall()
  await flush()
  assert.deepEqual(recalls(), ['100', '002'])
  api.setEnabled(true)
  assert.equal(run('JSON.stringify(layout)'), pads)
  console.log('PASS | per-slot save and unlink, manual recall, opt-out, debounce, no MIDI or layout edits')

  calls.length = 0
  vi.state = 'loading'
  await select(0)
  await flush()
  await select(99)
  await flush()
  assert.deepEqual(recalls(), [])
  vi.state = 'ready'
  api.hostChanged()
  await flush()
  assert.deepEqual(recalls(), ['100'])
  hold = true
  await select(1)
  await flush()
  assert(held)
  hold = false
  await select(0)
  await flush()
  assert(!held && !api.error)
  assert.deepEqual(recalls(), ['100', '002', '001'])
  await select(1)
  api.setEnabled(false)
  await flush()
  assert.equal(recalls().length, 3)
  api.setEnabled(true)
  context.usbStudio.state.online = true
  await select(0)
  await flush()
  context.usbStudio.state.online = false
  context.usbStudio.state.running = true
  await select(1)
  await flush()
  context.usbStudio.state.running = false
  assert.equal(recalls().length, 3)
  assert(!api.busy)
  slots.set('001', entry('001', 'synced'))
  await select(0)
  await flush()
  assert.equal(calls.at(-1).revision, 'synced')
  stale = true
  await api.remove()
  assert.equal(api.error, 'Stale')
  assert(api.get(0))
  stale = false
  console.log(
    'PASS | queued host state, superseded switch, USB monitor and capture isolation, sync and stale removal',
  )

  calls.length = 0
  S.live = true
  run('liveKit=0')
  link.fetch = async () => run('makeKit(1)')
  await select(1)
  await flush()
  assert.deepEqual(recalls(), ['002'])
  run('followKit(99)')
  await flush()
  await flush()
  assert.equal(S.kit, 99)
  assert.deepEqual(recalls(), ['002', '100'])
  link.fetch = async () => {
    throw Error('Expected read failure')
  }
  run('err=()=>{}')
  await select(1)
  await flush()
  assert.deepEqual(recalls(), ['002', '100'])
  assert.equal(run('JSON.stringify(layout)'), pads)
  console.log('PASS | read-only kit selection and incoming Program Change, failed read keeps current preset')
}
test().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
