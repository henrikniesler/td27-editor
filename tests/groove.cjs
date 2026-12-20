'use strict'
// Simulated WebView, clock and MIDI I/O. No USB interface or VSTi required.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const plain = (x) => JSON.parse(JSON.stringify(x))
let clock = 0,
  timer,
  redraw,
  saved
const outputs = [],
  previews = [],
  nodes = new Map()
function element(id) {
  if (!nodes.has(id))
    nodes.set(id, {
      style: {},
      listeners: {},
      open: false,
      getContext: () => ({ clearRect() {}, fillRect() {} }),
      addEventListener(name, fn) {
        this.listeners[name] = fn
      },
      setAttribute() {},
      replaceChildren() {},
      close() {
        this.open = false
      },
      showModal() {
        this.open = true
      },
    })
  return nodes.get(id)
}
const context = vm.createContext({
  document: { addEventListener() {} },
  toast() {},
  chrome: { webview: { postMessage: (m) => outputs.push(plain(m)) } },
  $: element,
  ico: () => '',
  esc: String,
  t: (en) => en,
  pref: (key, def) => def,
  savePref(key, value) {
    context[key] = plain(value)
    return true
  },
  confirm: () => true,
  S: { live: false },
  vi: { state: 'stopped' },
  viActive() {
    return context.vi.state !== 'stopped'
  },
  flash() {},
  download(fileName, value) {
    saved = { fileName, value: plain(value) }
  },
  audition(z, v) {
    previews.push([clock, z, v])
    context.groove.hit(z, v)
  },
  performance: { now: () => clock },
  setTimeout(fn, delay) {
    timer = { fn, ms: clock + delay }
    return 1
  },
  clearTimeout() {
    timer = null
  },
  setInterval(fn) {
    redraw = fn
    return 2
  },
  clearInterval() {
    redraw = null
  },
})
context.window = context
function run(source) {
  return vm.runInContext(source, context)
}
for (const name of ['names', 'params', 'engine', 'routing', 'layout', 'groove']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', name + '.js'), 'utf8'), context, {
    filename: name + '.js',
  })
}
run('const db=makeKit(0), K=()=>kits[0]')
const model = run('grooveData'),
  groove = context.groove
const click = (key, extra = {}) =>
  element('#groove').listeners.click({
    target: { closest: () => ({ dataset: { g: key, ...extra } }) },
    stopPropagation() {},
  })
function advance(ms) {
  const end = clock + ms
  let calls = 0
  while (timer && timer.ms <= end) {
    assert.ok(++calls < 100, 'Timer should make progress')
    clock = timer.ms
    const { fn } = timer
    timer = null
    fn()
  }
  clock = end
  redraw?.()
}

// Keep the last CC state before the downbeat, the original MIDI ch, and
// the exact interval until Stop. Drop program changes and unrelated CCs.
groove.open()
click('record')
assert.equal(groove.active, true)
groove.midi([185, 4, 126])
groove.midi([185, 4, 61])
groove.midi([201, 15])
groove.midi([185, 7, 30])
advance(300)
groove.midi(new Uint8Array([153, 36, 90]))
advance(10)
groove.midi([169, 36, 95])
groove.midi([217, 80])
advance(40)
groove.midi([137, 36, 64])
advance(70)
groove.hit(1, 110)
advance(280)
click('stop')
assert.equal(groove.active, false)
element('#groove').listeners.input({ target: { id: 'gName', value: 'Intro/01' } })
click('save')
assert.equal(saved.fileName, 'Intro_01.td27groove')
const clip = saved.value
assert.equal(clip.lengthMs, 400)
assert.deepEqual(clip.events, [
  [0, -1, 185, 4, 61],
  [0, 0, 153, 36, 90],
  [10, -1, 169, 36, 95],
  [10, -1, 217, 80],
  [50, -1, 137, 36, 64],
  [120, 1, 153, 38, 110],
  [250, 1, 137, 38, 64],
])
assert.deepEqual(plain(model.read(clip)), clip)
const smf = Buffer.from(model.midiFile(clip))
assert.equal(smf.subarray(0, 4).toString(), 'MThd')
assert.equal(smf.readUInt16BE(12), 500)
assert.equal(smf.subarray(14, 18).toString(), 'MTrk')
assert.equal(smf.readUInt32BE(18), smf.length - 22)
assert.deepEqual([...smf.subarray(-5)], [129, 22, 255, 47, 0])
for (const event of [
  [-1, 0, 153, 36, 85],
  [401, 0, 153, 36, 85],
  [300, 24, 153, 36, 85],
  [300, 0, 153, 36, 128],
  [300, 0, 153, 36],
  [300, 0, 153, 36, 1.5],
  [300, 0, 185, 123, 0],
  [300, 0, 201, 3],
  [300, 0, 240, 65, 247],
  [300, 0, 217, 12, 65],
])
  assert.throws(() => model.read({ ...clip, events: [...clip.events, event] }))
