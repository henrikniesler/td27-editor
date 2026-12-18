'use strict'
// node tests/layout.cjs — no browser, network or MIDI device needed.
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm')
const data = new Map()
const context = vm.createContext({
  console,
  structuredClone,
  document: { addEventListener() {} },
  localStorage: { getItem: (k) => data.get(k), setItem: (k, v) => data.set(k, v) },
})
context.window = context
for (let f of ['names', 'params', 'engine', 'editor', 'visual', 'views', 'routing', 'layout']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', f + '.js'), 'utf8'), context, {
    filename: f + '.js',
  })
}
const run = (s) => vm.runInContext(s, context)
const { defaultLayout, validLayout, positionedLayout, placed, appendPad, removePad, splitZone, movePad } =
  run('({ defaultLayout, validLayout, positionedLayout, placed, appendPad, removePad, splitZone, movePad })')
const fixedZones = [0, 1, 9]
const snapshot = (value) => structuredClone(value) // normalize arrays returned across VM realms
const equal = (a, b) => assert.deepEqual(snapshot(a), snapshot(b))
function checkRack(cfg) {
  assert.ok(validLayout(cfg))
  const zones = [...fixedZones, ...cfg.rows.map((row) => row.z)]
  assert.equal(new Set(zones).size, cfg.nt + cfg.nc + 3)
  for (const z of zones) {
    const pos = fixedZones.includes(z) ? cfg.fixed[z] : cfg.rows.find((row) => row.z === z).pos
    assert.ok(Array.isArray(pos) && pos.length === 3 && pos.every(Number.isInteger), 'zone ' + z)
    const [x, y, r] = pos
    assert.ok(r >= 36 && r <= 112)
    assert.ok(x >= 0 && x <= 800 && y >= 0 && y <= 520)
    equal(placed(x, y, r, z), pos)
  }
}

equal(placed(222.6, 330.2, 79.9, 3), [223, 330, 80])
for (const [x, y, r] of [
  [-900, -20, 1],
  [1100, 720, 300],
]) {
  const [cx, cy, radius] = placed(x, y, r, 3)
  assert.equal(radius, r < 36 ? 36 : 112)
  assert.ok(cx >= radius && cx <= 800 - radius)
  assert.ok(cy >= radius && cy <= 520 - radius)
}

for (let nt = 0; nt <= 6; nt++)
  for (let nc = 0; nc <= 6; nc++) {
    // Simulate saved preferences from the version without coordinates.
    const legacy = {
      nt,
      nc,
      left: false,
      rows: defaultLayout(nt, nc).rows.map(({ z, name }) => ({ z, name })),
    }
    const original = snapshot(legacy)
    const cfg = positionedLayout(legacy)
    equal(legacy, original)
    equal(
      cfg.rows.map(({ z, name }) => ({ z, name })),
      original.rows,
    )
    checkRack(cfg)
    equal(positionedLayout(cfg), cfg)
    equal(positionedLayout({ ...legacy, left: true }), { ...cfg, left: true })
    context.testRack = cfg
    run('layout=testRack')
    assert.equal(run('layoutChannels().length'), 3 + nt + nc)
    assert.equal(run("drums().split('data-hit=').length-1"), 3 + nt + nc)
    for (const isTom of [true, false]) {
      const before = snapshot(cfg)
      const z = appendPad(cfg, isTom)
      if ((isTom ? nt : nc) === 6) {
        assert.equal(z, null)
      } else {
        assert.ok(Number.isInteger(z))
        assert.equal(cfg.nt, nt + Number(isTom))
        assert.equal(cfg.nc, nc + Number(!isTom))
        const index = cfg.rows.findIndex((r) => r.z === z)
        assert.ok(index >= 0)
        assert.equal(index < cfg.nt, isTom)
        checkRack(cfg)
        assert.equal(removePad(cfg, z), true)
      }
      equal(cfg, before)
    }
  }

