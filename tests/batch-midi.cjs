'use strict'
// Exercise real MIDI session guards with an in-memory TD-27. No ports or audio.
const { fixture } = require('./capture-midi.cjs')
const assert = require('node:assert/strict')
const home = 4

function moduleFixture() {
  const f = fixture({ slot: home })
  const { link } = f
  const devices = new Map([[home, f.device]])
  const notes = link.send
  const state = {
    ...f,
    slot: home,
    programs: [],
    echo: true,
    onVoice: link.onVoice,
    onEdit: link.onEdit,
    start: f.run('beginBatchMidi'),
    ready: f.run('batchMidiReady'),
    data(i) {
      if (!devices.has(i)) devices.set(i, f.makeKit(i))
      return devices.get(i)
    },
  }
  link.ch = 12
  link.send = (bytes) => {
    if ((bytes[0] & 240) !== 192) return notes(bytes)
    assert(link.busy)
    assert.equal(bytes.length, 2)
    assert.equal(bytes[0], 192 + link.ch)
    state.programs.push(bytes[1])
    if (state.echo) {
      link.onVoice(bytes)
      link.onEdit(0, [bytes[1]])
    }
    if (!state.ignore) state.slot = bytes[1]
  }
  link.request = async (addr, n) => {
    assert(link.busy)
    f.reads.push(addr)
    if (!addr) {
      assert.equal(n, 1)
      if (state.lag && state.slot !== home) {
        state.lag--
        return [home]
      }
      return [state.slot]
    }
    assert(f.kits[state.slot].all.includes(addr))
    assert.equal(f.lookup(addr).len, n)
    return state.data(state.slot)[addr].slice()
  }
  return state
}
function released(f) {
  assert(!f.link.busy)
  assert.equal(f.link.onVoice, f.onVoice)
  assert.equal(f.link.onEdit, f.onEdit)
  assert.deepEqual(f.writes, [])
}

async function happy() {
  const f = moduleFixture()
  f.lag = 2
  f.run('undo.push({kit:S.kit})')
  const session = await f.start()
  assert.equal(session.original, home)
  assert(f.ready())
  await assert.rejects(f.start())
  await assert.rejects(f.beginCaptureMidi())
  for (const slot of [1.1, null, -1, 100, '5']) await assert.rejects(session.select(slot))
  assert(await session.select(home))
  assert.deepEqual(f.programs, [])
  assert(await session.select(99))
  assert.equal(f.run('liveKit'), 99)
  assert.equal(f.S.kit, 99)
  assert.equal(f.lag, 0)
  assert.deepEqual(f.reads.slice(-142, -1), Array.from(f.kits[99].all))
  const tx = await f.beginCaptureMidi(session)
  await assert.rejects(session.select(0))
  await assert.rejects(f.beginCaptureMidi(session))
  await tx.hit(1, 80, async () => {})
  await tx.verify()
  await tx.restore()
  assert.deepEqual(f.events, [
    [156, 38, 80],
    [140, 38, 64],
  ])
  assert(f.link.busy && !f.link.arm)
  assert(await session.select(0))
  assert(await session.restore())
  assert.equal(f.run('undo.length'), 1)
  assert.equal(f.slot, home)
  assert.equal(f.run('liveKit'), home)
  assert.equal(f.S.kit, home)
  assert.deepEqual(f.programs, [99, 0, home])
  assert(!(await session.restore()))
  await assert.rejects(session.select(5))
  released(f)
  console.log(
    'PASS | delayed PC, matching echoes, exclusive lock, verified slot 100 and 001, return to original',
  )
}

