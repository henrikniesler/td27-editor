'use strict'
// A local report must distinguish operator annotations, fresh hardware evidence
// and earlier results. Simulate a restart with the same WebView storage.
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm')
let value,
  full = false
function load() {
  const ctx = vm.createContext({
    document: { addEventListener() {} },
    addEventListener() {},
    setTimeout,
    clearTimeout,
    localStorage: {
      getItem: (k) => (k === 'studio.rehearsal.v1' ? value : null),
      setItem(k, v) {
        if (full) throw Error('Storage quota')
        if (k === 'studio.rehearsal.v1') value = v
      },
    },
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
    'learn',
    'rehearsal-steps',
    'rehearsal-log',
  ])
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../ui', name + '.js'), 'utf8'), ctx, {
      filename: name + '.js',
    })
  run("prep(); layout.rows[0].name='PrivatePad';put(db[K().c],0,encodeName('SecretKit',12))")
  const l = ctx.rehearsalLog
  const report = (include) =>
    l.report(
      run("rehearsalSteps().map((p,i)=>i!==1?p:{...p,steps:[...p.steps,{id:'pad-3',title:'PrivatePad'}]})"),
      include,
    )
  return { l, run, report }
}
const { l, run, report } = load()
l.native({ type: 'runtimeInfo', build: '0.34.0+build', os: '10.0', runtime: '10.0', webview: '123.0' })
l.native({ type: 'usbFault', error: 'private port' })
l.event('shouldNotRecord')
assert.equal(value, undefined)
l.begin()
assert.equal(l.active, true)
l.item('1.1', 'fail', 'private note\nGlück & <escaped>')
l.item('1.1', 'pass')
l.item('1.2', 'skip')
l.item('1.3', 'skip', undefined, 0)
l.item('1.3', 'skip', 'why')
assert.match(report(true), /1\.3 .+manual via pad-0/)
l.item('1.3', 'pass')
assert.doesNotMatch(report(true), /1\.3 .+manual via pad-0/)
l.startScan()
l.probe('connection', 'pass', 'OK', 'OK', { replies: 8 })
assert.equal(l.scanCurrent(), true)
assert.equal(l.result('1.7', false), 'pass')
l.startPads()
l.pad({ z: 3, status: 'warn', facts: { velocities: [41, 34, 120], split: false }, en: 'Test', de: 'Test' })
l.wav({ status: 'fail', facts: { kit: 1, silent: [112] }, en: 'Bad WAV', de: 'Stumm' })
assert.equal(l.result('pad-3', true), 'warn')
assert.equal(l.padsCurrent(), true)
run('guard++')
assert.equal(l.padsCurrent(), false)
assert.equal(l.scanCurrent(), false)
assert.equal(l.result('pad-3', false), 'warn')
run("layout.rows[0].name='Another'")
assert.equal(l.result('pad-3', false), 'open')
run("layout.rows[0].name='PrivatePad'")
l.native({ type: 'midi', bytes: [240, 99, 247], name: 'SecretPort' })
l.native({ type: 'usbMeter', peak: 0.9991 })
l.native({ type: 'usbMeter', peak: 0.12 })
l.native({ type: 'usbFault', error: 'ASIO private path' })
l.native({ type: 'vstMetrics', host: 'native', hits: 17, meanMs: 1.75, frames: 128, device: 'private path' })
l.native({ type: 'vstMetrics', host: 'naudio', hits: 21, meanMs: 2.1, frames: 256 })
l.native({ type: 'vstPreset', kitSlot: 'SecretName', state: 'ready', preloaded: true })
l.error('No reply at private path')
l.flush()
assert.equal(l.data.stats.nearFullScale, 1)
assert.equal(l.data.stats.usbPeak, 0.9991)
assert.equal(l.data.stats.native.hits, 17)
assert.equal(l.data.stats.naudio.hits, 21)
assert.match(report(true), /private note/)
assert.match(report(true), /PrivatePad/)
assert.match(report(true), /noReply/)
assert.match(report(true), /Bad WAV/)
assert.match(report(true), /41,34,120/)
assert.match(report(true), /0.34.0\+build/)
assert.doesNotMatch(report(false), /private|secret|240,99,247|shouldNotRecord/i)
assert.doesNotMatch(value, /private path|secret|240,99,247|shouldNotRecord/i)
l.end()
const after = value
l.count('noteOn')
l.native({ type: 'usbMeter', peak: 1 })
l.event('ignored')
l.flush()
assert.equal(value, after)
const next = load()
next.l.begin()
assert.equal(next.l.padsCurrent(), false)
assert.match(next.report(true), /measured \(history\)/)
assert.match(next.report(true), /private note/)
for (let i = 0; i < 320; i++) next.l.event('tick', { i })
assert.equal(next.l.data.events.length, 250)
assert.ok(next.l.data.discarded > 0)
assert.match(next.report(true), /Bad WAV/)
full = true
next.l.item('1.2', 'pass')
assert.equal(next.l.saved, false)
assert.match(next.report(true), /\[PASS\] 1.2/)
full = false
next.l.begin(true)
assert.equal(next.l.saved, true)
assert.doesNotMatch(next.report(true), /private note|Bad WAV/)
next.l.end()
value = '{"version":1,"events":null}'
const invalid = load()
invalid.l.begin()
assert.equal(invalid.l.data.page, 1)
invalid.l.end()
console.log(
  'PASS | reports, local resume, stale evidence, notes, privacy, host stats, storage failures and event limit',
)
