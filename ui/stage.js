'use strict'
window.stage = (() => {
  const panel = $('#stage')
  const steps = () => stepsOf(db[sets[S.set]])
  const stored = pref('stageSwitch', null)
  let binding =
    Array.isArray(stored) &&
    stored.length === 2 &&
    Number.isInteger(stored[0]) &&
    [144, 176].includes(stored[0] & 240) &&
    Number.isInteger(stored[1]) &&
    stored[1] >= 0 &&
    stored[1] < 128
      ? stored
      : null
  let learning = false,
    down = false,
    last = -Infinity,
    warning = '',
    painting,
    picker,
    moving = false
  function info(index) {
    const slot = steps()[index]
    if (slot === undefined) return null
    const song = songs.get(index),
      common = db[kits[slot].c]
    return {
      title: song.title || titleOf(slot),
      notes: song.notes,
      kit: 'Kit ' + padNum(slot + 1) + (song.title ? ' · ' + titleOf(slot) : ''),
      tempo: song.bpm || (common ? val(common, 46, 4) : 0) || '—',
    }
  }
  function mode() {
    if (!S.live) return 'Offline'
    return link.arm
      ? t('TD-27 · Program Change', 'TD-27 · Programmwechsel')
      : t('Read only · PC switch only', 'Lesemodus · Wechsel nur am PC')
  }
  function paint() {
    // Keep focus and scroll stationary while the player reports preload progress.
    if (!panel.open || picker) return
    const index = setPlayer.index,
      list = steps(),
      current = info(index),
      next = info(index + 1)
    const error = warning || kitInstruments.error
    const hint = learning
      ? t(
          'Hit a dedicated note or press the footswitch once.',
          'Separate Note anschlagen oder Fußschalter einmal drücken.',
        )
      : binding
        ? 'CH ' + ((binding[0] & 15) + 1) + ' · ' + (binding[0] >= 176 ? 'CC ' : 'Note ') + binding[1]
        : t('Space or → to advance', 'Weiter mit Leertaste oder →')
    const state = [
      mode(),
      S.busy || (setPlayer.enabled || vi.tail ? setPlayer.message() : vi.state === 'ready' ? 'VSTi' : ''),
    ]
      .filter(Boolean)
      .join('   /   ')
    const view = `
      <div class="stageTop">
        <strong>${esc(textAt(db[sets[S.set]], 12, 2))} <b>${padNum(index + 1, 2)} / ${padNum(list.length, 2)}</b></strong>
        <span class="space"></span>
        <span class="stageHint">${esc(hint)}</span>
        <button data-stage="jump" aria-keyshortcuts="J" title="${t('Jump to song', 'Song wählen')} (J)" ${learning || moving || link.busy || !list.length ? 'disabled' : ''}>${ico('list')}${t('Jump to song', 'Song wählen')}</button>
        <button data-stage="learn" class="${learning ? 'lit' : ''}">${learning ? t('Cancel', 'Abbrechen') : t('Learn MIDI', 'MIDI lernen')}</button>
        ${binding && !learning ? `<button data-stage="clear" title="${t('Forget switch', 'Schalter entfernen')}">${ico('trash')}</button>` : ''}
        <button data-stage="exit">Esc ${ico('close')}</button>
      </div>
      <div class="stageNow">
        <div><small>${current ? esc(current.kit) : t('Ready', 'Bereit')}</small>
          <div class="stageSong">${esc(current?.title || (next ? t('Press Start', 'Start drücken') : t('Empty list', 'Leere Liste')))}</div>
          <div class="stageNotes">${esc(current?.notes || '')}</div></div>
        <div class="stageBpm">${current?.tempo ?? '—'}<small>BPM</small></div>
      </div>
      <div class="stageNext"><div><small>${t('Next', 'Danach')}${next ? '  /  ' + esc(next.kit) : ''}</small>
        <strong>${next ? esc(next.title) : t('End of set list', 'Ende der Setliste')}</strong></div>
        <b>${next ? next.tempo + ' BPM' : ''}</b></div>
      <div class="stageStatus" role="status">${esc(state)} ${error ? `<span>${esc(error)}</span>` : ''}</div>
      <div class="stageControls">
        <button data-stage="prev" ${learning || index < 1 || link.busy || moving ? 'disabled' : ''}>${ico('left', 28)} ${t('Previous', 'Zurück')}</button>
        <button data-stage="next" class="primary" ${learning || !next || link.busy || moving ? 'disabled' : ''}>${current ? t('Next', 'Weiter') : 'Start'} ${ico('right', 28)}</button>
      </div>`
    if (painting === view) return
    painting = view
    const focus = document.activeElement?.dataset.stage
    const scroll = panel.querySelector('.stageNow')?.scrollTop || 0
    const same = panel.dataset.stepIndex === String(index)
    panel.innerHTML = view
    panel.dataset.stepIndex = index
    if (same) panel.querySelector('.stageNow').scrollTop = scroll
    const button = [...panel.querySelectorAll('button')].find((el) => el.dataset.stage === focus)
    if (button && !button.disabled) button.focus({ preventScroll: true })
    else panel.focus({ preventScroll: true })
  }
  function browse() {
    const list = steps()
    if (!panel.open || !list.length || picker || learning || moving || link.busy) return
    picker = { set: S.set, source: db, block: db[sets[S.set]].slice() }
    const index = setPlayer.index
    const rows = list.map((_, i) => {
      const song = info(i)
      return `<button data-stage="pick" data-song-index="${i}" ${index === i ? 'aria-current="step"' : ''}>
        <b>${padNum(i + 1, 2)}</b><span>${esc(song.title)}<small>${esc(song.kit)}</small></span>
        <span>${song.tempo} BPM</span>${ico(index === i ? 'check' : 'play', 21)}</button>`
    })
    panel.innerHTML = `<div class="stagePicker">
      <div class="stageTop">
        <h2>${t('Jump to song', 'Song wählen')} · ${esc(textAt(picker.block, 12, 2))}</h2>
        <span class="space"></span><button data-stage="back">${t('Cancel', 'Abbrechen')} · Esc ${ico('close')}</button>
      </div>
      <div class="stageStatus">${mode()} · ${t('↑ ↓ to browse · Enter to switch · Footswitch paused', '↑ ↓ zum Blättern · Eingabe zum Wechseln · Fußschalter pausiert')}</div>
      <div class="stageChoices">${rows.join('')}</div>
    </div>`
    painting = ''
    panel.querySelectorAll('[data-stage="pick"]')[Math.max(0, index)]?.focus()
  }
  function dismiss() {
    picker = null
    paint()
    panel.querySelector('[data-stage="jump"]')?.focus?.()
  }
  function pick(index) {
    if (!picker) return
    if (picker.source !== db || S.set !== picker.set || !eq(picker.block, db[sets[S.set]] || [])) {
      warning = t('Set list changed. Choose again.', 'Setliste geändert. Erneut wählen.')
      return dismiss()
    }
    if (link.busy || moving) {
      warning = t('Editor busy. Try again shortly.', 'Editor beschäftigt. Gleich erneut versuchen.')
      return dismiss()
    }
    if (steps()[index] === undefined || index === setPlayer.index) return dismiss()
    picker = null
    go(index)
  }
  async function go(target) {
    if (!panel.open || picker || learning || moving || link.busy || steps()[target] === undefined) return
    moving = true
    warning = ''
    paint()
    try {
      await setPlayer.play(target)
      if (setPlayer.index !== target)
        warning = t('Selection failed. Check MIDI.', 'Wechsel fehlgeschlagen. MIDI prüfen.')
    } catch (e) {
      warning = e.message
    } finally {
      window.rehearsalLog?.event('stage.select', { song: target + 1, selected: setPlayer.index === target }, warning ? 'warn' : 'info', '6.8')
      moving = false
      paint()
    }
  }
  function assign(value) {
    binding = value
    sendHost('vstStageKey', { binding })
    learning = false
    warning = savePref('stageSwitch', value)
      ? ''
      : t('Switch saved for this session only.', 'Schalter nur für diese Sitzung gespeichert.')
    paint()
  }
  function midi(b) {
    if (!panel.open || b.length !== 3 || !okBytes(b.slice(1))) return false
    const type = b[0] & 240,
      cc = type === 176
    if (!cc && type !== 144 && type !== 128) return false
    const pressed = cc ? b[2] >= 64 : type === 144 && b[2] > 0
    const status = type === 128 ? b[0] + 16 : b[0]
    const now = performance.now()
    if (learning) {
      // Ignore common continuous drum controllers, especially hi-hat motion.
      if (pressed && (!cc || (b[1] < 120 && ![4, 16, 17].includes(b[1])))) {
        down = true
        last = now
        assign([status, b[1]])
      }
      return true
    }
    if (!binding || status !== binding[0] || b[1] !== binding[1]) return false
    // Pads can omit note-off. CC pedals must be released before the next press.
    if (pressed && (!cc || !down) && now - last >= 250) {
      last = now
      window.rehearsalLog?.event('stage.trigger', { cc, channel: (status & 15) + 1 }, 'info', '6.8')
      go(setPlayer.index + 1)
    }
    down = pressed
    return true
  }
  function close() {
    if (!panel.open) return
    panel.close()
    sendHost('stageFullscreen', { value: false })
    picker = null
    learning = false
  }
  panel.oncancel = (e) => {
    e.preventDefault()
    if (picker) dismiss()
    else close()
  }
  panel.onclick = (e) => {
    const button = e.target.closest('button')
    switch (button?.dataset.stage) {
      case 'jump':
        browse()
        break
      case 'back':
        dismiss()
        break
      case 'pick':
        pick(Number(button.dataset.songIndex))
        break
      case 'learn':
        learning = !learning
        paint()
        break
      case 'clear':
        assign(null)
        break
      case 'exit':
        close()
        break
      case 'next':
        go(setPlayer.index + 1)
        break
      case 'prev':
        go(setPlayer.index - 1)
        break
    }
  }
  panel.onkeydown = (e) => {
    e.stopPropagation()
    if (e.altKey || e.ctrlKey || e.metaKey) return
    if (e.repeat && ['Enter', 'Escape'].includes(e.key)) return e.preventDefault()
    if (e.key === 'Escape') {
      e.preventDefault()
      if (picker) dismiss()
      else if (learning) {
        learning = false
        paint()
      } else close()
      return
    }
    if (picker) {
      // Space and horizontal arrows may be sent by a keyboard-style pedal.
      if ([' ', 'PageUp', 'PageDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) e.preventDefault()
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        e.preventDefault()
        const rows = [...panel.querySelectorAll('[data-stage="pick"]')]
        const i = rows.indexOf(document.activeElement)
        if (e.key === 'Home') rows[0]?.focus()
        else if (e.key === 'End') rows.at(-1)?.focus()
        else rows[i + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
      }
      return
    }
    if (e.key.toLowerCase() === 'j' && !e.repeat) return browse()
    const next = [' ', 'PageDown', 'ArrowRight'].includes(e.key)
    if (next || ['PageUp', 'ArrowLeft'].includes(e.key)) {
      e.preventDefault()
      if (!e.repeat) go(setPlayer.index + (next ? 1 : -1))
    }
  }
  function open() {
    if (window.groove?.active || window.usbStudio?.state.running)
      return toast(t('Stop recording or playback first.', 'Zuerst Aufnahme oder Wiedergabe stoppen.'))
    learning = down = false
    last = -Infinity
    painting = warning = ''
    panel.showModal()
    sendHost('stageFullscreen', { value: true })
    sendHost('vstStageKey', { binding })
    paint()
  }
  return {
    open,
    close,
    paint,
    midi,
    get active() {
      return panel.open
    },
  }
})()
