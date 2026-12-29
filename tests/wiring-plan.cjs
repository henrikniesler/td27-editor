'use strict'
// node tests/wiring-plan.cjs — read-only plan model, no WebView, MIDI or hardware.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ctx = vm.createContext({ structuredClone, document: { addEventListener() {} } })
ctx.window = ctx
for (const name of ['names', 'params', 'engine', 'editor', 'routing', 'wiring', 'layout', 'presets', 'wiring-plan']) {
  const file = name + '.js'
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', file), 'utf8'), ctx, { filename: file })
}
const {
  wiringPlan, defaultLayout, positionedLayout, portableLayout, validLayout, cableSet, routingMove,
  makeKit, kits, put, pack, noteAt, instName, S,
} = vm.runInContext(
  `({ wiringPlan, defaultLayout, positionedLayout, portableLayout, validLayout, cableSet, routingMove,
      makeKit, kits, put, pack, noteAt, instName, S })`,
  ctx,
)
const k = kits[99], data = makeKit(k.i)
const heads = [0, 1, 3, 5, 7, 9, 11, 13, 15, 18, 20, 22]
const get = (rows, z) => {
  const matches = rows.filter(r => r.z === z)
  assert.equal(matches.length, 1, 'Expected one row for zone ' + z)
  return matches[0]
}
function plan(d, blocks = data, kit = k) {
  assert.ok(validLayout(d))
  const before = structuredClone(d)
  const rows = structuredClone(wiringPlan.rows(d, blocks, kit))
  assert.deepEqual(structuredClone(d), before, 'Generating a plan changed the layout')
  assert.deepEqual([...new Set(rows.map(r => r.h))].sort((a, b) => a - b), heads)
  assert.equal(new Set(rows.map(r => r.z)).size, rows.length)
  assert.equal(rows.filter(r => r.used).length, 3 + d.nt + d.nc)
  for (const r of rows) {
    if (!r.used) assert.equal(r.pos, null)
    else assert.ok(r.pos.length === 3 && r.pos.every(Number.isFinite))
  }
  return rows
}

// Neither the global working copy nor the currently selected kit is the source.
const original = defaultLayout(3, 3)
const small = plan(original)
assert.equal(small.length, 12)
assert.deepEqual(small.filter(r => !r.used).map(r => r.h).sort(), [18, 20, 22])
for (const [z, lead, notes] of [
  [0, 'KIK', [36]], [1, 'SNR', [38, 40]], [3, 'T1', [48, 50]], [5, 'T2', [45, 47]],
  [7, 'T3', [43, 58]], [9, 'HH + HHC', [46, 26]], [11, 'CR1', [49, 55]],
  [13, 'CRASH 2', [57, 52]], [15, 'RD + RDB', [51, 59, 53]],
]) {
  const row = get(small, z)
  assert.equal(row.lead, lead)
  assert.equal(row.mode, '')
  assert.equal(row.branch, '')
  assert.deepEqual(row.notes, notes)
  assert.equal(row.sound, instName(data[k.inst[0][z]]))
}

// The original 5+5 preset inferred its splitter from a rim row. A saved
// snapshot with an explicit split must describe exactly the same connections.
const large = positionedLayout(defaultLayout(5, 5))
const inferred = plan(large)
assert.equal(inferred.length, 13)
assert.deepEqual(plan(portableLayout(large)), inferred)
for (const [z, branch, note, cym] of [[20, 'A', 29, false], [21, 'B', 30, true]]) {
  const row = get(inferred, z)
  assert.equal(row.h, 20)
  assert.equal(row.lead, 'AUX 2')
  assert.equal(row.mode, 'split')
  assert.equal(row.branch, branch)
  assert.equal(row.cym, cym)
  assert.deepEqual(row.notes, [note])
}
const mirror = structuredClone(large)
mirror.left = true
const mirrored = plan(mirror)
for (const r of inferred) {
  const [x, y, radius] = r.pos
  assert.deepEqual(get(mirrored, r.z).pos, [800 - x, y, radius])
}

