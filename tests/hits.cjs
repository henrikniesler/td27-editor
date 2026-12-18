'use strict'
// node tests/hits.cjs [path/to/testDump.json] — no browser or MIDI device.
// Reference: TD-27 MIDI Implementation v2, Note On and section 3 [KitMidi].
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ctx = vm.createContext({})
ctx.window = ctx
for (const name of ['names.js', 'params.js', 'engine.js']) {
  const file = path.join(__dirname, '..', 'ui', name)
  vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: name })
}
const { matchHits, matchHit, kits, makeKit, link } = vm.runInContext(
  '({ matchHits, matchHit, kits, makeKit, link })',
  ctx,
)
const k = kits[0]
const hits = (...args) => Array.from(matchHits(...args))
const db = makeKit(0)
const b = db[k.m]
const note = (index, n) => b.splice(index * 4, 4, 0, 0, n >> 4, n & 15)
const off = () => {
  for (let i = 0; i < 29; i++) note(i, 128)
}

// Physical zone corresponding to each four-nibble field in address order.
const zones = [
  0, 1, 2, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 9, 10, 9, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
]
for (let i = 0; i < zones.length; i++) note(i, i === 28 ? 127 : i)
for (let z = 0; z < 24; z++) b[140 + z] = z % 16
for (let i = 0; i < zones.length; i++) {
  const n = i === 28 ? 127 : i
  for (let ch = 0; ch < 16; ch++) {
    const expected = zones[i] % 16 === ch ? [zones[i]] : []
    assert.deepEqual(hits(db, k, n, ch), expected)
    assert.equal(matchHit(db, k, n, ch), expected[0] ?? -1)
  }
}

// Brush and cross-stick follow separate snare channels. Open/closed bow and
// pedal can be the same note, which must count as just one physical zone.
off()
for (const i of [1, 3, 4, 11, 12, 13, 14, 15]) note(i, 42)
assert.deepEqual(hits(db, k, 42, 1), [1])
assert.deepEqual(hits(db, k, 42, 2), [2])
assert.deepEqual(hits(db, k, 42, 9), [9])
assert.deepEqual(hits(db, k, 42, 10), [10])
b.fill(16, 140)
link.ch = 15
assert.deepEqual(hits(db, k, 42, 15), [1, 9, 10, 2])
assert.deepEqual(hits(db, k, 42, 9), [])
assert.deepEqual(hits(db, k, 42, 0, 0), [1, 9, 10, 2])
assert.equal(link.ch, 15)
assert.equal(matchHit(db, k, 42, 15), 1)
note(1, 128)
assert.equal(matchHit(db, k, 42, 15), 9) // primary wins over a brush alias
for (let i = 0; i < 29; i++) note(i, 0)
assert.deepEqual(
  hits(db, k, 0, 15),
  Array.from({ length: 24 }, (_, i) => i),
)
off()
for (let n = 0; n <= 128; n++) assert.deepEqual(hits(db, k, n, 15), [])

// A malformed field anywhere can hide a second assignment. Fail closed even
// when the first note and its assigned channel would be a perfect match.
link.ch = 9
note(0, 36)
assert.deepEqual(hits(db, k, 36, 9), [0])
assert.deepEqual(hits({}, k, 36, 9), [])
assert.equal(matchHit({}, k, 36, 9), 0) // legacy fallback outside Learn
assert.deepEqual(hits(null, k, 36, 9), [])
assert.deepEqual(hits(db, undefined, 36, 9), [])
assert.deepEqual(hits({ [k.c]: b }, { m: k.c }, 36, 9), [])
const reject = (data) => assert.deepEqual(hits({ [k.m]: data }, k, 36, 9), [])
for (const data of [null, {}, false, [], b.slice(1), b.slice(0, 163), [...b, 0]]) reject(data)
for (let i = 0; i < 164; i++) {
  const damaged = [...b]
  delete damaged[i]
  reject(damaged)
}
for (const [i, v] of [
  [112, 1],
  [113, 1],
  [114, 9],
  [115, 1],
  [115, 16],
  [115, 128],
  [116, 0],
  [139, 81],
  [140, -1],
  [163, 17],
  [163, '16'],
  [163, 1.5],
  [163, NaN],
]) {
  const damaged = [...b]
  damaged[i] = v
  reject(damaged)
}
for (const n of [-1, 36.5, '36', null, undefined, 128, 256, NaN]) assert.deepEqual(hits(db, k, n, 9), [])
for (const ch of [-1, 9.5, '9', null, 16, 128, NaN]) {
  assert.deepEqual(hits(db, k, 36, ch), [])
  assert.deepEqual(hits(db, k, 36, 9, ch), [])
}

// Optional independent check against all 100 captured kit MIDI blocks,
// including the kit address carry between slots 64 and 65.
let checked = 0
if (process.argv[2]) {
  const dump = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
  const byAddress = new Map(dump.blocks.map((r) => [r.address.join('.'), r.data]))
  for (const [i, kit] of kits.entries()) {
    const data = byAddress.get([4 + (i >> 6), (i % 64) * 2, 1, 0].join('.'))
    assert.equal(data.length, 164)
    const expected = new Map()
    for (const [index, z] of zones.entries()) {
      const n = data.slice(index * 4, index * 4 + 4).reduce((a, x) => a * 16 + x, 0)
      if (n === 128) continue
      const ch = data[140 + z] === 16 ? 9 : data[140 + z]
      const key = ch * 128 + n
      if (!expected.has(key)) expected.set(key, new Set())
      expected.get(key).add(z)
    }
    const source = Object.freeze({ [kit.m]: Object.freeze(data) })
    for (const [key, expectedZones] of expected) {
      const result = hits(source, kit, key % 128, key >> 7)
      assert.deepEqual(new Set(result), expectedZones)
      assert.equal(result.length, expectedZones.size)
    }
    checked++
  }
}
console.log(
  'PASS | 29 notes, 16 channels, duplicate aliases, ambiguous hits, invalid blocks | dump kits:',
  checked,
)
