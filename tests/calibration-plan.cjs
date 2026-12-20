'use strict'
// node tests/calibration-plan.cjs — exercise the editor's actual layout and recovery rules.
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm')
const storage = new Map()
let full = false
const ctx = vm.createContext({
  structuredClone,
  document: { querySelector: () => ({}), addEventListener() {} },
  localStorage: {
    getItem: (key) => storage.get(key) ?? null,
    setItem(key, value) {
      if (full) throw Error('Storage full')
      storage.set(key, value)
    },
  },
})
ctx.window = ctx
for (const name of [
  'names',
  'params',
  'engine',
  'editor',
  'routing',
  'layout',
  'sensitivity',
  'calibration-plan',
]) {
  const file = name + '.js'
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', file), 'utf8'), ctx, { filename: file })
}
const { plan, defaultLayout, routingNormalize, phys, emptyBlock, trigger } = vm.runInContext(
  '({plan:calibrationPlan,defaultLayout,routingNormalize,phys,emptyBlock,trigger})',
  ctx,
)
const equal = (actual, expected) => assert.deepEqual(structuredClone(actual), structuredClone(expected))
const layout = routingNormalize(defaultLayout(5, 5))
const zones = [0, 1, 3, 20, 9, 21]
const group = (selected, registrations = []) =>
  plan.group(zones, new Set(selected), new Map(registrations), layout)
const groups = group(
  [1, 20, 21, 9],
  [
    [phys(1), 2],
    [phys(9), 12],
  ],
)
equal(
  groups.map((g) => [g.z, g.digital, g.zones]),
  [
    [1, 2, [1]],
    [20, 0, [20, 21]],
    [9, 12, [9]],
  ],
)
assert(groups.every((g) => g.status === 'waiting' && !g.passes.length && !g.unpaired))
equal(group([]), [])
for (const d of [-1, 1.5, 13, '2']) assert.throws(() => group([1], [[phys(1), d]]), /digital/)
assert.throws(
  () =>
    group(
      [1, 9],
      [
        [phys(1), 2],
        [phys(9), 2],
      ],
    ),
  /digital/,
)
assert.throws(() => group([20, 21], [[phys(20), 1]]), /split/)
for (const z of [20, 21]) {
  assert.throws(() => group([z]), /split/)
  // The other pad was removed from the layout, but the cable is still split.
  const partial = structuredClone(layout)
  partial.rows = partial.rows.filter((r) => r.z !== (z === 20 ? 21 : 20))
  if (z === 20) partial.nc--
  else partial.nt--
  const [item] = plan.group([z], new Set([z]), new Map(), partial)
  assert(item.unpaired)
  item.initial = 26
  item.passes.push(new Map([[z, { delta: 1 }]]))
  equal(plan.decide(item, 26), { status: 'unpaired' })
}

assert.equal(plan.count, 5)
const hits = [95, 92, 94, 127, 93]
const soft = plan.assess(hits)
equal(soft, { hits, median: 94, peak: 127, delta: 1 })
assert.notEqual(soft.hits, hits)
const clipped = plan.assess([119, 127, 125, 127, 121])
assert.equal(clipped.delta, -1)
const normal = plan.assess([1, 110, 110, 118, 127])
assert.equal(normal.delta, 0)
for (const [take, delta] of [
  [[45, 46, 47, 48, 49], null],
  [[45, 46, 48, 49, 50], 1],
  [[70, 80, 90, 104, 120], 1],
  [[70, 80, 90, 105, 120], null],
  [[100, 105, 109, 118, 124], 1],
  [[100, 105, 109, 119, 124], 0],
])
  assert.equal(plan.assess(take).delta, delta)
for (const value of [0, 128, -1, 1.2, '90', null, NaN])
  assert.throws(() => plan.assess([92, 93, value, 94, 95]), /Invalid take/)
for (const take of [[], hits.slice(1), [...hits, 96]]) assert.throws(() => plan.assess(take), /Invalid take/)

const single = (initial, current, ...takes) =>
  plan.decide({ initial, zones: [1], passes: takes.map((take) => new Map([[1, take]])) }, current)
