'use strict'
// Inspect the exact Snare Head layers that offline playback would use. Never
// substitute a nearby velocity, use a decoded cache or open an audio output.
window.rehearsalWav = (() => {
  const zone = 1
  let running = false
  const pause = () => new Promise((resolve) => setTimeout(resolve, 0))

  async function decode(encoded, decoders, check) {
    if (typeof encoded !== 'string' || !encoded.length) throw Error()
    let bytes
    if (typeof Uint8Array.fromBase64 === 'function') bytes = Uint8Array.fromBase64(encoded)
    else {
      // Older WebViews. Keep base64 chunks aligned on a four-character boundary.
      bytes = new Uint8Array(
        (encoded.length / 4) * 3 - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0),
      )
      for (let i = 0, pos = 0; i < encoded.length; i += 524288) {
        if (i) {
          await pause()
          check()
        }
        const part = atob(encoded.slice(i, i + 524288))
        for (let j = 0; j < part.length; j++) bytes[pos++] = part.charCodeAt(j)
      }
    }
    // PreviewStore.Read has checked the canonical 44-byte stereo PCM header.
    // Decode at the original rate so resampling cannot create peak overshoots.
    const rate = new DataView(bytes.buffer).getUint32(24, true)
    if (rate < 8000 || rate > 384000) throw Error()
    if (!decoders.has(rate)) decoders.set(rate, new OfflineAudioContext(2, 1, rate))
    const audio = await decoders.get(rate).decodeAudioData(bytes.buffer)
    check()
    if (audio.numberOfChannels !== 2 || !audio.length) throw Error()
    let peak = 0
    for (let ch = 0; ch < 2; ch++) {
      const samples = audio.getChannelData(ch)
      for (let offset = 0; offset < samples.length; offset += 262144) {
        if (offset) {
          await pause()
          check()
        }
        const end = Math.min(samples.length, offset + 262144)
        for (let i = offset; i < end; i++) peak = Math.max(peak, Math.abs(samples[i]))
      }
    }
    if (!Number.isFinite(peak)) throw Error()
    return peak
  }

  function summarize(facts) {
    const { missing, unreadable, silent, nearFullScale, decoded } = facts
    const refresh = missing.length || unreadable.length
    const status =
      unreadable.length || silent.length ? 'fail' : refresh || nearFullScale.length ? 'warn' : 'pass'
    function text(de) {
      const parts = [decoded + (de ? '/8 WAVs gelesen' : '/8 WAVs decoded')]
      if (missing.length) parts.push((de ? 'Fehlen ' : 'Missing ') + missing.join(', '))
      if (unreadable.length) parts.push((de ? 'Unlesbar ' : 'Unreadable ') + unreadable.join(', '))
      if (silent.length) parts.push((de ? 'Stumm ' : 'Silent ') + silent.join(', '))
      if (nearFullScale.length)
        parts.push((de ? 'Nahe Vollaussteuerung ' : 'Near full scale ') + nearFullScale.join(', '))
      if (refresh)
        parts.push(
          de
            ? 'Offline-Bibliothek aktualisieren und erneut prüfen.'
            : 'Refresh the offline library and retry.',
        )
      return parts.join(' · ')
    }
    return { status, en: text(false), de: text(true), facts }
  }

  async function run(progress = () => {}, cancelled = () => false) {
    const slot = S.kit,
      kit = kits[slot],
      usb = window.usbStudio,
      state = usb?.state
    const skip = (en, de) => ({ status: 'skip', en, de, facts: { kit: slot + 1, zone } })
    const cancelledResult = () => skip('WAV check cancelled.', 'WAV-Prüfung abgebrochen.')
    const unavailable = () =>
      skip(
        'Check the folder and refresh the offline library first.',
        'Ordner prüfen und zuerst die Offline-Bibliothek aktualisieren.',
      )
    const occupied = () =>
      state?.running ||
      state?.estimating ||
      link.busy ||
      link.pending ||
      queuedKit !== undefined ||
      learnSession ||
      window.groove?.active ||
      window.stage?.active ||
      window.rehearsalPads?.active ||
      window.sensitivity?.active ||
      window.kitInstruments?.busy
    if (cancelled()) return cancelledResult()
    if (running || occupied())
      return skip('Finish the current operation first.', 'Zuerst den laufenden Vorgang beenden.')
    if (!state?.indexReady || state.folderError || !Array.isArray(state.catalog)) return unavailable()
    if (!validLayout(layout) || !kit?.all.every((a) => full(a, db[a])))
      return skip('Load a complete kit and layout.', 'Vollständiges Kit und Aufbau laden.')
    if (S.live && (!link.verified || !link.opened || link.cancel || liveKit !== slot || hw !== db))
      return skip('Read the active module kit first.', 'Zuerst das aktive Modul-Kit lesen.')
    if (typeof window.OfflineAudioContext !== 'function' || typeof usb.rpc !== 'function')
      return skip('WAV decoder unavailable.', 'WAV-Decoder nicht verfügbar.')

    running = true
    try {
      const session = guard,
        data = db,
        online = S.live,
        active = liveKit
      const { dev, ch, opened, verified } = link
      const { catalog, folder } = state
      const position = JSON.stringify(layout)
      const snapshot = kitSnapshot(data, slot)
      const { masks, origins, key } = resolveKitTakes(catalog, snapshot, data, slot)
      const changed = Symbol()
      function check() {
        if (
          cancelled() ||
          occupied() ||
          session !== guard ||
          data !== db ||
          S.live !== online ||
          (online && (link.cancel || hw !== data)) ||
          liveKit !== active ||
          slot !== S.kit ||
          link.dev !== dev ||
          link.ch !== ch ||
          link.opened !== opened ||
          link.verified !== verified ||
          usb !== window.usbStudio ||
          state !== usb.state ||
          folder !== state.folder ||
          catalog !== state.catalog ||
          state.folderError ||
          !state.indexReady
        )
          throw changed
      }
      function verify() {
        check()
        if (position !== JSON.stringify(layout) || snapshot !== kitSnapshot(data, slot)) throw changed
      }
      const decoders = new Map()
      const facts = {
        kit: slot + 1,
        zone,
        decoded: 0,
        missing: [],
        unreadable: [],
        silent: [],
        nearFullScale: [],
        levels: [],
      }
      try {
        progress(0, kitVelocities.length)
        for (const [bit, velocity] of kitVelocities.entries()) {
          verify()
          const source = origins[zone][bit] || key
          if (!(masks[zone] & (1 << bit)) || !source) facts.missing.push(velocity)
          else {
            try {
              const encoded = await usb.rpc('read', { key: source, zone, velocity })
              verify()
              const peak = await decode(encoded, decoders, check)
              facts.decoded++
              facts.levels.push({ velocity, peak: +peak.toFixed(6) })
              // Same silence threshold as StereoCapture.Encode and same
              // near-full-scale warning as the rehearsal USB monitor.
              if (peak < 8 / 32768) facts.silent.push(velocity)
              else if (peak >= 0.999) facts.nearFullScale.push(velocity)
            } catch (e) {
              if (e === changed) throw e
              facts.unreadable.push(velocity)
            }
          }
          verify()
          progress(bit + 1, kitVelocities.length)
        }
        verify()
        return summarize(facts)
      } catch {
        if (cancelled()) return cancelledResult()
        return skip(
          'Kit, layout, library or connection changed. Retry the check.',
          'Kit, Aufbau, Bibliothek oder Verbindung geändert. Prüfung wiederholen.',
        )
      }
    } catch {
      return unavailable()
    } finally {
      running = false
    }
  }
  return { run }
})()
