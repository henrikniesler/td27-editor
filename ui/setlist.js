'use strict'
// A set-list position is a step, not a kit number. In particular A / B / A / C
// has two different successors for A. Browsing a list never starts a plug-in.
window.setPlayer = (() => {
  let enabled = pref('preloadSetVst', false) === true
  let cursor,
    candidate,
    working = false,
    occupied = false,
    scheduled = false
  const steps = () => stepsOf(db[sets[S.set]])
  const valid = () => cursor && cursor.list === S.set && cursor.source === db && cursor.slot === S.kit
  const position = (slot, explicit) => {
    const list = steps()
    if (explicit >= 0) return list[explicit] === slot ? explicit : -1
    if ((!enabled && !window.stage?.active) || !valid()) return -1
    const next = list.indexOf(slot, cursor.index + 1)
    return next < 0 ? list.indexOf(slot) : next
  }
  function select(index, slot) {
    cursor = index < 0 ? null : { source: db, list: S.set, index, slot, reveal: true }
    sync()
  }
  function nextSlot() {
    if (!valid()) return
    // Repeated steps using the same kit keep playing the current instance.
    return steps()
      .slice(cursor.index + 1)
      .find((slot) => slot !== S.kit)
  }
  function canPrepare() {
    return (
      enabled &&
      kitInstruments.enabled &&
      vi.state === 'ready' &&
      vi.canPreload &&
      !vi.tail &&
      !window.usbStudio?.state.online &&
      !window.usbStudio?.state.running
    )
  }
  const expected = (slot) =>
    canPrepare() && candidate?.slot === slot && ['loading', 'ready'].includes(candidate.state)
  function take(entry, folder) {
    const use =
      valid() &&
      expected(S.kit) &&
      candidate.state === 'ready' &&
      candidate.folder === folder &&
      candidate.revision === entry.revision &&
      candidate.name === entry.name
    // Both ordinary state loads and successful switches consume the standby.
    candidate = null
    return !!use
  }
  function sync() {
    if (scheduled) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      if (!valid()) cursor = null
      else if (steps()[cursor.index] !== S.kit) {
        const matches = steps().flatMap((slot, index) => (slot === S.kit ? [index] : []))
        // After an ambiguous edit, wait for a fresh selection.
        if (matches.length === 1) cursor.index = matches[0]
        else cursor = null
      }
      pump()
      paint()
    })
  }
  // Serialize speculative work with the foreground selector. An early Next
  // waits for the current load, then consumes it without loading the file twice.
  async function pump() {
    // The old instance owns the second slot until its audio has decayed.
    // Even the end-of-list cleanup must leave that instance playing.
    if (working || kitInstruments.selecting || link.busy || vi.tail) return
    const slot = canPrepare() ? nextSlot() : undefined
    if (slot === undefined) {
      candidate = null
      if (!occupied) return
    } else if (candidate?.slot === slot) return
    working = true
    try {
      if (slot === undefined) return
      const job = (candidate = { slot, name: padNum(slot + 1), state: 'loading' })
      try {
        const view = await studioFiles.slots(job.name)
        if (candidate !== job || !canPrepare() || (nextSlot() !== slot && S.kit !== slot)) {
          if (candidate === job) candidate = null
          return
        }
        const entry = view.entries.find((e) => e.kind === 'slot' && e.name === job.name && e.instrument)
        if (!entry || view.folderError || view.folder !== kitInstruments.folder) {
          job.state = view.folderError || view.folder !== kitInstruments.folder ? 'failed' : 'unlinked'
          return
        }
        job.revision = entry.revision
        job.folder = view.folder
        occupied = true
        job.state = await studioFiles.prepareSlot(entry)
        if (job.state === 'ringing') {
          // A host still playing the old kit has the final say. Wait for its
          // next meter report instead of immediately retrying a refused load.
          candidate = null
          vi.tail ||= 'pending'
        }
      } catch {
        job.state = 'failed'
      }
    } finally {
      if (occupied && !vi.tail && (!candidate || candidate.state !== 'ready' || !canPrepare())) {
        occupied = false
        if (vi.state === 'ready' && vi.canPreload) {
          try {
            await studioFiles.discardStandby()
          } catch {
            toast(
              t(
                'Could not release standby. Stop VSTi to free memory.',
                'Standby belegt noch Speicher. VSTi zum Freigeben stoppen.',
              ),
            )
          }
        }
      }
      working = false
      paintInstrument()
      kitInstruments.resume()
      sync()
    }
  }
  function invalidate() {
    candidate = null
    sync()
  }
  function togglePreload() {
    enabled = !enabled
    if (!savePref('preloadSetVst', enabled))
      toast(t('Setting applies to this session only.', 'Einstellung gilt nur für diese Sitzung.'))
    invalidate()
  }
  async function play(index) {
    const slot = steps()[index]
    if (slot !== undefined && !link.busy) await loadKit(slot, true, index)
  }
  const advance = () => play(valid() ? cursor.index + 1 : 0)

  function message() {
    if (vi.tail) {
      const after = enabled && kitInstruments.enabled ? nextSlot() : undefined
      return (
        t('Previous kit ringing out', 'Vorheriges Kit klingt aus') +
        (after === undefined ? '' : t(' · then kit ', ' · danach Kit ') + padNum(after + 1))
      )
    }
    if (!enabled)
      return t('Uses a second VSTi instance and more RAM.', 'Zweite VSTi-Instanz benötigt zusätzlichen RAM.')
    if (!kitInstruments.enabled)
      return t(
        'Enable “Load preset on kit change” in VSTi.',
        'Unter VSTi „Preset beim Kitwechsel laden“ aktivieren.',
      )
    if (!valid())
      return t('Press Start or select a step with ▶.', 'Start drücken oder Schritt mit ▶ auswählen.')
    if (kitInstruments.selecting || vi.state === 'loading')
      return t('Selecting kit ', 'Wechsle zu Kit ') + padNum(S.kit + 1) + '…'
    const slot = nextSlot()
    if (slot === undefined)
      return cursor.index + 1 === steps().length
        ? t('End of set list', 'Ende der Setliste')
        : t('Same kit for remaining steps', 'Restliche Schritte mit demselben Kit')
    const name = 'Kit ' + padNum(slot + 1) + ' · '
    if (vi.state !== 'ready')
      return t('Load a linked kit or start VSTi.', 'Verknüpftes Kit laden oder VSTi starten.')
    if (!vi.canPreload)
      return t('Use NAudio or Universal Host 0.3.0+.', 'NAudio oder Universal Host ab 0.3.0 verwenden.')
    if (!canPrepare()) return t('USB audio active', 'USB-Audio aktiv')
    const status = candidate?.slot === slot ? candidate.state : 'loading'
    if (status === 'ready')
      return (
        name +
        (vi.canRingOut ? t('Preset ready', 'Preset bereit') : t('Ready · no tails', 'Bereit · ohne Ausklang'))
      )
    if (status === 'loading') return name + t('Preloading…', 'Wird vorgeladen…')
    if (status === 'unlinked') return name + t('No VSTi link', 'Keine VSTi-Verknüpfung')
    if (status === 'different') return name + t('Different plug-in', 'Anderes Plug-in')
    if (status === 'untrusted') return name + t('Load once to approve', 'Zum Bestätigen einmal laden')
    return name + t('Preload failed · normal switch', 'Vorladen fehlgeschlagen · normaler Wechsel')
  }
  function view() {
    const ready =
      enabled &&
      valid() &&
      !kitInstruments.selecting &&
      canPrepare() &&
      candidate?.state === 'ready' &&
      candidate.slot === nextSlot()
    const retry = enabled && candidate && !['ready', 'loading'].includes(candidate.state)
    return (
      btn(
        'setPreload',
        ico('keys') + t('Preload VSTi', 'VSTi vorladen') + toggle(enabled),
        '',
        'setToggle',
        t('Preload the next preset using a second instance', 'Nächstes Preset in zweiter Instanz vorladen'),
        false,
        'role="switch" aria-checked="' + enabled + '"',
      ) +
      '<span role="status" class="setInfo' +
      (vi.tail ? ' ringing' : ready ? ' prepared' : '') +
      '">' +
      (vi.tail ? ico('wave', 16) : ready ? ico('check', 16) : '') +
      esc(message()) +
      '</span>' +
      (retry ? ib('setRetry', 'reload', t('Retry preload', 'Erneut vorladen')) : '') +
      (enabled
        ? btn(
            'setAdvance',
            (valid() ? t('Next', 'Weiter') : 'Start') + ico('right', 15),
            '',
            'primary',
            t('Select step · Space', 'Schritt wählen · Leertaste'),
            (valid() ? cursor.index + 1 : 0) >= steps().length,
          )
        : '')
    )
  }
  function paint() {
    window.stage?.paint()
    const panel = $('#setPlayer')
    if (!panel) return
    const html = view()
    if (panel.lastView !== html) {
      panel.innerHTML = html
      panel.lastView = html
    }
    for (const row of $$('[data-step]')) {
      const index = +row.dataset.step
      const current = !!valid() && cursor.index === index
      row.classList.toggle('playingStep', current)
      row.classList.toggle('nextStep', !!valid() && enabled && cursor.index + 1 === index)
      if (current && cursor.reveal) {
        row.scrollIntoView({ block: 'nearest' })
        cursor.reveal = false
      }
    }
  }
  return {
    get index() {
      return valid() ? cursor.index : -1
    },
    message,
    sync,
    position,
    select,
    play,
    advance,
    expected,
    take,
    invalidate,
    toggle: togglePreload,
    retry: invalidate,
    hostChanged() {
      if (vi.state !== 'ready') {
        candidate = null
        occupied = false
      }
      sync()
    },
    get enabled() {
      return enabled
    },
    get working() {
      return working
    },
    get started() {
      return !!valid()
    },
  }
})()
