'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm')
const data = new Map()
const context = vm.createContext({
  console,
  document: { addEventListener() {} },
  localStorage: { getItem: (k) => data.get(k), setItem: (k, v) => data.set(k, v) },
})
context.window = context
for (let f of ['names', 'params', 'engine', 'editor', 'visual', 'views', 'layout']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', f + '.js'), 'utf8'), context, {
    filename: f + '.js',
  })
}
const run = (s) => vm.runInContext(s, context)
for (let nt = 0; nt <= 6; nt++)
  for (let nc = 0; nc <= 6; nc++) {
    run('layout=defaultLayout(' + nt + ',' + nc + ')')
    assert.ok(run('validLayout(layout)'))
    assert.equal(run('layoutChannels().length'), 3 + nt + nc)
    assert.equal(run("stagePads().split('data-do=').length-1"), 2 + nt + nc)
  }
run('layout=defaultLayout();prep()')
assert.equal(run('selectedBase(20)'), 20)
assert.equal(run('selectedBase(21)'), 21)
assert.equal(run('nameZ(20)'), 'Tom 5')
assert.equal(run('nameZ(21)'), 'Cymbal 5')
assert.equal(run('splitZone(21)'), true)
assert.equal(run('splitZone(4)'), false)
assert.equal(run('matchHit(db,K(),midiNote(db,K(),20),9)'), 20)
assert.equal(run('matchHit(db,K(),midiNote(db,K(),21),9)'), 21)
assert.equal(run('phys(20)'), run('phys(21)'))
assert.notEqual(run('Ka(0,20)'), run('Ka(0,21)'))
assert.equal(run('layoutChannels().length'), 13)
assert.equal(run("mixView().split('class=\"strip ').length-1"), 14)
run("S.lang='de'")
assert.equal(run('nameZ(21)'), 'Becken 5')
assert.equal(run('layerGain([0,0,0,0,0,0,0,1,4,0,0,6,0],90,1)'), 0)
assert.equal(run('layerGain([0,0,0,0,0,0,0,1,4,0,0,6,0],100,1)'), 1)
console.log('PASS | 49 kit layouts | split routing, mixer, layer switching')
