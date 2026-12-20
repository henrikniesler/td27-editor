'use strict'
// Each primary MIDI zone owns eight bits, one for each velocity.
const kitVelocities = [16, 32, 48, 64, 80, 96, 112, 127]
function kitNearest(mask, v) {
  let nearest = 0
  kitVelocities.forEach((value, i) => {
    if (mask & (1 << i) && (!nearest || Math.abs(v - value) < Math.abs(v - nearest))) nearest = value
  })
  return nearest
}
function kitSnapshot(data = db, slot = S.kit) {
  const addresses = kits[slot].all
  if (!addresses.every((a) => data[a])) return ''
  return JSON.stringify(archive(subset(data, addresses), slot, 'module'))
}
// Catalog snapshots are immutable. Parse and validate each one only once,
// even when dragging a control causes many comparisons against the library.
const previewHistory = new WeakMap()
function recordedVersion(item) {
  if (!item.snapshot) return
  let source = previewHistory.get(item)
  if (!source || source.snapshot !== item.snapshot || source.k !== kits[item.slot]) {
    try {
      const { slot, format, blocks } = JSON.parse(item.snapshot)
      const k = kits[slot]
      if (
        !Number.isInteger(slot) ||
        (item.slot !== undefined && slot !== item.slot) ||
        format !== 'TD27-Studio/1' ||
        !k?.all.every((a) => full(a, blocks[a]))
      )
        return
      item.slot = slot
      item.title = textAt(blocks[k.c])
      source = { snapshot: item.snapshot, k, blocks }
      previewHistory.set(item, source)
    } catch {
      return
    }
  }
  return source
}

// Compare the signal path of an isolated MIDI note. All kit blocks have
// the same offsets from kit common, but absolute addresses vary by slot.
function zoneDifferences(source, current, k) {
  const delta = source.k.c - k.c
  const foreign = delta !== 0
  const old = (a) => source.blocks[a + delta]
  const block = (a) => !eq(old(a), current[a])
  const part = (a, start, end) => !eq(old(a).slice(start, end), current[a].slice(start, end))
  // For cross-kit matching ignore dormant settings only if both switches
  // are OFF. Keep the existing stricter change tracking for local revisions.
  const off = (a, offset = 0) => foreign && old(a)[offset] === 0 && current[a][offset] === 0
  const room = !off(k.room),
    overhead = !off(k.oh)
  // Title, subtitle and kit colour are visual metadata.
  const global =
    !off(k.eq) && block(k.eq)
      ? 'masterEq'
      : !off(k.comp) && block(k.comp)
        ? 'masterComp'
        : room && block(k.room)
          ? 'room'
          : overhead && (block(k.oh) || part(k.c, 44, 45))
            ? 'overhead'
            : part(k.c, 28, 32)
              ? 'volume'
              : !foreign && part(k.c, 45, 50)
                ? 'tempo'
                : ''
  if (global) return Array(24).fill(global)

  if (!source.zones || source.channel !== link.ch) {
    source.zones = captureKitZones(source.blocks, source.k)
    source.channel = link.ch
  }
  const before = source.zones
  return count(24, (z) => {
    const p = phys(z),
      common = k.common[z],
      c = current[common]
    if (p === 5 && (part(k.c, 32, 36) || part(k.c, 50, 52))) return 'hat'
    if (p === 1 && (!foreign || z === 2) && part(k.c, 36, 42)) return 'stick'
    if (p >= 1 && p <= 4 && part(k.c, 42, 43)) return 'brush'
    // Each kit must resolve to one playable zone. Different note numbers,
    // transmit gate times and MIDI channels are fine across kits.
    if (
      before[z].reason ||
      (!foreign &&
        (part(k.m, noteAt[z], noteAt[z] + 4) || part(k.m, 116 + z, 117 + z) || part(k.m, 140 + z, 141 + z)))
    )
      return 'midi'
    const pad = k.pad[p]
    if (off(pad, 1) ? part(pad, 0, 2) : block(pad)) return 'pad'
    const send = val(c, 24, 4, true) !== -601
    if (
      part(common, 0, 8) ||
      (c[7] && (part(common, 8, 13) || part(common, 42, 46))) ||
      (!off(common, 13) && part(common, 13, 24)) || // pad EQ
      part(common, 24, foreign && !send ? 28 : 29) || // MFX send and assignment
      part(common, 29, off(common, 31) ? 32 : 33) || // pedal bend and position
      (room && part(common, 33, 37)) ||
      (overhead && part(common, 37, 42))
    )
      return 'mix'
    for (let layer = 0; layer <= Number(c[7] === 1); ++layer) {
      // A user sample number alone cannot verify the underlying WAV.
      const inst = k.inst[layer][z],
        v = k.v[layer][z]
      if (foreign && current[inst][8] !== 0) return 'sample'
      const changed = off(inst, 9) ? part(inst, 0, 10) || part(inst, 17, 25) : block(inst)
      if (changed) return layer ? 'sub' : 'main'
      // The same V-Edit bytes serve different purposes for each instrument.
      const params = foreign && VEDIT_PARAMS[groupOf(current[inst])]
      if (params ? params.some((f) => part(v, f.o, f.o + f.n)) : block(v)) return layer ? 'sub' : 'main'
    }
    const route = k.fx[c[28] - 1]
    if (send) {
      if (route ? !off(route, 1) && block(route) : foreign || k.fx.some(block)) return 'mfx'
      // The module's global tempo isn't in the snapshot. A synced effect
      // is only portable when both kits specify the same fixed tempo.
      const fx = current[route]
      if (
        foreign &&
        fx[1] &&
        (!current[k.c][45] || part(k.c, 45, 50)) &&
        MFX_PARAMS[fx[0]]?.some((f) => f.name.startsWith('Tempo Sync') && readField(fx, f) === 1)
      )
        return 'tempo'
    }
    return ''
  })
}

