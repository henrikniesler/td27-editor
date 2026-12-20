'use strict'
// node tests/presets.cjs — isolated in-memory storage, no browser or MIDI hardware.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const key = 'studio.layoutPresets'
const data = new Map()
let rejectWrites = false
const context = vm.createContext({
  console,
  structuredClone,
  document: { addEventListener() {} },
  localStorage: {
    getItem: (k) => data.get(k) ?? null,
    setItem(k, v) {
      if (rejectWrites) throw new Error('Storage quota reached')
      data.set(k, String(v))
    },
  },
})
context.window = context
for (const name of [
  'names',
  'params',
  'engine',
  'editor',
  'visual',
  'views',
  'routing',
  'layout',
  'presets',
]) {
  const file = name + '.js'
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', file), 'utf8'), context, {
    filename: file,
  })
}
const run = (s) => vm.runInContext(s, context)
const { readPresets, getTemplates, changePresets, validLayout, defaultLayout, positionedLayout } = run(
  '({ readPresets, getTemplates, changePresets, validLayout, defaultLayout, positionedLayout })',
)
const read = () => structuredClone(readPresets())
run('prep(); layout = positionedLayout(defaultLayout(4, 2))')
const active = run('layout')
const kit = run('db')
const before = structuredClone({ active, kit })
const checkActive = () => {
  assert.equal(run('layout'), active)
  assert.equal(run('db'), kit)
  assert.deepEqual(structuredClone({ active, kit }), before)
  assert.ok([...data.keys()].every((k) => k === key))
}
assert.deepEqual(read(), [])
assert.equal(data.size, 0)

// Neither using a template as a starting point nor editing a preset may alter the originals.
const templates = getTemplates()
const originals = structuredClone(templates)
assert.deepEqual(originals.map((entry) => entry.id).sort(), ['extended', 'original'])
for (const entry of templates) {
  const { layout, id } = entry
  const n = id === 'original' ? 3 : 5
  assert.ok(entry.name.trim() && validLayout(layout))
  assert.deepEqual([layout.nt, layout.nc], [n, n])
  assert.deepEqual(
    Array.from(layout.rows, (r) => r.z),
    n === 3 ? [3, 5, 7, 11, 13, 15] : [3, 5, 7, 18, 20, 11, 13, 22, 15, 21],
  )
  Reflect.set(entry, 'name', 'Changed')
  Reflect.set(layout.rows[0], 'z', 99)
  if (layout.fixed) Reflect.set(layout.fixed[0], 0, -100)
}
assert.deepEqual(structuredClone(getTemplates()), originals)

const source = positionedLayout(defaultLayout(5, 5))
source.left = true
source.graphite = false
source.fixed = { 0: [359, 103, 95], 1: [248, 399, 82], 9: [118, 301, 80] }
source.rows[0].name = 'Floor'
source.rows[0].pos = [321, 177, 66]
source.rows[0].z = 4
source.cables = { 0: 'mono', 1: 'usb1', 9: 'usb2', 15: 'usb3', 22: 'stereo' }
const first = { name: 'Bühne', layout: structuredClone(source) }
assert.equal(changePresets('save', -1, '  Bühne  ', source), true)
assert.deepEqual(read(), [first])
assert.deepEqual(JSON.parse(data.get(key)), [first])
source.rows[0].pos[2] = 45
source.fixed[9][0] = 140
source.cables[0] = 'stereo'
const loaded = readPresets()
loaded[0].layout.rows[0].name = 'Changed'
loaded[0].layout.fixed[1][2] = 60
assert.deepEqual(read(), [first])
checkActive()

const second = { name: '🥁'.repeat(20), layout: structuredClone(positionedLayout(defaultLayout(2, 6))) }
second.layout.graphite = true
assert.equal(second.name.length, 40)
assert.equal(changePresets('save', -1, second.name, second.layout), true)
const indexOf = (name) => read().findIndex((entry) => entry.name === name)
const a = indexOf(first.name)
const b = indexOf(second.name)
assert.ok(a >= 0 && b >= 0 && a !== b)
const saved = data.get(key)
function refused(action, index, name = 'Test', cfg = source) {
  assert.equal(changePresets(action, index, name, cfg), false, action + ' ' + String(index))
  assert.equal(data.get(key), saved, 'A refused change must preserve the library')
}
for (const name of ['', ' \t ', 'x'.repeat(41), second.name + 'x', 'BÜHNE', ' bu\u0308HNE ']) {
  refused('save', -1, name)
  refused('rename', b, name)
}
for (const action of ['rename', 'update', 'remove']) {
  for (const index of [-1, 2, 0.5, NaN, 'original', 'extended']) refused(action, index)
}
refused('save', 0)
refused('unknown', a)
const duplicateZone = structuredClone(source)
duplicateZone.rows[1].z = duplicateZone.rows[0].z
for (const invalid of [{}, { ...source, nt: 7 }, duplicateZone]) {
  refused('save', -1, 'Invalid', invalid)
  refused('update', b, 'Invalid', invalid)
}
rejectWrites = true
for (const action of ['save', 'rename', 'update', 'remove']) {
  refused(action, action === 'save' ? -1 : a)
}
rejectWrites = false
checkActive()

assert.equal(changePresets('rename', a, '  Club  '), true)
assert.deepEqual(read()[indexOf('Club')], { ...first, name: 'Club' })
source.left = false
source.graphite = true
assert.equal(changePresets('update', indexOf('Club'), second.name, source), true)
const club = { name: 'Club', layout: structuredClone(source) }
source.rows[0].z = 7
assert.deepEqual(read()[indexOf('Club')], club)
assert.deepEqual(read()[indexOf(second.name)], second)
assert.equal(changePresets('remove', indexOf(second.name)), true)
assert.deepEqual(read(), [club])
assert.equal(changePresets('remove', 0), true)
assert.deepEqual(read(), [])

// A subsequent read must reflect external storage changes, not a stale memory cache.
const one = { id: 'a'.repeat(32), name: 'Drum instrument' }
const two = { id: 'b'.repeat(32), name: 'Drum instrument' }
assert(!changePresets('save', -1, 'Invalid', active, { id: '../external', name: 'Sample' }))
assert(changePresets('save', -1, 'Rehearsal', active, { ...one, path: 'never persist paths' }))
assert(changePresets('save', -1, 'Live', active, two))
assert(changePresets('rename', 1, 'Gig'))
assert(changePresets('update', 1, '', club.layout))
assert.deepEqual(
  read().map((p) => p.instrument),
  [one, two],
)
rejectWrites = true
assert(!changePresets('update', 1, '', active, one))
assert.deepEqual(read()[1].instrument, two)
rejectWrites = false
assert(changePresets('update', 1, '', active, null))
assert(!read()[1].instrument)
assert.deepEqual(read()[0].instrument, one)
data.set(key, JSON.stringify([first]))
assert.deepEqual(read(), [first])
data.delete(key)
assert.deepEqual(read(), [])
assert.deepEqual(structuredClone(getTemplates()), originals)
checkActive()
console.log('PASS | layout presets | templates, geometry, names, storage failures, active kit isolation')
