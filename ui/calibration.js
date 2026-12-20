'use strict'
// A prompted hit may only come from the connected module's MIDI port.
// Screen preview, host echo and groove playback never enter the live run.
window.padCalibration = (() => {
  const panel = $('#calibration'),
    q = (selector) => panel.querySelector(selector)
  const plan = calibrationPlan
  let c
  const fmt = (raw) => (Number.isInteger(raw) ? (1 + raw / 2).toFixed(1) : '—')
  const button = (key, label, icon = '', cls = '') =>
    `<button type="button" class="${cls}" data-cal="${key}">${icon ? ico(icon, 16) : ''}${label}</button>`
  const ctrl = (key) => q('[data-cal="' + key + '"]')
  const name = (z) => learnLabel(c.layout, z)
  const current = () => c.groups[c.index]
  const target = () => current()?.zones[c.side]
  const running = () => ['playing', 'reading', 'writing', 'paused'].includes(c.phase)
  // Only numeric measurements and fixed outcome codes leave this dialog.
  // A diagnostic log must never interrupt a write or the recovery path.
  function record(key, facts, status = 'info', step) {
    if (!c || c.demo || !S.live || !link.verified || !link.opened || c.session !== guard) return
    try {
      window.rehearsalLog?.event(
        'calibration.' + key,
        { kit: S.kit + 1, ...facts },
        status,
        step || (c.restoring ? '4.7' : c.auto ? '4.5' : '3.2'),
      )
    } catch {}
  }
  const sensitivity = (raw) => (Number.isInteger(raw) ? 1 + raw / 2 : null)
  const labels = () => ({
    waiting: t('Waiting', 'Wartet'),
    skipped: t('Skipped', 'Übersprungen'),
    stopped: t('Stopped', 'Gestoppt'),
    verified: t('Adjusted and tested', 'Angepasst und getestet'),
    ok: t('In range', 'Im Zielbereich'),
    split: t('Different responses · check both', 'Abweichung · beide prüfen'),
    unpaired: t('Second split pad missing', 'Zweites Split-Pad fehlt'),
    uneven: t('Uneven hits', 'Ungleichmäßige Schläge'),
    limit: t('At limit', 'Grenze erreicht'),
    manual: t('Check manually', 'Manuell prüfen'),
    suggested: t('Suggestion', 'Vorschlag'),
    restored: t('Restored', 'Zurückgesetzt'),
  })
  function phase(next) {
    c.phase = panel.dataset.phase = next
    panel.dataset.zone = next === 'playing' ? String(target()) : ''
    clearTimeout(c.timer)
  }
  function message(text, warning = false) {
    q('#calStatus').textContent = text
    q('#calStatus').classList.toggle('calWarn', warning)
  }
  function release() {
    clearTimeout(c.timer)
    c.voice.stop()
    c.midi?.cancel()
    if (c.lockAfter && c.session === guard) {
      link.arm = false
      c.lockAfter = false
      renderStatus()
      if (!link.busy) render()
    }
  }
  function close() {
    if (!c) return
    if (running()) record('interrupted', { phase: c.phase, zones: current()?.zones?.slice() || [] }, 'warn')
    release()
    c.voice.dispose()
    c = null
    if (panel.open) panel.close()
  }
  function open() {
    if (c || link.busy || learnSession || window.usbStudio?.state.running || !validLayout(layout)) return
    const voice = padVoice.guide((text) => {
      if (c) q('#calVoiceStatus').textContent = text
    })
    const d = structuredClone(layout)
    c = {
      voice,
      layout: d,
      order: learnOrder(d),
      demo: !S.live,
      session: guard,
      groups: [],
      registrations: new Map(),
    }
    const v = voice.options
    panel.innerHTML = `<div class="dhead">
      <h2 id="calTitle">${t('Automatic sensitivity', 'Automatisch einmessen')}</h2>
      <div class="calSpeech">
        <label><input type="checkbox" id="calSpeak" ${v.enabled ? 'checked' : ''}>${ico('sound', 16)} ${t('Voice', 'Ansagen')}</label>
        <select id="calLang" aria-label="${t('Language', 'Sprache')}">${opt('auto', 'Auto · ' + S.lang.toUpperCase(), v.lang === 'auto')}${opt('de', 'Deutsch', v.lang === 'de')}${opt('en', 'English', v.lang === 'en')}</select>
        <input id="calVolume" type="range" min="1" max="100" step="1" value="${v.volume}" aria-label="${t('Voice volume', 'Sprachlautstärke')}">
        <output for="calVolume">${v.volume}%</output>
        ${button('repeat', t('Listen', 'Anhören'), 'play')}
      </div>
      ${button('close', t('Close', 'Schließen'), 'close', 'plain')}
      </div>
      <div id="calPage"></div>
      <footer><div id="calVoiceStatus" role="alert"></div><div id="calStatus" role="status"></div><div id="calActions"></div></footer>`
    panel.showModal()
    ctrl('repeat').disabled = !v.enabled
    setupPage()
  }
  function recoveryButton() {
    return !c.demo && plan.previous()
      ? button('restore', t('Restore last run', 'Ausgangswerte zurückholen'), 'undo')
      : ''
  }
  function setupPage() {
    phase('setup')
    c.restoring = false
    c.groups = []
    const d = c.layout
    const choices = c.order
      .map((z) => {
        const split = routingSplit(d, z)
        const usb = !c.demo && cableMode(d, starts[phys(z)]).startsWith('usb')
        const title = (usb ? 'USB · ' : split ? '2× Mono · ' : '') + zoneText(z)
        const first = usb ? opt('', t('Reg. no.?', 'Reg.-Nr.?'), true) : opt(0, 'Analog', true)
        return `<div class="calInput">
        <label><input type="checkbox" data-include="${z}" checked><span>${esc(name(z))}<small>${esc(title)}</small></span></label>
        ${split ? '<b>2× Mono</b>' : `<select aria-label="${t('Input', 'Eingang')} · ${esc(name(z))}" data-digital="${z}">${first}${count(12, (i) => opt(i + 1, 'Digital ' + (i + 1), false)).join('')}</select>`}
      </div>`
      })
      .join('')
    q('#calPage').innerHTML = `<div class="calSetup"><aside>
      <small class="calEyebrow">${c.demo ? t('Offline · practice', 'Offline · Probelauf') : 'TD-27 · Kit ' + padNum(S.kit + 1)}</small>
      <h3>${t('Five hits per pad', 'Fünf Schläge pro Pad')}</h3>
      <p>${t('Follow the voice. Play five strong, even strokes, one at a time. Three quick kicks skip a different pad.', 'Folge den Ansagen. Spiele fünf kräftige, gleichmäßige Einzelschläge. Dreimal schnell die Kick überspringt ein anderes Pad.')}</p>
      <p>${t('Select digital registration numbers manually. Both sides of a splitter share one sensitivity value.', 'Digitale Registriernummern selbst auswählen. Beide Pads am Splitter teilen sich einen Wert.')}</p>
      <label class="calOpt"><input type="checkbox" id="calAuto">${c.demo ? t('Simulate adjustment', 'Anpassung simulieren') : t('Adjust automatically', 'Automatisch einstellen')}</label>
      <p id="calExplanation"></p>
      </aside>
      <div class="calConfig"><div class="row"><strong id="calSelected"></strong><span class="space"></span>
      ${button('all', t('All', 'Alle'), '', 'plain')}${button('none', t('None', 'Keine'), '', 'plain')}</div>
      <div class="calInputs">${choices}</div></div></div>`
    q('#calActions').innerHTML =
      recoveryButton() +
      button(
        'start',
        c.demo ? t('Start practice', 'Probelauf starten') : t('Start', 'Starten'),
        'play',
        'primary',
      )
    for (const select of panel.querySelectorAll('[data-digital]'))
      select.value = c.registrations.get(phys(+select.dataset.digital)) ?? select.options[0].value
    q('#calAuto').checked = c.demo
    config()
  }
  function config() {
    const n = panel.querySelectorAll('[data-include]:checked').length
    q('#calSelected').textContent = n + ' / ' + c.order.length + ' Pads'
    const pending = [...panel.querySelectorAll('[data-digital]:enabled')].some((el) => !el.value)
    ctrl('start').disabled = !n || pending
    const auto = q('#calAuto').checked
    q('#calExplanation').textContent = auto
      ? t(
          'Checks again after each 0.5 step. At most two changes per input. Only sensitivity changes.',
          'Nach jedem 0,5er-Schritt folgt ein Kontrollspiel. Höchstens zwei Änderungen pro Eingang. Nur die Empfindlichkeit wird angepasst.',
        )
      : t(
          'Measure only. Review suggestions without changing the module.',
          'Nur messen. Vorschläge prüfen, ohne das Modul zu verändern.',
        )
    if (pending)
      return message(
        t(
          'Choose the TD-27 registration for each USB pad. Check the module, not the USB port number.',
          'Für jedes USB-Pad die Registriernummer am TD-27 prüfen und auswählen. Sie kann von der Buchsennummer abweichen.',
        ),
        true,
      )
    message(
      c.demo
        ? t(
            'Practice with the on-screen button. Connect via MIDI to measure real pads.',
            'Mit der Bildschirmtaste üben. Zum Einmessen der echten Pads per MIDI verbinden.',
          )
        : auto
          ? t(
              'This affects every kit using the active bank. Make an SD backup first.',
              'Betrifft alle Kits der aktiven Bank. Zuerst ein SD-Backup anlegen.',
            )
          : t('Measurement only · no writes', 'Nur Messung · keine Schreibzugriffe'),
      auto && !c.demo,
    )
  }
  function checked() {
    const selected = new Set(
      [...panel.querySelectorAll('[data-include]:checked')].map((el) => +el.dataset.include),
    )
    c.registrations.clear()
    for (const select of panel.querySelectorAll('[data-digital]')) {
      if (select.value) c.registrations.set(phys(+select.dataset.digital), +select.value)
      else if (!select.disabled)
        throw Error(t('Select a digital registration.', 'Digitale Registriernummer wählen.'))
    }
    return plan.group(c.order, selected, c.registrations, c.layout)
  }
  function authorize(text) {
    if (!confirm(text)) return false
    if (!link.arm) {
      toggleArm()
      c.lockAfter = link.arm
    }
    return link.arm
  }
  function start() {
    if (link.busy || c.phase !== 'setup') return
    try {
      const groups = checked()
      if (!groups.length) return
      const auto = q('#calAuto').checked
      if (!c.demo) {
        c.midi = calibrationMidi()
        if (
          auto &&
          !authorize(
            [
              t(
                'Automatically set sensitivity on the TD-27 for this run?',
                'Empfindlichkeit für diesen Durchlauf automatisch am TD-27 einstellen?',
              ),
              groups
                .map(
                  (g) =>
                    g.zones.map(name).join(' + ') +
                    ' → ' +
                    (g.digital ? 'Digital ' + g.digital : pads[phys(g.z)]),
                )
                .join('\n'),
              t(
                'All kits using this bank are affected. Back up to SD first. This PC keeps the original values of the last run with changes.',
                'Betrifft alle Kits dieser Bank. Vorher auf SD sichern. Auf diesem PC bleiben die Ausgangswerte des letzten Durchlaufs mit Änderungen erhalten.',
              ),
            ].join('\n\n'),
          )
        )
          return
        c.journal = { kit: S.kit, dev: link.dev, time: Date.now(), entries: [] }
      }
      Object.assign(c, { groups, auto, index: 0, side: 0, stopped: false })
      record('start', { auto, zones: groups.flatMap((g) => g.zones) })
      runPage()
      begin()
    } catch (e) {
      record('blocked', { phase: 'setup' }, 'warn', q('#calAuto')?.checked ? '4.5' : '3.2')
      message(e.message, true)
    }
  }
  function runPage() {
    q('#calPage').innerHTML = `<div class="calRun">
      <div class="canvas" id="calKit" inert>${drums(c.layout)}</div>
      <aside><div class="row"><strong id="calStep"></strong><span class="space"></span><span id="calBank"></span></div>
        <div class="runProgress" id="calProgress"></div>
        <small class="calEyebrow" id="calCue"></small>
        <h3 id="calName"></h3><div id="calInput"></div>
        <div id="calStrokes"></div><div id="calHits"></div><strong id="calCurrent"></strong>
        <p id="calNext"></p>
        ${c.demo ? `<div class="calDemo"><label>${t('Velocity', 'Anschlag')} <input type="range" id="calStrength" min="1" max="127" value="116"><output>116</output></label>${button('demo', t('Hit pad · Space', 'Pad spielen · Leertaste'), 'wave')}</div>` : ''}
      </aside></div>`
    q('#calActions').innerHTML =
      button('stop', t('Stop', 'Stopp'), 'close') +
      button('skip', t('Skip input', 'Eingang überspringen'), 'right') +
      button('pause', t('Pause', 'Pause'))
  }
  function paint() {
    const item = current(),
      z = target(),
      zones = c.groups.flatMap((g) => g.zones),
      n = zones.indexOf(z),
      live = c.phase === 'playing'
    const mode = c.demo ? t('Practice', 'Probelauf') : c.auto ? 'Auto' : t('Measure', 'Messung')
    q('#calStep').textContent = mode + ' · ' + (n + 1) + ' / ' + zones.length
    q('#calBank').textContent = c.snap ? 'Bank ' + (c.snap.bank + 1) : ''
    q('#calProgress').innerHTML = zones
      .map((_, i) => `<i class="${i === n ? 'current' : i < n ? 'complete' : ''}"></i>`)
      .join('')
    for (const pad of panel.querySelectorAll('#calKit [data-zone]')) {
      const i = zones.indexOf(+pad.dataset.zone)
      pad.classList.toggle('picked', i === n)
      pad.classList.toggle('calDone', i >= 0 && i < n)
    }
    q('#calName').textContent = name(z)
    q('#calInput').textContent =
      zoneText(z) +
      (item.digital ? ' · Digital ' + item.digital : routingSplit(c.layout, z) ? ' · 2× Mono' : '')
    q('#calCue').textContent = {
      playing: item.passes.length > 1 ? t('Check again', 'Kontrollspiel') : t('Play now', 'Jetzt spielen'),
      reading: t('Reading input…', 'Lese Eingang…'),
      writing: t('Adjusting…', 'Passe an…'),
      paused: t('Paused', 'Pausiert'),
    }[c.phase]
    q('#calCurrent').textContent =
      t('Sensitivity', 'Empfindlichkeit') +
      '   ·   ' +
      fmt(item.initial) +
      (c.snap && c.snap.bytes[1] !== item.initial ? ' → ' + fmt(c.snap.bytes[1]) : '')
    const after = zones[n + 1]
    q('#calNext').textContent =
      after === undefined ? t('Last pad', 'Letztes Pad') : t('Next · ', 'Danach · ') + name(after)
    ctrl('skip').disabled = !live
    ctrl('pause').disabled = !live && c.phase !== 'paused'
    ctrl('pause').textContent = c.phase === 'paused' ? t('Resume', 'Weiter') : t('Pause', 'Pause')
    if (c.demo) ctrl('demo').disabled = !live
    strokes()
  }
  function strokes() {
    q('#calStrokes').innerHTML = count(
      plan.count,
      (i) =>
        `<div class="${c.hits[i] ? 'filled' : ''}"><i style="height:${((c.hits[i] || 0) * 100) / 127}%"></i><b>${c.hits[i] || '·'}</b></div>`,
    ).join('')
    q('#calHits').textContent =
      c.hits.length + ' / ' + plan.count + ' ' + t('strong hits', 'kräftige Schläge')
  }
  function speak(prefix = ['', '']) {
    if (c.phase === 'review' || c.phase === 'error') return announceResult()
    if (c.phase !== 'playing') {
      c.voice.say('Five even hits per pad.', 'Fünf gleichmäßige Schläge pro Pad.')
      return
    }
    const z = target()
    const left = plan.count - c.hits.length
    const cue = (de) => {
      const pad = c.voice.name(c.layout, z, de)
      const hits =
        left === 1
          ? de
            ? 'noch ein Schlag'
            : 'one more hit'
          : de
            ? left + ' kräftige Schläge'
            : left + ' strong hits'
      return prefix[+de] + pad + '. ' + hits + '.'
    }
    c.voice.say(cue(false), cue(true))
  }
  function reminder() {
    clearTimeout(c.timer)
    const ctx = c
    c.timer = setTimeout(() => {
      if (c === ctx && c.phase === 'playing') speak()
    }, 11000)
  }
  function ask(prefix) {
    phase('playing')
    Object.assign(c, {
      ready: performance.now() + 400,
      last: -Infinity,
      other: -Infinity,
      kicks: [],
      wrong: 0,
    })
    paint()
    message(
      target() === 0
        ? t(
            'Play the kick five times. Space the hits apart.',
            'Fünfmal die Kick spielen. Etwas Abstand zwischen den Schlägen lassen.',
          )
        : t('Three quick kicks skip this input.', 'Dreimal schnell die Kick überspringt diesen Eingang.'),
    )
    speak(prefix)
    reminder()
  }
  function begin(prefix) {
    if (c.index >= c.groups.length) return review()
    const item = current()
    c.hits = []
    c.side = 0
    c.snap = null
    c.retried = false
    phase('reading')
    paint()
    message(t('Reading input…', 'Lese Eingang…'))
    const ready = (snap) => {
      c.snap = snap
      item.initial = item.raw = snap.bytes[1]
      item.passes.push(new Map())
      ask(prefix)
    }
    if (c.demo) return ready({ bank: S.bank, bytes: [0, 26] })
    perform(() => c.midi.read(item.z, item.digital), ready)
  }
  async function perform(task, done) {
    const ctx = c,
      port = c.midi
    let failure, result
    try {
      if (link.busy) throw Error(t('MIDI busy', 'MIDI belegt'))
      await busy(t('Pad sensitivity', 'Pad-Empfindlichkeit'), async () => {
        try {
          if (!sameLayout(layout, ctx.layout)) throw Error(t('Layout changed', 'Aufbau geändert'))
          result = await task()
        } catch (e) {
          failure = e
        }
      })
      if (ctx !== c || port !== ctx.midi || !running()) return
      if (failure) throw failure
      port.check(ctx.auto)
      done(result)
    } catch (e) {
      if (c === ctx && running()) fail(e)
    }
  }
  function fail(e) {
    if (c.auto) link.arm = false
    if (current()) current().status = 'stopped'
    review(e.message || t('Read again', 'Erneut einlesen'))
  }
  function advance(status, prefix) {
    current().status = status
    const item = current()
    record(
      'input',
      {
        bank: c.snap.bank + 1,
        zones: item.zones.slice(),
        digital: item.digital,
        initial: sensitivity(item.initial),
        final: sensitivity(item.raw),
        suggested: sensitivity(item.suggestion),
        outcome: status,
      },
      ['verified', 'ok'].includes(status) ? 'pass' : 'warn',
      c.auto ? '4.5' : '3.3',
    )
    c.index++
    begin(prefix)
  }
  function skip() {
    if (c.phase === 'playing') advance('skipped', ['Skipped. ', 'Übersprungen. '])
  }
  function change(next) {
    const item = current()
    phase('writing')
    paint()
    message(t('Checking the setting…', 'Prüfe Einstellung…'))
    const again = (snap) => {
      c.snap = snap
      record('adjusted', {
        bank: snap.bank + 1,
        zones: item.zones.slice(),
        before: sensitivity(item.raw),
        after: sensitivity(next),
      })
      item.raw = next
      item.passes.push(new Map())
      c.hits = []
      c.side = 0
      c.retried = false
      ask(['Adjusted. Check ', 'Angepasst. Kontrolle für '])
    }
    if (c.demo) return again({ ...c.snap, bytes: [0, next] })
    const ctx = c
    perform(async () => {
      ctx.midi.check(true)
      ctx.journal.bank = ctx.snap.bank
      const snap = await ctx.midi.set(ctx.snap, next, () => plan.save(ctx.journal, ctx.snap, next))
      plan.save(ctx.journal, snap, next)
      return snap
    }, again)
  }
  function collect(z, v, now) {
    if (now < c.ready || !Number.isInteger(v) || v < 1 || v > 127) return
    if (z !== target()) {
      c.other = now
      if (z === 0) {
        c.kicks = c.kicks.filter((x) => now - x <= 1900)
        if (now - (c.kicks.at(-1) ?? -Infinity) < 115) return
        c.kicks.push(now)
        if (c.kicks.length === 3) return skip()
        message(t('Skip input', 'Eingang überspringen') + ' · Kick ' + c.kicks.length + ' / 3')
      } else if (now - c.last > 100) {
        message(
          t('Waiting for ', 'Warte auf ') +
            name(target()) +
            ' · ' +
            (z >= 0 ? zoneText(z) : t('Note unclear', 'Note nicht eindeutig')),
          true,
        )
        if (++c.wrong === 3) speak()
      }
      return
    }
    // A neighbouring pad can also excite the requested trigger.
    if (now - c.last < 140 || now - c.other < 50) return
    c.kicks = []
    c.wrong = 0
    c.last = now
    c.hits.push(v)
    strokes()
    message(t('Velocity', 'Anschlag') + ' · ' + v)
    reminder()
    if (c.hits.length !== plan.count) return
    const item = current()
    const take = plan.assess(c.hits)
    record(
      'measurement',
      {
        z,
        bank: c.snap.bank + 1,
        digital: item.digital,
        pass: item.passes.length,
        sensitivity: sensitivity(item.raw),
        velocities: take.hits.slice(),
        median: take.median,
        delta: take.delta === null ? null : take.delta / 2,
      },
      take.delta === null ? 'warn' : 'info',
    )
    if (take.delta === null && !c.retried) {
      c.retried = true
      c.hits = []
      ask(['Try again. ', 'Bitte wiederholen. '])
      return
    }
    c.retried = false
    item.passes.at(-1).set(z, take)
    if (c.side + 1 < item.zones.length) {
      c.side++
      c.hits = []
      ask()
      return
    }
    const { status, next } = plan.decide(item, item.raw)
    if (next !== undefined && c.auto) return change(next)
    item.suggestion = next
    advance(status, status === 'split' ? ['Check split. ', 'Splitter prüfen. '] : undefined)
  }
  function midi(note, ch, v) {
    if (!c || c.demo || c.phase !== 'playing' || link.busy) return
    try {
      c.midi.check(c.auto)
      collect(c.midi.zone(note, ch), v, performance.now())
    } catch (e) {
      fail(e)
    }
  }
  function announceResult() {
    if (c.phase === 'error')
      return c.voice.say('Stopped. Check the module.', 'Gestoppt. Bitte das Modul prüfen.')
    if (c.stopped) return c.voice.say('Stopped.', 'Gestoppt.')
    if (c.groups.every((g) => g.status === 'restored'))
      return c.voice.say('Original settings restored.', 'Ausgangswerte wiederhergestellt.')
    const check = c.groups.filter((g) => !['verified', 'ok'].includes(g.status)).length
    c.voice.say(
      check
        ? 'All done. Please check ' + (check === 1 ? 'one input' : check + ' inputs') + '.'
        : 'All done. All inputs in range.',
      check
        ? 'Fertig. Bitte ' + (check === 1 ? 'einen Eingang' : check + ' Eingänge') + ' prüfen.'
        : 'Fertig. Alle Eingänge im Zielbereich.',
    )
  }
  function review(error = '') {
    const checked = c.groups.filter((g) => ['ok', 'verified', 'restored'].includes(g.status)).length
    record(
      'review',
      {
        phase: c.phase,
        inputs: c.groups.length,
        checked,
        stopped: c.stopped,
        changed: c.groups.filter((g) => g.raw !== g.initial).length,
        ...(error
          ? {
              zones: c.restoring
                ? c.groups.filter((g) => g.status !== 'restored').map((g) => g.z)
                : current()?.zones?.slice() || [],
            }
          : {}),
      },
      error ? 'fail' : c.stopped || checked !== c.groups.length ? 'warn' : 'pass',
      c.auto ? undefined : error && c.phase === 'reading' ? '3.2' : '3.3',
    )
    release()
    phase(error ? 'error' : 'review')
    const rows = c.groups
      .map((g) => {
        const result = labels()[g.status]
        const levels = g.zones
          .map((z) => {
            const values = g.passes.map((pass) => pass.get(z)?.median).filter(Boolean)
            return `<small>${esc(name(z))} · ${values.join(' → ') || '—'}</small>`
          })
          .join('')
        return `<div class="calResult"><div><strong>${esc(g.zones.map(name).join(' + '))}</strong><small>${g.digital ? 'Digital ' + g.digital : pads[phys(g.z)]}</small></div>
        <div>${levels}</div><span>${fmt(g.initial)}${g.raw !== g.initial ? ' → ' + fmt(g.raw) : ''}${g.suggestion != null ? ' → ' + fmt(g.suggestion) : ''}</span>
        <strong class="${['ok', 'verified', 'restored'].includes(g.status) ? 'calGood' : 'calWarn'}">${result}</strong></div>`
      })
      .join('')
    const title = error
      ? t('Check the input', 'Eingang prüfen')
      : c.stopped
        ? t('Stopped', 'Gestoppt')
        : c.demo
          ? t('Practice complete', 'Probelauf beendet')
          : c.auto
            ? t('Calibration results', 'Ergebnis der Einmessung')
            : t('Suggestions only', 'Nur Vorschläge')
    q('#calPage').innerHTML = `<section class="calReview"><h3>${title}</h3>
      <div class="calResult calHeader"><b>Pad</b><b>${t('Velocity · median', 'Anschlag · Median')}</b><b>${t('Sensitivity', 'Empfindlichkeit')}</b><b>${t('Result', 'Ergebnis')}</b></div>${rows}</section>`
    q('#calActions').innerHTML =
      recoveryButton() +
      button('again', t('New run', 'Neuer Durchlauf'), 'reload') +
      button('done', t('Done', 'Fertig'), 'check', 'primary')
    if (error) {
      message(error + ' ' + t('Check any changes on the module.', 'Änderungen am Modul prüfen.'), true)
    } else {
      const changed = c.groups.filter((g) => g.raw !== g.initial).length
      message(
        c.demo || !c.auto
          ? t('No module changes.', 'Keine Moduländerungen.')
          : t('Inputs adjusted · ', 'Angepasste Eingänge · ') +
              changed +
              (c.stopped && changed ? t(' · Changes kept', ' · Änderungen bleiben erhalten') : ''),
      )
    }
    announceResult()
  }
  function stop() {
    if (!running()) return
    const uncertain = c.phase === 'writing'
    c.stopped = true
    if (current()) current().status = 'stopped'
    review(uncertain ? t('Write interrupted.', 'Schreibvorgang unterbrochen.') : '')
  }
  function pause() {
    if (c.phase === 'paused') return ask()
    if (c.phase !== 'playing') return
    phase('paused')
    paint()
    message(t('Press Resume to continue.', 'Mit Weiter fortsetzen.'))
    c.voice.say('Paused.', 'Pause.')
  }
  function restore() {
    const saved = plan.previous()
    if (!saved || link.busy || running() || c.demo) return
    if (saved.dev !== link.dev || saved.kit !== S.kit) {
      record(
        'blocked',
        { phase: 'restore', kitMismatch: saved.kit !== S.kit, deviceMismatch: saved.dev !== link.dev },
        'warn',
        '4.7',
      )
      return message(
        t(
          'Reconnect the original module and select kit ',
          'Ursprüngliches Modul verbinden und Kit wählen · ',
        ) + padNum(saved.kit + 1),
        true,
      )
    }
    try {
      const ctx = c
      const port = calibrationMidi()
      if (
        !authorize(
          [
            t(
              'Restore sensitivity from the last run with changes? Check the module and digital assignments.',
              'Empfindlichkeit vor dem letzten Durchlauf mit Änderungen wiederherstellen? Modul und Digital-Zuordnung prüfen.',
            ),
            new Date(saved.time).toLocaleString(S.lang) +
              ' · Kit ' +
              padNum(saved.kit + 1) +
              ' · Bank ' +
              (saved.bank + 1),
            ...saved.entries.map(
              (e) => (e.digital ? 'Digital ' + e.digital : pads[phys(e.z)]) + ' → ' + fmt(e.bytes[1]),
            ),
          ].join('\n'),
        )
      )
        return
      c.auto = true
      c.restoring = true
      record('restore', { bank: saved.bank + 1, zones: saved.entries.map((e) => e.z) })
      c.midi = port
      c.index = 0
      c.stopped = false
      c.groups = saved.entries.map((e) => ({
        z: e.z,
        digital: e.digital,
        zones: [e.z],
        passes: [],
        status: 'waiting',
      }))
      phase('writing')
      q('#calActions').innerHTML = button('stop', t('Stop', 'Stopp'), 'close')
      q('#calPage').innerHTML =
        `<section class="calReview"><h3>${t('Restoring sensitivity…', 'Stelle Empfindlichkeit wieder her…')}</h3></section>`
      message(t('Checking all inputs first…', 'Prüfe zuerst alle Eingänge…'))
      perform(
        async () => {
          const steps = []
          for (const [i, e] of saved.entries.entries()) {
            const snap = await port.read(e.z, e.digital)
            port.check(true)
            if (snap.bank !== saved.bank) throw Error(t('Different trigger bank.', 'Andere Trigger-Bank.'))
            const raw = plan.restoreValue(e, snap)
            const item = ctx.groups[i]
            item.initial = item.raw = snap.bytes[1]
            steps.push({ item, snap, raw })
          }
          for (const [i, { item, snap, raw }] of steps.entries()) {
            ctx.index = i
            port.check(true)
            message(t('Restoring', 'Wiederherstellung') + ' · ' + (i + 1) + ' / ' + steps.length)
            if (raw !== item.raw) await port.set(snap, raw)
            item.raw = raw
            item.status = 'restored'
            if (c === ctx)
              record(
                'restored',
                {
                  z: item.z,
                  bank: snap.bank + 1,
                  digital: item.digital,
                  before: sensitivity(item.initial),
                  after: sensitivity(raw),
                },
                'pass',
              )
          }
        },
        () => {
          plan.clear()
          review()
          message(t('Original sensitivities restored.', 'Ausgangswerte wiederhergestellt.'))
        },
      )
    } catch (e) {
      record('blocked', { phase: 'restore' }, 'warn', '4.7')
      message(e.message, true)
    }
  }
  function toggleZone(z, on) {
    for (const input of panel.querySelectorAll('[data-include]')) {
      if (z !== null && phys(+input.dataset.include) !== phys(z)) continue
      input.checked = on
      const select = q('[data-digital="' + input.dataset.include + '"]')
      if (select) select.disabled = !on
    }
    config()
  }
  panel.onchange = (e) => {
    const el = e.target
    if (el.id === 'calAuto' || el.hasAttribute('data-digital')) config()
    if (el.hasAttribute('data-include')) toggleZone(+el.dataset.include, el.checked)
    if (['calLang', 'calSpeak', 'calVolume'].includes(el.id)) {
      c.voice.set({
        enabled: q('#calSpeak').checked,
        lang: q('#calLang').value,
        volume: +q('#calVolume').value,
      })
      q('#calVoiceStatus').textContent = ''
      ctrl('repeat').disabled = !c.voice.options.enabled
      if (c.phase === 'playing') speak()
    }
  }
  panel.oninput = (e) => {
    if (e.target.id === 'calStrength') q('.calDemo output').textContent = e.target.value
    if (e.target.id === 'calVolume') q('.calSpeech output').textContent = e.target.value + '%'
  }
  function demo() {
    if (c.demo && c.phase === 'playing') collect(target(), +q('#calStrength').value, performance.now())
  }
  panel.onclick = (e) => {
    if (!c) return
    switch (e.target.closest('button')?.dataset.cal) {
      case 'start':
        return start()
      case 'all':
        return toggleZone(null, true)
      case 'none':
        return toggleZone(null, false)
      case 'demo':
        return demo()
      case 'repeat':
        return speak()
      case 'skip':
        return skip()
      case 'pause':
        return pause()
      case 'stop':
        return stop()
      case 'restore':
        return restore()
      case 'again':
        return setupPage()
      case 'close':
      case 'done':
        return running() ? stop() : close()
    }
  }
  panel.onkeydown = (e) => {
    e.stopPropagation()
    if (
      c?.demo &&
      e.code === 'Space' &&
      c.phase === 'playing' &&
      !e.target.matches('select,input[type=checkbox]')
    ) {
      e.preventDefault()
      if (!e.repeat) demo()
    }
  }
  panel.oncancel = (e) => {
    e.preventDefault()
    if (c && running()) stop()
    else close()
  }
  return { open, close, midi }
})()