// Keep custom names, assignments and geometry in place when deleting a middle row.
const custom = positionedLayout(defaultLayout(5, 5))
movePad(custom, 1, 274, 385, 98)
movePad(custom, 5, 320, 217, 72)
equal(custom.fixed[1], [274, 385, 98])
equal(custom.rows[1].pos, [320, 217, 72])
custom.rows[1].name = 'Concert'
const untouched = snapshot(custom)
const copy = positionedLayout(custom)
equal(copy, custom)
copy.fixed[1][0]++
copy.rows[1].pos[1]++
copy.rows[1].name = 'Edited'
equal(custom, untouched)
// Repair only damaged coordinates. A full reset keeps the custom routing and names.
const damaged = snapshot(custom)
damaged.fixed[0] = [NaN, 900, 0]
damaged.rows[0].pos = [32]
delete damaged.fixed[9]
equal(positionedLayout(damaged), untouched)
const reset = positionedLayout(custom, true)
assert.equal(reset.rows[1].name, 'Concert')
equal(
  reset.rows.map((r) => r.z),
  custom.rows.map((r) => r.z),
)
equal(reset.fixed, positionedLayout(defaultLayout()).fixed)
equal(reset.rows[1].pos, positionedLayout(defaultLayout()).rows[1].pos)
const duplicate = snapshot(custom)
duplicate.rows[0].z = duplicate.rows[1].z
assert.equal(validLayout(duplicate), false)
duplicate.rows[0].z = 1
assert.equal(validLayout(duplicate), false)
for (const z of [...fixedZones, 2, 10, -1, 24]) {
  assert.equal(removePad(custom, z), false)
  equal(custom, untouched)
}
assert.ok(splitZone(20, custom.rows))
for (const [z, isTom] of [
  [20, true],
  [11, false],
  [3, true],
]) {
  const before = snapshot(custom)
  assert.equal(removePad(custom, z), true)
  assert.equal(removePad(custom, z), false)
  equal(
    custom.rows,
    before.rows.filter((row) => row.z !== z),
  )
  assert.equal(custom.nt, before.nt - Number(isTom))
  assert.equal(custom.nc, before.nc - Number(!isTom))
  equal(custom.fixed, before.fixed)
  checkRack(custom)
}
assert.ok(!splitZone(21, custom.rows))
assert.ok(custom.rows.some((row) => row.z === 21))
const retained = snapshot(custom.rows)
for (const isTom of [false, true, true, false, true]) {
  assert.ok(Number.isInteger(appendPad(custom, isTom)))
  checkRack(custom)
  for (const row of retained)
    equal(
      custom.rows.find((r) => r.z === row.z),
      row,
    )
}
assert.equal(custom.nt, 6)
assert.equal(custom.nc, 6)
assert.equal(appendPad(custom, true), null)
assert.equal(appendPad(custom, false), null)

// Mirror at render time. Inspect the coordinates passed to the real pad renderer.
context.testRack = custom
run('layout=testRack')
function renderedCenters() {
  return run(`(() => {
    const original = drum, centers = {}
    try {
      drum = (p, x, y, r, z = starts[p], ...rest) => {
        centers[z] = [x, y, r]
        return original(p, x, y, r, z, ...rest)
      }
      drums()
    } finally { drum = original }
    return centers
  })()`)
}
const originalRack = snapshot(custom)
const right = renderedCenters()
custom.left = true
const left = renderedCenters()
for (const { z, pos } of [...custom.rows, ...[1, 9].map((z) => ({ z, pos: custom.fixed[z] }))]) {
  equal(right[z], pos)
  equal(left[z], [800 - pos[0], pos[1], pos[2]])
}
equal(custom, { ...originalRack, left: true })

run('layout=positionedLayout(defaultLayout());prep()')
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
console.log('PASS | 49 layouts | migration, bounds, mirroring, add/remove, split routing, mixer, layers')
