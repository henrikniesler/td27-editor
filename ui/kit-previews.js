'use strict'
// Each kit revision is isolated. Each of the 24 primary MIDI zones owns eight bits.
const kitVelocities = [16, 32, 48, 64, 80, 96, 112, 127]
function kitNearest(mask, v) {
  let nearest = 0
  kitVelocities.forEach((value, i) => {
    if (mask & (1 << i) && (!nearest || Math.abs(v - value) < Math.abs(v - nearest))) nearest = value
  })
  return nearest
}
function kitSnapshot() {
  if (!K().all.every((a) => db[a])) return ''
  return JSON.stringify(archive(subset(db, K().all), S.kit, 'module'))
}
function kitTakePlan(masks, only = -1, replace = false) {
  const snapshot = kitSnapshot(),
    takes = []
  let seconds = 0
  if (!snapshot) return { snapshot, takes, seconds, zones: [] }
  const zones = captureKitZones()
  const k = K()
  for (const { zone, reason } of zones) {
    if (reason || (only >= 0 && zone !== only)) continue
    const groups = [0, 1]
      .filter((l) => !l || db[k.common[zone]][7] === 1)
      .map((l) => groupOf(db[k.inst[l][zone]]))
      .join(' ')
    const ms = /RIDE|CRASH|CHINA|SPLASH|CYMBAL|GONG|SOUND FX|USER SAMPLE/.test(groups) ? 7800 : 3700
    for (let bit = kitVelocities.length - 1; bit >= 0; --bit) {
      const velocity = kitVelocities[bit]
      if ((!replace && masks?.[zone] & (1 << bit)) || !captureZoneAudible(db, k, zone, velocity)) continue
      takes.push({ zone, velocity, bit, ms })
      seconds += ms / 1000 + 0.3
    }
  }
  return { snapshot, takes, seconds: Math.ceil(seconds), zones }
}

