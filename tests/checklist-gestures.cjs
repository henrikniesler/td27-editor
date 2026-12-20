'use strict'
// A manually advanced clock also lets us deliver stale callbacks on purpose.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const timers = new Map(),
  progress = [],
  commands = [],
  sent = []
let now = 0
const calibration = { open: false }
const ctx = vm.createContext({
  performance: { now: () => now },
  setTimeout(fn, ms) {
    timers.set(fn, now + ms)
    return fn
  },
  clearTimeout(fn) {
    timers.delete(fn)
  },
  document: {
    querySelector: (q) => (q === '#calibration' ? calibration : null),
    addEventListener() {},
  },
  structuredClone,
  chrome: { webview: { addEventListener() {}, postMessage: (m) => sent.push(m) } },
  usbStudio: { state: {} },
  rehearsalPads: {},
  groove: {},
  stage: {},
  sensitivity: {},
  kitInstruments: {},
})
ctx.window = ctx
for (const name of ['names', 'params', 'engine', 'editor', 'routing', 'layout', 'checklist-gestures']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../ui', name + '.js'), 'utf8'), ctx, {
    filename: name + '.js',
  })
}
const run = (s) => vm.runInContext(s, ctx)
const g = ctx.checklistGestures.create(
  (key) => commands.push(key),
  (key, n) => progress.push([key, n]),
)
function tick(ms) {
  const end = now + ms
  for (;;) {
    const next = [...timers].sort((a, b) => a[1] - b[1])[0]
    if (!next || next[1] > end) break
    timers.delete(next[0])
    now = next[1]
    next[0]()
  }
  now = end
}
const hit = (n = 38, ch = 9, v = 80) => g.midi(n, ch, v)
function play(note, count = 3, delay = 300, ch = 9) {
  for (let i = 0; i < count; i++) {
    if (i) tick(delay)
    hit(note, ch)
  }
}
function silence() {
  tick(2500)
  assert.deepEqual(commands, [])
  assert.equal(timers.size, 0)
  progress.length = 0
}
function accept(note, key, gap = 300, ch = 9) {
  play(note, 3, gap, ch)
  tick(549)
  assert.deepEqual(commands, [])
  assert.deepEqual(progress.splice(0), [
    [key, 1],
    [key, 2],
    [key, 3],
  ])
  tick(1)
  assert.deepEqual(commands.splice(0), [key])
  assert.deepEqual(progress.splice(0), [[key, 0]])
  assert.equal(timers.size, 0)
}
assert.equal(g.ready(), false)
assert.equal(g.available(1), false)
play(38)
silence()
run(`
  link.request=link.send=link.write=()=>{throw Error('MIDI I/O forbidden')}
  S.live=link.verified=link.opened=true
  liveKit=S.kit=0
  hw=makeKit(0)
`)
assert.equal(g.ready(), false, 'local data is not verified')
run('db=hw')
const snapshot = () => run('JSON.stringify({layout,hw})')
const initial = snapshot()
assert.equal(g.ready(), true)
for (const z of [0, 1, 3, 9, 15, 20, 21]) assert.equal(g.available(z), true)
for (const z of [-1, 2, 4, 10, 16, 17, 19, 23, 24, '1', NaN]) assert.equal(g.available(z), false)

// Exercise the actual defaults before calling configure.
accept(38, 'pass', 160)
g.reset()
g.configure()
tick(899)
play(36, 8, 180)
silence()
accept(36, 'skip', 1000)
tick(900)
accept(46, 'repeat')
tick(900)
accept(42, 'repeat')
tick(900)
accept(48, 'fail')
silence()

for (const note of [40, 39, 44, 26, 51, 127, 128, -1]) {
  play(note)
  silence()
}
play(38, 3, 300, 8)
silence()
for (const strength of [0, -1, 128, NaN]) hit(38, 9, strength)
assert.equal(timers.size, 0)
hit()
tick(40)
hit(38, 9, 0) // Note off does not break deliberate strokes.
tick(260)
play(38, 2)
tick(550)
assert.deepEqual(commands.splice(0), ['pass'])
silence()

// Reject flams, long rolls, a fourth hit in the quiet interval and a
// mixed pattern, including a non-command pad. No trailing triple can fire.
for (const gap of [8, 42, 159, 160, 250, 549]) {
  play(38, 15, gap)
  silence()
}
play(38, 3, 1001)
silence()
play(38, 2)
tick(300)
hit(36)
play(36, 4, 300)
silence()
for (const extra of [() => hit(38), () => hit(51), () => hit(38, 8), () => hit(40)]) {
  play(38)
  tick(549)
  extra()
  silence()
}

