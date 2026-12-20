'use strict'
// node tests/module-display.cjs — real kit and MIDI decoders, no MIDI I/O
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const saved = new Map()
function load() {
  const fields = new Map()
  function element(selector) {
    if (!fields.has(selector))
      fields.set(selector, {
        style: {},
        classList: { toggle() {} },
        offsetWidth: 340,
        offsetHeight: 215,
        setAttribute(k, v) {
          this[k] = v
        },
        querySelector: element,
        setPointerCapture() {},
      })
    return fields.get(selector)
  }
  const launcher = element('launch')
  const c = vm.createContext({
    document: {
      createElement: element,
      querySelectorAll: () => [launcher],
      body: { appendChild() {} },
      addEventListener() {},
    },
    localStorage: {
      getItem: (key) => saved.get(key),
      setItem(key, value) {
        assert.equal(key, 'studio.moduleDisplay')
        saved.set(key, value)
      },
    },
    innerWidth: 960,
    innerHeight: 620,
    addEventListener() {},
  })
  c.window = c
  for (const name of [
    'names',
    'params',
    'engine',
    'editor',
    'visual',
    'routing',
    'layout',
    'module-display',
  ]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', name + '.js'), 'utf8'), c, {
      filename: name + '.js',
    })
  }
  const run = (script) => vm.runInContext(script, c)
  run('link.send = link.request = () => { throw Error("Unexpected MIDI I/O") }')
  const field = (name) => element('[data-md="' + name + '"]')
  return {
    run,
    field,
    text: (name) => field(name).textContent,
    display: c.moduleDisplay,
    panel: element('aside'),
    launcher,
  }
}
const { display, run, field, text, panel, launcher } = load()
display.refresh()
assert.equal(display.active, false)
display.toggle()
assert.equal(launcher['aria-pressed'], 'true')
assert.equal(text('name'), 'Offline')
run(`
  S.kit=2
  S.z=4
  Object.assign(hw,makeKit(0),makeKit(1))
  liveKit=0
  S.live=link.verified=link.opened=true
  const b=hw[kits[0].c]
  put(b,0,encodeName('<TD&27>',12).concat(encodeName('Studio',16)))
  put(b,28,pack(4,-601))
  b[42]=b[45]=1
  put(b,46,pack(4,129))
`)
display.refresh()
assert.equal(text('number'), '001')
assert.equal(text('name'), '<TD&27>')
assert.equal(text('subtitle'), 'Studio')
assert.match(text('tempo'), /129 BPM/)
assert.match(text('volume'), /−∞ dB/)
assert.equal(text('brush'), 'Brush')
display.midi(29, 9, 47)
assert.equal(text('pad'), 'Tom 5')
assert.equal(text('zone'), 'Aux 2 · Head')
display.midi(30, 9, 127)
assert.equal(text('pad'), 'Cymbal 5')
assert.equal(text('zone'), 'Aux 2 · Rim')
assert.equal(text('note'), 'Note 30 · CH 10')
assert.equal(text('velocity'), 'Velocity 127')
assert.equal(field('fill').style.width, '100%')
for (const args of [
  [29, 9, 0],
  [29, 16, 30],
  [128, 9, 40],
  [29, 9, 128],
])
  display.midi(...args)
assert.equal(text('pad'), 'Cymbal 5')
run("S.lang='de'; b[45]=0; put(b,28,pack(4,-13))")
display.refresh()
assert.equal(text('pad'), 'Becken 5')
assert.equal(text('velocity'), 'Anschlag 127')
assert.match(text('tempo'), /Global/)
assert.match(text('volume'), /-1\.3 dB/)
assert.equal(text('brush'), 'Besen')
// A later edit to the mapping must not relabel an earlier strike.
run('put(hw[kits[0].m],noteAt[21],pack(4,99))')
display.refresh()
assert.equal(text('pad'), 'Becken 5')
run('put(hw[kits[0].m],noteAt[1],pack(4,36))')
display.midi(36, 9, 55)
assert.equal(text('pad'), 'Pad mehrdeutig')
assert.equal(text('zone'), '')
display.midi(36, 8, 66)
assert.equal(text('pad'), 'Pad unbekannt')
assert.equal(text('note'), 'Note 36 · CH 9')
assert.equal(run('S.kit === 2 && S.z === 4 && !link.arm'), true)
run('liveKit=1')
display.midi(29, 9, 92)
assert.equal(text('number'), '002')
assert.equal(text('pad'), 'Tom 5')
run('liveKit=0')
display.refresh()
assert.equal(text('number'), '001')
assert.equal(text('note'), 'Note —')
run('liveKit=1; hw[kits[1].c].pop(); delete hw[kits[1].m]')
display.refresh()
assert.equal(text('name'), 'Warte auf Kit')
display.midi(36, 9, 70)
assert.equal(text('pad'), 'Pad unbekannt')
run('guard++')
display.refresh()
assert.equal(text('note'), 'Note —')
run('link.verified=false')
display.refresh()
display.midi(36, 9, 123)
assert.equal(text('name'), 'Offline')
assert.equal(text('note'), 'Note —')
assert.equal(field('fill').style.width, '0%')

const handle = field('handle')
handle.onpointerdown({ button: 0, pointerId: 1, clientX: 20, clientY: 370 })
handle.onpointermove({ pointerId: 1, clientX: 1500, clientY: -100 })
handle.onlostpointercapture()
assert.equal(panel.style.left, '620px')
assert.equal(panel.style.top, '0px')
field('size').onclick()
field('pin').onclick()
const reopened = load()
reopened.display.refresh()
assert.equal(reopened.display.active, true)
assert.equal(reopened.field('size')['aria-pressed'], 'true')
assert.equal(reopened.panel.style.left, '620px')
reopened.panel.onkeydown({ key: 'Escape', stopPropagation() {} })
assert.equal(reopened.panel.hidden, true)
assert.equal(load().display.active, false)
console.log('TD-27 live display: device data, splits, MIDI ambiguity, offline state, movement and pinning OK')
