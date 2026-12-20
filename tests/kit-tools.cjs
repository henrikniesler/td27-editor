'use strict'
// node tests/kit-tools.cjs
// Exercise both dialogs' real comparison and commit paths, with no module I/O.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const writes = [],
  backups = []
let storageFull = false
const context = vm.createContext({
  document: { addEventListener() {} },
  localStorage: {
    getItem: () => null,
    setItem(key, value) {
      if (storageFull) throw Error('Quota')
      writes.push({ key, value })
    },
  },
  kitHistory: {
    async checkpoint(slot, reason) {
      backups.push([slot, reason])
      return true
    },
  },
})
context.window = context
for (const name of ['names', 'params', 'engine', 'editor', 'views', 'routing', 'layout', 'kit-tools']) {
  const script = fs.readFileSync(path.join(__dirname, '..', 'ui', name + '.js'), 'utf8')
  vm.runInContext(script, context, { filename: name + '.js' })
}
const {
  S,
  link,
  hw,
  offline,
  kits,
  makeKit,
  pack,
  put,
  readField,
  fields,
  kitToolSnapshot: snap,
  kitVersionSnapshot,
  kitDifferences: diff,
  kitWholePad,
  commitKitEdits: save,
} = vm.runInContext(
  '({S,link,hw,offline,kits,makeKit,pack,put,readField,fields,kitToolSnapshot,kitVersionSnapshot,kitDifferences,kitWholePad,commitKitEdits})',
  context,
)
const [a, b, c] = kits
const stage = (source, slot, options) => {
  const target = snap(slot)
  return { target, rows: diff(source, target, options) }
}
const assertBytes = (actual, expected) => assert.deepEqual([...actual], [...expected])
async function test() {
  Object.assign(offline, makeKit(0), makeKit(1), makeKit(2))
  const origin = a.inst[0][1],
    dest = b.inst[0][21],
    common = a.common[1],
    out = b.common[21]
  // Snare head with a second layer and two optional processors. Destination
  // is the fifth cymbal on AUX 2 Rim. AUX 2 Head is a different mono pad.
  put(offline[a.inst[1][1]], 0, pack(4, 499))
  offline[a.inst[1][1]][8] = 1
  offline[common][7] = 1
  offline[common][8] = 3
  put(offline[common], 9, pack(4, 122))
  put(offline[common], 42, pack(4, 130))
  offline[common][13] = 1
  offline[a.pad[1]][1] = 1
  offline[b.m][116] = 9
  const source = snap(0),
    before = snap(1).blocks
  assert.equal(kitWholePad(1, 21), false)
  assert.equal(kitWholePad(1, 3), true)
  assert.equal(kitWholePad(1, 15), false)
  assert.throws(() => stage(source, 1, { from: 1, to: 21, whole: true }), /split/)
  const opts = { from: 1, to: 21 }
  const batch = [stage(source, 1, opts), stage(source, 2, opts)]
  assert.equal(
    batch[0].rows.some((r) => r.shared),
    false,
  )
  assert(batch[0].rows.some((r) => r.group.includes('Aux 2') && r.group.includes('Rim')))
  assert.equal(await save(source, batch, 'copy'), 2)
  assert.deepEqual(backups, [
    [1, 'copy'],
    [2, 'copy'],
  ])
  assert.equal(writes.length, 1)
  assert.equal(writes[0].key, 'studio.offline')
  assert.equal(writes[0].value, JSON.stringify(offline))
  assertBytes(offline[dest].slice(0, 4), offline[origin].slice(0, 4))
  assertBytes(offline[dest].slice(4, 8), before[dest].slice(4, 8))
  assertBytes(offline[b.inst[1][21]].slice(0, 4), pack(4, 499))
  assert.equal(offline[b.inst[1][21]][8], 1)
  for (const entry of fields(a.v[0][1], offline)) {
    assert.equal(readField(offline[b.v[0][21]], entry), readField(offline[a.v[0][1]], entry))
  }
  assertBytes(offline[out].slice(7, 13), offline[common].slice(7, 13))
  assertBytes(offline[out].slice(42, 46), offline[common].slice(42, 46))
  assert.equal(offline[out][13], 0)
  for (const addr of [b.c, b.m, b.common[20], b.inst[0][20], b.v[0][20], b.pad[10]])
    assertBytes(offline[addr], before[addr])
  assert.equal(await save(source, [stage(source, 1, opts)], 'copy'), 0)
  assert.equal(backups.length, 2)
  const withMix = stage(source, 1, { ...opts, level: true, eq: true, comp: true })
  assert(withMix.rows.some((r) => r.shared))
  await save(source, [withMix], 'copy')
  assert.equal(offline[out][13], 1)
  assert.equal(offline[b.pad[10]][1], 1)
  assertBytes(offline[dest].slice(4, 8), offline[origin].slice(4, 8))
  const full = stage(source, 3, { from: 1, to: 3, whole: true })
  assert.equal(full.target.demo, true)
  assert(!offline[kits[3].c])
  await save(source, [full], 'copy')
  assert.equal(backups.length, 3)
  for (let offset = 0; offset < 2; offset++)
    assertBytes(offline[kits[3].inst[0][3 + offset]].slice(0, 4), offline[a.inst[0][1 + offset]].slice(0, 4))

  // Select exactly one comparison row. Keep the rest of the kit untouched.
  const comparison = stage(source, 1)
  assert(comparison.rows.some((r) => r.group === 'MIDI' && !r.parts.length))
  const fade = comparison.rows.find((r) => r.name === 'Layer fade range' && r.group.includes('Snare'))
  assert.equal(fade.parts.length, 2)
  const beforeCompare = snap(1).blocks
  await save(source, [{ ...comparison, rows: [fade] }], 'compare')
  assert.deepEqual(backups.at(-1), [1, 'compare'])
  for (const addr of b.all) if (addr !== b.common[1]) assertBytes(offline[addr], beforeCompare[addr])
  assertBytes(offline[b.common[1]].slice(9, 13), offline[common].slice(9, 13))
  assertBytes(offline[b.common[1]].slice(42, 46), offline[common].slice(42, 46))
  const tuned = stage(source, 1)
  const tuning = tuned.rows.find((r) => r.group === 'Snare · Head' && r.name.endsWith('Tuning'))
  assert(tuning)
  await save(source, [{ ...tuned, rows: [tuning] }], 'compare')
  assertBytes(offline[b.inst[0][1]], beforeCompare[b.inst[0][1]])
  assert(!stage(source, 1).rows.some((r) => r.name === tuning.name && r.group === tuning.group))
  const changedModel = stage(source, 1).rows.find(
    (r) => r.name.includes('Instrument + V-Edit') && r.parts[0][0] === dest,
  )
  assert(changedModel.parts.some(([addr]) => addr === b.v[0][21]))
  // Type changes must include the newly active range of effect controls.
  offline[b.fx[0]] = offline[b.fx[1]].slice()
  const fx = stage(source, 1)
  const type = fx.rows.find((r) => r.group === 'MFX 1' && r.name.startsWith('Type'))
  assert(type.parts.length > 1)
  await save(source, [{ ...fx, rows: [type] }], 'compare')
  assert(!stage(source, 1).rows.some((r) => r.group === 'MFX 1'))
  S.lang = 'de'
  assert(stage(source, 1).rows.some((r) => r.group === 'Kitname'))
  S.lang = 'en'

  const plans = [stage(source, 1), stage(source, 2)]
  const unchanged = JSON.stringify(offline),
    count = writes.length
  const backup = context.kitHistory.checkpoint
  context.kitHistory.checkpoint = async (slot) => slot !== 2
  await assert.rejects(save(source, plans, 'compare'), /Backup/)
  assert.equal(JSON.stringify(offline), unchanged)
  context.kitHistory.checkpoint = backup
  storageFull = true
  await assert.rejects(save(source, plans, 'compare'), /Storage/)
  storageFull = false
  assert.equal(JSON.stringify(offline), unchanged)
  context.kitHistory.checkpoint = async () => {
    offline[c.c][0] = 42
    return true
  }
  await assert.rejects(save(source, plans, 'compare'), /changed/)
  assert.equal(offline[c.c][0], 42)
  assert.equal(writes.length, count)
  context.kitHistory.checkpoint = backup
  offline[kits[4].c] = offline[c.c].slice()
  assert.throws(() => snap(4), /complete/)
  offline[c.inst[1][1]][8] = 1
  put(offline[c.inst[1][1]], 0, pack(4, 500))
  const invalid = snap(2)
  await assert.rejects(save(invalid, [stage(invalid, 1)], 'compare'), /User Sample/)
  // An older version of the same kit may supply a single row or serve as
  // source for many kits. It can never become a write destination.
  const saved = {
    blocks: snap(0).blocks,
    title: 'Archived <Snare>',
    date: '12/20/2026',
    slot: 0,
  }
  saved.blocks[common][7] = 0
  saved.blocks[common][13] = 0
  saved.blocks[a.c][0] = 90
  saved.blocks[a.m][116] = 8
  assert.throws(() => kitVersionSnapshot({ ...saved, slot: 1 }), /offline/)
  assert.throws(() => kitVersionSnapshot({ ...saved, blocks: { ...saved.blocks, [b.c]: offline[b.c] } }))
  const damaged = structuredClone(saved)
  delete damaged.blocks[a.c]
  assert.throws(() => kitVersionSnapshot(damaged))
  const version = kitVersionSnapshot(saved)
  saved.blocks[common][7] = 1
  assert.equal(version.blocks[common][7], 0)
  assert.throws(() => (version.blocks[common][7] = 1))
  const diffFromVersion = stage(version, 0)
  const eqOnly = diffFromVersion.rows.find((row) =>
    row.parts.some(([addr, offset]) => addr === common && offset === 13),
  )
  assert(eqOnly)
  const previous = snap(0).blocks
  await assert.rejects(save(source, [{ target: version, rows: [eqOnly] }], 'compare'), /destination/)
  await save(version, [{ target: snap(0), rows: [eqOnly] }], 'compare')
  assert.deepEqual(backups.at(-1), [0, 'compare'])
  assert.equal(offline[common][13], 0)
  assert.equal(offline[common][7], 1)
  for (const addr of a.all) if (addr !== common) assertBytes(offline[addr], previous[addr])
  await assert.rejects(save(version, [diffFromVersion], 'compare'), /changed/)
  const batchFromVersion = [0, 1].map((i) => stage(version, i, { from: 1, to: 1 }))
  const beforeCopy = JSON.stringify(offline)
  const writeCount = writes.length
  context.kitHistory.checkpoint = async (slot) => slot === 0
  await assert.rejects(save(version, batchFromVersion, 'copy'), /Backup/)
  context.kitHistory.checkpoint = async () => (link.opened = true)
  await assert.rejects(save(version, batchFromVersion, 'copy'), /changed/)
  assert.throws(() => kitVersionSnapshot(saved), /offline/)
  link.opened = false
  context.kitHistory.checkpoint = backup
  assert.equal(JSON.stringify(offline), beforeCopy)
  assert.equal(writes.length, writeCount)
  assert.equal(await save(version, batchFromVersion, 'copy'), 2)
  assert.deepEqual(backups.slice(-2), [[0, 'copy'], [1, 'copy']])
  assert.equal(offline[common][7], 0)
  assert.equal(offline[b.common[1]][7], 0)
  assertBytes(offline[a.c], previous[a.c])
  assertBytes(offline[a.m], previous[a.m])
  assert.equal(version.blocks[common][7], 0)
  const otherZone = stage(version, 1, { from: 1, to: 0 })
  vm.runInContext('guard++', context)
  await assert.rejects(save(version, [otherZone], 'copy'), /changed/)
  console.log('PASS | historical source, same-slot selective edits, multi-kit copy, backup and connection guards')
  // A connected module can only supply the snapshot.
  S.live = true
  assert.throws(() => kitVersionSnapshot(saved), /offline/)
  await assert.rejects(save(version, [otherZone], 'copy'), /changed/)
  Object.assign(hw, makeKit(0))
  const original = JSON.stringify(hw),
    live = snap(0, true)
  link.send = () => assert.fail('Attempted hardware write')
  await save(live, [stage(live, 1, { from: 0, to: 0 })], 'copy')
  assert.equal(JSON.stringify(hw), original)
  await assert.rejects(save(snap(0), [{ target: live, rows: plans[0].rows }], 'compare'), /destination/)
  console.log(
    'Kit tools passed: split zones, layers, effects, selective comparison, atomic backups, persistence and live read-only source.',
  )
}
test().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
