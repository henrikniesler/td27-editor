'use strict'
// A MIDI zone tells us the logical pad, not its digital registration.
// Read the active bank from SetupControl. Never select a bank on the module.
const triggerAdjustment = (() => {
  const offsets = [1, 2, 3, 4]
  const stale = () =>
    Error(t('Input or bank changed. Read again.', 'Eingang oder Bank geändert. Erneut lesen.'))
  function address(bank, z, digital) {
    if (
      !Number.isInteger(bank) ||
      !trigger[bank] ||
      !Number.isInteger(z) ||
      z < 0 ||
      z >= 24 ||
      !Number.isInteger(digital) ||
      digital < 0 ||
      digital > 12
    )
      throw stale()
    return trigger[bank][digital ? 12 + digital : 1 + phys(z)]
  }
  function valid(a, bytes) {
    const type = byAddr.get(a)?.type
    return (
      ['TrigAnalog', 'TrigDigital'].includes(type) &&
      full(a, bytes) &&
      PARAMS[type]
        .filter((f) => offsets.includes(f.o))
        .every((f) => bytes[f.o] >= f.min && bytes[f.o] <= f.max)
    )
  }
  function changes(a, before, draft) {
    if (!valid(a, before) || !valid(a, draft)) throw stale()
    const result = []
    for (let i = 0; i < before.length; i++) {
      if (before[i] === draft[i]) continue
      if (!offsets.includes(i)) throw stale()
      result.push(i)
    }
    return result
  }
  async function read(z, digital, check) {
    check()
    const [bank] = await link.request(setup[1], 1)
    check()
    const a = address(bank, z, digital)
    const bytes = await link.request(a, byAddr.get(a).len)
    check()
    if (!valid(a, bytes)) throw stale()
    return { bank, a, bytes }
  }
  async function send(snapshot, draft, check, beforeWrite) {
    // Preflight against the module, not a possibly stale System tab.
    const { z, digital, bank, a, bytes } = snapshot
    const changed = changes(a, bytes, draft)
    const expected = bytes.slice()
    for (const o of changed) {
      const current = await read(z, digital, check)
      check()
      if (current.bank !== bank || current.a !== a || !eq(current.bytes, expected)) throw stale()
      beforeWrite?.()
      link.write(a, o, [draft[o]])
      expected[o] = draft[o]
      await delay(65)
    }
    const result = await read(z, digital, check)
    check()
    if (result.a !== a || !eq(result.bytes, draft))
      throw Error(t('TD-27 values differ. Read again.', 'TD-27-Werte weichen ab. Erneut lesen.'))
    return result
  }
  function local(snapshot, draft) {
    const { z, digital, bank, a, bytes } = snapshot
    if (
      S.live ||
      link.opened ||
      db !== offline ||
      address(bank, z, digital) !== a ||
      !eq(offline[a] || emptyBlock(a), bytes)
    )
      throw stale()
    changes(a, bytes, draft)
    if (!savePref('offline', { ...offline, [a]: draft })) throw Error(t('Storage full', 'Speicher voll'))
    offline[a] = draft.slice()
  }
  function stats(series) {
    const clips = series.filter((x) => x === 127).length
    const peak = series.length ? Math.max(...series) : 0
    const mean = series.length ? Math.round(series.reduce((a, b) => a + b, 0) / series.length) : 0
    return { clips, peak, mean, suggestion: series.length < 6 ? null : clips >= 2 ? -1 : peak < 110 ? 1 : 0 }
  }
  return { address, valid, changes, read, send, local, stats }
})()

