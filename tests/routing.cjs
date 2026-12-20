'use strict'
// node tests/routing.cjs — layout data only. No browser, hardware or MIDI I/O.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ctx = vm.createContext({ structuredClone, document: { addEventListener() {} } })
ctx.window = ctx
for (const name of ['names', 'params', 'engine', 'editor', 'routing', 'layout', 'presets']) {
  const file = name + '.js'
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', file), 'utf8'), ctx, { filename: file })
}
const {
  routingHeads: heads,
  routingPairs: pairs,
  routingValid: valid,
  routingNormalize: normalize,
  routingSplit: split,
  routingMode: mode,
  routingMove: move,
  routingZones: zones,
  routingFree: free,
  validLayout,
  defaultLayout,
  positionedLayout,
  appendPad,
  removePad,
  sameLayout,
  portableLayout,
  cableSet,
  cableMode,
  starts,
  phys,
} = vm.runInContext(
  `({ routingHeads, routingPairs, routingValid, routingNormalize, routingSplit, routingMode,
      routingMove, routingZones, routingFree, validLayout, defaultLayout, positionedLayout,
      appendPad, removePad, sameLayout, portableLayout, cableSet, cableMode, starts, phys })`,
  ctx,
)
const equal = (a, b) => assert.deepEqual(structuredClone(a), structuredClone(b))
const rack = (t, c) => positionedLayout(defaultLayout(t, c))
const check = (d) => {
  assert.ok(valid(d))
  assert.ok(validLayout(d))
  equal(normalize(d), normalize(normalize(d)))
  equal(normalize(d), normalize(JSON.parse(JSON.stringify(d))))
}
const apply = (result) => {
  assert.ok(result.ok, result.error)
  check(result.layout)
  return result.layout
}
const preserved = (a, b) => {
  const visual = ({ rows, splits, ...other }) => ({ ...other, rows: rows.map(({ z, ...r }) => r) })
  equal(visual(a), visual(b))
}

equal(heads, [3, 5, 7, 11, 13, 15, 18, 20, 22])
equal(pairs, heads.filter((z) => z !== 15))
for (const z of pairs) {
  assert.equal(phys(z), phys(z + 1))
  assert.equal(starts[phys(z)], z)
}

// All old count combinations remain readable, including the 5+5 default.
for (let t = 0; t <= 6; t++) {
  for (let c = 0; c <= 6; c++) {
    const old = rack(t, c)
    delete old.splits
    const before = structuredClone(old)
    check(old)
    const d = normalize(old)
    check(d)
    assert.ok(sameLayout(old, d))
    equal(d.rows, old.rows)
    equal(d.splits, pairs.filter((h) => old.rows.some((r) => r.z === h + 1)))
    assert.ok(old.rows.every((r) => zones(d).includes(r.z)))
    equal(old, before)
  }
}

const extended = rack(5, 5)
const fifthTom = extended.rows.findIndex((r) => r.name === 'Tom 5')
const fifthCym = extended.rows.findIndex((r) => r.name === 'Cymbal 5')
assert.equal(extended.rows[fifthTom].z, 20)
assert.equal(extended.rows[fifthCym].z, 21)
extended.rows[fifthTom].name = 'Concert'
extended.rows[fifthCym].name = 'China'
extended.rows[fifthCym].pos = [177, 298, 77]
extended.left = true
const original = structuredClone(extended)
assert.ok(split(extended, 20) && split(extended, 21))
equal(mode(extended, 20, false), { ok: false, error: 'merge', index: fifthCym })
equal(move(extended, fifthCym, 20), { ok: false, error: 'occupied', index: fifthTom })
assert.equal(move(extended, fifthTom, 21, 'yes').error, 'occupied')
assert.equal(move(extended, fifthCym, 19, true).error, 'split')
const swapped = apply(move(extended, fifthTom, 21, true))
assert.equal(swapped.rows[fifthTom].z, 21)
assert.equal(swapped.rows[fifthCym].z, 20)
preserved(swapped, original)
const extraSplit = apply(mode(extended, 18, true))
const moved = apply(move(extraSplit, fifthCym, 19))
const merged = apply(mode(moved, 20, false))
assert.equal(merged.rows[fifthCym].z, 19)
assert.equal(merged.rows[fifthTom].z, 20)
assert.ok(!split(merged, 21) && split(merged, 19))
preserved(merged, original)
merged.rows[fifthCym].pos[0]++
equal(extended, original)

