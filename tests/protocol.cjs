'use strict'
// Run with node tests/protocol.cjs [path/to/testDump.json]. No Windows, audio,
// network or MIDI access. The optional JSON is {kind:"module",blocks:[
// {address:[a,b,c,d],data:[...]}, ...]} with all 14,337 complete v2 blocks.
// Reference: https://static.roland.com/assets/media/pdf/TD-27_MIDI_Imple_eng04_W.pdf
// In particular: SysEx in sections 1–2, parameter map in section 3 and
// the two worked examples in section 4. All kit/zone indexes below are zero-based.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const messages = []
const context = vm.createContext({
  console,
  t: (en) => en,
  clearTimeout,
  // Accelerate inter-request spacing only. Keep real request timeouts.
  setTimeout: (callback, ms) => (ms < 100 ? queueMicrotask(callback) : setTimeout(callback, ms)),
  chrome: { webview: { postMessage: (m) => messages.push(structuredClone(m)) } },
})
context.window = context
for (const name of ['names.js', 'params.js', 'engine.js']) {
  const script = fs.readFileSync(path.join(__dirname, '..', 'ui', name), 'utf8')
  vm.runInContext(script, context, { filename: name })
}
const e = vm.runInContext(
  '({link,checksum,split7,join7,lookup,blocks,kits,sets,trigger,setup,packet,pack,unpack,' +
    'fields,readField,full,makeKit,setData,stepsOf,textAt,midiNote,midiCh,matchHit,put})',
  context,
)
const link = e.link
const hex = (text) => Array.from(Buffer.from(text.replace(/\s/g, ''), 'hex'))
const equal = (actual, expected, msg) => assert.deepEqual(structuredClone(actual), expected, msg)
const key = (address) => address.join('.')
const check = (data) => (128 - data.reduce((sum, n) => (sum + n) % 128, 0)) % 128
function frame(dev, op, address, body) {
  return [240, 65, dev, 0, 0, 0, 99, op, ...address, ...body, check([...address, ...body]), 247]
}

// Build an independent, byte-addressed directory, including carry at kit 65.
const expected = new Map()
function add(address, type, n) {
  assert(!expected.has(key(address)))
  expected.set(key(address), { type, n })
}
add([0, 0, 0, 0], 'Current', 1)
add([1, 0, 0, 0], 'SetupOutput', 58)
add([1, 0, 1, 0], 'SetupControl', 1)
add([1, 0, 2, 0], 'Click', 7)
add([1, 0, 3, 0], 'SetupMisc', 5)
for (let bank = 0; bank < 8; bank++) {
  add([2, bank, 0, 0], 'TrigMisc', 70)
  for (let i = 0; i < 12; i++) {
    add([2, bank, i + 1, 0], 'TrigAnalog', 12)
    add([2, bank, i + 13, 0], 'TrigDigital', 28)
  }
}
for (let i = 0; i < 32; i++) add([3, Math.floor(i / 8), 16 * (i % 8), 0], 'SetListParams', 88)
for (let index = 0; index < 100; index++) {
  const a = index < 64 ? 4 : 5,
    b = (index % 64) * 2
  for (const [offset, type, n] of [
    [0, 'KitCommon', 52],
    [1, 'KitMidi', 164],
    [3, 'KitMasterComp', 23],
    [4, 'KitMasterEQ', 19],
    [16, 'KitMfx', 134],
    [18, 'KitMfx', 134],
    [20, 'KitMfx', 134],
  ])
    add([a, b, offset, 0], type, n)
  for (let i = 0; i < 24; i++) {
    add([a, b, 32 + i, 0], 'KitPadCommon', 46)
    add([a, b, 64 + i, 0], 'KitPadInst', 27)
    add([a, b, 96 + i, 0], 'KitPadInst', 27)
    add([a, b + 1, i, 0], 'KitPadVEdit', 33)
    add([a, b + 1, 32 + i, 0], 'KitPadVEdit', 33)
  }
  for (let i = 0; i < 12; i++) add([a, b + 1, 64 + i, 0], 'KitPad', 11)
  add([a, b + 1, 96, 0], 'KitRoom', 86)
  add([a, b + 1, 112, 0], 'KitOverhead', 83)
}