// Prefer the exact recording, then this slot's history, then other kits.
// Only the current slot can serve as the baseline for "changes only".
function resolveKitTakes(catalog, snapshot, data = db, slot = S.kit) {
  const exact = catalog.find((item) => item.snapshot === snapshot)
  const masks = exact ? exact.masks.slice() : Array(24).fill(0)
  const sources = [],
    origins = count(24, () => Array(8))
  let baseline, reasons
  if (snapshot && catalog.length) {
    const k = kits[slot],
      zones = captureKitZones(data, k)
    const local = catalog.filter((item) => item.slot === slot)
    const others = catalog.filter((item) => item.slot !== slot)
    for (const candidate of [...local, ...others]) {
      const foreign = candidate.slot !== slot
      if (candidate === exact || !candidate.masks.some(Boolean)) continue
      if (baseline || foreign) {
        if (zones.every(({ zone, reason }) => reason || masks[zone] === 255)) break
        if (!zones.some(({ zone, reason }) => !reason && candidate.masks[zone] & ~masks[zone])) continue
      }
      const source = recordedVersion(candidate)
      if (!source) continue
      const differences = zoneDifferences(source, data, k)
      if (!foreign && !baseline) {
        baseline = candidate
        reasons = differences
      }
      for (const { zone, reason } of zones) {
        if (reason) continue
        if (differences[zone]) {
          // A partial intermediate revision can already contain the new
          // settings without having captured that change yet.
          if (!foreign && !reasons[zone] && candidate.masks[zone] & ~masks[zone]) reasons[zone] = 'pending'
          continue
        }
        const mask = candidate.masks[zone] & ~masks[zone] & 255
        if (!mask) continue
        masks[zone] |= mask
        sources.push({ key: candidate.key, slot: candidate.slot, zone, mask })
        for (let bit = 0; bit < 8; bit++) if (mask & (1 << bit)) origins[zone][bit] = candidate.key
      }
    }
  }
  return { snapshot, key: exact?.key, masks, sources, origins, baseline, reasons }
}

function takeWindow(data, k, zone) {
  const groups = [0, 1]
    .filter((l) => !l || data[k.common[zone]][7] === 1)
    .map((l) => groupOf(data[k.inst[l][zone]]))
    .join(' ')
  return /RIDE|CRASH|CHINA|SPLASH|CYMBAL|GONG|SOUND FX|USER SAMPLE/.test(groups) ? 7800 : 3700
}

function kitTakePlan(masks, only = -1, replace = false, changes, data = db, slot = S.kit) {
  const snapshot = kitSnapshot(data, slot),
    takes = []
  let seconds = 0
  if (!snapshot) return { snapshot, takes, seconds, zones: [] }
  const k = kits[slot]
  const zones = captureKitZones(data, k)
  for (const { zone, reason } of zones) {
    if (reason || (only >= 0 && zone !== only) || (changes && !changes[zone])) continue
    const ms = takeWindow(data, k, zone)
    for (let bit = kitVelocities.length - 1; bit >= 0; --bit) {
      const velocity = kitVelocities[bit]
      if ((!replace && masks?.[zone] & (1 << bit)) || !captureZoneAudible(data, k, zone, velocity)) continue
      takes.push({ zone, velocity, bit, ms })
      seconds += ms / 1000 + 0.3
    }
  }
  return { snapshot, takes, seconds: Math.ceil(seconds), zones }
}