// All variable pads, including Tom 5 and Cymbal 5, may move to every usable input.
let all = extended
for (const h of pairs) all = apply(mode(all, h, true))
assert.equal(zones(all).length, 17)
for (const [i, row] of all.rows.entries()) {
  for (const z of zones(all)) {
    const occupied = all.rows.findIndex((r) => r.z === z)
    if (occupied >= 0 && occupied !== i)
      equal(move(all, i, z), { ok: false, error: 'occupied', index: occupied })
    const d = apply(move(all, i, z, true))
    assert.equal(d.rows[i].z, z)
    if (occupied >= 0) assert.equal(d.rows[occupied].z, row.z)
    preserved(d, all)
    equal(apply(move(d, i, row.z, true)), all)
  }
}

// Empty split, lone head, lone rim, and merge of a lone rim back to a single pad.
for (const head of pairs) {
  const blank = apply(mode(rack(0, 0), head, true))
  assert.ok(split(blank, head) && split(blank, head + 1))
  equal(apply(mode(blank, head, false)), normalize(rack(0, 0)))
  const single = rack(1, 0)
  const pair = apply(mode(single, head, true))
  const headOnly = apply(move(pair, 0, head))
  const rimOnly = apply(move(headOnly, 0, head + 1))
  assert.ok(split(headOnly, head) && split(rimOnly, head))
  assert.equal(free(headOnly, [head + 1]), head + 1)
  assert.equal(free(rimOnly, [head]), head)
  const oldRim = structuredClone(rimOnly)
  delete oldRim.splits
  assert.ok(split(oldRim, head))
  const whole = apply(mode(oldRim, head, false))
  assert.equal(whole.rows[0].z, head)
  assert.equal(move(whole, 0, head + 1).error, 'split')
  assert.ok(!zones(whole).includes(head + 1))
  preserved(single, whole)
}

// Detect exhausted capacity without implicitly changing anyone's wiring.
const full = rack(6, 3)
assert.equal(free(full), null)
assert.equal(free(full, [], 'yes'), null)
assert.equal(free(full, [17, 16, 21], true), 21)
assert.equal(free(full), null)
assert.equal(free(extended, [0, 1, 9, 21, 17, 16, 23], true), 23)

// An explicit split survives a round trip through layout editing and presets,
// even when neither side has an occupant. Expansion uses an open side first.
const custom = apply(mode(full, 3, true))
assert.ok(!sameLayout(full, custom))
assert.equal(appendPad(custom, false), 4)
check(custom)
assert.equal(removePad(custom, 4), true)
assert.equal(removePad(custom, 3), true)
check(custom)
assert.ok(split(custom, 3) && split(custom, 4))
assert.ok(sameLayout(custom, JSON.parse(JSON.stringify(custom))))
const automatic = normalize(full)
assert.equal(appendPad(automatic, false), 21)
check(automatic)
assert.ok(split(automatic, 20))

// A legacy three-zone ride survives a round trip, but no new assignments can
// take over the bell or edge. Legacy owners can leave for a vacant input.
const legacy = rack(0, 3)
legacy.rows.forEach((r, i) => (r.z = 15 + i))
delete legacy.splits
check(legacy)
assert.ok(!zones(legacy).some((z) => [15, 16, 17].includes(z)))
assert.equal(move(legacy, 0, 17, true).error, 'locked')
assert.equal(move(legacy, 2, 15, true).error, 'locked')
const noBell = apply(move(legacy, 2, 3))
assert.equal(noBell.rows[1].z, 16)
const ride = apply(move(noBell, 1, 5))
assert.ok(zones(ride).includes(15))
preserved(ride, legacy)
for (const z of [0, 1, 2, 9, 10, 15, 16, 17, -1, 24]) {
  assert.equal(mode(extended, z, true).error, 'locked')
  if (z !== 15) assert.equal(move(extended, 0, z, true).error, 'locked')
}
for (const splits of [null, '20', [20, 20], [15], [21], [0], [1], [9], [20.1], ['20'], [], [3]]) {
  const bad = { ...extended, splits }
  assert.equal(valid(bad), false)
  assert.equal(move(bad, 0, 5).error, 'invalid')
  assert.equal(mode(bad, 3, true).error, 'invalid')
}
for (const d of [null, {}, { rows: [null] }, { rows: [{ z: 3 }, { z: 3 }] }, { rows: [{ z: '3' }] }])
  assert.equal(valid(d), false)
