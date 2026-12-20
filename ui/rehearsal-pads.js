'use strict'
// A passive check of the loaded module map. No requests, writes, audition
// events or edits. The owner forwards only verified, incoming Note Ons.
window.rehearsalPads = (() => {
  let run,
    reason = ''
  const issueText = {
    ambiguous: ['Ambiguous note', 'Note mehrdeutig'],
    unknown: ['Unassigned note or channel', 'Note oder Kanal nicht zugeordnet'],
    wrong: ['Unexpected input', 'Unerwarteter Eingang'],
    articulation: ['Pedal or brush', 'Pedal oder Besen'],
    double: ['Possible double trigger', 'Möglicher Doppeltrigger'],
    cross: ['Possible crosstalk', 'Mögliches Übersprechen'],
    fast: ['Leave more space between hits', 'Mehr Abstand zwischen Schlägen'],
    dynamics: ['Dynamics unclear', 'Dynamik unklar'],
    peak: ['Repeated maximum velocity', 'Mehrfach maximale Anschlagstärke'],
    missing: ['No clear response', 'Keine eindeutige Reaktion'],
    off: ['Note disabled', 'Note deaktiviert'],
  }
  const q = (selector) => run.panel.querySelector(selector)
  const button = (action) => q('[data-rp="' + action + '"]')
  const target = () => run.order[run.index]
  const alternate = () => (target() === 0 ? 1 : 0)
  const label = (z) => learnLabel(run.layout, z)
  const status = (text, warn = false) => {
    q('#rpStatus').textContent = text
    q('#rpStatus').classList.toggle('rpWarn', warn)
  }
  function blocked() {
    if (!S.live || !link.verified || !link.opened || link.cancel || db !== hw)
      return t('Connect and verify the TD-27 first.', 'Verbinde zuerst das TD-27 und prüfe die Verbindung.')
    if (
      link.busy ||
      link.pending ||
      learnSession ||
      queuedKit !== undefined ||
      window.usbStudio?.state.running
    )
      return t('Finish the current MIDI operation first.', 'Beende zuerst den laufenden MIDI-Vorgang.')
    const k = kits[liveKit]
    if (
      !k ||
      liveKit !== S.kit ||
      !full(k.m, hw[k.m]) ||
      hw[k.m].includes(undefined) ||
      !Number.isInteger(link.ch) ||
      link.ch < 0 ||
      link.ch > 15
    )
      return t(
        'Read the active kit and its MIDI assignments first.',
        'Lies zuerst das aktive Kit und seine MIDI-Zuordnungen ein.',
      )
    if (!validLayout(layout)) return t('Check the pad layout first.', 'Prüfe zuerst den Aufbau.')
    return ''
  }
  function valid() {
    if (!run) return false
    const c = run
    reason = blocked()
    if (
      !reason &&
      c.session === guard &&
      c.dev === link.dev &&
      c.ch === link.ch &&
      c.data === hw &&
      c.kit === kits[liveKit] &&
      eq(c.map, hw[c.kit.m]) &&
      sameLayout(c.layout, layout)
    )
      return true
    reason ||= t(
      'Kit, MIDI assignments or layout changed. Restart the pad test.',
      'Kit, MIDI-Zuordnung oder Aufbau geändert. Pad-Test neu starten.',
    )
    cancel()
    return false
  }
  function cancel() {
    if (!run) return
    const c = run
    run = null
    clearTimeout(c.timer)
    c.voice.dispose()
    if (c.panel.open) c.panel.close()
    c.panel.remove()
    c.onDone()
  }
  function open(onPad, onDone, fromZone = 0) {
    reason = run ? t('Pad test already active.', 'Pad-Test läuft bereits.') : blocked()
    if (reason) return false
    const panel = document.createElement('dialog')
    panel.id = 'rehearsalPads'
    panel.setAttribute('aria-labelledby', 'rpTitle')
    const kit = kits[liveKit]
    const c = (run = {
      panel,
      onPad,
      onDone,
      kit,
      session: guard,
      dev: link.dev,
      ch: link.ch,
      data: hw,
      map: hw[kit.m].slice(),
      layout: structuredClone(layout),
      order: learnOrder(layout),
      index: 0,
      results: [],
      voice: padVoice.guide((text) => {
        if (run === c) q('#rpVoiceError').textContent = text
      }),
    })
    c.order = c.order.slice(Math.max(0, c.order.indexOf(fromZone)))
    const o = c.voice.options
    panel.innerHTML = `
      <div class="dhead">
        <h2 id="rpTitle">${t('Pad test', 'Pad-Test')}</h2>
        <label><input id="rpSpeak" type="checkbox" ${o.enabled ? 'checked' : ''}>${ico('sound', 16)} ${t('Voice', 'Ansagen')}</label>
        <select id="rpLang" aria-label="${t('Voice language', 'Sprache der Ansagen')}">${opt('auto', 'Auto · ' + S.lang.toUpperCase(), o.lang === 'auto')}${opt('en', 'English', o.lang === 'en')}${opt('de', 'Deutsch', o.lang === 'de')}</select>
        <input id="rpVolume" type="range" min="1" max="100" value="${o.volume}" aria-label="${t('Voice volume', 'Sprachlautstärke')}">
        <button type="button" data-rp="repeat">${ico('play', 15)}${t('Repeat', 'Wiederholen')}</button>
        <button type="button" class="plain" data-rp="stop">${ico('close', 16)}${t('Stop', 'Stopp')}</button>
      </div>
      <div class="rpMain">
        <div class="canvas" id="rpKit" inert>${drums(c.layout)}</div>
        <aside>
          <div class="rpTop"><strong id="rpStep"></strong><span>TD-27 · Kit ${padNum(liveKit + 1)}</span></div>
          <div id="rpTrack"></div>
          <small id="rpCue"></small>
          <h3 id="rpTarget"></h3>
          <div id="rpInput"></div>
          <div id="rpBars"></div>
          <div id="rpCount"></div>
          <div id="rpNext"></div>
          <div id="rpGesture"></div>
        </aside>
      </div>
      <footer>
        <div id="rpVoiceError" role="alert"></div>
        <div id="rpStatus" role="status"></div>
        <button type="button" data-rp="fail">${t('No signal', 'Kein Signal')}</button>
        <button type="button" data-rp="skip">${t('Skip pad', 'Pad überspringen')}${ico('right', 15)}</button>
        <button type="button" data-rp="pause">${t('Pause', 'Pause')}</button>
      </footer>`
    document.body.appendChild(panel)
    panel.oncancel = (e) => {
      e.preventDefault()
      if (run === c) cancel()
    }
    panel.onclose = () => {
      if (run === c) cancel()
    }
    button('stop').onclick = cancel
    button('pause').onclick = pause
    button('skip').onclick = () => finish('skip')
    button('fail').onclick = () => finish('fail')
    button('repeat').onclick = () => speak()
    q('#rpSpeak').onchange = (e) => updateVoice({ enabled: e.target.checked })
    q('#rpLang').onchange = (e) => updateVoice({ lang: e.target.value })
    q('#rpVolume').oninput = (e) => c.voice.set({ volume: +e.target.value })
    panel.showModal()
    start()
    return true
  }
  function updateVoice(change) {
    run.voice.set(change)
    q('#rpVoiceError').textContent = ''
    button('repeat').disabled = !run.voice.options.enabled || run.phase !== 'playing'
    speak()
  }
  function phase(next) {
    clearTimeout(run.timer)
    run.phase = run.panel.dataset.phase = next
    run.panel.dataset.zone = String(target())
    for (const action of ['skip', 'fail']) button(action).disabled = next !== 'playing'
    button('pause').disabled = next === 'settling'
    button('pause').textContent = next === 'paused' ? t('Resume', 'Weiter') : t('Pause', 'Pause')
    button('repeat').disabled = !run.voice.options.enabled || next !== 'playing'
    q('#rpCue').textContent =
      next === 'paused'
        ? t('Paused', 'Pausiert')
        : next === 'settling'
          ? t('Checking', 'Prüfe')
          : t('Play three separate hits', 'Drei Einzelschläge spielen')
  }
  function bars() {
    const hits = run.step.hits
    const labels = [t('Soft', 'Leise'), t('Medium', 'Mittel'), t('Hard', 'Kräftig')]
    q('#rpBars').innerHTML = labels
      .map((name, i) => {
        const v = hits[i]?.velocity
        return `<div class="${i === hits.length ? 'rpCurrent' : ''}"><div><i style="height:${((v || 0) * 100) / 127}%"></i><b>${v ?? '—'}</b></div>${name}</div>`
      })
      .join('')
    q('#rpCount').textContent = hits.length + ' / 3 ' + t('hits', 'Schläge')
  }
  function speak(remind = false) {
    if (run?.phase !== 'playing' || !run.voice.options.enabled || !valid()) return
    const c = run
    function line(de) {
      const name = c.voice.name(c.layout, target(), de)
      const hits = (de ? ['Leise', 'mittel', 'kräftig'] : ['Soft', 'medium', 'hard']).slice(
        c.step.hits.length,
      )
      const skip = alternate() === 0 ? (de ? 'Kick' : 'kick') : de ? 'Snare' : 'snare'
      const tip = remind
        ? de
          ? ' Dreimal schnell ' + skip + ' zum Überspringen.'
          : ' Three quick ' + skip + ' hits to skip.'
        : ''
      return name + '. ' + hits.join(', ') + '.' + tip
    }
    c.voice.say(line(false), line(true))
  }
  function remind() {
    const c = run
    if (!c) return
    clearTimeout(c.timer)
    c.timer = setTimeout(() => {
      if (run === c) speak(true)
    }, 10000)
  }
  function start(ready = 0) {
    const c = run,
      z = target(),
      next = c.order[c.index + 1]
    c.step = {
      hits: [],
      events: [],
      issues: new Set(),
      gestures: [],
      start: performance.now(),
      ready,
      other: null,
      last: null,
    }
    phase('playing')
    q('#rpStep').textContent = 'Pad ' + (c.index + 1) + ' / ' + c.order.length
    q('#rpTrack').innerHTML = c.order
      .map((_, i) => '<i class="' + (c.results[i] ?? (i === c.index ? 'current' : '')) + '"></i>')
      .join('')
    for (const el of c.panel.querySelectorAll('#rpKit [data-zone]')) {
      const i = c.order.indexOf(+el.dataset.zone)
      el.classList.toggle('picked', i === c.index)
      el.dataset.result = c.results[i] || ''
    }
    q('#rpTarget').textContent = label(z)
    q('#rpInput').textContent = zoneText(z) + (routingSplit(c.layout, z) ? ' · 2× Mono' : '')
    q('#rpNext').textContent =
      next === undefined ? t('Last pad', 'Letztes Pad') : t('Next · ', 'Danach · ') + label(next)
    const skip = label(alternate())
    q('#rpGesture').textContent = t(
      'Skip with three quick hits on ' + skip + '.',
      'Dreimal schnell ' + skip + ' zum Überspringen.',
    )
    bars()
    const note = midiNote(hw, c.kit, z),
      ch = midiCh(hw, c.kit, z)
    if (note === 128) issue('off')
    else if (!eq(matchHits(hw, c.kit, note, ch), [z])) issue('ambiguous')
    const hints = [...c.step.issues].map((code) => t(...issueText[code]))
    status(
      hints.length
        ? hints.join(' · ') + ' · ' + q('#rpGesture').textContent
        : t(
            'Leave about half a second between hits. No settings are changed.',
            'Etwa eine halbe Sekunde Abstand lassen. Einstellungen bleiben unverändert.',
          ),
      !!hints.length,
    )
    speak()
    remind()
  }
  function pause() {
    if (!valid() || run.phase === 'settling') return
    if (run.phase === 'paused') {
      phase('playing')
      status(t('Continue with the highlighted hit.', 'Mit dem markierten Schlag weitermachen.'))
      speak()
      remind()
    } else {
      phase('paused')
      run.voice.stop()
      run.step.gestures = []
      run.step.other = run.step.last = null
      status(t('Paused. MIDI notes are ignored.', 'Pausiert. MIDI-Noten werden ignoriert.'))
    }
  }
  function issue(kind, e) {
    const s = run.step
    s.issues.add(kind)
    if (e && s.events.length < 12) s.events.push({ kind, ...e })
    if (e)
      status(
        t(...issueText[kind]) +
          ' · Note ' +
          e.note +
          ' · CH ' +
          e.channel +
          (e.z === null ? '' : ' · ' + zoneText(e.z)),
        true,
      )
  }
  function finish(mode) {
    if (!valid()) return
    const c = run,
      z = target(),
      s = c.step
    if (mode ? c.phase !== 'playing' : c.phase !== 'settling') return
    clearTimeout(c.timer)
    const velocities = s.hits.map((h) => h.velocity),
      timesMs = s.hits.map((h) => h.ms)
    const expected = midiNote(hw, c.kit, z)
    if (mode === 'fail') issue('missing')
    if (!mode) {
      const [a, b, d] = velocities
      if (a >= b || b >= d || d - a < 24) issue('dynamics')
      if (velocities.filter((v) => v === 127).length > 1) issue('peak')
    }
    const result = mode || (s.issues.size ? 'warn' : 'pass')
    const facts = {
      note: s.hits[0]?.note ?? (expected < 128 ? expected : null),
      channel: s.hits[0]?.channel ?? midiCh(hw, c.kit, z) + 1,
      split: routingSplit(c.layout, z),
      velocities,
      timesMs,
      notes: s.hits.map((h) => h.note),
      issues: [...s.issues],
      events: s.events,
    }
    function summary(de) {
      const parts = [zoneText(z)]
      if (result === 'skip') parts.push(de ? 'Übersprungen' : 'Skipped')
      const source = velocities.length ? '' : de ? 'Zuordnung · ' : 'Mapping · '
      parts.push(source + 'Note ' + (facts.note ?? 'OFF') + ' · CH ' + facts.channel)
      if (velocities.length) parts.push((de ? 'Anschlag ' : 'Velocity ') + velocities.join(' / '))
      if (timesMs.length > 1)
        parts.push(
          timesMs
            .slice(1)
            .map((ms, i) => ms - timesMs[i])
            .join(' / ') + ' ms',
        )
      parts.push(...facts.issues.map((key) => issueText[key][+de]))
      return parts.join(' · ')
    }
    c.results.push(result)
    c.onPad({ z, status: result, en: summary(false), de: summary(true), facts })
    if (run !== c || !valid()) return
    if (++c.index === c.order.length) return cancel()
    // Keep a rebound on the gesture pad out of the following measurement.
    start(mode ? (s.gestures.length === 3 ? performance.now() + 350 : 0) : s.last + 350)
  }
  function midi(note, ch, velocity) {
    if (!run || run.phase === 'paused' || !okBytes([note, ch, velocity]) || ch > 15 || !velocity || !valid())
      return
    const c = run,
      s = c.step,
      now = performance.now()
    if (now < s.ready) return
    const zones = matchHits(hw, c.kit, note, ch)
    const z = zones.length === 1 ? zones[0] : null
    const e = { ms: Math.round(now - s.start), note, channel: ch + 1, velocity, z }
    const elapsed = now - (s.last ?? -Infinity)
    // A chick and a brush sweep can share the channel of the requested zone.
    const auxiliary = (z === 9 && note === val(c.map, 60, 4)) || (z === 1 && note === val(c.map, 12, 4))
    if (z !== target() || auxiliary) {
      s.other = now
      if (
        z !== null &&
        elapsed <= 30 &&
        velocity <= s.hits.at(-1).velocity * 0.5 &&
        (phys(z) !== phys(target()) || routingSplit(c.layout, z))
      )
        return issue('cross', e)
      if (c.phase === 'settling') return
      if (z === alternate() && !auxiliary && elapsed > 100) {
        s.gestures = s.gestures.filter((x) => now - x.at <= 1900)
        if (now - (s.gestures.at(-1)?.at ?? -Infinity) < 115) return
        s.gestures.push({ at: now, event: e })
        if (s.gestures.length === 3) return finish('skip')
        status(t('Skip pad', 'Pad überspringen') + ' · ' + label(z) + ' ' + s.gestures.length + ' / 3')
        return
      }
      for (const gesture of s.gestures) issue('wrong', gesture.event)
      s.gestures = []
      return issue(
        auxiliary ? 'articulation' : zones.length > 1 ? 'ambiguous' : z === null ? 'unknown' : 'wrong',
        e,
      )
    }
    for (const gesture of s.gestures) issue('wrong', gesture.event)
    s.gestures = []
    if (elapsed <= 35) return issue('double', e)
    if (c.phase === 'settling') return
    if (now - (s.other ?? -Infinity) <= 30) return issue('cross', e)
    if (elapsed < 220) return issue('fast', e)
    s.hits.push(e)
    s.last = now
    bars()
    status('Note ' + note + ' · CH ' + (ch + 1) + ' · ' + t('Velocity ', 'Anschlag ') + velocity)
    if (s.hits.length < 3) return remind()
    // Listen briefly for rebounds on the last stroke before reporting it.
    phase('settling')
    c.timer = setTimeout(() => {
      if (run === c) finish()
    }, 130)
  }
  return {
    open,
    midi,
    cancel,
    get active() {
      return !!run
    },
    get reason() {
      return reason
    },
  }
})()
