'use strict'
// Simulate a TD-27 through the editor's actual RQ1, DT1 and packet parser.
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm')
const ctx = vm.createContext({
  setTimeout,
  clearTimeout,
  document: { querySelector: () => ({}) },
  localStorage: { getItem: () => null },
})
ctx.window = ctx
const run = (source) => vm.runInContext(source, ctx)
for (const name of ['names', 'params', 'engine', 'editor', 'sensitivity', 'calibration-midi']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', name + '.js'), 'utf8'), ctx, {
    filename: name + '.js',
  })
}
const { S, link, setup, trigger, packet, join7, emptyBlock, lookup, calibrationMidi } = run(
  '({S,link,setup,trigger,packet,join7,emptyBlock,lookup,calibrationMidi})',
)
assert.throws(calibrationMidi)
const { hw, m } = run(`
  S.kit=liveKit=4
  S.live=link.opened=link.verified=link.busy=true
  db=hw=makeKit(4)
  ;({hw,m:K().m})
`)
const bank = 3,
  a = trigger[bank][11],
  d = trigger[bank][14]
const moduleData = {
  0: [S.kit],
  [m]: hw[m].slice(),
  [setup[1]]: [bank],
  [a]: emptyBlock(a),
  [d]: emptyBlock(d),
}
moduleData[a].splice(0, 5, 24, 16, 8, 7, 3)
moduleData[d][27] = 9
const requests = [],
  writes = []