for (const i of [-1, 0.1, '0', 10]) assert.equal(move(extended, i, 3).error, 'invalid')
assert.equal(move(extended, 1, '3').error, 'invalid')
assert.equal(mode(extended, 3, 1).error, 'invalid')
equal(extended, original)
console.log('PASS | 49 legacy layouts, 170 moves, split/merge, explicit swaps, ride protection, validation')

// Cable information can be incomplete. A vacant socket can have a cable.
const wired = rack(1, 0)
const plain = structuredClone(wired)
assert.ok(sameLayout(wired, { ...wired, cables: {} }))
assert.ok(!('cables' in portableLayout({ ...wired, cables: {} })))
for (const h of [0, 1, 9, ...heads]) {
  assert.equal(cableMode(wired, h), '')
  for (const type of ['mono', 'stereo', 'usb1', 'usb2', 'usb3']) {
    assert.ok(cableSet(wired, h, type))
    assert.equal(cableMode(wired, h), type)
    assert.ok(cableSet(wired, h, type))
    check(wired)
  }
  assert.ok(cableSet(wired, h, ''))
  equal(wired, plain)
}
assert.ok(cableSet(wired, 22, 'usb2'))
assert.ok(cableSet(wired, 1, 'usb1'))
assert.ok(cableSet(wired, 0, 'mono'))
assert.ok(cableSet(wired, 3, 'stereo'))
assert.ok(!sameLayout(wired, plain))
const saved = portableLayout(wired)
assert.ok(sameLayout(wired, saved))
assert.equal(JSON.stringify(saved.cables), '{"0":"mono","1":"usb1","3":"stereo","22":"usb2"}')
assert.ok(!cableSet(wired, 1, 'usb2'))
for (const bad of [2, 4, 8, 10, 14, 16, 17, 21, 24, 3.2, '3', '03', null])
  assert.ok(!cableSet(wired, bad, 'mono'))
for (const bad of ['usb4', 'USB1', 'split', 'analog', null, [], {}, 0, undefined])
  assert.ok(!cableSet(wired, 3, bad))
equal(portableLayout(wired), saved)
const swappedCable = apply(move(wired, 0, 22))
equal(swappedCable.cables, saved.cables)
const paired = apply(mode(wired, 22, true))
assert.equal(cableMode(paired, 22), 'split')
assert.ok(!('22' in paired.cables))
assert.ok(!cableSet(paired, 22, 'mono'))
assert.ok(!cableSet(paired, 22, 'usb2'))
assert.ok(cableSet(paired, 15, 'usb2'))
assert.equal(cableMode(apply(mode(paired, 22, false)), 22), '')
assert.ok(cableSet(wired, 1, ''))
assert.equal(saved.cables[1], 'usb1')
assert.equal(cableMode(extended, 20), 'split')
for (const cables of [[], null, 2, 'stereo', { 2: 'mono' }, { '01': 'stereo' }, { 1: '' },
  { 1: 'split' }, { 1: 'usb0' }, { 1: 'usb1', 9: 'usb1' }, { 20: 'mono' }, { 20: 'usb1' }]) {
  assert.equal(validLayout({ ...extended, cables }), false)
  assert.equal(validLayout({ ...normalize(extended), cables }), false)
}
const marked = normalize(full)
assert.ok(cableSet(marked, 20, 'usb1'))
assert.equal(appendPad(marked, false), 19)
check(marked)
assert.equal(cableMode(marked, 20), 'usb1')
console.log('PASS | rear panel cables, split overrides, vacant inputs, USB conflicts and layout round trips')
