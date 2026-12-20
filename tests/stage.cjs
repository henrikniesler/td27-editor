'use strict'
// Exercise real zone and preset checks and stage navigation without hardware.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const messages = [],
  stored = new Map()
let now = 100
const panel = {
  dataset: {},
  showModal() {
    this.open = true
  },
  close() {
    this.open = false
  },
  focus() {},
  querySelector() {
    return { scrollTop: 0 }
  },
  querySelectorAll() {
    return []
  },
}
const sandbox = vm.createContext({
  document: { querySelector: () => panel, querySelectorAll: () => [], addEventListener() {} },
  localStorage: { getItem: (k) => stored.get(k), setItem: (k, v) => stored.set(k, v) },
  chrome: { webview: { postMessage: (m) => messages.push(m), addEventListener() {} } },
  performance: { now: () => now },
  queueMicrotask,
  setTimeout,
  clearTimeout,
  kitInstruments: {
    enabled: true,
    follow() {
      sandbox.follows++
    },
    cancel() {},
  },
  follows: 0,
  vi: { state: 'stopped' },
  songs: { get: (i) => ({ title: 'Song ' + i, bpm: 120 + i, notes: '<cue>' }) },
})
sandbox.window = sandbox
const run = (code) => vm.runInContext(code, sandbox)
for (const name of [
  'names',
  'params',
  'engine',
  'visual',
  'editor',
  'views',
  'routing',
  'layout',
  'capture-midi',
  'kit-previews',
  'setlist',
  'stage',
  'tools',
]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', name + '.js'), 'utf8'), sandbox, {
    filename: name + '.js',
  })
}
run("S.tab='set';render=()=>{};prep();db[sets[0]]=setData('Live',[0,0,2]);Object.assign(db,makeKit(2))")
const { inspect, pluginIssues } = run('editorTools')
const kit = run('K()'),
  data = run('db')
assert.equal(inspect(data, 0, new Set()).length, 0)
assert.equal(inspect({}, 0, new Set()).length, 1)
assert.match(inspect(data, 0, new Set(), []).join(' '), /previews/)
const duplicate = structuredClone(data)
run('put')(duplicate[kit.m], run('noteAt[21]'), run('pack(4,midiNote(db,K(),20))'))
assert.match(inspect(duplicate, 0, new Set()).join(' '), /Cymbal 5.*Ambiguous/)
const sample = structuredClone(data)
sample[kit.inst[1][21]][8] = 1
run('put')(sample[kit.inst[1][21]], 0, run('pack(4,17)'))
sample[kit.common[21]][7] = 0
assert.doesNotMatch(inspect(sample, 0, new Set()).join(' '), /U018/)
sample[kit.common[21]][7] = 1
assert.match(inspect(sample, 0, new Set()).join(' '), /U018/)
assert.doesNotMatch(inspect(sample, 0, new Set([18])).join(' '), /U018/)
assert.equal(pluginIssues({ state: 'unlinked' }, false), '')
assert(pluginIssues({ state: 'unlinked' }, true))
for (const state of ['missing', 'online', 'unknown', 'untrusted', 'invalid'])
  assert(pluginIssues({ state }, false))
assert.equal(pluginIssues({ state: 'ready' }, true), '')
const stage = sandbox.stage
const click = (key, songIndex) =>
  panel.onclick({ target: { closest: () => ({ dataset: { stage: key, songIndex } }) } })
function key(key, repeat = false) {
  let blocked = false
  panel.onkeydown({ key, repeat, stopPropagation() {}, preventDefault: () => (blocked = true) })
  return blocked
}
const flush = () => new Promise((r) => setImmediate(r))
async function test() {
  stage.open()
  assert.equal(sandbox.follows, 0)
  click('learn')
  stage.midi([185, 4, 127])
  stage.midi([185, 64, 127])
  assert.equal(stored.get('studio.stageSwitch'), '[185,64]')
  now += 300
  stage.midi([185, 64, 127])
  assert.equal(sandbox.setPlayer.index, -1)
  stage.midi([185, 64, 0])
  stage.midi([184, 64, 127])
  assert.equal(sandbox.setPlayer.index, -1)
  stage.midi([185, 64, 127])
  await flush()
  assert.equal(sandbox.setPlayer.index, 0)
  assert.equal(sandbox.follows, 1)
  assert.match(panel.innerHTML, /Song 0/)
  assert.match(panel.innerHTML, /&lt;cue&gt;/)
  // Browsing, including release and re-press of the learned CC, must never
  // change the kit. A key held through Esc cannot exit the stage by accident.
  key('j')
  assert.match(panel.innerHTML, /data-song-index="0" aria-current="step"/)
  assert.match(panel.innerHTML, /Song 2/)
  for (const k of [' ', 'ArrowRight', 'PageDown', 'ArrowDown', 'End']) assert(key(k))
  stage.midi([185, 64, 0])
  now += 300
  assert(stage.midi([185, 64, 127]))
  await flush()
  assert.equal(sandbox.setPlayer.index, 0)
  key('Escape')
  key('Escape', true)
  assert(stage.active)
  assert.doesNotMatch(panel.innerHTML, /stagePicker/)
  now += 300
  stage.midi([185, 64, 127])
  assert.equal(sandbox.setPlayer.index, 0)
  click('jump')
  click('pick', '0')
  assert.equal(sandbox.follows, 1)
  run('S.live=true;liveKit=0;link.arm=true')
  click('jump')
  click('pick', '1')
  await flush()
  run('S.live=false;liveKit=-1;link.arm=false')
  assert.equal(sandbox.setPlayer.index, 1)
  assert.equal(sandbox.follows, 1)
  click('learn')
  stage.midi([153, 90, 90])
  now += 25
  stage.midi([153, 90, 90])
  assert.equal(sandbox.setPlayer.index, 1)
  now += 300
  stage.midi([153, 90, 90])
  await flush()
  assert.equal(sandbox.setPlayer.index, 2)
  assert.equal(sandbox.follows, 2)
  click('next')
  await flush()
  assert.equal(sandbox.setPlayer.index, 2)
  click('jump')
  run("db[sets[0]]=setData('Live',[0,2,0])")
  click('pick', '0')
  assert.match(panel.innerHTML, /Set list changed/)
  run("db[sets[0]]=setData('Live',[0,0,2])")
  assert.equal(sandbox.setPlayer.index, 2)
  key('J')
  click('pick', '0')
  await flush()
  assert.equal(sandbox.setPlayer.index, 0)
  assert.equal(sandbox.follows, 3)
  click('jump')
  click('back')
  assert.equal(sandbox.setPlayer.index, 0)
  key('ArrowRight')
  await flush()
  assert.equal(sandbox.setPlayer.index, 1)
  assert.equal(sandbox.follows, 3)
  console.log('PASS | stage jump, duplicate slots, locked pedal and keys while browsing, stale list guard')
  stage.close()
  assert.equal(stage.midi([153, 90, 90]), false)
  assert.deepEqual(
    messages.filter((m) => m.cmd === 'stageFullscreen').map((m) => m.value),
    [true, false],
  )
  assert(!messages.some((m) => m.cmd === 'send'))
  console.log(
    'PASS | stage switch, pedal release, repeated kits, first preset, no writes, split checks and WAV layers',
  )
}
test().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