let afterRequest, afterWrite
link.send = (p) => {
  const addr = join7(p.slice(8, 12))
  if (p[7] === 17) {
    requests.push(addr)
    const b = moduleData[addr]
    assert.equal(join7(p.slice(12, 16)), b.length)
    if (afterRequest?.(addr) === false) return
    if (addr === m) {
      // The kit MIDI block arrives in two data packets.
      link.msg(packet(link.dev, 18, addr, b.slice(0, 128)))
      link.msg(packet(link.dev, 18, addr + 128, b.slice(128)))
    } else link.msg(packet(link.dev, 18, addr, b))
  } else {
    assert.equal(p[7], 18)
    const base = lookup(addr).addr,
      bytes = p.slice(12, -2)
    assert.equal(addr - base, 1)
    assert.equal(bytes.length, 1)
    writes.push([addr, bytes[0]])
    moduleData[base][1] = bytes[0]
    afterWrite?.()
  }
}
async function test() {
  const midi = calibrationMidi()
  assert.equal(midi.slot, 4)
  assert.equal(midi.bank, undefined)
  assert.equal(midi.zone(29, 9), 20)
  assert.equal(midi.zone(30, 9), 21)
  assert.equal(midi.zone(30, 10), -1)
  assert.equal(midi.zone(128, 9), -1)
  assert.equal(midi.zone(42, 9), 9)
  assert.equal(midi.zone(44, 9), -1)
  assert.equal(midi.zone(39, 9), -1)
  const first = await midi.read(20)
  assert.equal(midi.bank, bank)
  assert.equal(first.a, a)
  assert.equal(first.z, 20)
  assert.notEqual(first.bytes, hw[a])
  assert.deepEqual([...first.bytes], [...moduleData[a]])
  assert(requests.indexOf(m) < requests.indexOf(a) && requests.lastIndexOf(m) > requests.indexOf(a))
  assert(requests.indexOf(0) < requests.indexOf(a) && requests.lastIndexOf(0) > requests.indexOf(a))
  const second = await midi.read(21)
  assert.equal(second.a, first.a)
  assert.equal(second.z, 21)
  await assert.rejects(midi.set(first, 17), /locked/)
  link.arm = true
  for (const raw of [-1, 63, 12.5, '18', null]) await assert.rejects(midi.set(second, raw))
  const original = moduleData[a].slice()
  await assert.rejects(
    midi.set(first, 17, () => {
      throw Error('Cannot save backup')
    }),
    /backup/,
  )
  assert.equal(writes.length, 0)
  const changed = midi.set(first, 17)
  first.bytes[2]++
  const updated = await changed
  assert.deepEqual(writes, [[a + 1, 17]])
  original[1] = 17
  assert.deepEqual([...moduleData[a]], [...original])
  assert.deepEqual([...hw[a]], [...original])
  assert.deepEqual([...updated.bytes], [...original])
  await assert.rejects(midi.set(second, 18)) // earlier reading on opposite half of splitter
  const digital = await midi.read(1, 2)
  assert.equal(digital.a, d)
  const result = await midi.set(digital, 62)
  assert.equal(result.bytes[27], 9)
  assert.deepEqual(writes, [
    [a + 1, 17],
    [d + 1, 62],
  ])

  moduleData[0][0] = 5
  await assert.rejects(midi.set(updated, 18), /Kit/)
  moduleData[0][0] = 4
  moduleData[setup[1]][0] = 5
  moduleData[trigger[5][11]] = original.slice()
  await assert.rejects(midi.set(updated, 18), /bank/)
  await assert.rejects(midi.read(20), /bank/)
  moduleData[setup[1]][0] = bank
  moduleData[a][2]++
  await assert.rejects(
    midi.set(updated, 18, () => assert.fail('Overwrote previous backup before preflight')),
    /changed/,
  )
  moduleData[a][2]--
  moduleData[m][3]++
  await assert.rejects(midi.set(updated, 18), /MIDI/)
  moduleData[m][3]--
  afterRequest = (addr) => {
    if (addr === a) moduleData[m][3]++
  }
  await assert.rejects(midi.read(20), /MIDI/)
  moduleData[m][3]--
  const abandoned = calibrationMidi()
  afterRequest = null
  const pending = await abandoned.read(20)
  afterRequest = (addr) => {
    if (addr === a) abandoned.cancel()
  }
  await assert.rejects(abandoned.set(pending, 18))
  afterRequest = null
  assert.equal(abandoned.zone(29, 9), -1)
  await assert.rejects(abandoned.read(20))
  assert(link.verified && link.opened && !link.cancel && !link.pending)
  assert.equal(writes.length, 2)

  for (const [cause, reset] of [
    ['guard++', 'guard--'],
    ['link.ch=1', 'link.ch=9'],
    ['link.dev=17', 'link.dev=16'],
    ['liveKit=3', 'liveKit=4'],
    ['link.verified=false', 'link.verified=true'],
    ['queuedKit=4', 'queuedKit=undefined'],
    ['usbStudio={state:{running:true}}', 'usbStudio=null'],
    ['learnSession={}', 'learnSession=null'],
    ['db=offline', 'db=hw'],
    ['link.cancel=true', 'link.cancel=false'],
  ]) {
    run(cause)
    assert.throws(() => midi.check())
    assert.equal(midi.zone(29, 9), -1)
    run(reset)
  }
  hw[m][3]++
  assert.equal(midi.zone(29, 9), -1)
  hw[m][3]--
  // Lost readback cannot produce a successful result or repeat the write.
  afterWrite = () => {
    afterRequest = (addr) => {
      if (addr !== a) return
      link.pending.fail(Error('Readback lost'))
      return false
    }
  }
  await assert.rejects(midi.set(updated, 18), /Readback lost/)
  assert.equal(hw[a][1], 17)
  assert.equal(moduleData[a][1], 18)
  assert.equal(writes.length, 3)
  afterRequest = afterWrite = null
  assert.equal((await midi.read(20)).bytes[1], 18)
  hw[m].splice(4, 4, ...hw[m].slice(0, 4))
  assert.equal(calibrationMidi().zone(36, 9), -1)
  console.log(
    'PASS | guarded sensitivity, split and digital inputs, MIDI map, bank, stale reads, cancellation and lost readback',
  )
}
test().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
