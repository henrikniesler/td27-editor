'use strict'
// Use the real matching logic and synthetic stereo PCM. No native file I/O,
// playback, MIDI or AudioContext is available inside this fixture.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const velocities = [16, 32, 48, 64, 80, 96, 112, 127]

function wav(sample, rate = 48000) {
  const b = Buffer.alloc(60)
  b.write('RIFF')
  b.writeUInt32LE(52, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(2, 22)
  b.writeUInt32LE(rate, 24)
  b.writeUInt32LE(rate * 4, 28)
  b.writeUInt16LE(4, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(16, 40)
  b.writeInt16LE(sample, 58) // Last frame, right channel only.
  return b.toString('base64')
}

function fixture() {
  const calls = [],
    progress = [],
    decoded = []
  const ctx = vm.createContext({
    setTimeout,
    clearTimeout,
    atob,
    document: { addEventListener() {} },
    OfflineAudioContext: class {
      constructor(channels, length, rate) {
        this.sampleRate = rate
      }
      async decodeAudioData(bytes) {
        const b = Buffer.from(bytes)
        decoded.push(this.sampleRate)
        if (b.toString('ascii', 0, 4) !== 'RIFF' || b.readUInt32LE(24) !== this.sampleRate)
          throw Error('Private decoder error')
        return {
          numberOfChannels: 2,
          length: 4,
          getChannelData: (ch) =>
            Float32Array.from([0, 1, 2, 3], (i) => b.readInt16LE(44 + 4 * i + 2 * ch) / 32768),
        }
      }
    },
  })
  ctx.window = ctx
  const run = (s) => vm.runInContext(s, ctx)
  for (const name of [
    'names',
    'params',
    'engine',
    'editor',
    'visual',
    'routing',
    'layout',
    'capture-midi',
    'kit-previews',
    'rehearsal-wav',
  ])
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../ui', name + '.js'), 'utf8'), ctx, {
      filename: name + '.js',
    })
  const { state } = ctx.usbStudio
  run("prep(); layout.rows[0].name='Private'; put(db[K().c],0,encodeName('Private',12))")
  const snapshot = run('kitSnapshot()')
  const base = { key: 'Private-current', snapshot, slot: 0, masks: Array(24).fill(0) }
  base.masks[1] = 15
  const old = JSON.parse(snapshot)
  old.blocks[run('K().c')][0]++
  const prior = { key: 'Private-previous', snapshot: JSON.stringify(old), slot: 0, masks: Array(24).fill(0) }
  prior.masks[1] = 240
  Object.assign(state, { indexReady: true, catalog: [base, prior], folder: 'Private' })
  const config = { read: (v) => wav(-1000, v === 80 ? 44100 : 48000) }
  ctx.usbStudio.rpc = async (op, q) => {
    calls.push({ op, ...q })
    return config.read(q.velocity)
  }
  async function check(cancelled) {
    const result = await ctx.rehearsalWav.run((n, total) => progress.push([n, total]), cancelled)
    assert(!JSON.stringify(result).includes('Private'))
    assert(result.en && result.de)
    assert(calls.every(({ op, zone }) => op === 'read' && zone === 1))
    return structuredClone(result)
  }
  return { ctx, check, config, calls, state, run, base, prior, progress, decoded }
}

async function test() {
  const t = fixture()
  const original = t.run('kitSnapshot()')
  const ok = await t.check()
  assert.equal(ok.status, 'pass')
  assert.equal(ok.facts.decoded, 8)
  assert.deepEqual(
    t.calls.map((c) => c.velocity),
    velocities,
  )
  assert(t.calls.every((c) => c.key === (c.velocity < 80 ? t.base.key : t.prior.key)))
  assert.deepEqual(
    t.progress,
    Array.from({ length: 9 }, (_, i) => [i, 8]),
  )
  assert.deepEqual(t.decoded, [48000, 48000, 48000, 48000, 44100, 48000, 48000, 48000])
  assert.equal(t.run('kitSnapshot()'), original)

  t.run('Uint8Array.fromBase64=undefined') // Older WebViews use chunked atob.
  t.base.masks[1] ^= 2
  t.config.read = (v) => {
    if (v === 16) return wav(7)
    if (v === 48) throw Error('Private OneDrive path')
    if (v === 64) return Buffer.alloc(60).toString('base64')
    if (v === 80) return wav(8)
    if (v === 96) return wav(-32765)
    if (v === 112) {
      const bad = Buffer.from(wav(2000), 'base64')
      bad[0] = 0
      return bad.toString('base64')
    }
    return wav(17000)
  }
  const bad = await t.check()
  assert.equal(t.calls.length, 15) // Re-read every available velocity.
  assert.equal(bad.status, 'fail')
  assert.deepEqual(bad.facts.silent, [16])
  assert.deepEqual(bad.facts.missing, [32])
  assert.deepEqual(bad.facts.unreadable, [48, 64, 112])
  assert.deepEqual(bad.facts.nearFullScale, [96])
  assert.match(bad.de, /aktualisieren/)
  assert.match(bad.en, /Refresh/)
  t.config.read = () => wav(-32767)
  assert.equal((await t.check()).status, 'warn')
  t.state.catalog = []
  const absent = await t.check()
  assert.equal(absent.status, 'warn')
  assert.deepEqual(absent.facts.missing, velocities)
  assert.equal(t.calls.length, 22)

  const idle = fixture()
  for (const [set, reset] of [
    ['usbStudio.state.running=true', 'usbStudio.state.running=false'],
    ['usbStudio.state.estimating=true', 'usbStudio.state.estimating=false'],
    ['link.busy=true', 'link.busy=false'],
    ['usbStudio.state.indexReady=false', 'usbStudio.state.indexReady=true'],
    ["usbStudio.state.folderError='Private'", "usbStudio.state.folderError=''"],
    ['S.live=true', 'S.live=false'],
  ]) {
    idle.run(set)
    assert.equal((await idle.check()).status, 'skip')
    idle.run(reset)
  }
  assert.equal((await idle.check(() => true)).status, 'skip')
  assert.equal(idle.calls.length, 0)
  assert.equal(idle.run('link.arm'), false)
  for (const change of [
    'guard++',
    'S.kit++',
    'db[K().m][3]++',
    'layout.rows[0].z=18',
    'link.opened=false',
    'link.cancel=true',
    'usbStudio.state.catalog=[]',
    'usbStudio.state.running=true',
  ]) {
    const changed = fixture()
    changed.run('S.live=link.verified=link.opened=true; liveKit=0; hw=db')
    changed.config.read = () => {
      changed.run(change)
      return wav(2000)
    }
    const result = await changed.check()
    assert.equal(result.status, 'skip', change)
    assert.equal(changed.calls.length, 1)
    assert.equal(changed.decoded.length, 0)
  }
  let finish
  idle.config.read = () =>
    new Promise((resolve) => {
      finish = resolve
    })
  let stop = false
  const first = idle.check(() => stop)
  assert.equal((await idle.check()).status, 'skip')
  stop = true
  finish(wav(2300))
  assert.equal((await first).status, 'skip')
  assert.equal(idle.calls.length, 1)
  idle.config.read = () => wav(1000)
  idle.run('S.live=link.verified=link.opened=true; liveKit=0; hw=db')
  assert.equal((await idle.check()).status, 'pass')
  console.log(
    'PASS | exact Snare Head WAVs, stereo peaks, missing and corrupt files, no cache, stale data and cancellation',
  )
}
test().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