function checkLayout() {
  assert.equal(e.blocks.length, 14337)
  assert.equal(expected.size, e.blocks.length)
  for (const { addr, len, type } of e.blocks) {
    const bytes = Array.from(e.split7(addr))
    assert.deepEqual(expected.get(key(bytes)), { type, n: len }, key(bytes))
    assert.equal(e.join7(bytes), addr)
    assert.equal(e.lookup(addr).addr, addr)
    assert.equal(e.lookup(addr + len - 1).addr, addr)
    assert.notEqual(e.lookup(addr + len)?.addr, addr)
  }
  assert.equal(new Set(e.blocks.map((b) => b.addr)).size, expected.size)
  assert.equal(e.lookup(-1), null)
  for (let i = 0; i < 100; i++) {
    const kit = e.kits[i]
    assert.equal(new Set(kit.all).size, 141)
    equal(e.split7(kit.c), [i < 64 ? 4 : 5, 2 * (i % 64), 0, 0])
    equal(e.split7(kit.oh), [i < 64 ? 4 : 5, 2 * (i % 64) + 1, 112, 0])
  }
  equal(e.split7(e.sets[31]), [3, 3, 112, 0])
  equal(e.split7(e.trigger[7][24]), [2, 7, 24, 0])
  equal(e.split7(e.kits[0].m + 163), [4, 0, 2, 35])
  equal(e.split7(e.kits[99].fx[2] + 133), [5, 70, 21, 5])
  assert.equal(e.checksum([127, 1]), 0)
  assert.equal(e.checksum([4, 1, 1, 1, 0, 5]), 116)
  const snareDepth = e.kits[0].v[0][1] + 1
  const snareComp = e.kits[0].pad[1] + 1
  equal(e.packet(16, 18, snareDepth, e.pack(2, 5)), hex('F0 41 10 00 00 00 63 12 04 01 01 01 00 05 74 F7'))
  equal(
    e.packet(16, 17, snareComp, e.split7(1)),
    hex('F0 41 10 00 00 00 63 11 04 01 41 01 00 00 00 01 38 F7'),
  )
  assert.throws(() => e.packet(16, 18, snareDepth, [128]))
  assert.throws(() => e.packet(32, 18, snareDepth, [0]))
}

function checkEncoding() {
  equal(e.pack(2, -1), [15, 15])
  equal(e.pack(2, -100), [9, 12])
  equal(e.pack(4, -601), [15, 13, 10, 7])
  const all = [
    context.PARAMS,
    context.MFX_PARAMS,
    context.ROOM_PARAMS,
    context.VEDIT_PARAMS,
    context.DIGITAL_PARAMS,
  ].flatMap((o) => Object.values(o).flat())
  for (const f of all) {
    assert([1, 2, 4].includes(f.n))
    assert(f.min <= f.max)
    if (f.labels) assert.equal(f.labels.length, f.max - f.min + 1, f.name)
    for (let i = f.min; i <= f.max; i++) {
      const bytes = e.pack(f.n, i)
      assert.equal(bytes.length, f.n)
      assert(bytes.every((x) => Number.isInteger(x) && x >= 0 && x < (f.n === 1 ? 128 : 16)))
      assert.equal(e.unpack(bytes, f.min < 0), i, f.name)
    }
  }
  for (const steps of [[0, 99, 1], Array.from({ length: 32 }, (_, i) => 99 - i)]) {
    const data = e.setData('Twelve chars', steps)
    assert.equal(data.length, 88)
    assert.equal(e.textAt(data, 12, 2), 'Twelve chars')
    equal(e.stepsOf(data), steps)
    if (steps.length === 3) equal(data.slice(24, 32), [0, 0, 6, 3, 0, 1, 15, 15])
  }
  const db = e.makeKit(0),
    k = e.kits[0]
  assert.equal(e.midiNote(db, k, 1), 38)
  assert.equal(e.matchHit(db, k, 38, 9), 1)
  assert.equal(e.matchHit(db, k, 38, 0), -1)
  assert.equal(e.matchHit(db, k, 42, 9), 9)
  assert.equal(e.matchHit(db, k, 53, 9), 17)
  db[k.m][141] = 0
  assert.equal(e.midiCh(db, k, 1), 0)
  assert.equal(e.matchHit(db, k, 38, 0), 1)
  e.put(db[k.m], 4, e.pack(4, 128)) // OFF
  assert.equal(e.matchHit(db, k, 38, 0), -1)
}

function checkValues(db) {
  let total = 0
  for (const [address, data] of Object.entries(db)) {
    const addr = Number(address)
    assert(e.full(addr, data), 'Wrong block size or non-7-bit data at ' + addr)
    let end = 0
    for (const f of e.fields(addr, db)) {
      assert(f.o >= end && f.o + f.n <= data.length, 'Overlapping field ' + f.name)
      end = f.o + f.n
      const raw = e.readField(data, f)
      assert(raw >= f.min && raw <= f.max, 'Out of range at ' + addr + ': ' + f.name + ' = ' + raw)
      equal(e.pack(f.n, raw), data.slice(f.o, end), 'Non-canonical field ' + f.name)
      total++
    }
  }
  return total
}

function source(filename) {
  if (filename) {
    const dump = JSON.parse(fs.readFileSync(filename, 'utf8'))
    assert.equal(dump.kind, 'module')
    assert.equal(dump.blocks.length, expected.size)
    const db = {}
    for (const { address, data } of dump.blocks) {
      assert.equal(expected.get(key(address))?.n, data.length, key(address))
      const addr = e.join7(address)
      assert(!db[addr])
      db[addr] = data
    }
    return db
  }
  const db = { 0: [0] }
  for (let i = 0; i < 100; i++) Object.assign(db, structuredClone(e.makeKit(i)))
  for (let i = 0; i < 32; i++) db[e.sets[i]] = structuredClone(e.setData('List ' + (i + 1), [i, 99, 0]))
  return db
}