assert.throws(() => single(26, 26), /Invalid sensitivity/)
for (const value of [-1, 63, 1.5, '26', null]) assert.throws(() => single(26, value, normal))
equal(single(26, 26, normal), { status: 'ok' })
equal(single(26, 26, soft), { status: 'suggested', next: 27 })
equal(single(26, 26, clipped), { status: 'suggested', next: 25 })
equal(single(26, 27, soft, normal), { status: 'verified' })
equal(single(26, 27, soft, soft), { status: 'suggested', next: 28 })
equal(single(26, 28, soft, soft, soft), { status: 'manual' })
equal(single(26, 27, soft, clipped), { status: 'manual' })
equal(single(26, 25, clipped, soft), { status: 'manual' })
equal(single(0, 0, clipped), { status: 'limit' })
equal(single(62, 62, soft), { status: 'limit' })
const split = groups[1]
split.initial = 26
const pair = new Map([[20, soft]])
split.passes.push(pair)
equal(plan.decide(split, 26), { status: 'uneven' })
pair.set(21, clipped)
equal(plan.decide(split, 26), { status: 'split' })
pair.set(21, soft)
equal(plan.decide(split, 26), { status: 'suggested', next: 27 })

// A backup retains the original bytes across multiple adjustments. Before
// readback, both the previous and proposed sensitivity are plausible.
const journal = { kit: 4, dev: 16, bank: 2, time: Date.now(), entries: [] }
const a = { z: 20, digital: 0, bytes: emptyBlock(trigger[2][11]) }
a.bytes.splice(0, 5, 24, 26, 10, 3, 0)
const d = { z: 1, digital: 2, bytes: emptyBlock(trigger[2][14]) }
d.bytes[1] = 18
assert.equal(plan.previous(), null)
plan.save(journal, a, 27)
a.bytes[1] = 27
plan.save(journal, a, 28)
plan.save(journal, d, 17)
const saved = plan.previous()
equal(saved, journal)
assert.equal(saved.entries.length, 2)
const [entry, digital] = saved.entries
equal([entry.bytes[1], entry.before, entry.after], [26, 27, 28])
for (const raw of [26, 27, 28]) {
  a.bytes[1] = raw
  assert.equal(plan.restoreValue(entry, a), 26)
}
assert.equal(plan.restoreValue(digital, d), 18)
assert.throws(() => plan.restoreValue(digital, { ...d, digital: 1 }), /changed/)
assert.throws(() => plan.restoreValue(entry, { ...a, z: 21 }), /changed/)
a.bytes[1] = 29
assert.throws(() => plan.restoreValue(entry, a), /changed/)
a.bytes[1] = 28
a.bytes[2]++
assert.throws(() => plan.restoreValue(entry, a), /changed/)
a.bytes[2]--
full = true
assert.throws(() => plan.save(journal, a, 28), /Backup failed/)
assert.equal(plan.clear(), false)
equal(plan.previous(), saved)
full = false

// Reject malformed or duplicate recovery entries before touching the module.
const key = 'studio.triggerCalibration1'
storage.set(key, '{')
assert.equal(plan.previous(), null)
for (const invalid of [
  { kit: -1 },
  { bank: 8 },
  { dev: 15 },
  { dev: 32 },
  { time: 1.2 },
  { entries: null },
  { entries: [] },
  { entries: Array(13).fill(entry) },
  { entries: [entry, { ...entry, z: 21 }] },
  { entries: [null] },
  ...[{ z: 24 }, { digital: 13 }, { bytes: [] }, { before: 23 }, { after: 29 }, { after: '28' }].map(
    (bad) => ({ entries: [{ ...entry, ...bad }] }),
  ),
]) {
  storage.set(key, JSON.stringify({ ...saved, ...invalid }))
  assert.equal(plan.previous(), null)
}
storage.set(key, JSON.stringify(saved))
equal(plan.previous(), saved)
assert.equal(plan.clear(), true)
assert.equal(plan.previous(), null)
console.log('PASS | calibration groups, split pads, hit thresholds, limits, recovery and invalid backups')
