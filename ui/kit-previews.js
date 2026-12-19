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
function kitSnapshot() {
  if (!K().all.every((a) => db[a])) return ''
  return JSON.stringify(archive(subset(db, K().all), S.kit, 'module'))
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
function resolveKitTakes(catalog, snapshot) {
  const exact = catalog.find((item) => item.snapshot === snapshot)
  const masks = exact ? exact.masks.slice() : Array(24).fill(0)
  const sources = [],
    origins = count(24, () => Array(8))
  let baseline, reasons
  if (snapshot && catalog.length) {
    const k = K(),
      zones = captureKitZones()
    const local = catalog.filter((item) => item.slot === S.kit)
    const others = catalog.filter((item) => item.slot !== S.kit)
    for (const candidate of [...local, ...others]) {
      const foreign = candidate.slot !== S.kit
      if (candidate === exact || !candidate.masks.some(Boolean)) continue
      if (baseline || foreign) {
        if (zones.every(({ zone, reason }) => reason || masks[zone] === 255)) break
        if (!zones.some(({ zone, reason }) => !reason && candidate.masks[zone] & ~masks[zone])) continue
      }
      const source = recordedVersion(candidate)
      if (!source) continue
      const differences = zoneDifferences(source, db, k)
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

function kitTakePlan(masks, only = -1, replace = false, changes) {
  const snapshot = kitSnapshot(),
    takes = []
  let seconds = 0
  if (!snapshot) return { snapshot, takes, seconds, zones: [] }
  const zones = captureKitZones()
  const k = K()
  for (const { zone, reason } of zones) {
    if (reason || (only >= 0 && zone !== only) || (changes && !changes[zone])) continue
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
        op === 'index' || op === 'reuse' ? 120000 : 20000,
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
    info.catalog = info.catalog.filter(recordedVersion)
    Object.assign(state, info, { indexReady: true })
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
  }
  async function record(settings, plan, update) {
    if (state.running || (!plan.takes.length && !plan.reuseOnly)) return
    return recordKit(settings, plan, update)
  }
  async function recordKit(settings, plan, update, midi) {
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
            lastMatch = null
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

  // Plan only after reading the selected module kit. Each completed kit
  // immediately becomes a source of takes for every remaining selection.
  async function recordBatch(settings, selection, update = () => {}) {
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
    const slots = [...new Set(selection)],
      routes = { ...settings }
    const batch = {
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
        row.saved = state.done - state.missing.length
        row.reused = state.inherited
        row.missing = state.missing.length
        batch.saved = saved + row.saved
        batch.reused = reused + row.reused
        batch.missing = missing + row.missing
        update()
      }
      try {
        batch.phase = 'selecting'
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
        row.unavailable = plan.zones.filter((z) => z.reason).length
        if (!plan.takes.length && !plan.reuseOnly) {
          row.status = 'skipped'
          batch.skipped++
        } else {
          batch.phase = 'recording'
          // A complete set of compatible takes only needs MIDI verification.
          await recordKit(routes, plan, report, midi)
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
      for (const [i, slot] of slots.entries()) {
        check()
        if (state.stopping) break
        batch.index = i
        batch.slot = slot
        await processKit(slot)
        // Re-read committed WAV masks, including inherited velocities.
        if (batch.results.at(-1).status !== 'skipped') await index()
      }
      check()
    } catch (e) {
      failure = e
    } finally {
      batch.phase = 'returning'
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
    if (failure) throw failure
    return batch
  }
  return {
    state,
    rpc,
    index,
    matchingKit,
    previewKit,
    planCapture,
    stop,
    play,
    record,
    batchNames,
    recordBatch,
  }
})()
window.usbStudio = usbStudio
