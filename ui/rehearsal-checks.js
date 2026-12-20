'use strict'
// Diagnostics never load a kit, open a port, start playback or rescan storage.
// Keep reports independent of user labels, paths, port names and error text.
window.rehearsalChecks = (() => {
  let running = false
  const host = () => (typeof vi === 'undefined' ? null : vi)
  const blocked = () =>
    !!(
      link.pending ||
      queuedKit !== undefined ||
      learnSession ||
      window.usbStudio?.state.running ||
      window.usbStudio?.state.estimating ||
      window.sensitivity?.active ||
      window.groove?.active ||
      window.stage?.active ||
      window.rehearsalPads?.active ||
      window.kitInstruments?.busy ||
      host()?.switching ||
      window.document?.querySelector?.('#calibration')?.open
    )
  function local(report, slot, zones) {
    const usb = window.usbStudio?.state
    const vst = host()
    const playing = {
      groove: !!window.groove?.active,
      stage: !!window.stage?.active,
      capture: !!usb?.running,
      monitor: !!usb?.online,
      instrument: vst?.state === 'ready',
    }
    const active = Object.values(playing).some(Boolean)
    report(
      'playback',
      active ? 'warn' : 'pass',
      active ? 'Audio or performance tools active. Check levels and routing.' : 'No active playback tools.',
      active
        ? 'Audio oder Spielhilfen aktiv. Pegel und Signalweg prüfen.'
        : 'Keine Wiedergabefunktion aktiv.',
      playing,
    )
    const linked = !!window.kitInstruments?.get(slot)
    const ready = playing.instrument
    const fault = !!window.kitInstruments?.error || vst?.state === 'error'
    const state = fault || vst?.switching || vst?.missingInput ? 'warn' : ready ? 'pass' : 'skip'
    report(
      'instrument',
      state,
      state === 'warn'
        ? 'Check VSTi status and MIDI input.'
        : ready
          ? 'Host ready. Audition separately.'
          : linked
            ? 'Preset linked. Host not running.'
            : 'No running VSTi.',
      state === 'warn'
        ? 'VSTi-Status und MIDI-Eingang prüfen.'
        : ready
          ? 'Host bereit. Klang separat prüfen.'
          : linked
            ? 'Preset verknüpft. Host läuft nicht.'
            : 'Kein VSTi aktiv.',
      { ready, linked, kit: slot + 1, autoRecall: !!window.kitInstruments?.enabled },
    )
    if (!zones)
      return report('layout', 'fail', 'Check pad and cable assignments.', 'Pad- und Kabelzuordnung prüfen.')
    const split = routingPairs.filter((h) => routingSplit(layout, h))
    const incomplete = split.filter((h) => !zones.includes(h) || !zones.includes(h + 1))
    const digital = starts.slice(0, -1).filter((h) => cableMode(layout, h).startsWith('usb'))
    const summary = zones.length + ' Pads · 2× Mono ' + split.length + ' · USB ' + digital.length
    report(
      'layout',
      incomplete.length ? 'warn' : 'pass',
      summary + (incomplete.length ? ' · Check empty split sides.' : ''),
      summary + (incomplete.length ? ' · Freie Split-Seiten prüfen.' : ''),
      { pads: zones.length, split, incomplete, digital },
    )
  }
  function preview(report, slot, used) {
    const usb = window.usbStudio?.state
    const k = kits[slot]
    const facts = { kit: slot + 1 }
    if (!used || !k?.all.every((a) => full(a, db[a])))
      return report(
        'preview',
        'skip',
        'Load a complete kit and layout.',
        'Vollständiges Kit und Aufbau laden.',
        facts,
      )
    if (usb?.folderError)
      return report('preview', 'warn', 'Check the recording folder.', 'Aufnahmeordner prüfen.', facts)
    if (!usb?.indexReady || usb.running || usb.estimating)
      return report(
        'preview',
        'skip',
        'Refresh the offline library.',
        'Offline-Bibliothek aktualisieren.',
        facts,
      )
    try {
      // Only inspect the last local index. A rescan would interrupt preview playback.
      const { masks } = resolveKitTakes(usb.catalog, kitSnapshot(db, slot), db, slot)
      const routes = captureKitZones(db, k)
      const skipped = [],
        zones = []
      let required = 0,
        available = 0
      for (const zone of used) {
        if (routes[zone].reason) {
          skipped.push(zone)
          continue
        }
        const wanted = kitVelocities.filter((v) => captureZoneAudible(db, k, zone, v))
        const missing = wanted.filter((v) => !(masks[zone] & (1 << kitVelocities.indexOf(v))))
        const count = wanted.length - missing.length
        required += wanted.length
        available += count
        zones.push({ zone, required: wanted.length, available: count, missing })
      }
      const totals = available + '/' + required
      report(
        'preview',
        required && available === required && !skipped.length ? 'pass' : 'warn',
        totals + ' WAV hits indexed · ' + skipped.length + ' pads skipped.',
        totals + ' WAV-Anschläge im Index · ' + skipped.length + ' Pads ausgelassen.',
        { ...facts, required, available, skipped, zones },
      )
    } catch {
      report('preview', 'warn', 'Check the recording index.', 'Aufnahmeindex prüfen.', facts)
    }
  }
  function mapping(report, slot, used, bytes, live, matches) {
    const k = kits[slot]
    if (!used || !full(k.m, bytes))
      return report('map', 'skip', 'Check kit and layout first.', 'Zuerst Kit und Aufbau prüfen.')
    const data = { [k.m]: bytes },
      off = [],
      ambiguous = []
    for (const z of used) {
      const n = midiNote(data, k, z)
      if (n === 128) off.push(z)
      else if (
        !eq(matchHits(data, k, n, midiCh(data, k, z)), [z]) ||
        hitAssignments.some(([o, x]) => x === z && o !== noteAt[z] && val(bytes, o, 4) === n)
      )
        ambiguous.push(z)
    }
    const conflicts = [...off, ...ambiguous].map(zoneText).join(', ')
    const summary = used.length - off.length - ambiguous.length + '/' + used.length
    const status = matches === false ? 'fail' : conflicts ? 'warn' : live ? 'pass' : 'skip'
    report(
      'map',
      status,
      (live ? '' : 'Offline · ') +
        summary +
        ' unique routes' +
        (matches === false ? ' · Reload changed map.' : '') +
        (conflicts ? ' · Check ' + conflicts : ''),
      (live ? '' : 'Offline · ') +
        summary +
        ' eindeutige Zonen' +
        (matches === false ? ' · Geänderte Zuordnung neu lesen.' : '') +
        (conflicts ? ' · Prüfen ' + conflicts : ''),
      { live, kit: slot + 1, off, ambiguous, matches },
    )
  }
  async function run(emit, cancelled = () => false) {
    if (cancelled()) return
    if (running) return emit('connection', 'skip', 'Test already running.', 'Test läuft bereits.', {})
    running = true
    try {
      const report = (key, status, en, de, facts = {}) => {
        if (!cancelled()) emit(key, status, en, de, facts)
      }
      const slot = S.kit,
        k = kits[slot],
        session = guard,
        data = db,
        online = S.live
      const { dev, ch, revision } = link
      const used = validLayout(layout) ? [0, 1, ...layout.rows.map((r) => r.z), 9] : null
      report(
        'safety',
        link.arm ? 'warn' : S.live ? 'pass' : 'skip',
        link.arm ? 'Lock editing before testing.' : S.live ? 'Write protection on.' : 'Offline.',
        link.arm ? 'Vor dem Test Schreibschutz aktivieren.' : S.live ? 'Schreibschutz aktiv.' : 'Offline.',
        { live: S.live, armed: link.arm },
      )
      local(report, slot, used)
      preview(report, slot, used)
      const skip = () => {
        for (const key of ['current', 'map', 'bank'])
          if (key === 'map' && !online && k) mapping(report, slot, used, data[k.m], false, null)
          else report(key, 'skip', 'No verified module read.', 'Keine geprüfte Modulantwort.')
      }
      if (cancelled()) return
      if (
        !S.live ||
        !link.verified ||
        !link.opened ||
        data !== hw ||
        !k ||
        !Number.isInteger(dev) ||
        dev < 16 ||
        dev > 31 ||
        !Number.isInteger(ch) ||
        ch < 0 ||
        ch > 15
      ) {
        report(
          'connection',
          S.live ? 'fail' : 'skip',
          'Connect MIDI and read the module.',
          'MIDI verbinden und Modul lesen.',
        )
        return skip()
      }
      if (liveKit !== slot || link.arm || link.busy || link.cancel || blocked()) {
        report(
          'connection',
          'warn',
          'Select the active kit, lock editing and finish other tasks.',
          'Aktives Kit wählen, Schreibschutz aktivieren und andere Vorgänge beenden.',
        )
        return skip()
      }
      const cache = [k.c, k.m, setup[1]].map((a) => data[a]?.slice())
      const times = [],
        started = Date.now()
      let result
      const stable = () =>
        !cancelled() &&
        !link.cancel &&
        !link.arm &&
        link.opened &&
        link.verified &&
        S.live &&
        session === guard &&
        data === db &&
        data === hw &&
        S.kit === slot &&
        liveKit === slot &&
        dev === link.dev &&
        ch === link.ch &&
        revision === link.revision &&
        !blocked()
      async function read(a) {
        if (!stable()) throw Error()
        const start = Date.now()
        const bytes = await link.request(a, byAddr.get(a).len)
        times.push(Math.max(0, Date.now() - start))
        if (!stable() || !full(a, bytes)) throw Error()
        return bytes
      }
      // Catch inside busy: a failed diagnostic must not alter edit permission.
      await busy(t('Checking TD-27', 'Prüfe TD-27'), async () => {
        try {
          const [first] = await read(0)
          if (first !== slot) return
          const common = await read(k.c)
          const midi = await read(k.m)
          const [bank] = await read(setup[1])
          const same =
            eq(common, await read(k.c)) && eq(midi, await read(k.m)) && bank === (await read(setup[1]))[0]
          if (!same || (await read(0))[0] !== first) return
          result = { common, midi, bank }
        } catch {
          // Transport errors can contain private port names.
        }
      })
      if (cancelled()) return
      const ms = Math.max(0, Date.now() - started)
      const facts = {
        deviceId: dev + 1,
        channel: ch + 1,
        revision: Number.isInteger(revision) ? revision : null,
        replies: times.length,
        ms,
        maxMs: Math.max(0, ...times),
      }
      if (!result || !stable()) {
        report(
          'connection',
          'fail',
          'Read failed or data changed. Read the active kit again.',
          'Lesefehler oder Daten geändert. Aktives Kit neu lesen.',
          facts,
        )
        return skip()
      }
      const { common, midi, bank } = result
      const matches = (i, a, bytes) => eq(cache[i] ?? [], bytes) && eq(data[a] ?? [], bytes)
      const same = matches(0, k.c, common)
      const valid = !!trigger[bank]
      const bankMatch = cache[2] ? matches(2, setup[1], [bank]) : null
      const summary = 'ID ' + facts.deviceId + ' · CH ' + facts.channel + ' · ' + ms + ' ms'
      report(
        'connection',
        revision === 2 ? 'pass' : 'warn',
        summary + (revision === 2 ? '' : ' · Check firmware 2.x.'),
        summary + (revision === 2 ? '' : ' · Firmware 2.x prüfen.'),
        facts,
      )
      const number = 'Kit ' + padNum(slot + 1)
      report(
        'current',
        same ? 'pass' : 'fail',
        number + (same ? ' · Common settings match.' : ' · Reload changed kit.'),
        number + (same ? ' · Kit-Parameter stimmen überein.' : ' · Geändertes Kit neu lesen.'),
        { kit: slot + 1, matches: same },
      )
      mapping(report, slot, used, midi, true, matches(1, k.m, midi))
      report(
        'bank',
        !valid ? 'fail' : bankMatch === false ? 'warn' : 'pass',
        !valid
          ? 'Invalid trigger bank.'
          : 'Bank ' + (bank + 1) + (bankMatch === false ? ' · Read again.' : ' · Shared by kits.'),
        !valid
          ? 'Ungültige Trigger-Bank.'
          : 'Bank ' + (bank + 1) + (bankMatch === false ? ' · Neu lesen.' : ' · Kitübergreifend.'),
        { bank: valid ? bank + 1 : null, matches: bankMatch },
      )
    } finally {
      running = false
    }
  }
  return { run }
})()
