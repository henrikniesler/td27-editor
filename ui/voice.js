'use strict'
// A prompt describes the pad currently awaiting a strike. It follows the
// step identity, never the number of times the dialog has been repainted.
const padVoice = (() => {
  let serial = 0,
    guided = null
  const prefs = () => {
    const saved = pref('learnVoice', null)
    return {
      enabled: saved?.enabled !== false,
      lang: ['de', 'en'].includes(saved?.lang) ? saved.lang : 'auto',
      volume: Number.isInteger(saved?.volume) ? clamp(saved.volume, 1, 100) : 65,
    }
  }
  const language = (v) => (v.options.lang === 'auto' ? S.lang : v.options.lang)
  function spokenPad(q, de) {
    // Voice and display languages can differ. Keep user-supplied names.
    // The German desktop voice reads the fixed hi-hat as the verb "hat".
    if (de && q.z === 9) return 'Hai-Hätt'
    const raw = q.d.rows.find((row) => row.z === q.z)?.name ?? pads[phys(q.z)]
    const clean = raw.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').trim()
    const label = de ? clean.replace(/^Cymbal (\d+)$/, 'Becken $1') : clean
    const numbers = de
      ? ['null', 'eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs']
      : ['zero', 'one', 'two', 'three', 'four', 'five', 'six']
    return label.replace(/^(Tom|Crash|Cymbal|Becken) ([1-6])$/, (_, name, i) => name + ' ' + numbers[i])
  }
  function prompt(q, repeat = false) {
    const de = language(q.voice) === 'de'
    if (q.all?.review) {
      if (q.issue) return de ? 'Bitte die Eingänge am Bildschirm prüfen.' : 'Check the inputs on screen.'
      return de ? 'Durchlauf beendet. Bitte Eingänge prüfen.' : 'All done. Review the inputs.'
    }
    const name = spokenPad(q, de)
    if (q.all && q.issue && !repeat) {
      const why = q.issue.retry
        ? de
          ? 'MIDI-Lesefehler.'
          : 'MIDI read error.'
        : de
          ? 'Noch einmal.'
          : 'Try again.'
      const skip =
        q.issue.ambiguous && q.z && q.all.hits.has(0)
          ? de
            ? ' Dreimal Kick zum Überspringen.'
            : ' Three kicks to skip.'
          : ''
      return why + ' ' + name + '.' + skip
    }
    const skipped = !repeat && q.all?.skipped ? (de ? 'Übersprungen. ' : 'Skipped. ') : ''
    return skipped + (de ? 'Jetzt ' : 'Play ') + name + '.'
  }
  function status(msg) {
    const area = $('#learnVoiceStatus')
    if (!area) return
    area.textContent = msg
    area.hidden = !msg
    $('#learnPrivacy').hidden = !!msg
  }
  function reply(m) {
    const v = guided || learnSession?.voice
    if (!v || !v.id || m.id !== v.id) return
    const report = v.notify || status
    if (m.status === 'ok') return report('')
    // Acknowledgement only means queued. Retire this cue before invoking its
    // completion so the callback can start a new one, even synchronously.
    const done = v.done
    if (m.status === 'done' && !done) return
    clearTimeout(v.timer)
    v.id = 0
    v.done = null
    if (m.status === 'done') return done()
    const lang = language(v) === 'de' ? t('German', 'Deutsch') : t('English', 'Englisch')
    report(
      m.status === 'missing'
        ? t('Windows voice missing for ', 'Keine Windows-Stimme für ') +
            lang +
            t('. Choose another language.', '. Wähle eine andere Sprache.')
        : t(
            'Voice playback failed. Check the Windows audio output.',
            'Sprachausgabe fehlgeschlagen. Prüfe die Windows-Audioausgabe.',
          ),
    )
  }
  function stop(q) {
    silence(q?.voice)
  }
  function silence(v) {
    if (!v) return
    clearTimeout(v.timer)
    v.last = null
    v.done = null
    if (v.id) {
      v.id = 0
      try {
        sendHost('learnSilence')
      } catch {}
    }
  }
  function speak(q, repeat = false) {
    const v = q.voice
    clearTimeout(v.timer)
    if (guided || !v.options.enabled || learnSession !== q) return
    const id = (v.id = ++serial)
    // One reminder if the player missed a cue. No loop during breaks.
    if (!repeat && q.all && !q.all.review) {
      v.timer = setTimeout(() => {
        if (learnSession === q && v.id === id && !q.reading && q.all && !q.all.review && learnReady(q))
          speak(q, true)
      }, 8000)
    }
    sendCue(v, prompt(q, repeat))
  }
  function sendCue(v, text) {
    const id = v.id
    try {
      if (!window.chrome?.webview) return reply({ id, status: 'error' })
      sendHost('learnSpeak', {
        id,
        lang: language(v),
        text,
        volume: v.options.volume,
        ...(v.done ? { completion: true } : {}),
      })
    } catch {
      reply({ id, status: 'error' })
    }
  }
  function sync(q) {
    const v = q.voice,
      run = q.all
    if (!v || guided) return
    if (!run) {
      if (v.last) stop(q)
      return
    }
    if (!learnReady(q)) return stop(q)
    if (q.reading || run.kicks.length || !v.options.enabled) return
    const last = v.last
    if (last?.run === run && last.z === q.z && last.review === run.review && last.issue === q.issue) return
    v.last = { run, z: q.z, review: run.review, issue: q.issue }
    speak(q)
  }
  // SAPI has one replaceable cue. A previous run's late timer or cleanup
  // must never announce over, or silence, a newer calibration or pad learn.
  function guide(notify = () => {}) {
    silence(guided)
    stop(learnSession)
    const options = prefs()
    const v = (guided = { options, notify, id: 0 })
    return {
      options,
      set({ enabled, lang, volume }) {
        if (guided !== v) return
        if (typeof enabled === 'boolean') options.enabled = enabled
        if (['auto', 'de', 'en'].includes(lang)) options.lang = lang
        if (Number.isInteger(volume)) options.volume = clamp(volume, 1, 100)
        if (!options.enabled || lang !== undefined) silence(v)
        savePref('learnVoice', options)
      },
      name: (d, z, de) => spokenPad({ d, z }, de),
      say(en, de, onDone) {
        if (guided !== v || !options.enabled) return
        const text = language(v) === 'de' ? de : en
        v.id = ++serial
        v.done = typeof onDone === 'function' ? onDone : null
        sendCue(v, text.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').trim())
      },
      stop() {
        if (guided === v) silence(v)
      },
      dispose() {
        if (guided !== v) return
        silence(v)
        guided = null
      },
    }
  }
  function mount(q) {
    silence(guided)
    guided = null
    const v = (q.voice = { options: prefs(), id: 0 })
    const o = v.options
    const title = t('Voice prompts', 'Sprachausgabe')
    const volumeText = t('Voice volume', 'Sprachlautstärke')
    const controls = document.createElement('div')
    controls.className = 'learnAudio'
    controls.innerHTML =
      btn(
        'learnVoice',
        ico('sound') + title + toggle(o.enabled),
        '',
        'plain',
        title,
        false,
        'aria-pressed="' + o.enabled + '"',
      ) +
      '<select id="learnVoiceLang" aria-label="' +
      t('Voice language', 'Sprache der Ansagen') +
      '">' +
      opt('auto', 'Auto · ' + S.lang.toUpperCase(), o.lang === 'auto') +
      opt('de', 'Deutsch', o.lang === 'de') +
      opt('en', 'English', o.lang === 'en') +
      '</select>' +
      '<input type="range" min="1" max="100" step="1" id="learnVolume" aria-label="' +
      volumeText +
      '" value="' +
      o.volume +
      '">' +
      '<output for="learnVolume">' +
      o.volume +
      '%</output>' +
      btn(
        'learnVoiceTest',
        ico('play', 15) + t('Listen', 'Anhören'),
        '',
        '',
        t('Play the current prompt', 'Aktuelle Ansage abspielen'),
        !o.enabled,
      )
    $('.learnBox .dhead h2').after(controls)
    const slider = $('#learnVolume')
    const enable = controls.querySelector('[data-do="learnVoice"]')
    const preview = controls.querySelector('[data-do="learnVoiceTest"]')
    function update() {
      savePref('learnVoice', o)
      status('')
      if (!o.enabled) stop(q)
      else if (q.all) {
        v.last = null
        sync(q)
      } else stop(q)
    }
    controls.addEventListener('click', (e) => {
      const button = e.target.closest('button')
      if (!button) return
      e.stopPropagation()
      if (button === preview) return speak(q, true)
      if (button !== enable) return
      o.enabled = !o.enabled
      enable.setAttribute('aria-pressed', String(o.enabled))
      enable.querySelector('.toggle').classList.toggle('on', o.enabled)
      preview.disabled = !o.enabled
      update()
    })
    $('#learnVoiceLang').onchange = (e) => {
      o.lang = e.target.value
      update()
    }
    slider.oninput = () => {
      o.volume = slider.valueAsNumber
      controls.querySelector('output').textContent = o.volume + '%'
    }
    slider.onchange = () => {
      o.volume = slider.valueAsNumber
      savePref('learnVoice', o)
      if (q.all && o.enabled) speak(q, true)
    }
  }
  return { mount, sync, stop, reply, guide }
})()