async function simulate(db) {
  let dev = 16,
    mode = 'manual',
    count = 0
  const identity = (id) => [240, 126, id, 6, 2, 65, 99, 3, 0, 0, 0, 0, 0, 2, 247]
  const voice = [],
    edits = []
  link.onVoice = (msg) => voice.push(msg)
  link.onEdit = (addr, data) => edits.push([addr, data])
  const next = () => {
    const m = messages.shift()
    assert.equal(m?.cmd, 'send')
    return m.bytes
  }
  // Mock the response path after a request has created the pending read.
  context.chrome.webview.postMessage = (m) => {
    if (mode === 'manual' || m.cmd !== 'send') {
      messages.push(structuredClone(m))
      return
    }
    const b = Array.from(m.bytes)
    const address = b.slice(8, 12),
      n = b[14] * 128 + b[15]
    assert.equal(n, expected.get(key(address))?.n)
    assert.deepEqual(b, frame(dev, 17, address, [0, 0, Math.floor(n / 128), n % 128]))
    const data = db[e.join7(address)]
    assert(data)
    count++
    if (n > 128) {
      // Split out of order across a 7-bit boundary, leaving 128 bytes pending.
      link.msg(frame(dev, 18, [address[0], address[1], address[2] + 1, 0], data.slice(128)))
      assert(link.pending)
      link.msg(frame(dev, 18, address, data.slice(0, 128)))
    } else link.msg(frame(dev, 18, address, data))
  }
  await assert.rejects(link.fetch([0]))
  for (dev of [16, 31]) {
    const starting = link.identify()
    assert.deepEqual(next(), hex('F0 7E 7F 06 01 F7'))
    const other = identity(dev)
    other[6] = 98
    link.msg(other)
    link.msg(identity(dev).slice(0, -1))
    link.msg([0xc9, 32])
    assert(!link.verified && link.pending && !voice.length)
    link.msg(identity(dev))
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(next(), frame(dev, 17, [0, 0, 0, 0], [0, 0, 0, 1]))
    const current = frame(dev, 18, [0, 0, 0, 0], db[0])
    const bad = current.slice()
    bad[bad.length - 2] ^= 1
    link.msg(bad)
    link.msg(frame(dev === 16 ? 31 : 16, 18, [0, 0, 0, 0], db[0]))
    assert(link.pending && !link.verified)
    link.msg(current)
    assert.equal(await starting, db[0][0])
    assert.equal(link.dev, dev)
    assert(link.verified && !link.arm)
  }
  dev = link.dev
  link.msg([0xc9, 32])
  link.msg([0x99, 38, 100])
  assert.deepEqual(voice, [
    [0xc9, 32],
    [0x99, 38, 100],
  ])
  const a = e.kits[0].v[0][1]
  link.msg(frame(dev, 18, [4, 1, 1, 1], [0, 5]))
  assert.deepEqual(edits, [[a + 1, [0, 5]]])
  assert.throws(() => link.write(a, 1, [0, 5]))
  link.arm = true
  assert.throws(() => link.write(a, -1, [0, 5]))
  assert.throws(() => link.write(a, 32, [0, 5]))
  assert.throws(() => link.write(a, 1, [128]))
  assert.throws(() => link.write(0, 0, [1]))
  assert.throws(() => link.write(a + 1, 0, [0, 5]))
  link.write(a, 1, [0, 5])
  assert.deepEqual(next(), frame(dev, 18, [4, 1, 1, 1], [0, 5]))
  link.write(e.kits[99].m, 163, [16])
  assert.deepEqual(next(), frame(dev, 18, [5, 70, 2, 35], [16]))
  link.send([0xc9, 99])
  assert.deepEqual(next(), [0xc9, 99])
  link.arm = false
  mode = 'batch'
  const addresses = Object.keys(db).map(Number)
  const received = await link.fetch(addresses)
  assert.equal(count, addresses.length)
  for (const addr of addresses) equal(received[addr], db[addr])
  mode = 'manual'
  const pending = link.request(0, 1)
  next()
  await assert.rejects(link.request(0, 1))
  link.close()
  await assert.rejects(pending)
  assert(!link.arm && !link.verified && !link.opened && !link.pending)
  link.msg([0xc9, 1])
  assert.equal(voice.length, 2)
  assert.deepEqual(messages, [{ cmd: 'close' }])
  return count
}

;(async () => {
  checkLayout()
  checkEncoding()
  const data = source(process.argv[2])
  const n = checkValues(data)
  const requests = await simulate(data)
  console.log(
    'PASS | ' + expected.size + ' addresses | ' + n + ' parameters | ' + requests + ' simulated block reads',
  )
})().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
