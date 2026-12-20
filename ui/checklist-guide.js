'use strict'
// One modal owns the checklist controls. It yields the voice and all incoming
// hits to the measurement dialog, then resumes at the next checklist step.
window.checklistGuide = (() => {
  const panel = $('#rehearsalGuide'),
    log = window.rehearsalLog
  const q = (s) => panel.querySelector(s)
  const defaults = { pass: 1, skip: 0, repeat: 9, fail: 3 }
  const keys = Object.keys(defaults)
  const labels = () => ({
    pass: 'OK',
    skip: t('Skip', 'Überspringen'),
    repeat: t('Repeat', 'Wiederholen'),
    fail: t('Issue', 'Fehler'),
  })
  const btn = (key, text, extra = '') => `<button type="button" data-rg="${key}" ${extra}>${text}</button>`
  let run
  const current = () => run.list[run.i]
  const allZones = () => (validLayout(layout) ? learnOrder(layout) : [])
  const name = (z) => learnLabel(layout, z)
  function reset() {
    run?.gestures.reset()
  }
  function invalidate() {
    reset()
    // Disconnect can silence the native voice without a completion callback.
    if (run?.transition) {
      run.transition = false
      run.voice.stop()
      paint()
    }
  }
  function visible() {
    return (
      run &&
      panel.open &&
      !document.hidden &&
      document.hasFocus() &&
      !window.rehearsalPads.active &&
      !document.querySelector('dialog[open]:not(#rehearsal):not(#rehearsalGuide)')
    )
  }
  function armed() {
    return visible() && !run.paused && !run.measuring && !run.transition && !!current() && run.enabled
  }
  function midi(note, ch, velocity) {
    if (!run) return
    if (armed()) run.gestures.midi(note, ch, velocity)
    else reset()
  }
  function progress(key, count) {
    const el = q('[data-rg="' + key + '"]')
    if (!el) return
    el.dataset.hits = String(count)
    el.querySelectorAll('i').forEach((dot, i) => dot.classList.toggle('on', i < count))
  }
  function settings() {
    const saved = pref('guideControls', {}),
      zones = allZones(),
      bindings = {}
    const custom = keys.every((k) => Number.isInteger(saved?.bindings?.[k]))
    for (const k of keys) {
      const z = custom ? saved.bindings[k] : defaults[k]
      bindings[k] = zones.includes(z) && !Object.values(bindings).includes(z) ? z : -1
    }
    return { enabled: saved?.enabled !== false, bindings }
  }
  function saveSettings() {
    run.gestures.configure(run.bindings)
    savePref('guideControls', { enabled: run.enabled, bindings: run.bindings })
  }
  function prepare(pages) {
    const translations = [rehearsalSteps((en) => en), rehearsalSteps((_, de) => de)]
    return pages.flatMap((p, i) =>
      p.steps.map((x, j) => ({
        ...x,
        page: i + 1,
        section: p.title,
        lead: p.lead,
        caution: i === 3 || i === 4,
        spokenLead: translations.map((list) => list[i].lead),
        speech: translations.map((list) => {
          const section = list[i],
            item = section.steps[j]
          if (!item) return ''
          return (j ? '' : section.title + '. ' + section.lead + ' ') + item.title + '. ' + item.text
        }),
      })),
    )
  }
  function spokenText(de, ack, help) {
    const x = current(),
      pick = (en, german) => (de ? german : en)
    const phrase = {
      pass: pick('Confirmed. ', 'Bestätigt. '),
      skip: pick('Skipped. ', 'Übersprungen. '),
      fail: pick('Issue marked. ', 'Fehler vermerkt. '),
      repeat: '',
    }
    let text = phrase[ack] || ''
    if (!x)
      return (
        text +
        pick(
          'End of the checklist. Review the report and save the text file.',
          'Ende der Checkliste. Prüfe das Protokoll und speichere die Textdatei.',
        )
      )
    if (help && run.enabled) {
      if (run.gestures.ready()) {
        const names = {
          pass: pick('confirm', 'bestätigen'),
          skip: pick('skip', 'überspringen'),
          repeat: pick('repeat', 'wiederholen'),
          fail: pick('flag an issue', 'Fehler melden'),
        }
        const hints = keys
          .filter((k) => run.gestures.available(run.bindings[k]))
          .map((k) => run.voice.name(layout, run.bindings[k], de) + ', ' + names[k])
        if (hints.length)
          text +=
            pick('Three hits, then a short pause. ', 'Dreimal anschlagen, dann kurz warten. ') +
            hints.join('. ') +
            '. '
        else text += pick('No control pads available. ', 'Keine Steuerpads verfügbar. ')
      } else
        text += pick('No MIDI control. Use the buttons. ', 'Keine MIDI-Steuerung. Nutze die Schaltflächen. ')
    }
    if (x.z !== undefined) {
      return (
        text +
        run.voice.name(layout, x.z, de) +
        '. ' +
        zoneText(x.z) +
        '. ' +
        pick(
          'Start the pad test to measure this pad or check it manually.',
          'Für die Messung den Pad-Test starten oder das Pad von Hand prüfen.',
        )
      )
    }
    return (
      text +
      pick('Step ', 'Schritt ') +
      x.id.replace('.', pick(' point ', ' Punkt ')) +
      '. ' +
      (x.caution && run.enteredSection && !x.id.endsWith('.1') ? x.spokenLead[+de] + ' ' : '') +
      x.speech[+de]
        .replaceAll('→', ', ')
        .replaceAll('·', ', ')
        .replaceAll('2×', pick('twice ', 'zweimal '))
        .replaceAll('″', pick(' inch', ' Zoll'))
    )
  }
  function speak(ack = '', help = false) {
    if (!run || run.paused || run.measuring || run.transition) return
    run.voice.say(spokenText(false, ack, help), spokenText(true, ack, help))
  }
  function makeVoice(c) {
    c.voice = padVoice.guide((message) => {
      if (run !== c || c.measuring) return
      c.voiceError = message
      const area = q('#rgError')
      if (area) area.textContent = message
      if (message && c.transition) {
        c.transition = false
        paint()
      }
    })
  }
  function remember() {
    const x = current()
    log.data.guideStep = x?.id || 'done'
    log.data.page = x?.page || 7
    log.flush()
  }
  function open(pages, exit) {
    if (run || !log.active) return
    const list = prepare(pages),
      d = log.data
    const saved = list.findIndex((x) => x.id === d.guideStep && x.page === d.page)
    const i = saved < 0 ? list.findIndex((x) => x.page === d.page) : saved
    const c = (run = {
      ...settings(),
      list,
      i: Math.max(0, i),
      exit,
      paused: false,
      voiceError: '',
      enteredSection: true,
      warning: '',
      measuring: false,
      transition: false,
    })
    c.gestures = window.checklistGestures.create((key) => {
      if (c === run && armed()) command(key, c.bindings[key])
    }, progress)
    c.gestures.configure(c.bindings)
    makeVoice(c)
    log.event('guide.start', { pads: c.enabled }, 'info')
    remember()
    paint()
    panel.showModal()
    refresh()
    speak('', true)
  }
  function leave(action) {
    if (!run || run.measuring) return
    const c = run,
      id = current()?.id
    reset()
    run = null
    c.voice.dispose()
    log.event('guide.stop', { step: id || 'done' })
    log.flush()
    if (panel.open) panel.close()
    c.exit(action, id)
  }
  function move(index, ack = '', autoMeasure = false) {
    const c = run
    reset()
    c.voice.stop()
    c.warning = ''
    c.transition = false
    c.paused = false
    c.enteredSection = c.list[index]?.page !== current()?.page
    c.i = clamp(index, 0, c.list.length)
    if (autoMeasure && log.padsCurrent()) {
      while (current()?.z !== undefined && log.data.pads[current().z]) c.i++
    }
    remember()
    paint()
    if (autoMeasure && current()?.z !== undefined && c.gestures.ready()) {
      if (!c.voice.options.enabled || c.voiceError) return measure()
      c.transition = true
      paint()
      c.voice.say(
        'Pad test. Play each pad soft, medium, then hard. Three kicks to skip. Use three snare hits to skip the kick.',
        'Pad-Test. Spiele jedes Pad leise, mittel und kräftig. Drei Kicks zum Überspringen. Bei der Kick nimm dafür die Snare.',
        () => {
          if (c !== run || !c.transition) return
          c.transition = false
          if (visible() && c.gestures.ready()) measure()
          else paint()
        },
      )
      return
    }
    speak(ack)
  }
  function measure() {
    const c = run
    if (!current() || current().z === undefined || c.measuring) return
    const first = current().z
    reset()
    c.transition = false
    c.voice.dispose()
    c.measuring = true
    const started = window.rehearsalPads.open(
      (x) => {
        if (run !== c) return
        log.pad(x)
        if (current()?.z === x.z) c.i++
        remember()
      },
      () => {
        if (run !== c) return
        c.measuring = false
        c.warning = window.rehearsalPads.reason || ''
        log.event('pads.end', { measured: Object.keys(log.data.pads).length, guided: true })
        makeVoice(c)
        paint()
        speak()
      },
      first,
    )
    if (started) {
      log.startPads(true)
      return
    }
    c.measuring = false
    c.warning = window.rehearsalPads.reason
    makeVoice(c)
    paint()
    speak()
  }
  function command(key, zone) {
    const c = run
    if (!c || c.measuring) return
    const x = current()
    if (key === 'close') return leave()
    if (key === 'pause') {
      reset()
      c.transition = false
      c.paused = !c.paused
      c.voice.stop()
      paint()
      if (!c.paused) speak()
      return
    }
    if (key === 'start') return move(0)
    if (key === 'back') return move(c.i - 1)
    if (key === 'report') return leave('report')
    if (c.paused || !x) return
    if (key === 'measure') return measure()
    if (key === 'next') return move(c.i + 1)
    if (c.transition) return
    if (key === 'tool' && x.action) return leave(x.action)
    if (key === 'repeat') {
      reset()
      speak()
    } else if (['pass', 'fail', 'skip'].includes(key)) {
      log.item(x.id, key, undefined, zone)
      move(c.i + 1, key, x.id === '2.5')
    }
  }
  function updateVoice(change) {
    reset()
    run.voiceError = ''
    run.voice.set(change)
    run.voice.stop()
    run.transition = false
    paint()
    speak('', true)
  }
  function refresh() {
    if (!run || run.measuring || !q('#rgConnection')) return
    const c = run,
      ok = armed() && c.gestures.ready()
    const unavailable = []
    for (const k of keys) {
      const el = q('[data-rg="' + k + '"]'),
        z = c.bindings[k]
      if (!el) continue
      const usable = ok && c.gestures.available(z)
      if (ok && z !== -1 && !usable) unavailable.push(name(z))
      el.classList.toggle('rgReady', usable)
    }
    const message = !c.enabled
      ? t('Pad control off', 'Pad-Steuerung aus')
      : c.paused
        ? t('Paused', 'Pausiert')
        : c.transition
          ? t('Next · pad test', 'Danach · Pad-Test')
          : !visible()
            ? t('Focus this window for pad control', 'Fenster zur Pad-Steuerung aktivieren')
            : !S.live
              ? t('Offline · connect MIDI for pad control', 'Offline · für Pad-Steuerung MIDI verbinden')
              : !ok
                ? t(
                    'Finish other tasks and read the active kit',
                    'Andere Vorgänge beenden und aktives Kit lesen',
                  )
                : unavailable.length
                  ? t('Check MIDI assignment · ', 'MIDI-Zuordnung prüfen · ') + unavailable.join(', ')
                  : t(
                      '3 hits in 2 seconds, then a short pause',
                      '3 Schläge in 2 Sekunden, dann eine kurze Pause',
                    )
    const el = q('#rgConnection')
    el.textContent = message
    el.classList.toggle('rgLive', ok && !unavailable.length)
    if (!ok) reset()
  }
  function choices() {
    const o = run.voice.options
    return `<label><input id="rgSpeak" type="checkbox" ${o.enabled ? 'checked' : ''}>${ico('sound', 16)} ${t('Voice', 'Ansagen')}</label>
    <select id="rgLang" aria-label="${t('Voice language', 'Sprache der Ansagen')}">${opt('auto', 'Auto · ' + S.lang.toUpperCase(), o.lang === 'auto')}${opt('en', 'English', o.lang === 'en')}${opt('de', 'Deutsch', o.lang === 'de')}</select>
    <input id="rgVolume" type="range" min="1" max="100" value="${o.volume}" aria-label="${t('Voice volume', 'Sprachlautstärke')}">
    <output for="rgVolume">${o.volume}%</output>`
  }
  function controls() {
    const c = run
    return `<div class="rgSwitch">
    <label><input type="checkbox" id="rgPads" ${c.enabled ? 'checked' : ''}>${t('Pad control', 'Pad-Steuerung')}</label>
    <div id="rgConnection"></div>
    </div>
    <div class="rgKeys">
    ${keys
      .map((k) => {
        const z = c.bindings[k],
          opts = [opt(-1, t('Off', 'Aus'), z === -1), ...allZones().map((n) => opt(n, name(n), n === z))]
        const bars = '<span class="rgDots"><i></i><i></i><i></i></span>'
        const control = btn(
          k,
          bars + '<strong>' + labels()[k] + '</strong>',
          c.paused || c.transition || (k === 'repeat' && !c.voice.options.enabled) ? 'disabled' : '',
        )
        return `<div>${control}<select data-rg-bind="${k}" aria-label="${labels()[k]} · Pad" ${!c.enabled ? 'disabled' : ''}>${opts.join('')}</select></div>`
      })
      .join('')}
    </div>`
  }
  function paint() {
    const c = run,
      x = current()
    const choicesHtml = c.list
      .map((a, i) => opt(a.id, (a.z === undefined ? a.id : '2 · Pad') + '  ' + a.title, c.i === i))
      .join('')
    const status = x ? log.result(x.id, log.padsCurrent()) : 'open'
    const tally = log.totals(c.list, log.padsCurrent())
    const last = c.i === c.list.length
    panel.dataset.step = x?.id || 'done'
    panel.dataset.mode = c.paused ? 'paused' : c.transition ? 'transition' : last ? 'done' : 'active'
    panel.innerHTML = `<header class="dhead"><h2 id="rgTitle">${t('Voice guide', 'Sprachführung')}</h2>
   ${choices()}
   ${btn('close', ico('close', 17), 'aria-label="' + t('Close', 'Schließen') + '"')}</header>
   <div class="rgBody">
   <nav>
   ${btn('back', ico('left', 15), 'aria-label="' + t('Previous step', 'Voriger Schritt') + '" ' + (c.i ? '' : 'disabled'))}
   <select id="rgJump" aria-label="${t('Step', 'Schritt')}">${last ? opt('done', t('End of checklist', 'Ende der Checkliste'), true) : ''}${choicesHtml}</select>
   ${btn('next', ico('right', 15), 'aria-label="' + t('Next without marking', 'Weiter ohne Bewertung') + '" ' + (last || c.paused ? 'disabled' : ''))}
   <span>${Math.min(c.i + 1, c.list.length)} / ${c.list.length}</span>
   </nav>
   <progress max="${c.list.length}" value="${Math.min(c.i + 1, c.list.length)}"></progress>
   ${
     x
       ? `<div class="rgStep">
   <div class="rgSection">${esc(x.section)} ${status !== 'open' ? '<b>' + esc(labels()[status] || t('Check', 'Prüfen')) + '</b>' : ''}</div>
   <h3>${esc(x.title)}</h3>
   ${x.caution ? '<aside class="rgSafety">' + esc(x.lead) + '</aside>' : ''}
   <p>${esc(x.text)}</p>
   ${x.action ? btn('tool', t('Open tool', 'Werkzeug öffnen') + ico('right', 14), c.paused ? 'disabled' : '') : ''}
   ${x.z !== undefined ? btn('measure', t('Start pad test here', 'Pad-Test ab hier') + ico('right', 14), c.paused ? 'disabled' : '') : ''}
   </div>
   ${controls()}`
       : `<div class="rgStep rgDone"><h3>${t('End of checklist', 'Ende der Checkliste')}</h3>
   <p>${tally.pass} OK · ${tally.fail + tally.warn} ${t('to review', 'prüfen')} · ${tally.skip} ${t('skipped', 'ausgelassen')} · ${tally.open} ${t('open', 'offen')}</p>
   ${btn('report', ico('save', 16) + t('Review report', 'Protokoll ansehen'), 'class="primary"')}</div>`
   }
   <div role="alert" id="rgError">${esc(c.voiceError)}</div>
   <div class="rgAlert">${esc(!log.saved ? t('Not saved. Export a report before exiting.', 'Nicht gespeichert. Vor dem Beenden Protokoll exportieren.') : c.warning)}</div>
   </div>
   <footer>${btn('start', t('From start', 'Von vorne'))}
   <span>${x?.action ? t('Use Test in the status bar to return from a tool.', 'Aus einem Werkzeug mit „Test“ in der Statusleiste zurückkehren.') : t('Only the checklist is controlled by pads.', 'Pads bedienen nur die Checkliste.')}</span>
   ${last ? '' : btn('pause', c.paused ? t('Resume', 'Weiter') : t('Pause', 'Pause'))}
   </footer>`
    refresh()
  }
  panel.onclick = (e) => {
    const button = e.target.closest('button[data-rg]')
    if (button && !button.disabled) command(button.dataset.rg)
  }
  panel.oninput = (e) => {
    if (e.target.id === 'rgVolume') {
      q('output').textContent = e.target.value + '%'
      run.voice.set({ volume: e.target.valueAsNumber })
    }
  }
  panel.onchange = (e) => {
    if (!run || run.measuring) return
    const el = e.target
    reset()
    if (el.id === 'rgJump') return move(run.list.findIndex((x) => x.id === el.value))
    if (el.id === 'rgSpeak') return updateVoice({ enabled: el.checked })
    if (el.id === 'rgLang') return updateVoice({ lang: el.value })
    if (el.id === 'rgVolume') return updateVoice({ volume: el.valueAsNumber })
    if (el.id === 'rgPads') run.enabled = el.checked
    else if (el.dataset.rgBind) {
      const key = el.dataset.rgBind,
        z = Number(el.value)
      const other = z === -1 ? null : keys.find((k) => run.bindings[k] === z)
      if (other) run.bindings[other] = run.bindings[key]
      run.bindings[key] = z
    } else return
    saveSettings()
    paint()
    speak('', true)
  }
  panel.oncancel = (e) => {
    e.preventDefault()
    leave()
  }
  panel.onclose = () => {
    if (run && !panel.open) leave()
  }
  window.addEventListener('blur', () => {
    reset()
    refresh()
  })
  window.addEventListener('focus', refresh)
  document.addEventListener('visibilitychange', () => {
    reset()
    refresh()
  })
  return {
    open,
    midi,
    reset: invalidate,
    refresh,
    get active() {
      return !!run
    },
  }
})()
