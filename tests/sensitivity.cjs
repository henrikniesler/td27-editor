'use strict'
// node tests/sensitivity.cjs
// Simulate RQ1 replies through the real packet handler. No MIDI ports opened.
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm')
const saved = []
const ctx = vm.createContext({
  setTimeout,
  clearTimeout,
  document: {
    querySelector() {
      return {}
    },
  },
  localStorage: {
    getItem() {
      return null
    },
    setItem(k, v) {
      saved.push([k, JSON.parse(v)])
    },
  },
})
ctx.window = ctx
for (const file of ['params', 'engine', 'editor', 'sensitivity']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', file + '.js'), 'utf8'), ctx, {
    filename: file + '.js',
  })
}
const { model, trigger, setup, packet, lookup, emptyBlock, link, join7, offline } = vm.runInContext(
  '({model:triggerAdjustment,trigger,setup,packet,lookup,emptyBlock,link,join7,offline})',
  ctx,
)
const a = trigger[2][11]
const b = emptyBlock(a)
b.splice(0, 5, 24, 26, 10, 3, 0)
const snap = { bank: 2, z: 21, digital: 0, a, bytes: b }
const edit = (o, n) => {
  const copy = b.slice()
  copy[o] = n
  return copy
}
assert.equal(model.address(2, 20, 0), a)
assert.equal(model.address(2, 21, 0), a)
assert.equal(model.address(0, 17, 0), trigger[0][9])
assert.equal(model.address(7, 1, 1), trigger[7][13])
assert.equal(model.address(7, 1, 12), trigger[7][24])
for (const args of [
  [-1, 0, 0],
  [8, 0, 0],
  [1, 24, 0],
  [1, -1, 0],
  [0, 2, 13],
  [0, 2, -1],
  [0.2, 0, 0],
  [0, 2.1, 1],
]) {
  assert.throws(() => model.address(...args))
}
for (const [o, n] of [
  [0, 12],
  [1, 63],
  [2, 33],
  [3, 32],
  [4, 8],
  [5, 1],
  [9, 1],
  [11, 1],
]) {
  assert.throws(() => model.changes(a, b, edit(o, n)))
}
assert(!model.valid(a, b.slice(1)))
assert(!model.valid(setup[1], [1]))
assert.equal(model.stats([90, 103, 127]).suggestion, null)
assert.equal(model.stats([54, 72, 61, 73, 71, 79]).suggestion, 1)
assert.equal(model.stats([125, 127, 116, 124, 127, 125]).suggestion, -1)
assert.equal(model.stats([118, 122, 110, 123, 126, 126]).suggestion, 0)
assert.equal(model.stats([64, 96]).mean, 80)
offline[a] = b.slice()
model.local(snap, edit(1, 27))
assert.equal(offline[a][1], 27)
assert.equal(saved[0][0], 'studio.offline')
assert.equal(saved[0][1][a][1], 27)
assert.throws(() => model.local(snap, edit(1, 28)))
assert.equal(saved.length, 1)
let bank = 2,
  data = b.slice(),
  ignore = false,
  interrupt = false,
  changeAfterFirst = false
const writes = []
link.verified = link.opened = true
link.send = (bytes) => {
  const addr = join7(bytes.slice(8, 12))
  if (bytes[7] === 17) {
    const reply = addr === setup[1] ? [bank] : data
    assert.equal(join7(bytes.slice(12, 16)), reply.length)
    if (addr !== setup[1] && reply.length > 1) {
      link.msg(packet(link.dev, 18, addr, reply.slice(0, 4)))
      link.msg(packet(link.dev, 18, addr + 4, reply.slice(4)))
    } else link.msg(packet(link.dev, 18, addr, reply))
  } else {
    assert.equal(bytes[7], 18)
    const offset = addr - lookup(addr).addr,
      values = bytes.slice(12, -2)
    assert.equal(values.length, 1)
    writes.push([addr, values[0]])
    if (!ignore) data[offset] = values[0]
    if (changeAfterFirst) bank = 6
  }
}
function check() {
  if (interrupt) throw Error('interrupted')
}
async function test() {
  const initial = await model.read(20, 0, check)
  assert.equal(initial.a, a)
  assert.deepEqual([...initial.bytes], [...b])
  await assert.rejects(model.send(snap, edit(1, 27), check), /protected/)
  link.arm = true
  assert.throws(() => model.local({ ...snap, bytes: edit(1, 27) }, b))
  interrupt = true
  await assert.rejects(model.send(snap, edit(1, 27), check), /interrupted/)
  interrupt = false
  bank = 6
  await assert.rejects(model.send(snap, edit(1, 27), check), /changed/)
  bank = 2
  data[2] = 9
  await assert.rejects(model.send(snap, edit(1, 27), check), /changed/)
  assert.equal(writes.length, 0)
  data = b.slice()
  const draft = edit(1, 25)
  draft[3] = 4
  const result = await model.send(snap, draft, check)
  assert.deepEqual([...result.bytes], [...draft])
  assert.deepEqual(writes, [
    [a + 1, 25],
    [a + 3, 4],
  ])
  data = b.slice()
  changeAfterFirst = true
  await assert.rejects(model.send(snap, draft, check), /changed/)
  assert.equal(writes.length, 3)
  changeAfterFirst = false
  ignore = true
  bank = 2
  data = b.slice()
  await assert.rejects(model.send(snap, edit(1, 25), check), /differ/)
  assert.equal(writes.length, 4)
  ignore = false
  const digital = model.address(2, 1, 2)
  data = emptyBlock(digital)
  data[27] = 8
  const digitalSnap = await model.read(1, 2, check)
  const updated = data.slice()
  updated[1] = 62
  const actual = await model.send({ ...digitalSnap, z: 1, digital: 2 }, updated, check)
  assert.deepEqual(writes.at(-1), [digital + 1, 62])
  assert.equal(actual.bytes[27], 8)
  console.log(
    'PASS | split and digital sensitivity, offline save, limits, stale changes, bank switch, interrupted write and readback',
  )
}
test().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