const binding = { pass: 21, skip: -1, repeat: 9, fail: 3 }
g.configure(binding)
binding.pass = 0
play(36)
silence()
accept(30, 'pass')
silence()
g.configure({ pass: 1, skip: 1, repeat: -1, fail: 3 })
play(38)
silence()
g.configure()
run('hw[K().m][141]=4')
play(38)
silence()
accept(38, 'pass', 350, 4)
silence()
run('hw[K().m][141]=16')
for (const [offset, note, z] of [
  [4, 128, 1],
  [8, 38, 1],
  [12, 38, 1],
  [60, 46, 9],
  [52, 46, 9],
  [108, 38, 1],
]) {
  const prior = run('hw[K().m].slice()')
  run('put(hw[K().m],' + offset + ',pack(4,' + note + '))')
  assert.equal(g.available(z), false)
  play(z === 1 ? 38 : 46)
  silence()
  run('hw[K().m]').splice(0, prior.length, ...prior)
}
run('put(hw[K().m],60,pack(4,42))')
play(42)
silence()
run('put(hw[K().m],60,pack(4,44))')
run('let originalLayout=layout; layout=defaultLayout(0,0)')
assert.equal(g.available(3), false)
play(48)
silence()
run('layout=originalLayout')
assert.equal(snapshot(), initial)

// Even if the timer queue already captured the callback, a reset or a new
// count must make that callback harmless. Neither reconfiguration nor reset
// can bypass the refractory interval by interrupting a roll.
hit()
const firstTimer = [...timers.keys()][0]
tick(250)
hit()
firstTimer()
assert.equal(timers.size, 1)
tick(250)
hit()
const previous = [...timers.keys()][0]
g.reset()
g.reset()
previous()
assert.deepEqual(progress.at(-1), ['pass', 0])
for (const action of [g.reset, g.configure]) {
  tick(650)
  play(38, 2)
  action()
  tick(210)
  play(38, 6, 210)
  silence()
}
hit()
previous()
assert.equal(timers.size, 1)
g.configure({ pass: 0 })
silence()
g.configure()

// Re-verify the live session on the last timer, after all three notes.
for (const [change, restore] of [
  ['guard++', 'guard--'],
  ['link.dev++', 'link.dev--'],
  ['link.ch++', 'link.ch--'],
  ["link.capturePorts=['test']", 'link.capturePorts=undefined'],
  ['const beforeMap=hw[K().m]; hw[K().m]=beforeMap.slice()', 'hw[K().m]=beforeMap'],
  ['liveKit++', 'liveKit--'],
  ['S.kit++', 'S.kit--'],
  ['hw[K().m][116]++', 'hw[K().m][116]--'],
  ['layout.left=true', 'layout.left=false'],
  ['db=offline', 'db=hw'],
  ['S.live=false', 'S.live=true'],
  ['link.opened=false', 'link.opened=true'],
  ['link.verified=false', 'link.verified=true'],
  ['link.cancel=true', 'link.cancel=false'],
  ['link.busy=true', 'link.busy=false'],
  ['link.pending={}', 'link.pending=null'],
  ['queuedKit=1', 'queuedKit=undefined'],
  ['learnSession={}', 'learnSession=null'],
  ['usbStudio.state.running=true', 'usbStudio.state.running=false'],
  ['usbStudio.state.estimating=true', 'usbStudio.state.estimating=false'],
  ['kitInstruments.busy=true', 'kitInstruments.busy=false'],
  ...['stage', 'groove', 'sensitivity', 'rehearsalPads'].map((k) => [
    k + '.active=true',
    k + '.active=false',
  ]),
]) {
  play(38)
  run(change)
  tick(550)
  assert.deepEqual(progress.at(-1), ['pass', 0], change)
  assert.deepEqual(commands, [], change)
  play(38, 2)
  run(restore)
  tick(300)
  hit()
  silence()
}
play(38)
calibration.open = true
assert.equal(g.ready(), false)
tick(550)
calibration.open = false
silence()
run('hw[K().m][116]=0')
assert.equal(g.ready(), false)
assert.equal(g.available(1), false)
run('hw[K().m][116]=10')
assert.equal(snapshot(), initial)
assert.deepEqual(sent, [])
accept(38, 'pass')
const disposing = ctx.checklistGestures.create(
  () => assert.fail('command after parent disposed the recognizer'),
  (_, n) => {
    if (!n) disposing.reset()
  },
)
for (let i = 0; i < 3; i++) {
  disposing.midi(38, 9, 90)
  tick(250)
}
silence()
console.log(
  'PASS | default and split gestures, strict timing, rolls, disabled and ambiguous routes, stale timers and sessions, no MIDI I/O',
)
