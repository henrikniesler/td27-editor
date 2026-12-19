'use strict'
// End-to-end MIDI transaction + capture scheduler, with a simulated USB audio bridge.
const { fixture } = require('./capture-midi.cjs')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path')
const source = fs.readFileSync(path.join(__dirname, '../ui/kit-previews.js'), 'utf8')
function setup(mode = 'ok') {
  const f = fixture()
  const original = structuredClone(f.device)
  const messages = []
  let receive,
    marked,
    count = 0
  Object.assign(f.context, {
    performance,
    viActive: () => false,
    setTimeout(cb, ms) {
      if (ms < 20000) queueMicrotask(cb)
    },
    chrome: {
      webview: {
        addEventListener(type, cb) {
          assert.equal(type, 'message')
          receive = cb
        },
        postMessage(m) {
          assert.equal(m.cmd, 'usbAudio')
          messages.push(m.op)
          const r = { type: 'usbReply', request: m.request }
          if (m.op === 'session') {
            r.result = { key: 'demo' }
            if (mode === 'switch') f.S.kit--
          }
          if (m.op === 'arm') {
            assert(f.captureKitZones()[m.zone].reason === '')
            marked = [m.zone, m.velocity, f.events.length]
          }
          if (m.op === 'finish') {
            assert.deepEqual(marked, [m.zone, m.velocity, f.events.length - 2])
            assert.equal(f.events.at(-2)[2], m.velocity)
            assert.equal(f.events.at(-1)[0] >> 4, 8)
            count++
            if (mode === 'quiet' || (mode === 'retry' && count === 1)) r.result = 'silent'
          }
          if (m.op === 'save') {
            if (mode === 'error') r.error = 'Disk error'
            else r.result = 'saved'
            if (mode === 'close' && count === 2) receive({ data: { type: 'usbClose' } })
          }
          queueMicrotask(() => receive({ data: r }))
        },
      },
    },
  })
  const {
    usbStudio: u,
    kitTakePlan: plan,
    kitNearest: nearest,
  } = f.run(source + '\n;({usbStudio,kitTakePlan,kitNearest})')
  const masks = Array(24).fill(0)
  return { f, original, messages, u, masks, plan, nearest }
}
async function run() {
  const { u, masks, plan, nearest, f, original } = setup()
  assert.equal(plan(masks).takes.length, 192)
  assert.equal(nearest(0, 127), 0)
  assert.equal(nearest(255, 1), 16)
  assert.equal(nearest(255, 107), 112)
  assert.equal(nearest(128, 12), 127)
  assert.equal(nearest(132, 67), 48)
  assert.equal(nearest(255, 120), 127)
  const queue = plan(masks)
  await u.record({}, queue, () => {})
  assert.equal(u.state.done, 192)
  assert.equal(f.events.length, 384)
  assert(u.matchingKit().masks.every((byte) => byte === 255))
  assert(!f.link.arm && !f.writes.length)
  assert.equal(plan(u.matchingKit().masks).takes.length, 0)
  assert.equal(plan(u.matchingKit().masks, 23, true).takes.length, 8)
  assert.deepEqual(structuredClone(f.device), original)
  const exact = u.matchingKit()
  f.run('db[K().inst[0][0]][3]++')
  assert.equal(u.matchingKit(), undefined)
  f.run('db[K().inst[0][0]][3]--')
  assert.equal(u.matchingKit(), exact)
  console.log(
    'PASS | 24 x 8 complete takes, arm before MIDI, note off before save, mask and velocity selection',
  )
  for (const mode of ['error', 'close', 'quiet', 'retry', 'switch']) {
    const { f, original, u, plan, masks, messages } = setup(mode)
    const result = u.record({}, plan(masks, 3), () => {})
    if (['close', 'retry'].includes(mode)) await result
    else
      await assert.rejects(
        result,
        mode === 'error' ? /Disk error/ : mode === 'quiet' ? /No signal/ : /confirmed kit/,
      )
    assert.equal(messages.at(-1), 'end')
    assert(!u.state.running && !f.link.busy && !f.link.arm && !f.writes.length)
    assert.deepEqual(structuredClone(f.device), original)
    if (mode === 'switch') assert.equal(f.writes.length, 0)
    if (mode === 'close') {
      assert.equal(u.matchingKit().masks[3], 192)
      assert.equal(plan(u.matchingKit().masks, 3).takes.length, 6)
    }
    if (mode === 'quiet') {
      assert.equal(messages.filter((x) => x === 'finish').length, 6)
      assert(!messages.includes('save'))
    }
    if (mode === 'retry') assert.equal(u.matchingKit().masks[3], 255)
    if (mode === 'error') assert.equal(u.matchingKit().masks[3], 0)
  }
  console.log('PASS | capture fault, close, resume, silence, retry, kit change during preflight')
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