const usbStudio = (() => {
  const pending = new Map(),
    decoded = new Map(),
    loading = new Map(),
    voices = new Set()
  let serial = 0,
    memory = 0,
    epoch = 0
  const state = {
    online: false,
    running: false,
    stopping: false,
    total: 0,
    done: 0,
    current: null,
    folder: '',
    catalog: [],
    missing: [],
    free: 0,
    fault: '',
    indexReady: false,
  }
  function rpc(op, data = {}) {
    return new Promise((resolve, reject) => {
      if (!window.chrome?.webview?.postMessage)
        return reject(Error(t('Open the Windows app.', 'Windows-App öffnen.')))
      const request = ++serial
      const timer = setTimeout(
        () => {
          pending.delete(request)
          reject(Error(t('Audio timeout', 'Audio-Zeitüberschreitung') + ' · ' + op))
        },
        op === 'index' ? 120000 : 20000,
      )
      pending.set(request, (m) => {
        clearTimeout(timer)
        pending.delete(request)
        if (m.error) reject(Error(m.error))
        else resolve(m.result)
      })
      sendHost('usbAudio', { request, op, ...data })
    })
  }
  window.chrome?.webview?.addEventListener('message', ({ data: m }) => {
    if (m.type === 'usbReply') pending.get(m.request)?.(m)
    if (m.type === 'usbMeter') state.meter?.(m.peak)
    if (m.type === 'usbClose') {
      state.stopping = true
      state.notice?.(
        t(
          'Stopping safely. Close the editor again after the current take.',
          'Sicherer Stopp. Nach der letzten Aufnahme den Editor erneut schließen.',
        ),
      )
    }
    if (m.type === 'usbFault') {
      state.fault = m.error
      state.online = false
      state.notice?.(m.error, true)
      renderStatus()
      toast(m.error)
    }
  })

  async function index() {
    const info = await rpc('index')
    info.catalog = info.catalog.filter((item) => {
      try {
        const { slot, blocks } = JSON.parse(item.snapshot)
        item.slot = slot
        if (!kits[slot]?.all.every((a) => full(a, blocks[a]))) return false
        item.title = textAt(blocks[kits[slot].c])
        return true
      } catch {
        return false
      }
    })
    Object.assign(state, info, { indexReady: true })
  }
  function matchingKit() {
    if (!state.catalog.length) return
    const snapshot = kitSnapshot()
    return state.catalog.find((item) => item.snapshot === snapshot)
  }
  function forget(key) {
    const old = decoded.get(key)
    if (old) memory -= old.length * old.numberOfChannels * 4
    decoded.delete(key)
  }
  async function buffer(ctx, kit, zone, velocity) {
    const key = kit.key + '/' + zone + '/' + velocity
    const old = decoded.get(key)
    if (old) {
      decoded.delete(key)
      decoded.set(key, old)
      return old
    }
    if (loading.has(key)) return loading.get(key)
    const load = (async () => {
      const encoded = await rpc('read', { key: kit.key, zone, velocity })
      const bytes =
        typeof Uint8Array.fromBase64 === 'function'
          ? Uint8Array.fromBase64(encoded)
          : Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0))
      const audio = await ctx.decodeAudioData(bytes.buffer)
      decoded.set(key, audio)
      memory += audio.length * audio.numberOfChannels * 4
      while (memory > 48 * 1024 * 1024 && decoded.size) forget(decoded.keys().next().value)
      return audio
    })()
    loading.set(key, load)
    try {
      return await load
    } finally {
      loading.delete(key)
    }
  }
  function stop() {
    epoch++
    for (const voice of voices) voice.stop()
    voices.clear()
  }
  async function play(ctx, master, p) {
    const velocity = kitNearest(p.kit.masks[p.zone], p.velocity)
    if (!velocity || !p.velocity || state.running) return
    const stamp = epoch
    if (ctx.state === 'suspended') await ctx.resume()
    const audio = await buffer(ctx, p.kit, p.zone, velocity)
    if (stamp !== epoch) return
    const source = ctx.createBufferSource(),
      gain = ctx.createGain()
    source.buffer = audio
    const now = ctx.currentTime
    const end = now + audio.duration
    // Preserve the recorded dynamics. Attenuate only below the softest layer.
    const level = p.velocity < 16 ? p.velocity / 16 : 1
    gain.gain.setValueAtTime(level, now)
    gain.gain.setValueAtTime(level, Math.max(now, end - 0.025))
    gain.gain.linearRampToValueAtTime(0, end)
    source.connect(gain).connect(master)
    if (voices.size >= 24) {
      const oldest = voices.values().next().value
      oldest.stop()
      voices.delete(oldest)
    }
    voices.add(source)
    source.onended = () => voices.delete(source)
    source.start()
  }
  async function record(settings, plan, update) {
    if (state.running || !plan.takes.length) return
    const err = captureMidiReady()
    if (err) throw Error(err)
    if (viActive()) throw Error(t('Unload VSTi first.', 'Zuerst VSTi entladen.'))
    const confirmed = { slot: S.kit, db, guard, name: titleOf(S.kit) }
    stop()
    window.stopTd27Samples?.()
    Object.assign(state, {
      running: true,
      stopping: false,
      fault: '',
      current: null,
      done: 0,
      total: plan.takes.length,
      missing: [],
      phase: 'prepare',
      remaining: plan.seconds,
    })
    let tx,
      silent = 0
    try {
      update()
      if (!plan.snapshot || plan.snapshot !== kitSnapshot()) throw Error(t('Kit changed.', 'Kit geändert.'))
      tx = await beginCaptureMidi()
      if (state.stopping) return
      const { key } = await rpc('session', { ...settings, seconds: plan.seconds, snapshot: plan.snapshot })
      let kit = matchingKit()
      if (!kit) {
        kit = {
          key,
          snapshot: plan.snapshot,
          masks: Array(24).fill(0),
          slot: confirmed.slot,
          title: confirmed.name,
          updated: Date.now(),
        }
        state.catalog.unshift(kit)
      }
      if (kit.key !== key) throw Error(t('Kit version mismatch.', 'Kit-Version stimmt nicht überein.'))
      await delay(350)
      if (state.stopping) return
      if (state.fault) throw Error(state.fault)
      if (
        confirmed.slot !== S.kit ||
        confirmed.db !== db ||
        confirmed.guard !== guard ||
        confirmed.name !== titleOf(S.kit)
      )
        throw Error(t('The confirmed kit changed.', 'Das bestätigte Kit hat gewechselt.'))
      if (plan.snapshot !== kitSnapshot()) throw Error(t('Kit changed.', 'Kit geändert.'))
      for (const take of plan.takes) {
        if (state.stopping) break
        if (state.fault) throw Error(state.fault)
        const { zone, velocity, bit, ms } = take
        state.current = take
        state.phase = 'capture'
        update()
        let saved = false
        for (let attempt = 0; attempt < 2 && !state.stopping; ++attempt) {
          let started
          await tx.hit(zone, velocity, async () => {
            await rpc('arm', { zone, velocity })
            started = performance.now()
          })
          await delay(Math.max(0, ms - (performance.now() - started)))
          if (state.fault) throw Error(state.fault)
          // Freeze the take before the MIDI readback. Only verified hits go to disk.
          const end = await rpc('finish', { zone, velocity })
          await tx.verify()
          if (end === 'silent') continue
          const result = await rpc('save', { zone, velocity })
          if (result === 'saved') {
            forget(kit.key + '/' + zone + '/' + velocity)
            kit.masks[zone] |= 1 << bit
            saved = true
            silent = 0
            break
          }
          throw Error('WAV')
        }
        if (!saved) {
          if (state.stopping) break
          state.missing.push({ zone, velocity })
          if (++silent >= 3)
            throw Error(
              t(
                'No signal. Check the return channel and MIDI note.',
                'Kein Signal. Rückkanal und MIDI-Note prüfen.',
              ),
            )
        }
        state.done++
        state.remaining = Math.max(0, state.remaining - ms / 1000 - 0.3)
        update()
      }
    } finally {
      state.phase = 'restore'
      try {
        try {
          update()
        } finally {
          if (tx) await tx.restore()
        }
      } finally {
        try {
          await rpc('end')
        } finally {
          state.running = false
          state.phase = ''
          state.current = null
          renderStatus()
        }
      }
    }
  }
  return { state, rpc, index, matchingKit, stop, play, record }
})()
window.usbStudio = usbStudio