const usbStudio = (() => {
  // Only numeric summaries leave this module. A report failure must never
  // interrupt a take, its cleanup, or the return to the original kit.
  function log(key, facts, status, step) {
    try {
      window.rehearsalLog?.event(key, facts, status, step)
    } catch {}
  }
  const pending = new Map(),
    decoded = new Map(),
    loading = new Map(),
    voices = new Set()
  let serial = 0,
    memory = 0,
    scanId = 0,
    epoch = 0
  const state = {
    online: false,
    running: false,
    estimating: false,
    stopping: false,
    total: 0,
    done: 0,
    current: null,
    folder: '',
    isDefault: true,
    folderError: '',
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
      // The Windows picker and a multi-GB transfer are user-paced operations.
      const timer =
        op === 'pickFolder' || op === 'changeFolder'
          ? null
          : setTimeout(
              () => {
                pending.delete(request)
                reject(Error(t('Audio timeout', 'Audio-Zeitüberschreitung') + ' · ' + op))
              },
              op === 'index' || op === 'reuse' ? 120000 : 20000,
            )
      pending.set(request, (m) => {
        clearTimeout(timer)
        pending.delete(request)
        if (m.error) reject(Error(m.error))
        else resolve(m.result)
      })
      sendHost('usbAudio', { request, op, lang: S.lang, ...data })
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

  function applyIndex(info) {
    info.catalog = info.catalog.filter(recordedVersion)
    // Two libraries can use the same kit key for entirely different recordings.
    // Refresh also replaces takes synced while the editor was open.
    stop()
    decoded.clear()
    loading.clear()
    memory = 0
    lastMatch = null
    Object.assign(state, { folderError: '' }, info, { indexReady: true })
  }
  async function index() {
    const ticket = ++scanId
    const info = await rpc('index')
    if (ticket === scanId) applyIndex(info)
  }
  function pickFolder(useDefault = false) {
    return rpc('pickFolder', { useDefault })
  }
  async function changeFolder(token, copy = false) {
    ++scanId
    const info = await rpc('changeFolder', { token, copy })
    ++scanId
    applyIndex(info)
    return { copied: info.copied }
  }
  function requireLibrary() {
    if (state.folderError) throw Error(state.folderError)
  }
  function matchingKit() {
    if (!state.catalog.length) return
    const snapshot = kitSnapshot()
    return state.catalog.find((item) => item.snapshot === snapshot)
  }
  let lastMatch
  function previewKit() {
    if (!state.catalog.length) return
    const snapshot = kitSnapshot()
    if (!snapshot) return
    if (
      lastMatch?.catalog !== state.catalog ||
      lastMatch.ch !== link.ch ||
      lastMatch.result.snapshot !== snapshot
    )
      lastMatch = { catalog: state.catalog, ch: link.ch, result: resolveKitTakes(state.catalog, snapshot) }
    return lastMatch.result
  }

  function planCapture(scope = 'auto', zone = -1) {
    const match = previewKit()
    const single = scope === 'one' || scope === 'redo'
    const force = scope === 'replace' || scope === 'redo'
    // With no earlier version the default fills the first recording. Once
    // there is a baseline, leave unrelated gaps in partial kits alone.
    const changes = scope === 'auto' ? match?.reasons : undefined
    const plan = kitTakePlan(match?.masks, single ? zone : -1, force, changes)
    plan.scope = scope
    plan.zone = single ? zone : -1
    plan.sources = (match?.sources || []).filter((row) => {
      if (single && row.zone !== zone) return row.slot === S.kit
      return !force
    })
    plan.baseline = match?.baseline
    plan.reasons = match?.reasons
    plan.reused = plan.sources.reduce(
      (n, row) => n + kitVelocities.filter((_, bit) => row.mask & (1 << bit)).length,
      0,
    )
    plan.reuseOnly = !plan.takes.length && plan.sources.some((row) => !single || row.zone === zone)
    return plan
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
      if (loading.get(key) !== load) return audio
      decoded.set(key, audio)
      memory += audio.length * audio.numberOfChannels * 4
      while (memory > 48 * 1024 * 1024 && decoded.size) forget(decoded.keys().next().value)
      return audio
    })()
    loading.set(key, load)
    try {
      return await load
    } finally {
      if (loading.get(key) === load) loading.delete(key)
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
    const library = Number.isInteger(p.kit.slot)
    const slot = library ? p.kit.slot : S.kit
    if (ctx.state === 'suspended') await ctx.resume()
    if (stamp !== epoch) return
    const sourceKey = p.kit.origins?.[p.zone][kitVelocities.indexOf(velocity)] || p.kit.key
    const audio = await buffer(ctx, { key: sourceKey }, p.zone, velocity)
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
    log('wav.started', {
      kit: slot + 1, zone: p.zone, requested: p.velocity, velocity, library, offline: !S.live,
    }, 'info', library ? '3.8' : '3.9')
  }
  async function record(settings, plan, update) {
    if (state.running || (!plan.takes.length && !plan.reuseOnly)) return
    return recordKit(settings, plan, update)
  }
  async function recordKit(settings, plan, update, midi, clock) {
    const zones = [...new Set(plan.takes.map((take) => take.zone))]
    const zone = plan.zone >= 0 ? plan.zone : zones.length === 1 ? zones[0] : null
    const single = ['one', 'redo'].includes(plan.scope) || (!plan.scope && zone !== null)
    const changes = plan.scope === 'auto' && plan.baseline
    const step = midi ? '5.3' : changes ? '5.5' : single ? '3.7' : '5.1'
    const stats = {
      kit: S.kit + 1, zone, zones, planned: plan.takes.length, saved: 0, reused: 0,
      missing: 0, silent: 0, velocities: [], stopped: false, batch: !!midi,
    }
    let status = 'fail'
    try {
      await captureKit(settings, plan, update, midi, clock, stats)
      stats.stopped = state.stopping
      const partial = stats.saved !== stats.planned || stats.reused !== (plan.reused || 0)
      status = stats.stopped || partial ? 'warn' : 'pass'
    } finally {
      log('wav.recorded', stats, status, step)
    }
  }
  async function captureKit(settings, plan, update, midi, clock, stats) {
    requireLibrary()
    const err = captureMidiReady(midi)
    if (err) throw Error(err)
    if (viActive()) throw Error(t('Unload VSTi first.', 'Zuerst VSTi entladen.'))
    const confirmed = { slot: S.kit, db, guard, name: titleOf(S.kit) }
    stop()
    window.stopTd27Samples?.()
    Object.assign(state, {
      running: true,
      // A stop or a device fault belongs to the entire batch.
      ...(midi ? {} : { stopping: false, fault: '' }),
      current: null,
      done: 0,
      total: plan.takes.length,
      saved: 0,
      inherited: 0,
      missing: [],
      phase: 'prepare',
      remaining: plan.seconds,
    })
    let tx,
      silent = 0
    try {
      update()
      if (!plan.snapshot || plan.snapshot !== kitSnapshot()) throw Error(t('Kit changed.', 'Kit geändert.'))
      tx = await beginCaptureMidi(midi)
      if (state.stopping) return
      let inherited
      if (plan.sources?.length) {
        inherited = await rpc('reuse', { snapshot: plan.snapshot, sources: plan.sources })
        lastMatch = null
        if (plan.sources.some(({ zone, mask }) => (inherited.masks[zone] & mask) !== mask))
          throw Error(
            t(
              'Recordings changed on disk. Check the refreshed list and start again.',
              'Aufnahmen auf der Festplatte haben sich geändert. Aktualisierte Liste prüfen und erneut starten.',
            ),
          )
        state.inherited = plan.reused
        stats.reused = state.inherited
        await tx.verify()
        if (state.stopping) return
      }
      const { key } = plan.reuseOnly
        ? inherited
        : await rpc('session', { ...settings, seconds: plan.seconds, snapshot: plan.snapshot })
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
      if (inherited) {
        if (inherited.key !== key)
          throw Error(t('Kit version mismatch.', 'Kit-Version stimmt nicht überein.'))
        kit.masks = inherited.masks
      }
      lastMatch = null
      if (plan.reuseOnly) return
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
        let saved = false
        for (let attempt = 0; attempt < 2 && !state.stopping; ++attempt) {
          clock?.hit(ms, attempt)
          update()
          if (state.stopping) break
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
          if (end === 'silent') {
            stats.silent++
            continue
          }
          const result = await rpc('save', { zone, velocity })
          if (result === 'saved') {
            // Count acknowledgements. A terminal silent take is marked
            // missing before the progress counter can advance.
            state.saved++
            stats.saved = state.saved
            if (zone === stats.zone) stats.velocities.push(velocity)
            forget(kit.key + '/' + zone + '/' + velocity)
            kit.masks[zone] |= 1 << bit
            lastMatch = null
            clock?.saved(ms)
            saved = true
            silent = 0
            break
          }
          throw Error('WAV')
        }
        if (!saved) {
          if (state.stopping) break
          state.missing.push({ zone, velocity })
          stats.missing++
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
          if (!midi) state.running = false
          state.phase = ''
          state.current = null
          renderStatus()
        }
      }
    }
  }
  // Fetch only the 100 common blocks. This does not select any kits.
  async function batchNames(update = () => {}) {
    const reason = batchMidiReady()
    if (reason || state.running) throw Error(reason || t('Recording', 'Aufnahme läuft'))
    const session = guard,
      target = db
    let failure
    await busy(t('Reading kit names', 'Kit-Namen lesen'), async () => {
      try {
        const names = await link.fetch(
          kits.map((k) => k.c),
          update,
        )
        if (session !== guard || !S.live || target !== db || !link.verified || queuedKit !== undefined)
          throw Error(t('Kit or connection changed.', 'Kit oder Verbindung geändert.'))
        Object.assign(target, names)
      } catch (e) {
        failure = e
      }
    })
    if (failure) throw failure
  }

  function selectedSlots(selection) {
    requireLibrary()
    if (state.running) throw Error(t('Recording in progress.', 'Aufnahme läuft bereits.'))
    if (
      !Array.isArray(selection) ||
      !selection.length ||
      selection.length > kits.length ||
      selection.some((slot) => !Number.isInteger(slot) || !kits[slot])
    )
      throw Error(t('Select valid kit slots.', 'Gültige Kitplätze wählen.'))
    const reason = batchMidiReady()
    if (reason) throw Error(reason)
    if (viActive()) throw Error(t('Unload VSTi first.', 'Zuerst VSTi entladen.'))
    return [...new Set(selection)]
  }

  // Simulate the real queue using a private catalog. Each successful virtual
  // take may be inherited later, but never appears in the offline library.
  const forecasts = new WeakMap()
  const reserve = 128 * 1024 * 1024
  const wavBytes = (ms, rate) => 44 + 4 * Math.ceil((ms * rate) / 1000)
  function estimateValid(estimate, routes, selection) {
    const saved = forecasts.get(estimate)
    return (
      !!saved &&
      saved.guard === guard &&
      saved.device === link.dev &&
      saved.channel === link.ch &&
      saved.input === routes.input &&
      saved.pair === routes.inputPair &&
      saved.db === db &&
      saved.catalog === state.catalog &&
      saved.current === kitSnapshot() &&
      S.live &&
      link.opened &&
      link.verified &&
      link.revision === 2 &&
      S.kit === liveKit &&
      eq(saved.ports, link.capturePorts || []) &&
      eq(estimate.slots, selection)
    )
  }
  function simulateKit(catalog, data, slot, previous, readMs, info, metadata) {
    const k = kits[slot]
    const snapshot = kitSnapshot(data, slot)
    const match = resolveKitTakes(catalog, snapshot, data, slot)
    const plan = kitTakePlan(match.masks, -1, false, undefined, data, slot)
    const planned = Array(24).fill(0)
    const existing = catalog.find((item) => item.snapshot === snapshot)
    const masks = match.masks.slice()
    const sizes = count(24, (z) => existing?.sizes?.[z]?.slice() || Array(8).fill(0))
    let copyBytes = 0,
      reused = 0,
      bytes = 0
    // Size of a linked WAV on disk is already accounted for at its source.
    for (const source of match.sources) {
      const donor = catalog.find((item) => item.key === source.key)
      const z = source.zone
      for (let bit = 0; bit < 8; bit++) {
        if (!(source.mask & (1 << bit))) continue
        const n = donor.sizes?.[z]?.[bit] || wavBytes(takeWindow(data, k, z), info.rate)
        sizes[z][bit] = n
        copyBytes += n
        reused++
      }
    }
    const takes = plan.takes.length
    const work = takes || reused
    // All keys and block values in kit.json are numeric or ASCII.
    const overhead = (work && !existing ? snapshot.length : 0) + (info.hardLinks ? 0 : copyBytes)
    for (const { zone, bit, ms } of plan.takes) {
      masks[zone] |= 1 << bit
      planned[zone] |= 1 << bit
      sizes[zone][bit] = wavBytes(ms, info.rate)
      bytes += sizes[zone][bit]
    }
    if (work) {
      if (existing) catalog.splice(catalog.indexOf(existing), 1)
      catalog.unshift({ slot, key: 'planned-' + slot, snapshot, masks, sizes })
    }
    // Count the selection read and the recording preflight separately.
    // Each strike verifies part of the kit. Use measured read times on slow
    // links, with the same minimum allowance as the live capture scheduler.
    const timing = {
      select: readMs + (previous === slot ? 0 : 150),
      prepare: (work ? readMs : 0) + (takes ? 350 : 0),
      audio: plan.takes.reduce((sum, t) => sum + t.ms, 0),
      hits: takes,
      verify: Math.max(300, (readMs * 20) / k.all.length),
      refresh: work ? metadata.indexMs : 0,
    }
    metadata.plans.push({ snapshot, planned, timing })
    return {
      slot,
      title: textAt(data[k.c]),
      sounds: new Set(plan.takes.map((t) => t.zone)).size,
      takes,
      reused,
      unavailable: plan.zones.filter((z) => z.reason).length,
      seconds: kitWorkMs(timing) / 1000,
      bytes: bytes + overhead,
      copyBytes,
      // Mirror the recorder's check at the start of each individual session.
      required: overhead + (takes ? Math.max(bytes, plan.seconds * info.rate * 4) : 0),
    }
  }

  async function estimateBatch(routes, selection, progress = () => {}) {
    try {
      const estimate = await calculate(routes, selection, progress)
      if (estimate) {
        const { sounds, takes, reused, seconds, bytes, required, rate, assumedRate, insufficient } = estimate
        log('batch.estimate', {
          kits: estimate.slots.map((slot) => slot + 1),
          sounds, takes, reused, seconds, bytes, required, rate, assumedRate, insufficient,
        }, insufficient ? 'warn' : 'pass', '5.2')
      } else log('batch.estimate', { stopped: true }, 'warn', '5.2')
      return estimate
    } catch (e) {
      log('batch.estimate', {}, 'fail', '5.2')
      throw e
    }
  }
  async function calculate(routes, selection, progress) {
    const slots = selectedSlots(selection)
    const input = routes.input,
      pair = routes.inputPair
    const metadata = {
      guard,
      device: link.dev,
      channel: link.ch,
      ports: (link.capturePorts || []).slice(),
      db,
      current: kitSnapshot(),
      input,
      pair,
      plans: [],
    }
    const cancelled = Symbol()
    let midi, result
    Object.assign(state, { running: true, estimating: true, stopping: false, fault: '' })
    try {
      // Hold the normal close/sleep and MIDI guards. Read each slot at its
      // address, without calling select(), opening a recorder or sending notes.
      progress(0, slots.length, slots[0])
      await rpc('batchBegin')
      midi = await beginBatchMidi()
      S.busy = t('Estimating batch', 'Aufwand berechnen')
      const check = () => {
        if (state.stopping) throw cancelled
        if (state.fault) throw Error(state.fault)
        midi.check()
      }
      check()
      const indexStart = performance.now()
      await index()
      requireLibrary()
      metadata.indexMs = performance.now() - indexStart
      check()
      const info = await rpc('estimateInfo', { input: input || '', inputPair: pair ?? 0 })
      const known = Number.isInteger(info.rate) && info.rate >= 8000 && info.rate <= 384000
      const catalog = state.catalog.slice()
      metadata.catalog = state.catalog
      result = {
        slots,
        rows: [],
        sounds: 0,
        takes: 0,
        reused: 0,
        seconds: 0,
        bytes: 0,
        copyBytes: 0,
        required: 0,
        rate: known ? info.rate : 48000,
        assumedRate: !known,
        free: info.free,
        hardLinks: !!info.hardLinks,
      }
      let previous = midi.original,
        totalRead = 0
      for (const [i, slot] of slots.entries()) {
        check()
        const k = kits[slot]
        const start = performance.now()
        const data = await link.fetch(k.all, check)
        check()
        if (!k.all.every((a) => full(a, data[a]))) throw Error(t('Incomplete kit', 'Kit unvollständig'))
        const readMs = Math.max(7 * (k.all.length - 1), performance.now() - start)
        const row = simulateKit(catalog, data, slot, previous, readMs, result, metadata)
        result.required = Math.max(result.required, result.bytes + row.required)
        for (const field of ['sounds', 'takes', 'reused', 'bytes', 'copyBytes']) result[field] += row[field]
        result.rows.push(row)
        totalRead += readMs
        previous = slot
        progress(i + 1, slots.length, slots[i + 1] ?? slot)
      }
      check()
      if (result.takes || result.reused) {
        // Include the initial disk scan and the final return. Round cumulative
        // times so the displayed rows add up even for long selections.
        result.rows[0].seconds += metadata.indexMs / 1000
        metadata.returnMs = previous === midi.original ? 0 : 150 + totalRead / slots.length
        result.rows.at(-1).seconds += metadata.returnMs / 1000
        let elapsed = 0
        for (const row of result.rows) {
          elapsed += row.seconds
          row.seconds = Math.ceil(elapsed) - result.seconds
          result.seconds += row.seconds
        }
        result.required += reserve
      } else {
        result.seconds = 0
        for (const row of result.rows) row.seconds = 0
      }
      result.insufficient = result.free < result.required
    } catch (e) {
      if (e !== cancelled) throw e
      return null
    } finally {
      try {
        if (midi && !(await midi.restore()) && !state.stopping)
          throw Error(t('Kit or connection changed.', 'Kit oder Verbindung geändert.'))
      } finally {
        try {
          await rpc('batchEnd')
        } finally {
          state.estimating = false
          state.running = false
          renderStatus()
        }
      }
    }
    if (state.stopping) return null
    forecasts.set(result, metadata)
    return result
  }

  function kitWorkMs(work, correction = 0) {
    return (
      work.select +
      work.prepare +
      work.audio +
      work.hits * Math.max(0, work.verify + correction) +
      work.refresh
    )
  }

  // The current step counts down against a monotonic clock. Future steps
  // keep their own budgets, so a slow read never consumes the next kit's time.
  function batchClock(forecast) {
    const queue = forecast.plans.map((p) => ({ ...p.timing }))
    let current,
      started = performance.now(),
      budget = forecast.indexMs,
      returnMs = forecast.returnMs || 0,
      correction = 0
    const begin = (ms) => {
      started = performance.now()
      budget = ms
    }
    const activeMs = () => Math.max(0, budget - (performance.now() - started))
    return {
      get remaining() {
        const queued = queue.reduce((total, work) => total + kitWorkMs(work, correction), 0)
        return (activeMs() + queued + returnMs) / 1000
      },
      get kitRemaining() {
        return current ? (activeMs() + kitWorkMs(current, correction)) / 1000 : 0
      },
      select(i) {
        current = queue[i]
        begin(current.select)
        current.select = 0
      },
      prepare(plan) {
        // A newly available recording may have removed work since Calculate.
        current.hits = plan.takes.length
        current.audio = plan.takes.reduce((total, t) => total + t.ms, 0)
        if (!current.hits && !plan.reuseOnly) current.prepare = current.refresh = 0
        begin(current.prepare)
        current.prepare = 0
      },
      hit(ms, attempt) {
        // A retry gets a fresh window without consuming a second planned hit.
        if (!attempt) {
          current.audio -= ms
          current.hits--
        }
        begin(ms + Math.max(0, current.verify + correction))
      },
      saved(ms) {
        // Learn only the variable MIDI / disk overhead. A long cymbal
        // or a retry must not inflate every subsequent snare hit.
        const observed = performance.now() - started - ms
        if (observed >= 0) correction += (observed - current.verify - correction) / 8
        begin(0)
      },
      refresh() {
        begin(current.refresh)
        current.refresh = 0
      },
      returning() {
        queue.length = 0
        current = null
        begin(returnMs)
        returnMs = 0
      },
    }
  }

  // Plan only after reading the selected module kit. Each completed kit
  // immediately becomes a source of takes for every remaining selection.
  async function recordBatch(settings, selection, update = () => {}, estimate) {
    const slots = selectedSlots(selection),
      routes = { ...settings }
    const stale = t(
      'The selection, kit or library changed. Calculate again.',
      'Auswahl, Kit oder Bibliothek geändert. Bitte erneut berechnen.',
    )
    if (estimate && (!estimateValid(estimate, routes, slots) || estimate.insufficient)) {
      log('batch.result', { invalidEstimate: true, saved: 0 }, 'fail', '5.3')
      throw Error(stale)
    }
    const forecast = forecasts.get(estimate)
    const clock = forecast && batchClock(forecast)
    const batch = {
      get remaining() {
        if (!clock || this.phase === 'stopped' || this.phase === 'error') return null
        if (this.phase === 'finished') return 0
        return state.stopping || state.fault ? null : clock.remaining
      },
      get kitRemaining() {
        return clock?.kitRemaining ?? state.remaining
      },
      slots,
      index: 0,
      slot: slots[0],
      original: S.kit,
      restored: false,
      phase: 'checking',
      completed: 0,
      skipped: 0,
      saved: 0,
      reused: 0,
      missing: 0,
      results: [],
    }
    Object.assign(state, {
      batch,
      running: true,
      stopping: false,
      fault: '',
      current: null,
      total: 0,
      done: 0,
      missing: [],
      remaining: 0,
      inherited: 0,
      phase: '',
    })
    let midi,
      failure,
      batchRequested = false
    const check = () => {
      if (state.fault) throw Error(state.fault)
      midi.check()
    }
    async function processKit(slot) {
      const row = {
        slot,
        title: titleOf(slot),
        saved: 0,
        reused: 0,
        missing: 0,
        unavailable: 0,
        status: 'stopped',
      }
      const { saved, reused, missing } = batch
      function report() {
        row.saved = state.saved
        row.reused = state.inherited
        row.missing = state.missing.length
        batch.saved = saved + row.saved
        batch.reused = reused + row.reused
        batch.missing = missing + row.missing
        update()
      }
      try {
        batch.phase = 'selecting'
        clock?.select(batch.index)
        update()
        if (state.stopping || !(await midi.select(slot, () => state.stopping))) return
        check()
        if (state.stopping) return
        row.title = titleOf(slot)
        batch.phase = 'planning'
        update()
        const plan = planCapture('all')
        if (!plan.snapshot || slot !== S.kit)
          throw Error(t('Kit read failed.', 'Kit konnte nicht gelesen werden.'))
        // Never start additional hits based on a stale preflight.
        const approved = forecast?.plans[batch.index]
        if (
          approved &&
          (approved.snapshot !== plan.snapshot ||
            plan.takes.some(({ zone, bit }) => !(approved.planned[zone] & (1 << bit))))
        )
          throw Error(stale)
        clock?.prepare(plan)
        row.unavailable = plan.zones.filter((z) => z.reason).length
        if (!plan.takes.length && !plan.reuseOnly) {
          row.status = 'skipped'
          batch.skipped++
        } else {
          batch.phase = 'recording'
          // A complete set of compatible takes only needs MIDI verification.
          await recordKit(routes, plan, report, midi, clock)
          report()
          check()
          if (state.stopping && (state.done < plan.takes.length || state.inherited < plan.reused)) return
          row.status = row.missing ? 'partial' : 'complete'
        }
        batch.completed++
      } catch (e) {
        row.status = 'error'
        throw e
      } finally {
        batch.results.push(row)
      }
    }
    try {
      stop()
      window.stopTd27Samples?.()
      update()
      batchRequested = true
      await rpc('batchBegin')
      midi = await beginBatchMidi()
      await index()
      requireLibrary()
      if (forecast) {
        const info = await rpc('estimateInfo', {
          input: routes.input || '',
          inputPair: routes.inputPair ?? 0,
        })
        if (
          info.free < estimate.required ||
          (info.rate || 48000) !== estimate.rate ||
          !!info.hardLinks !== estimate.hardLinks
        )
          throw Error(stale)
      }
      for (const [i, slot] of slots.entries()) {
        check()
        if (state.stopping) break
        batch.index = i
        batch.slot = slot
        await processKit(slot)
        // Re-read committed WAV masks, including inherited velocities.
        if (batch.results.at(-1).status !== 'skipped') {
          clock?.refresh()
          await index()
          requireLibrary()
        }
      }
      check()
    } catch (e) {
      failure = e
    } finally {
      batch.phase = 'returning'
      clock?.returning()
      try {
        update()
      } catch (e) {
        failure ??= e
      }
      try {
        if (midi) batch.restored = await midi.restore()
      } catch (e) {
        failure ??= e
      }
      try {
        if (batchRequested) await rpc('batchEnd')
      } catch (e) {
        failure ??= e
      }
      if (failure)
        await index().catch(() => {
          state.indexReady = false
        })
      batch.phase = failure ? 'error' : state.stopping ? 'stopped' : 'finished'
      state.running = false
      state.current = null
      state.phase = ''
      renderStatus()
      update()
    }
    const { completed, skipped, saved, reused, missing, restored } = batch
    const partial = state.stopping || !restored || missing || completed !== slots.length
    log('batch.result', {
      original: batch.original + 1, kits: slots.map((slot) => slot + 1),
      completed, skipped, saved, reused, missing, restored, stopped: state.stopping,
    }, failure ? 'fail' : partial ? 'warn' : 'pass', '5.3')
    if (failure) throw failure
    return batch
  }
  return {
    state,
    rpc,
    index,
    pickFolder,
    changeFolder,
    matchingKit,
    previewKit,
    planCapture,
    stop,
    play,
    record,
    batchNames,
    estimateBatch,
    estimateValid,
    recordBatch,
  }
})()
window.usbStudio = usbStudio
