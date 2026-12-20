'use strict'
// node tests/rehearsal-pads.cjs — real map, layout and speech logic with
// deterministic timing. No hardware ports, audio output or application writes.
const fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm'),
  assert = require('node:assert/strict')
const fields = new Map(),
  reports = [],
  messages = [],
  timers = new Map()
let now = 0,
  done = 0
function element(key) {
  if (!fields.has(key))
    fields.set(key, {
      dataset: {},
      classList: { toggle() {} },
      querySelector: element,
      querySelectorAll: () => [],
      setAttribute() {},
      showModal() {
        this.open = true
      },
      close() {
        this.open = false
      },
      remove() {},
    })
  return fields.get(key)
}
function tick(ms) {
  const end = now + ms
  for (;;) {
    const next = [...timers].find(([, due]) => due <= end)
    if (!next) break
    now = next[1]
    timers.delete(next[0])
    next[0]()
  }
  now = end
}
const c = vm.createContext({
  structuredClone,
  performance: { now: () => now },
  setTimeout(fn, ms) {
    timers.set(fn, now + ms)
    return fn
  },
  clearTimeout(fn) {
    timers.delete(fn)
  },
  addEventListener() {},
  document: { body: { appendChild() {} }, createElement: element, addEventListener() {} },
  chrome: { webview: { addEventListener() {}, postMessage: (m) => messages.push(m) } },
  localStorage: { getItem: () => null, setItem: (key) => assert.equal(key, 'studio.learnVoice') },
})
c.window = c
for (const name of [
  'names',
  'params',
  'engine',
  'editor',
  'visual',
  'views',
  'routing',
  'layout',
  'arrange',
  'presets',
  'voice',
  'learn',
  'rehearsal-pads',
]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', name + '.js'), 'utf8'), c, {
    filename: name + '.js',
  })
}
const run = (script) => vm.runInContext(script, c)
const test = c.rehearsalPads,
  click = (a) => element('[data-rp="' + a + '"]').onclick(),
  dialog = element('dialog')
const open = () =>
  test.open(
    (r) => reports.push(r),
    () => done++,
  )
const hit = (note, v = 60, ch = 9) => test.midi(note, ch, v)
const play = (n, values = [32, 68, 109]) => {
  for (const v of values) {
    tick(400)
    hit(n, v)
  }
}
assert.equal(open(), false)
assert.match(test.reason, /TD-27/)
run(`
 link.send=link.request=()=>{throw Error('MIDI I/O not allowed')}
 S.live=link.opened=link.verified=true
 liveKit=0
 Object.assign(hw,makeKit(0))
`)
assert.equal(open(), false, 'local data must not start a live test')
run('db=hw; layout.rows[0].name="Private pad"')
const snapshot = () => run('JSON.stringify({layout,hw})')
const before = snapshot()
assert.equal(open(), true)
assert.equal(test.active, true)
assert.equal(dialog.dataset.zone, '0')
assert.match(messages.at(-1).text, /Kick.*Soft/)
click('pause')
play(36)
assert.equal(element('#rpCount').textContent, '0 / 3 hits')
click('pause')
hit(36, 0)
hit(36, 128)
hit(36, 100, 16)
play(36)
assert.equal(dialog.dataset.phase, 'settling')
tick(130)
assert.equal(reports[0].status, 'pass')
assert.equal(reports[0].facts.channel, 10)
assert.deepEqual([...reports[0].facts.velocities], [32, 68, 109])
assert.equal(reports[0].facts.timesMs[1] - reports[0].facts.timesMs[0], 400)
assert.equal(dialog.dataset.zone, '1')
hit(38)
assert.equal(element('#rpCount').textContent, '0 / 3 hits')
tick(400)
hit(38, 95)
tick(10)
hit(38, 20)
tick(5)
hit(48, 17)
tick(80)
hit(38)
tick(400)
hit(39)
tick(400)
hit(38, 127)
tick(400)
hit(38, 127)
tick(10)
hit(38, 15)
tick(130)
assert.equal(reports[1].status, 'warn')
for (const key of ['double', 'cross', 'fast', 'articulation', 'peak', 'dynamics'])
  assert.ok(reports[1].facts.issues.includes(key), key)
assert.equal(reports[1].facts.events.at(-1).kind, 'double')
assert.match(messages.at(-1).text, /Private pad/)
play(36)
assert.equal(reports[2].status, 'skip')
click('fail')
assert.equal(reports[3].status, 'fail')
click('skip')
assert.equal(reports[4].status, 'skip')
element('#rpLang').onchange({ target: { value: 'de' } })
assert.equal(messages.at(-1).lang, 'de')
const order = run('learnOrder(layout)')
for (const z of order.slice(5)) {
  assert.equal(dialog.dataset.zone, String(z))
  play(z === 9 ? 42 : run('defaultNotes[' + z + ']'))
  tick(130)
}
assert.equal(test.active, false)
assert.equal(done, 1)
assert.equal(timers.size, 0)
assert.equal(reports.length, 13)
assert.equal(reports.find((r) => r.z === 20).facts.note, 29)
assert.equal(reports.find((r) => r.z === 21).facts.note, 30)
assert.equal(reports.find((r) => r.z === 21).facts.split, true)
assert.equal(reports.find((r) => r.z === 9).facts.note, 42)
assert.ok(!JSON.stringify(reports).includes('Private pad'))
assert.equal(snapshot(), before)

run('put(hw[kits[0].m],noteAt[1],pack(4,36))')
assert.equal(open(), true)
hit(36)
assert.equal(element('#rpCount').textContent, '0 / 3 hits')
hit(36, 100, 8)
hit(48)
click('fail')
for (const key of ['ambiguous', 'unknown', 'wrong']) assert.ok(reports.at(-1).facts.issues.includes(key))
test.cancel()
test.cancel()
assert.equal(done, 2)
run('Object.assign(hw,makeKit(0))')
open()
play(38)
assert.equal(reports.at(-1).z, 0)
assert.equal(reports.at(-1).status, 'skip')
const count = reports.length
play(38)
run('guard++')
tick(130)
assert.equal(test.active, false)
assert.equal(reports.length, count)
assert.equal(done, 3)
open()
run('hw[kits[0].m][3]++')
hit(36)
assert.equal(test.active, false)
assert.equal(done, 4)
assert.equal(timers.size, 0)
assert.ok(messages.every((m) => ['learnSpeak', 'learnSilence'].includes(m.cmd)))
console.log(
  'Guided rehearsal pads: 13 targets, voice, split, pauses, skips, timing, dynamics, ambiguity and stale sessions OK',
)