window.sensitivity = (() => {
  const panel = $('#sensitivity')
  const q = (s) => panel.querySelector(s)
  const model = triggerAdjustment
  const titles = () => [
    '',
    t('Sensitivity', 'Empfindlichkeit'),
    t('Rim gain', 'Rim Gain'),
    t('Threshold', 'Schwelle'),
    t('Curve', 'Kurve'),
  ]
  const button = (key, text, cls = '') =>
    `<button type="button" class="${cls}" data-sens="${key}">${text}</button>`
  let state
  function close() {
    state = null
    if (panel.open) panel.close()
  }
  function message(text, error = false) {
    q('#sensMessage').textContent = text
    q('#sensMessage').classList.toggle('sensWarn', error)
  }
  function meter() {
    const { series, previous } = state
    const { peak, mean, clips, suggestion } = model.stats(series)
    const v = series.at(-1)
    q('#sensVelocity').textContent = v || '—'
    q('#sensLevel').style.width = ((v || 0) * 100) / 127 + '%'
    q('#sensLevel').classList.toggle('atLimit', v === 127)
    q('#sensPeak').style.left = (peak * 100) / 127 + '%'
    q('#sensInfo').textContent = [
      series.length + ' / 12',
      'Ø ' + (mean || '—'),
      'Max ' + (peak || '—'),
      clips + ' × 127',
      previous ? t('Before Ø ', 'Vorher Ø ') + previous.mean + ' · Max ' + previous.peak : '',
    ]
      .filter(Boolean)
      .join('   ·   ')
    q('#sensGuide').textContent =
      suggestion === null
        ? t(
            'Try six strong, even hits on the selected zone. The last 12 count.',
            'Spiele sechs kräftige, gleichmäßige Schläge auf die gewählte Zone. Die letzten 12 zählen.',
          )
        : suggestion < 0
          ? t('Repeated 127s. Try one step lower and test again.', 'Mehrfach 127. Teste eine Stufe weniger.')
          : suggestion > 0
            ? t(
                'If these were strong hits, try one step higher.',
                'Waren das kräftige Schläge? Teste eine Stufe mehr.',
              )
            : t(
                'Check soft hits too. Leave room for accents.',
                'Teste auch leise Schläge. Lass Platz für Akzente.',
              )
  }
  function hit(z, velocity) {
    if (
      !state ||
      !panel.open ||
      state.pending ||
      !Number.isInteger(velocity) ||
      velocity < 1 ||
      velocity > 127 ||
      !Number.isInteger(z) ||
      z < 0 ||
      z >= 24
    )
      return
    if (state.listen) {
      state.listen = false
      if (state.z !== z) {
        select(z)
        return
      }
      message(t('Pad selected. Play six strong hits.', 'Pad gewählt. Sechs kräftige Schläge spielen.'))
      controls()
    }
    if (state.z !== z) return
    state.series.push(velocity)
    if (state.series.length > 12) state.series.shift()
    meter()
  }
  function field(o) {
    return PARAMS[byAddr.get(state.snapshot.a).type].find((f) => f.o === o)
  }
  function show(o, raw) {
    return o === 1 ? (1 + raw * 0.5).toFixed(1) : o === 2 ? (raw * 0.1).toFixed(1) : format(field(o), raw)
  }
  function settings() {
    const { snapshot, draft } = state
    if (!snapshot) {
      q('#sensSettings').replaceChildren()
      return
    }
    const slider = (o) => {
      const f = field(o),
        title = titles()[o]
      const control =
        o === 4
          ? `<select data-adjust="4" aria-label="${title}">${f.labels.map((label, i) => opt(i, label, i === draft[o])).join('')}</select>`
          : `<button data-nudge="${-o}" aria-label="${title} −">−</button>
           <input type="range" min="${f.min}" max="${f.max}" step="1" value="${draft[o]}" data-adjust="${o}" aria-label="${title}">
           <button data-nudge="${o}" aria-label="${title} +">+</button>`
      return `<div class="sensParam"><strong>${title}<small>${t('Current', 'Aktuell')} · ${show(o, snapshot.bytes[o])}</small></strong>
        ${control}<output data-value="${o}"></output></div>`
    }
    q('#sensSettings').innerHTML =
      slider(1) +
      `<details ${state.expanded ? 'open' : ''}><summary>${t('Rim gain, threshold and curve', 'Rim Gain, Schwelle und Kurve')}</summary>
      ${slider(2)}${slider(3)}${slider(4)}</details>`
    q('details').ontoggle = (e) => {
      if (state && e.target === q('details')) state.expanded = e.target.open
    }
  }
  function controls() {
    const { pending, live, listen, draft, snapshot, original } = state
    const dirty = snapshot && !eq(snapshot.bytes, draft)
    const lock = pending || listen
    for (const el of panel.querySelectorAll('input,button,select')) el.disabled = lock
    q('[data-sens=listen]').disabled = pending || !!dirty
    q('[data-sens=listen]').textContent = listen
      ? t('Cancel', 'Abbrechen')
      : t('Select by hit', 'Per Schlag wählen')
    q('[data-sens=listen]').classList.toggle('lit', listen)
    q('[data-sens=close]').disabled = pending
    q('[data-sens=reset]').disabled = lock || !snapshot || eq(draft, original)
    const arm = q('[data-sens=arm]')
    arm.hidden = !live
    arm.disabled = lock || (!snapshot && !link.arm)
    arm.textContent = link.arm
      ? t('Lock editing', 'Schreibschutz aktivieren')
      : t('Enable live editing', 'Live-Bearbeitung freigeben')
    q('[data-sens=apply]').disabled = lock || !dirty || (live && !link.arm)
    q('#sensBank').disabled = live || lock
    if (!snapshot) return
    for (const el of panel.querySelectorAll('[data-adjust]')) {
      const o = +el.dataset.adjust
      el.value = draft[o]
      const shown = show(o, draft[o])
      el.setAttribute('aria-valuetext', shown)
      const out = q('[data-value="' + o + '"]')
      out.textContent = shown
      out.classList.toggle('dirty', draft[o] !== snapshot.bytes[o])
    }
    for (const btn of panel.querySelectorAll('[data-nudge]')) {
      const n = +btn.dataset.nudge,
        o = Math.abs(n)
      btn.disabled = lock || draft[o] === (n < 0 ? field(o).min : field(o).max)
    }
  }
  function canDiscard() {
    return (
      !state.snapshot ||
      eq(state.snapshot.bytes, state.draft) ||
      confirm(t('Discard unapplied changes?', 'Nicht übernommene Änderungen verwerfen?'))
    )
  }
  function describe() {
    const { z, digital, snapshot, live } = state
    const kind = digital ? 'Digital ' + digital : 'Analog · ' + pads[phys(z)]
    const modelName = !digital && snapshot && live ? PARAMS.TrigAnalog[0].labels?.[snapshot.bytes[0]] : ''
    q('#sensTarget').textContent = [
      live ? 'TD-27' : 'Offline',
      snapshot ? 'Bank ' + (snapshot.bank + 1) : '',
      kind,
      modelName,
    ]
      .filter(Boolean)
      .join('   ·   ')
    const shared = routingSplit(layout, z)
    q('#sensRouting').textContent = digital
      ? t(
          'Check the digital registration number on the module. MIDI notes cannot identify it.',
          'Digitale Registriernummer am Modul prüfen. Die MIDI-Note verrät sie nicht.',
        )
      : shared
        ? '2× Mono · ' +
          layoutChannels()
            .filter((p) => phys(p.z) === phys(z))
            .map((p) => p.name)
            .join(' + ') +
          t(' share this input. Test both pads.', ' teilen diesen Eingang. Beide Pads testen.')
        : t(
            'For a digital pad, choose its registration number above.',
            'Bei einem digitalen Pad oben die Registriernummer wählen.',
          )
    q('#sensRouting').classList.toggle('sensWarn', shared || !!digital)
  }
  async function transfer(write) {
    const ctx = state
    if (!ctx || ctx.pending || link.busy || ctx.listen) return
    const { z, digital, live, snapshot, draft } = ctx
    if (live && !digital && cableMode(layout, starts[phys(z)]).startsWith('usb')) {
      controls()
      return message(
        t(
          'USB pad in layout. Select its digital registration on the TD-27 first.',
          'USB-Pad im Aufbau. Zuerst seine digitale Registriernummer vom TD-27 wählen.',
        ),
        true,
      )
    }
    if (write && (!snapshot || eq(snapshot.bytes, draft) || (live && !link.arm))) return
    if (
      write &&
      live &&
      !confirm(
        [
          q('#sensTarget').textContent,
          ...model
            .changes(snapshot.a, snapshot.bytes, draft)
            .map((o) => titles()[o] + '    ' + show(o, snapshot.bytes[o]) + ' → ' + show(o, draft[o])),
          q('#sensRouting').textContent,
          t(
            'Apply to the TD-27? This changes the input for every kit using this bank.',
            'Am TD-27 übernehmen? Der Eingang ändert sich für alle Kits dieser Bank.',
          ),
        ].join('\n'),
      )
    )
      return
    ctx.pending = true
    controls()
    message(write ? t('Applying…', 'Übernehme…') : t('Reading…', 'Lese…'))
    const check = () => {
      if (
        ctx !== state ||
        !panel.open ||
        ctx.guard !== guard ||
        !S.live ||
        db !== hw ||
        !link.opened ||
        !link.verified ||
        link.cancel ||
        liveKit !== ctx.slot ||
        S.kit !== ctx.slot ||
        queuedKit !== undefined ||
        (write && !link.arm) ||
        window.usbStudio?.state.running ||
        learnSession
      )
        throw Error(
          t('Connection or kit changed. Read again.', 'Verbindung oder Kit geändert. Erneut lesen.'),
        )
    }
    let next, error
    try {
      if (live) {
        await busy(t('Trigger input', 'Trigger-Eingang'), async () => {
          try {
            check()
            next = write ? await model.send(snapshot, draft, check) : await model.read(z, digital, check)
            check()
            hw[setup[1]] = [next.bank]
            hw[next.a] = next.bytes.slice()
          } catch (e) {
            if (write) link.arm = false
            error = e
          }
        })
        if (error) throw error
        check()
      } else {
        const bank = +q('#sensBank').value
        const a = model.address(bank, z, digital)
        if (write) model.local(snapshot, draft)
        const bytes = offline[a]?.slice() || emptyBlock(a)
        if (!model.valid(a, bytes)) throw Error(t('Invalid project values', 'Ungültige Projektwerte'))
        next = { bank, a, bytes }
        if (write) render()
      }
      // Remember the first reading per physical input while this dialog is open.
      // A split's other half must not lose the original after a test hit.
      if (!ctx.originals.has(next.a)) ctx.originals.set(next.a, next.bytes.slice())
      ctx.original = next.bytes.slice()
      for (const o of [1, 2, 3, 4]) ctx.original[o] = ctx.originals.get(next.a)[o]
      if (write) {
        ctx.previous = ctx.series.length ? model.stats(ctx.series) : null
        ctx.series = []
      }
      ctx.snapshot = { ...next, z, digital }
      ctx.draft = next.bytes.slice()
      q('#sensBank').value = next.bank
      message(
        live
          ? write
            ? t('Verified on the TD-27. Play again.', 'Am TD-27 geprüft. Erneut spielen.')
            : t(
                'Trigger settings affect all kits in this bank.',
                'Trigger-Werte gelten für alle Kits dieser Bank.',
              )
          : write
            ? t('Saved in the offline project only.', 'Nur im Offline-Projekt gesichert.')
            : offline[next.a]
              ? t('Local project. No hardware connection.', 'Lokales Projekt. Kein Modul verbunden.')
              : t(
                  'Example settings. Connect via MIDI to adjust the actual pad.',
                  'Beispielwerte. Zum Einstellen des Pads per MIDI verbinden.',
                ),
      )
    } catch (e) {
      if (ctx !== state) return
      ctx.snapshot = null
      message((live && write ? t('Check the module. ', 'Modulwerte prüfen. ') : '') + e.message, true)
    } finally {
      if (ctx === state) {
        ctx.pending = false
        describe()
        settings()
        controls()
        meter()
      }
    }
  }
  function select(z, digital = state.registrations.get(phys(z)) ?? 0) {
    state.registrations.set(phys(z), digital)
    Object.assign(state, { z, digital, series: [], previous: null, snapshot: null })
    q('#sensZone').value = z
    q('#sensInput').value = digital
    describe()
    settings()
    meter()
    return transfer(false)
  }
  function open(z = S.z) {
    if (
      link.busy ||
      panel.open ||
      learnSession ||
      window.usbStudio?.state.running ||
      !Number.isInteger(z) ||
      z < 0 ||
      z > 23
    )
      return
    state = {
      live: S.live,
      slot: S.kit,
      guard,
      pending: false,
      listen: false,
      expanded: false,
      registrations: new Map(),
      originals: new Map(),
    }
    const title = t('Pad sensitivity', 'Pad-Empfindlichkeit')
    panel.innerHTML = `<div class="dhead"><h2 id="sensTitle">${title}</h2><span class="space"></span>
      ${button('close', t('Close', 'Schließen'), 'plain')}</div>
      <div class="sensBody">
        <div class="sensSelect">
        <select id="sensZone" aria-label="Pad">${count(24, (i) => opt(i, zoneLabel(i), i === z)).join('')}</select>
        ${button('listen', t('Select by hit', 'Per Schlag wählen'))}
        <select id="sensInput" aria-label="${t('Input', 'Eingang')}">${opt(0, 'Analog', true)}${count(12, (i) => opt(i + 1, 'Digital ' + (i + 1))).join('')}</select>
        <select id="sensBank" aria-label="Bank">${count(8, (i) => opt(i, 'Bank ' + (i + 1), i === S.bank)).join('')}</select>
        ${button('read', ico('reload', 16) + t('Read', 'Lesen'))}</div>
        <div id="sensRouting"></div>
        <section class="sensMeter"><div class="row"><strong id="sensVelocity"></strong><small>/ 127</small>
          <div class="sensTrack"><div id="sensLevel"></div><i id="sensPeak"></i></div>
          ${button('clear', t('Clear hits', 'Messung löschen'), 'plain')}</div>
          <div id="sensInfo"></div><div id="sensGuide"></div></section>
        <strong id="sensTarget"></strong>
        <div id="sensSettings"></div>
        <div id="sensMessage" role="status"></div>
      </div>
      <div class="sensFooter">
        ${button('reset', ico('undo') + t('Original values', 'Ausgangswerte'))}<span class="space"></span>
        ${button('arm', t('Enable live editing', 'Live-Bearbeitung freigeben'))}
        ${button('apply', S.live ? t('Apply to TD-27', 'Am TD-27 übernehmen') : t('Save offline', 'Offline speichern'), 'primary')}
      </div>`
    panel.showModal()
    return select(z, 0)
  }
  function adjust(o, value) {
    if (!state.snapshot || state.pending || state.listen) return
    const f = field(o)
    if (!Number.isInteger(value) || value < f.min || value > f.max) return
    state.draft[o] = value
    message(t('Apply to test the new values.', 'Übernehmen, um die neuen Werte zu testen.'))
    controls()
  }
  panel.oninput = (e) => {
    if (e.target.dataset.adjust) adjust(+e.target.dataset.adjust, +e.target.value)
  }
  panel.onchange = (e) => {
    if (!['sensZone', 'sensInput', 'sensBank'].includes(e.target.id)) return
    if (state.pending || state.listen || !canDiscard()) {
      q('#sensZone').value = state.z
      q('#sensInput').value = state.digital
      q('#sensBank').value = state.snapshot?.bank ?? S.bank
      return
    }
    select(+q('#sensZone').value, e.target.id === 'sensZone' ? undefined : +q('#sensInput').value)
  }
  panel.onclick = (e) => {
    const btn = e.target.closest('button')
    if (!btn || !state || state.pending) return
    const n = +btn.dataset.nudge,
      o = Math.abs(n)
    if (n) return adjust(o, state.draft[o] + Math.sign(n))
    switch (btn.dataset.sens) {
      case 'close':
        if (canDiscard()) close()
        break
      case 'listen':
        state.listen = !state.listen
        message(
          state.listen
            ? t(
                'Hit the next pad once. Check its input before applying.',
                'Nächstes Pad einmal anschlagen. Vor dem Übernehmen Eingang prüfen.',
              )
            : '',
        )
        controls()
        break
      case 'clear':
        state.series = []
        meter()
        break
      case 'read':
        if (canDiscard()) transfer(false)
        break
      case 'arm':
        toggleArm()
        controls()
        break
      case 'reset':
        state.draft = state.original.slice()
        message(t('Apply to restore.', 'Zum Wiederherstellen übernehmen.'))
        controls()
        break
      case 'apply':
        transfer(true)
        break
    }
  }
  panel.onkeydown = (e) => {
    if (!state?.snapshot || e.ctrlKey || e.altKey || e.metaKey || !['+', '-'].includes(e.key)) return
    e.preventDefault()
    if (!e.repeat) adjust(1, state.draft[1] + (e.key === '+' ? 1 : -1))
  }
  panel.oncancel = (e) => {
    e.preventDefault()
    if (!state || (!state.pending && canDiscard())) close()
  }
  return {
    open,
    close,
    hit,
    get active() {
      return !!state && panel.open
    },
  }
})()