assert.throws(() => model.read({ ...clip, lengthMs: 0 }))
assert.throws(() => model.read({ ...clip, events: Array(513).fill(clip.events[1]) }))
assert.throws(() => model.read({ ...clip, events: [clip.events[0]] }))

// Offline playback only passes known zones. Repeated screen auditions
// during playback cannot grow the recorded take.
click('play')
click('hide')
advance(400)
assert.deepEqual(previews, [
  [700, 0, 90],
  [820, 1, 110],
  [1100, 0, 90],
])
assert.deepEqual(outputs, [])
context.S.live = true
advance(100)
assert.equal(groove.active, false)
assert.equal(timer, null)
groove.open()
click('play')
assert.equal(groove.active, false)
const length = (value) => element('#groove').listeners.change({ target: { id: 'gLength', value } })
length('175')
click('save')
assert.equal(saved.value.lengthMs, 250)
length('400')
click('save')
assert.deepEqual(saved.value, clip)

// VST replay, poly/channel pressure, and exact cleanup on cancellation.
context.vi.state = 'ready'
click('play')
advance(15)
groove.stop()
assert.deepEqual(
  outputs.map((x) => x.bytes),
  [
    [185, 4, 61],
    [153, 36, 90],
    [169, 36, 95],
    [217, 80],
    [137, 36, 64],
  ],
)
outputs.length = 0
element('#groove').listeners.input({ target: { id: 'gSpeed', value: '50' } })
element('#groove').listeners.input({ target: { id: 'gLoop', checked: false } })
click('play')
advance(239)
assert.equal(outputs.length, 5)
advance(1)
assert.deepEqual(outputs.at(-1).bytes, [153, 38, 110])
advance(560)
assert.equal(groove.active, false)
assert.deepEqual(
  outputs.map((x) => x.bytes),
  clip.events.map((e) => e.slice(2)),
)
assert.ok(outputs.every((x) => x.cmd === 'vstGroove'))
assert.equal(run('link.outCount'), 0)

// Mute while a hit is sounding. Only that hit is released and its later
// recorded note-off and pressure are discarded. Keep CC and channel pressure.
outputs.length = 0
click('resetSpeed')
click('play')
advance(5)
click('mute', { lane: '0' })
assert.equal(element('#gShade0').hidden, false)
advance(395)
assert.deepEqual(
  outputs.map((x) => x.bytes),
  [
    [185, 4, 61],
    [153, 36, 90],
    [137, 36, 64],
    [217, 80],
    [153, 38, 110],
    [137, 38, 64],
  ],
)
outputs.length = 0
click('play')
advance(400)
assert.deepEqual(
  outputs.map((x) => x.bytes),
  [
    [185, 4, 61],
    [217, 80],
    [153, 38, 110],
    [137, 38, 64],
  ],
)
click('save')
assert.deepEqual(saved.value, clip)
assert.deepEqual(Buffer.from(model.midiFile(saved.value)), smf)
const fifo = model.voices((group) => group === 1)
assert.equal(fifo.track([153, 38, 90], 0), false)
assert.equal(fifo.track([153, 38, 120], 1), true)
assert.equal(fifo.track([153, 38, 0]), false)
assert.equal(fifo.track([169, 38, 40]), true)
assert.equal(fifo.track([137, 38, 10]), true)
assert.equal(fifo.track([137, 38, 10]), false)

// Solo is exclusive with mute on its lane. Other solo buttons can be added.
context.vi.state = 'stopped'
context.S.live = false
const meter = [],
  opened = []
context.sensitivity = {
  active: true,
  hit: (...pair) => meter.push(pair),
  open: (zone) => opened.push(zone),
}
previews.length = 0
click('solo', { lane: '0' })
click('play')
advance(400)
assert.deepEqual(
  previews.map((p) => p[1]),
  [0],
)
click('solo', { lane: '1' })
click('play')
advance(400)
assert.deepEqual(
  previews.map((p) => p[1]),
  [0, 0, 1],
)
click('resetMix')
assert.equal(element('#gResetMix').disabled, true)
assert.deepEqual(meter, [])

// One split input serves both groups. The mix resets with a new take.
click('record')
groove.hit(20, 100)
advance(10)
groove.hit(21, 33)
advance(300)
click('stop')
click('solo', { lane: '4' })
previews.length = 0
click('play')
advance(310)
assert.deepEqual(
  previews.map((p) => p[1]),
  [21],
)
assert.deepEqual(meter, [])
click('analysis')
click('inspect')
assert.match(element('#gRows').innerHTML, /100 → 33 · 10 ms/)
const threshold = (id, value) =>
  element('#groove').listeners.change({
    target: { id, value: String(value), min: '1', max: id === 'gCrossMs' ? '60' : '100' },
  })
threshold('gPercent', 32)
assert.doesNotMatch(element('#gRows').innerHTML, /100 → 33/)
click('defaults')
assert.match(element('#gRows').innerHTML, /100 → 33/)
click('recorder')