async function selection() {
  const empty = moduleFixture()
  empty.put(empty.device[empty.k.c], 28, empty.pack(4, -601))
  empty.sync()
  assert(empty.captureMidiReady() && !empty.ready())
  const session = await empty.start()
  assert(await session.select(1))
  assert(await session.restore())
  released(empty)
  // A timed-out PC can still have moved the hardware. Never leave live
  // edits enabled against an unverified slot.
  const lost = moduleFixture()
  lost.link.arm = true
  const pending = await lost.start(),
    requestSlot = lost.link.request
  lost.link.request = async (addr, n) => {
    if (lost.slot !== home) throw Error('timeout')
    return requestSlot(addr, n)
  }
  await assert.rejects(pending.select(12), /timeout/)
  await assert.rejects(pending.restore(), /timeout/)
  assert.equal(lost.run('liveKit'), -1)
  assert(!lost.link.arm && lost.ready())
  assert.deepEqual(lost.programs, [12])
  released(lost)
  for (const mode of ['off', 'wrongSlot', 'partial', 'stopped', 'cancelled', 'beforePC', 'refusedReturn']) {
    const f = moduleFixture()
    const batch = await f.start()
    if (mode === 'off') {
      f.ignore = true // an echo alone must never authorize a hit
      await assert.rejects(batch.select(12), /Program Change Rx/)
      assert(f.reads.length < 12)
    } else if (mode === 'wrongSlot') {
      f.slot = 5
      await assert.rejects(batch.select(12), /changed/)
    } else if (mode === 'partial') {
      f.data(12)[f.kits[12].m] = [1]
      await assert.rejects(batch.select(12), /Invalid data/)
    } else if (mode === 'stopped') {
      assert(!(await batch.select(12, () => f.reads.length >= 10)))
      assert.equal(f.S.kit, home)
    } else if (mode === 'cancelled') {
      const request = f.link.request
      f.link.request = async (a, n) => {
        if (a && f.slot === 12) f.link.cancel = true
        return request(a, n)
      }
      await assert.rejects(batch.select(12), /Stopped|stopped/)
    } else if (mode === 'beforePC') {
      assert(!(await batch.select(12, () => true)))
    } else {
      assert(await batch.select(12))
      f.ignore = true
      await assert.rejects(batch.restore(), /Program Change Rx/)
      assert.equal(f.slot, 12)
      assert.equal(f.S.kit, 12)
    }
    if (mode === 'wrongSlot') assert(!(await batch.restore()))
    else if (mode !== 'refusedReturn') {
      assert(await batch.restore())
      assert.equal(f.slot, home)
      assert.equal(f.S.kit, home)
    }
    assert.deepEqual(f.events, [])
    if (['wrongSlot', 'beforePC'].includes(mode)) assert.deepEqual(f.programs, [])
    released(f)
  }
  console.log('PASS | silent initial kit, PC Rx off, failed return, wrong slot, partial read and safe stop')
}

async function interrupted() {
  for (const mode of [
    'note',
    'pc',
    'edit',
    'silent',
    'port',
    'disconnect',
    'channel',
    'beforeNote',
    'changedLayer',
  ]) {
    const f = moduleFixture(),
      batch = await f.start()
    assert(await batch.select(1))
    const tx = await f.beginCaptureMidi(batch)
    if (mode === 'note') f.link.onVoice([156, 126, 91])
    if (mode === 'pc') {
      f.slot = 5
      f.link.onVoice([204, 5])
    }
    if (mode === 'edit') f.link.onEdit(f.kits[1].c, [46])
    if (mode === 'silent') f.slot = 5
    if (mode === 'port') f.link.capturePorts = ['different', 'out']
    if (mode === 'disconnect') f.run('guard++; link.opened=false')
    if (mode === 'channel') f.link.ch = 3
    if (mode === 'changedLayer') {
      await tx.hit(1, 80)
      f.data(1)[f.kits[1].v[0][1]][6] ^= 1
      await assert.rejects(tx.verify())
    } else {
      await assert.rejects(
        tx.hit(1, 80, async () => {
          if (mode === 'beforeNote') f.slot = 5
        }),
      )
      assert.deepEqual(f.events, [])
    }
    await tx.restore()
    assert(!(await batch.restore()))
    assert.deepEqual(f.programs, [1])
    released(f)
  }
  console.log('PASS | interruptions during capture, no return PC after external input or connection change')
}

;(async () => {
  await happy()
  await selection()
  await interrupted()
})().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
