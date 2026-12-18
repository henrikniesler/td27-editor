'use strict'
// Exercise MIDI Learn via real note messages, RQ1 requests and split DT1 replies.
// Render functions are replaced, so no browser or audio device is required.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const saved = new Map(),
  requests = [],
  violations = []
let respond
const c = vm.createContext({
  structuredClone,
  setTimeout,
  clearTimeout,
  console,
  document: { addEventListener() {} },
  localStorage: {
    getItem: (key) => saved.get(key),
    setItem: (key, value) => saved.set(key, value),
  },
  chrome: {
    webview: {
      addEventListener() {},
      postMessage(m) {
        if (m.cmd !== 'send' || m.bytes[7] !== 17) {
          violations.push(m)
          throw Error('Expected only Roland RQ1')
        }
        respond(m.bytes)
      },
    },
  },
})
c.window = c
const run = (code) => vm.runInContext(code, c)
for (const name of [
  'names',
  'params',
  'engine',
  'editor',
  'routing',
  'layout',
  'presets',
  'voice',
  'learn',
  'sequence',
]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', name + '.js'), 'utf8'), c, {
    filename: name + '.js',
  })
}
run(
  'let lastMove, renders=0; const dlg={open:false};function renderStatus(){} function render(){renders++};toast=()=>{};paintLearnState=paintLearnKit=()=>{};prep();layout=positionedLayout(layout);liveKit=S.kit;link.opened=link.verified=S.live=true',
)
const { link, k, plan, pack, packet, join7, put, act, hit, initial, map } = run(
  '({link,k:K(),plan:learnPlan,pack,packet,join7,put,act:learnAction,hit:captureLearnHit,initial:layout,map:db[K().m].slice()})',
)
const original = JSON.stringify(initial)
const cleared = run('defaultLayout(3,3)')
const where = (d) => Array.from(d.rows, (row) => row.z)
assert.equal(plan(cleared, 3, 4, false).kind, 'same')
assert.equal(plan(cleared, 3, 4, true).next.rows[0].z, 4)
assert.equal(plan(cleared, 5, 4, false).target, 3)
assert.equal(plan(cleared, 15, 17).kind, 'same')
assert.equal(plan(initial, 20, 21).kind, 'swap')
assert.equal(plan(initial, 9, 10).kind, 'same')
assert.equal(plan(initial, 20, 1).kind, 'fixed')
assert.equal(plan(initial, 1, 20).kind, 'fixed')
const arm = (z) => run('learnSession={d:layout,kit:S.kit,ch:link.ch,session:guard,z:' + z + '}')
const input = (bytes) => link.msg(Array.from(bytes))
let inside
respond = (bytes) => {
  const addr = join7(bytes.slice(8, 12)),
    n = join7(bytes.slice(12, 16))
  requests.push([addr, n])
  queueMicrotask(() => {
    if (inside) inside()
    if (addr === 0 && n === 1) input(packet(link.dev, 18, 0, [k.i]))
    else if (addr === k.m && n === 164) {
      input(packet(link.dev, 18, addr, map.slice(0, 128)))
      input(packet(link.dev, 18, addr + 128, map.slice(128)))
    } else throw Error('Unexpected MIDI read')
  })
}
async function testSequence() {
  // Advance a virtual clock for rebounds, independent steps and kick gestures.
  run('let now=1000; Date.now=()=>now')
  const strike = async (n, ms = 550) => {
    run('now+=' + ms)
    input([0x99, n, 106])
    await new Promise((resolve) => setImmediate(resolve))
  }
  const go = (z = 20) => {
    const q = arm(z)
    act('learnAll')
    assert.equal(q.z, 0)
    return q
  }
  const preview = run('sequencePlan')
  run('layout=positionedLayout(defaultLayout())')
  const before = JSON.stringify(run('layout'))
  const snapshot = saved.get('studio.layout')
  put(map, 104, pack(4, 30))
  const q = go()
  assert.deepEqual(Array.from(q.all.order), [0, 1, 3, 5, 7, 18, 20, 9, 11, 13, 22, 15, 21])
  await strike(38) // fixed Kick cannot move to Snare
  assert.equal(q.z, 0)
  await strike(36)
  await strike(38, 50) // ignore cross-trigger from the last hit
  assert.equal(q.z, 1)
  await strike(38)
  await strike(48)
  await strike(48) // duplicate target is not a second pad
  assert.equal(q.z, 5)
  await strike(36)
  await strike(36, 300)
  await strike(36, 300)
  assert.equal(q.z, 7)
  assert.equal(q.all.hits.has(5), false)
  for (const n of [43, 27, 30, 46, 49, 57, 31, 51, 29]) await strike(n)
  assert(q.all.review)
  assert.equal(q.all.hits.size, 12)
  await strike(45)
  assert(q.all.review && !q.all.hits.has(5))
  act('learnRedo', 5)
  await strike(45)
  assert.equal(q.all.hits.size, 13)
  assert(q.all.review)
  const expected = [3, 5, 7, 18, 21, 11, 13, 22, 15, 20]
  assert.deepEqual(where(preview(q.all).next), expected)
  assert.equal(JSON.stringify(run('layout')), before)
  assert.equal(saved.get('studio.layout'), snapshot)
  // Recheck even the very first strike before committing the set.
  put(map, 0, pack(4, 111))
  await act('learnApplyAll')
  assert(q.issue && q.all.fixing && q.z === 0)
  assert.equal(JSON.stringify(run('layout')), before)
  await strike(111)
  await act('learnApplyAll')
  assert.equal(q.done, 13)
  assert.equal(q.z, 21)
  assert.deepEqual(where(run('layout')), expected)
  assert.equal(saved.get('studio.previousLayout'), before)
  const after = saved.get('studio.layout')
  const other = go()
  await strike(111)
  await strike(38)
  await strike(50)
  assert.deepEqual(Array.from(preview(other.all).pending), [3])
  // A new rim is unresolved until the review. No silent split.
  while (!other.all.review) act('learnSkip')
  await act('learnApplyAll')
  assert(other.all.review)
  const rim = other.all.hits.get(3)
  rim.pair = true
  assert.equal(preview(other.all).next.rows[0].z, 4)
  rim.pair = false
  rim.target = 3
  assert.equal(preview(other.all).next.rows[0].z, 3)
  inside = () => {
    inside = null
    run('endPadLearn()')
  }
  await act('learnApplyAll')
  assert.equal(saved.get('studio.layout'), after)
  // Every size, including no movable pads. Cycle all movable inputs
  // between pads while retaining their positions, order and custom labels.
  const { create, capture } = run('({create:newSequence,capture:sequenceStrike})')
  for (let nt = 0; nt <= 6; nt++)
    for (let nc = 0; nc <= 6; nc++) {
      const d = run('positionedLayout(defaultLayout(' + nt + ',' + nc + '))')
      d.left = true
      for (const row of d.rows) row.name = 'Custom'
      const original = JSON.stringify(d)
      const batch = { all: create(d, 1), z: 0 }
      const rotated = where(d)
      if (rotated.length) rotated.push(rotated.shift())
      for (const z of batch.all.order) {
        assert.equal(batch.z, z)
        const idx = d.rows.findIndex((row) => row.z === z)
        capture(batch, { zone: idx < 0 ? z : rotated[idx] }, 1000)
      }
      assert(batch.all.review)
      assert.equal(batch.all.hits.size, nt + nc + 3)
      const result = preview(batch.all).next
      assert.deepEqual(where(result), rotated)
      assert.equal(JSON.stringify(d), original)
      result.rows.forEach((row, i) =>
        assert.deepEqual({ ...row, z: d.rows[i].z }, structuredClone(d.rows[i])),
      )
      assert(result.left)
    }
  console.log(
    'PASS | guided sequence, 49 layouts, cross-family swaps, kick skip, replay, cable review, stale note, cancel',
  )
}
async function test() {
  const q = arm(20)
  input([0x99, 30, 0])
  input([0x89, 30, 64])
  input([0xb9, 4, 50])
  input([0xa9, 30, 101])
  assert.equal(requests.length, 0)
  input([0x99, 30, 90])
  input([0x99, 29, 100])
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(q.hit.zone, 21)
  assert.deepEqual(requests, [
    [0, 1],
    [k.m, 164],
    [0, 1],
  ])
  assert.equal(saved.size, 0)
  // Note changed on the module before confirmation. Do not apply a stale match.
  put(map, 104, pack(4, 110))
  await act('learnUse')
  assert.equal(saved.size, 0)
  assert(q.issue)
  assert.equal(q.hit, null)
  await hit(110, 9, 95)
  assert.equal(q.hit.zone, 21)
  await act('learnUse')
  assert.equal(JSON.stringify(initial), original)
  const d = JSON.parse(saved.get('studio.layout'))
  assert.deepEqual(where(d), [3, 5, 7, 18, 21, 11, 13, 22, 15, 20])
  assert.equal(JSON.stringify(run('layout')), JSON.stringify(d))
  // Escape while a request is in flight must also cancel acceptance.
  arm(21)
  await hit(29, 9, 100)
  inside = () => {
    inside = null
    run('endPadLearn()')
  }
  await act('learnUse')
  assert.equal(JSON.stringify(run('layout')), JSON.stringify(d))
  const inactive = arm(7)
  const count = requests.length
  link.verified = false
  await hit(48, 9, 111)
  assert(!inactive.hit)
  assert.equal(requests.length, count)
  link.verified = true
  await testSequence()
  assert.deepEqual(violations, [])
  assert.equal(link.pending, null)
  assert.equal(link.arm, false)
  assert(!link.busy)
  console.log('PASS | per-pad learn, RQ1 only, split DT1, swaps, stale kit map, cancel, no writes')
}
test().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