// Unknown and ambiguous notes remain available to a VSTi, but no
// physical pad is guessed. No hits means retain the previous take.
run('db[K().m].splice(4,4,0,0,2,4)')
click('record')
groove.midi([153, 36, 91])
groove.midi([153, 127, 99])
groove.stop()
assert.equal(element('#gResetMix').disabled, true)
assert.deepEqual(meter, [])
click('record')
groove.stop()
click('save')
assert.deepEqual(
  saved.value.events.map((x) => x[1]),
  [-2, -1],
)
click('analysis')
click('inspect')
assert.match(element('#gRows').innerHTML, /Ambiguous/)
assert.match(element('#gRows').innerHTML, /Unknown/)
assert.doesNotMatch(element('#gRows').innerHTML, /data-sens-zone/)
context.S.z = 20
click('sensitivity')
context.sensitivity.active = false
groove.midi([153, 29, 90])
assert.deepEqual(meter, [])
context.sensitivity.active = true
run('const savedMidi=db[K().m]; delete db[K().m]')
groove.midi([153, 36, 80]) // default preview notes must not select physical pads
assert.deepEqual(meter, [])
run('db[K().m]=savedMidi')
groove.midi([153, 29, 96])
assert.deepEqual(meter, [[20, 96]])
click('listen')
groove.hit(0, 90)
groove.midi([153, 29, 100])
advance(10)
groove.midi([153, 30, 30])
advance(20)
groove.midi([153, 30, 127])
advance(10)
assert.equal(element('#gSummary').textContent, '3 hits')
assert.match(element('#gRows').innerHTML, /2× Mono/)
assert.match(element('#gRows').innerHTML, /Tom 5/)
assert.match(element('#gRows').innerHTML, /Cymbal 5/)
assert.match(element('#gRows').innerHTML, /data-sens-zone="21"/)
click('sensitivity', { sensZone: '21' })
assert.deepEqual(opened, [20, 21])
assert.deepEqual(meter.slice(1), [
  [20, 100],
  [21, 30],
  [21, 127],
])
assert.match(element('#gRows').innerHTML, /100 → 30 · 10 ms/)
assert.match(element('#gRows').innerHTML, /30 → 127 · 20 ms/)
threshold('gCrossMs', 9)
threshold('gDoubleMs', 19)
assert.doesNotMatch(element('#gRows').innerHTML, /100 → 30|30 → 127/)
assert.deepEqual(context.grooveThresholds, { crossMs: 9, doubleMs: 19, percent: 40 })
threshold('gCrossMs', 999)
assert.equal(context.grooveThresholds.crossMs, 60)
element('#groove').listeners.cancel()
assert.equal(groove.active, false)
click('defaults')
assert.match(element('#gRows').innerHTML, /100 → 30 · 10 ms/)
assert.match(element('#gRows').innerHTML, /30 → 127 · 20 ms/)
assert.equal(element('#gSummary').textContent, '3 hits')
assert.deepEqual(plain(model.thresholds({ doubleMs: -1, crossMs: 0, percent: '100' })), {
  doubleMs: 25,
  crossMs: 12,
  percent: 40,
})

const stats = model.analysis()
stats.add(0, 20, 9, 29, 100)
stats.add(12, 21, 9, 30, 40)
stats.add(37, 21, 9, 30, 127)
stats.add(64, 21, 9, 30, 1)
stats.add(200, 1, 9, 38, 100)
stats.add(201, 2, 9, 40, 1)
assert.equal(stats.all.count, 6)
assert.equal(stats.all.doubles, 1)
assert.equal(stats.all.cross, 1)
assert.deepEqual(plain(stats.all.bins), [2, 0, 1, 0, 0, 0, 2, 1])
assert.equal([...stats.rows.values()][1].source, 20)
// A quiet intervening hit must not extend an older loud hit's 12 ms window.
const crowded = model.analysis()
crowded.add(0, 20, 9, 29, 100)
crowded.add(10, 0, 9, 36, 45)
crowded.add(20, 21, 9, 30, 30)
assert.equal(crowded.all.cross, 0)
const pairs = model.analysis({ doubleMs: 10, crossMs: 20, percent: 55 })
pairs.add(0, 20, 9, 29, 100)
pairs.add(20, 21, 9, 30, 55)
pairs.add(50, 0, 9, 36, 100)
pairs.add(65, 21, 9, 30, 52)
pairs.add(100, 20, 9, 29, 120)
pairs.add(103, 21, 9, 30, 50)
const row = pairs.rows.get('21-9-30')
assert.equal(row.cross, 3)
assert.equal(row.pairs.size, 2)
assert.deepEqual(plain(row.pairs.get(20)), { count: 2, lag: 3, from: 120, to: 50 })
assert.deepEqual(plain(row.pairs.get(0)), { count: 1, lag: 15, from: 100, to: 52 })
assert.equal(run('link.outCount'), 0)
console.log(
  'Groove recording, JSON/SMF, loop timing, offline/VST solo and mute, threshold replay, split pairs and sensitivity meter passed',
)
