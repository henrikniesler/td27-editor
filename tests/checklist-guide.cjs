'use strict'
// A hands-free rehearsal on the stock map with a deterministic clock.
// No speech engine, MIDI ports, audio output, or physical module required.
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm')
const timers = new Map(),
  storage = new Map(),
  nodes = new Map(),
  cues = [],
  listeners = {}
let now = 0,
  focused = true
function tick(ms) {
  const end = now + ms
  for (;;) {
    const first = [...timers].sort((a, b) => a[1] - b[1])[0]
    if (!first || first[1] > end) break
    now = first[1]
    timers.delete(first[0])
    first[0]()
  }
  now = end
}
function element(id) {
  if (id.startsWith('dialog[')) return null
  if (!nodes.has(id))
    nodes.set(id, {
      dataset: {},
      classList: { toggle() {} },
      querySelector: element,
      querySelectorAll: () => [],
      showModal() {
        this.open = true
      },
      close() {
        this.open = false
      },
      remove() {},
      setAttribute() {},
    })
  return nodes.get(id)
}
const ctx = vm.createContext({
  structuredClone,
  performance: { now: () => now },
  setTimeout(fn, ms) {
    timers.set(fn, now + ms)
    return fn
  },
  clearTimeout(fn) {
    timers.delete(fn)
  },
  document: {
    querySelector: element,
    createElement: element,
    body: { appendChild() {} },
    addEventListener() {},
    hasFocus: () => focused,
  },
  localStorage: { getItem: (k) => storage.get(k), setItem: (k, v) => storage.set(k, v) },
  addEventListener(key, fn) {
    listeners[key] = fn
  },
  chrome: {
    webview: {
      addEventListener() {},
      postMessage(m) {
        assert(['learnSpeak', 'learnSilence'].includes(m.cmd))
        if (m.cmd === 'learnSpeak') cues.push(m)
      },
    },
  },
})
ctx.window = ctx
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
  'rehearsal-steps',
  'rehearsal-log',
  'rehearsal-pads',
  'checklist-gestures',
  'checklist-guide',
]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', name + '.js'), 'utf8'), ctx, {
    filename: name + '.js',
  })
}
const run = (s) => vm.runInContext(s, ctx)
const guide = ctx.checklistGuide,
  log = ctx.rehearsalLog,
  panel = element('#rehearsalGuide')
const press = (k) => panel.onclick({ target: { closest: () => ({ dataset: { rg: k } }) } })
const step = () => panel.dataset.step
const last = () => cues.at(-1)
const hit = (n, v = 92) => guide.midi(n, 9, v)
function triple(n) {
  tick(1100)
  for (let i = 0; i < 3; i++) {
    hit(n)
    tick(300)
  }
  tick(300)
}
function jump(value) {
  panel.onchange({ target: { id: 'rgJump', value } })
}
run(
  "S.live=link.verified=link.opened=true;S.kit=liveKit=0;db=hw=makeKit(0);link.send=link.request=link.write=()=>{throw Error('MIDI I/O forbidden')}",
)
function open() {
  const pages = ctx.rehearsalSteps()
  for (const z of run('learnOrder(layout)'))
    pages[1].steps.push({ id: 'pad-' + z, z, title: 'Pad ' + z, text: 'Zone ' + z })
  guide.open(pages, () => {})
}
log.begin()
open()
assert.equal(step(), '1.1')
assert.match(last().text, /Prepare the laptop/)
for (const lang of ['en', 'de']) {
  panel.onchange({ target: { id: 'rgLang', value: lang } })
  for (const p of ctx.rehearsalSteps((en, de) => (lang === 'en' ? en : de))) {
    for (const x of p.steps) {
      jump(x.id)
      assert.equal(last().lang, lang)
      assert(last().text.includes(x.title.replaceAll('→', ', ')), x.id + ' ' + last().text)
      assert(last().text.length <= 1200 && last().text.length > x.text.length)
    }
  }
}
press('start')
triple(38)
assert.equal(step(), '1.2')
assert.match(last().text, /Bestätigt/)
assert.equal(log.data.tasks['1.1'].pad, 1)
triple(42)
assert.equal(step(), '1.2')
triple(36)
assert.equal(log.data.tasks['1.2'].status, 'skip')
triple(48)
assert.equal(log.data.tasks['1.3'].status, 'fail')
press('pause')
triple(38)
assert.equal(step(), '1.4')
press('pause')
tick(1000)
hit(38)
tick(300)
hit(38)
tick(300)
hit(38)
focused = false
listeners.blur()
tick(1000)
assert.equal(step(), '1.4')
focused = true
listeners.focus()
press('close')
triple(38)
assert.equal(guide.active, false)
open()
assert.equal(step(), '1.4')
jump('2.5')
triple(38)
const stale = last()
assert.equal(stale.completion, true)
press('pause')
ctx.packetIncoming({ type: 'learnVoice', id: stale.id, status: 'done' })
assert.equal(ctx.rehearsalPads.active, false)
press('pause')
jump('2.5')
triple(38)
const id = last().id
ctx.packetIncoming({ type: 'learnVoice', id, status: 'ok' })
assert.equal(ctx.rehearsalPads.active, false)
ctx.packetIncoming({ type: 'learnVoice', id, status: 'done' })
assert.equal(ctx.rehearsalPads.active, true)
for (const z of run('learnOrder(layout)')) {
  const n = run('midiNote(hw,K(),' + z + ')')
  for (const v of [32, 68, 109]) {
    tick(500)
    hit(n, v)
    ctx.rehearsalPads.midi(n, 9, v)
  }
  tick(200)
  assert.equal(log.data.pads[z].status, 'pass')
}
assert.equal(step(), '3.1')
assert.equal(ctx.rehearsalPads.active, false)
assert.match(last().text, /Dynamik/)
assert.equal(log.data.tasks['3.1'], undefined)
jump('2.5')
triple(38)
assert.equal(step(), '3.1')
assert.equal(ctx.rehearsalPads.active, false)
jump('7.5')
triple(36)
assert.equal(step(), 'done')
assert.equal(log.data.tasks['7.5'].status, 'skip')
assert.match(last().text, /Protokoll/)
press('close')
assert.equal(run('link.arm'), false)
log.end()
console.log(
  'PASS | full bilingual guide, spoken results, resume, focus, stale callbacks, real pad-test handoff and completion',
)
