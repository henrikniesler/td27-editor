'use strict'
// Run with node tests/transfer.cjs [path/to/testDump.json].
// Entirely in memory: stub USB transport, confirmation UI and storage.
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm')
const source = ['names', 'params', 'engine', 'editor', 'transfer'].map(
  (n) =>
    new vm.Script(fs.readFileSync(path.join(__dirname, '..', 'ui', n + '.js'), 'utf8'), {
      filename: n + '.js',
    }),
)
const sample = process.argv[2] ? JSON.parse(fs.readFileSync(process.argv[2], 'utf8')) : null
let tested = 0
async function trial(mode) {
  const messages = [],
    log = [],
    confirms = [],
    writes = [],
    prefs = {}
  let fetches = 0
  const c = vm.createContext({
    rehearsalLog: {
      count() {},
      error() {},
      event(key, facts, status, step) {
        if (key !== 'kit.transfer') return
        log.push({ key, ...structuredClone(facts), status, step })
        if (mode === 'oneField') throw Error('Simulated log failure')
      },
    },
    setTimeout: (cb) => queueMicrotask(cb),
    clearTimeout: () => {},
    console: { warn: () => {} },
    render() {},
    renderStatus() {},
    document: {
      querySelector() {
        return null
      },
    },
    confirm(q) {
      confirms.push(q)
      if (mode === 'changed' && confirms.length === 2) device[to.c][0] = 65
      if (mode === 'disarm' && confirms.length === 2) link.arm = false
      if (mode === 'revoke' && confirms.length === 2) link.revision = 1
      return mode !== 'cancel' + confirms.length
    },
    localStorage: {
      getItem: (key) => prefs[key] || null,
      setItem(key, val) {
        if (mode === 'storage') throw Error('Storage disabled')
        prefs[key] = mode === 'corrupt' ? '{}' : val
      },
    },
    testToast: (m) => messages.push(m),
  })
  c.window = c
  for (const s of source) s.runInContext(c)
  const api = vm.runInContext(
    'toast=testToast; ({link,S,transferKit,kits,archive,relocate,makeKit,subset,put,pack,val,fields,emptyBlock,join7,lookup})',
    c,
  )
  const { link, kits, S, put, pack, fields, val } = api
  const from = kits[1],
    to = kits[99]
  let device = api.makeKit(99),
    input = api.relocate(device, 99, 1)
  if (mode === 'dump') {
    const all = Object.fromEntries(sample.blocks.map(({ address, data }) => [api.join7(address), data]))
    device = api.subset(all, to.all)
    input = api.subset(all, from.all)
  }
  const initial = structuredClone(device)
  c.initial = structuredClone(initial)
  vm.runInContext(
    'S.live=true;liveKit=S.kit=99;db=hw=initial;link.verified=link.opened=link.arm=true;link.revision=2',
    c,
  )
  link.request = async (a, n) => {
    assert.equal(a, 0)
    assert.equal(n, 1)
    return [99]
  }
  link.fetch = async (addrs, progress) => {
    assert.deepEqual(Array.from(addrs), Array.from(to.all))
    fetches++
    progress(0, addrs.length)
    if (mode === 'abortRead') link.cancel = true
    if (mode === 'cancelVerify' && fetches === 4) link.cancel = true
    progress(addrs.length, addrs.length)
    return structuredClone(device)
  }
  link.send = (bytes) => {
    const a = api.join7(bytes.slice(8, 12)),
      block = api.lookup(a),
      offset = a - block.addr
    const values = bytes.slice(12, -2)
    assert.equal(bytes[7], 18)
    assert(to.all.includes(block.addr))
    assert(offset + values.length <= block.len)
    assert.equal(confirms.length, 2)
    assert(fetches >= 2)
    assert.deepEqual(JSON.parse(prefs['studio.rescue']).blocks, initial)
    assert.notDeepEqual(
      Array.from(values),
      Array.from(device[block.addr].slice(offset, offset + values.length)),
    )
    writes.push({ addr: block.addr, offset, values })
    if (mode === 'abort') link.cancel = true
    if (mode === 'noAck' || (mode === 'mismatch' && block.type === 'KitCommon')) return
    if (mode === 'fault') throw Error('Simulated hardware failure.')
    put(device[block.addr], offset, values)
    if (block.type === 'KitPadCommon') assert(val(device[block.addr], 9, 4) <= val(device[block.addr], 42, 4))
    if (block.type === 'KitPadVEdit') assert(offset > 0)
    if (block.type === 'KitPadInst' && offset === 0) {
      const v = block.addr + 64 * 128
      device[v] = api.emptyBlock(v)
      for (const f of fields(v, device)) put(device[v], f.o, pack(f.n, f.min))
    }
    if ((block.type === 'KitMfx' && offset === 0) || (block.type === 'KitRoom' && offset === 1)) {
      for (const f of fields(block.addr, device)) if (f.o >= 6) put(device[block.addr], f.o, pack(f.n, f.min))
    }
  }
  if (!['same', 'dump', 'oneField', 'ignored'].includes(mode)) {
    input[from.c][0] = 66
    put(input[from.common[1]], 42, pack(4, 150))
    put(input[from.common[1]], 9, pack(4, 140))
    put(input[from.inst[0][1]], 0, pack(4, 110))
    input[from.inst[1][1]][8] = 1
    put(input[from.inst[1][1]], 0, pack(4, 499))
    input[from.fx[0]][0] = 6
    for (const f of fields(from.fx[0], input)) if (f.o >= 6) put(input[from.fx[0]], f.o, pack(f.n, f.max))
    input[from.fx[0]][133] = 7 // unassigned bytes must not be sent
  }
  const file = api.archive(input, 1, mode === 'demo' ? 'demo' : 'module')
  switch (mode) {
    case 'oneField':
      put(input[from.common[1]], 0, pack(2, -17))
      break
    case 'ignored':
      input[from.fx[0]][133] = 7
      break
    case 'wrongSlot':
      file.slot = 98
      break
    case 'extraBlock':
      file.blocks[0] = [0]
      break
    case 'badName':
      input[from.c][12] = 0
      break
    case 'missingBlock':
      delete input[from.m]
      break
    case 'incomplete':
      delete c.initial[to.m]
      break
    case 'short':
      input[from.fx[2]].pop()
      break
    case 'wrongFormat':
      file.format = 'other'
      break
    case 'extraHeader':
      file.untrusted = true
      break
    case 'nibble':
      input[from.c][31] = 16
      break
    case 'outOfRange':
      input[from.fx[0]][0] = 45
      break
    case 'dynamic':
      input[from.v[0][1]][1] = 15
      break
    case 'reserved':
      input[from.v[0][1]][0] = 1
      break
    case 'sample':
      put(input[from.inst[1][1]], 0, pack(4, 500))
      break
    case 'fade':
      put(input[from.common[1]], 9, pack(4, 159))
      break
    case 'readonly':
      link.arm = false
      break
    case 'unverified':
      link.verified = false
      break
    case 'version':
      link.revision = 1
      break
    case 'external':
      vm.runInContext('liveKit=0', c)
      break
  }
  const data = mode === 'malformed' ? '{...' : JSON.stringify(file)
  await api.transferKit({
    name: mode === 'extension' ? 'one.td27' : 'one.td27kit',
    size: mode === 'oversized' ? 131073 : data.length,
    text: async () => data,
  })
  assert.equal(link.arm, false, mode)
  assert.equal(link.busy, false, mode)
  assert.equal(log.length, 1)
  assert.equal(log[0].key, 'kit.transfer')
  assert.equal(log[0].step, '5.7')
  assert.equal(log[0].kit, 100)
  assert(!/td27kit|bytes|blocks|one\.|Simulated/.test(JSON.stringify(log)))
  if (['valid', 'demo', 'dump', 'oneField'].includes(mode)) {
    assert.equal(log[0].outcome, 'verified')
    assert.equal(log[0].status, 'pass')
    assert.equal(log[0].delivered, writes.length)
    assert(log[0].backupSaved)
  } else if (['same', 'ignored', 'cancel1', 'cancel2'].includes(mode)) {
    assert.equal(log[0].status, 'info')
    assert(!log[0].attemptedWrite)
  } else assert.equal(log[0].status, 'fail')
  if (['valid', 'demo', 'dump'].includes(mode)) {
    assert.equal(S.live, true, mode + ' ' + messages.join(' '))
    assert(writes.length > 2, mode + ' ' + messages.join(' '))
    assert.equal(fetches, 4)
    assert.match(messages.at(-1), /verified/)
    assert.equal(confirms.length, 2)
    assert(confirms.every((x) => x.includes('#100') && x.includes('sample')))
    if (mode === 'demo') assert(confirms.every((x) => x.includes('demo')))
    if (mode !== 'dump') {
      assert.equal(device[to.fx[0]][133], initial[to.fx[0]][133])
      assert.equal(device[to.inst[1][1]][8], 1)
      assert.equal(val(device[to.inst[1][1]], 0, 4), 499)
      assert.equal(val(device[to.common[1]], 42, 4), 150)
    }
    assert.deepEqual(structuredClone(c.initial), structuredClone(device))
    console.log(mode + ': verified ' + writes.length + ' data messages, ' + fetches + ' complete reads.')
  } else if (mode === 'oneField') {
    assert.equal(fetches, 3)
    assert.equal(writes.length, 1)
    assert.equal(writes[0].addr, to.common[1])
    assert.equal(writes[0].offset, 0)
    assert.deepEqual(Array.from(writes[0].values), [14, 15])
    assert.match(messages.at(-1), /verified/)
  } else if (['abort', 'noAck', 'fault', 'mismatch', 'cancelVerify'].includes(mode)) {
    if (mode === 'mismatch' || mode === 'cancelVerify') assert(writes.length > 3)
    else assert.equal(writes.length, mode === 'noAck' ? 3 : 1, mode)
    assert.equal(S.live, false, mode + ' ' + messages.join(' '))
    assert.match(messages.at(-1), /Rescue/)
  } else {
    assert.equal(writes.length, 0, mode)
    if (mode === 'same' || mode === 'ignored') assert.match(messages.at(-1), /already/)
    if (mode === 'changed') assert.deepEqual(structuredClone(c.initial), structuredClone(device))
    if (mode.startsWith('cancel')) assert.equal(confirms.length, Number(mode.at(-1)))
    if (mode === 'storage' || mode === 'corrupt') assert.match(messages.at(-1), /rescue/)
  }
  tested++
}
;(async () => {
  for (const mode of [
    'valid',
    'demo',
    'same',
    'cancel1',
    'cancel2',
    'wrongSlot',
    'extraBlock',
    'badName',
    'missingBlock',
    'incomplete',
    'short',
    'wrongFormat',
    'nibble',
    'outOfRange',
    'dynamic',
    'reserved',
    'sample',
    'fade',
    'readonly',
    'unverified',
    'version',
    'external',
    'changed',
    'storage',
    'corrupt',
    'abortRead',
    'abort',
    'noAck',
    'fault',
    'oneField',
    'ignored',
    'cancelVerify',
    'disarm',
    'revoke',
    'malformed',
    'extension',
    'oversized',
    'extraHeader',
    'mismatch',
  ])
    await trial(mode)
  if (sample) await trial('dump')
  console.log('PASS | ' + tested + ' offline transfer scenarios')
})().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