// Keep cables on physical inputs when pads move. Names, category and
// positions follow the pads. MIDI and sounds stay with their assigned zones.
const wired = portableLayout(large)
for (const [h, mode] of [[0, 'mono'], [1, 'usb2'], [9, 'usb1'], [15, 'usb3'], [22, 'stereo']])
  assert.ok(cableSet(wired, h, mode))
const i = wired.rows.findIndex(r => r.z === 21)
wired.rows[i].name = 'Air & Bell'
wired.rows[i].pos = [123, 302, 65]
const moved = routingMove(wired, i, 20, true)
assert.ok(moved.ok)
const custom = plan(moved.layout)
for (const [z, lead, mode] of [
  [0, 'KIK', 'mono'], [1, 'Digital 2', 'usb2'], [9, 'Digital 1', 'usb1'],
  [15, 'Digital 3', 'usb3'], [22, 'AUX 3', 'stereo'],
]) {
  assert.equal(get(custom, z).mode, mode)
  assert.equal(get(custom, z).lead, lead)
}
const swapped = get(custom, 20)
assert.equal(swapped.name, 'Air & Bell')
assert.equal(swapped.cym, true)
assert.equal(get(custom, 21).cym, false)
assert.deepEqual(swapped.pos, [123, 302, 65])
assert.deepEqual(swapped.notes, [29])
assert.equal(swapped.sound, get(inferred, 20).sound)

// A vacant wired jack, an empty split, and a lone B-side legacy pad.
const vacant = { ...defaultLayout(0, 0), splits: [18], cables: { 22: 'stereo' } }
const empty = plan(vacant)
assert.equal(empty.length, 13)
assert.equal(get(empty, 22).mode, 'stereo')
assert.equal(get(empty, 18).branch, 'A')
assert.equal(get(empty, 19).branch, 'B')
const rimOnly = defaultLayout(0, 1)
rimOnly.rows[0].z = 19
const rim = plan(rimOnly)
assert.equal(get(rim, 18).used, false)
assert.equal(get(rim, 19).branch, 'B')
assert.deepEqual(get(rim, 19).notes, [28])

// Legacy ride zones are three owners of one input, not a 2× mono splitter.
const legacy = defaultLayout(0, 3)
legacy.rows.forEach((row, i) => { row.z = 15 + i })
const ride = plan(legacy)
assert.equal(ride.length, 14)
for (const [z, note] of [[15, 51], [16, 59], [17, 53]]) {
  const row = get(ride, z)
  assert.equal(row.h, 15)
  assert.equal(row.branch, '')
  assert.deepEqual(row.notes, [note])
}

// Missing MIDI data is not the standard note map. OFF (128) and note 0
// must survive. Changing a sub layer must never change the primary sound.
for (const row of plan(original, {})) if (row.used) assert.deepEqual(row.notes, [])
const other = kits[7], changed = makeKit(other.i)
for (const [z, note] of [[0, 0], [3, 128], [4, 94], [17, 91]])
  put(changed[other.m], noteAt[z], pack(4, note))
put(changed[other.inst[0][3]], 0, pack(4, 247))
put(changed[other.inst[1][3]], 0, pack(4, 253))
changed[other.common[3]][7] = 1
const snapshot = structuredClone(changed)
const show = plan(original, changed, other)
assert.deepEqual(get(show, 0).notes, [0])
assert.deepEqual(get(show, 3).notes, [128, 94])
assert.deepEqual(get(show, 15).notes, [51, 59, 91])
assert.equal(get(show, 3).sound, instName(changed[other.inst[0][3]]))
assert.deepEqual(structuredClone(changed), snapshot)
S.lang = 'de'
assert.equal(get(plan(large), 21).name, 'Becken 5')
assert.equal(get(plan(moved.layout), 20).name, 'Air & Bell')
console.log('PASS | wiring plans: templates, mirroring, cables, swaps, vacant inputs, legacy zones, live kit data')
