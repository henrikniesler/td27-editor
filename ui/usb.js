'use strict'
const openUsbAudio = (() => {
  const panel = $('#usbPanel'),
    { state, rpc, index, stop, record } = usbStudio
  const routes = pref('usbRoute', {})
  let tab = 'monitor',
    zone = 0,
    selectedKey = '',
    inputs = [],
    outputs = [],
    busy = false
  let message = '',
    danger = false,
    scope = 'auto',
    sessionInfo = ''
  let scanning, folderChoice
  const scan = () =>
    (scanning ??= index().finally(() => {
      scanning = null
    }))
  const recordedKits = () => state.catalog.filter((item) => item.masks.some(Boolean))
  const selectedKit = () => recordedKits().find((item) => item.key === selectedKey) || recordedKits()[0]
  const slots = (kit, z) => kitVelocities.filter((_, bit) => kit.masks[z] & (1 << bit)).length
  const label = (item) =>
    padNum(item.slot + 1) +
    ' · ' +
    item.title +
    ' · ' +
    new Date(item.updated).toLocaleString(S.lang === 'de' ? 'de-DE' : 'en-GB')
  const time = (seconds) =>
    seconds < 90
      ? Math.ceil(seconds) + ' s'
      : (seconds >= 3600 ? Math.floor(seconds / 3600) + ' h ' : '') + (Math.floor(seconds / 60) % 60) + ' min'
  const size = (seconds) =>
    seconds < 520 ? Math.ceil(seconds * 0.192) + ' MB' : ((seconds * 192000) / 1e9).toFixed(2) + ' GB'
  const ready = () => S.live && link.verified && S.kit === liveKit && !viActive() && !link.busy
  const lock = () => state.running || busy
  const folderBlock = () =>
    state.folderError
      ? t(
          'Recording folder unavailable. Choose a folder in Offline library.',
          'Aufnahmeordner nicht verfügbar. Ordner in der Offline-Bibliothek wählen.',
        )
      : ''
  const enabled = (condition) => (condition ? '' : 'disabled')
  const button = (key, name, cls = '', allow = true) =>
    `<button type="button" class="${cls}" data-usb="${key}" ${enabled(allow)}>${name}</button>`
  function notify(msg = '', error = false) {
    message = msg
    danger = error
    const box = $('#usbMessage')
    if (box) {
      box.textContent = message
      box.classList.toggle('bad', danger)
    }
  }
  state.notice = (msg, error) => {
    if (error && !lock()) paint()
    notify(msg, error)
  }
  state.meter = (peak) => {
    if (!panel.open || !$('#usbPeak')) return
    const db = Math.max(-60, 20 * Math.log10(peak))
    $('#usbPeak').style.width = (100 * (db + 60)) / 60 + '%'
    $('#usbPeak').classList.toggle('clip', peak >= 0.99)
    $('#usbDb').textContent = (db > -60 ? db.toFixed(1) : '−∞') + ' dBFS'
  }
  const meter = () =>
    `<div class="usbLevel"><span>USB IN</span><div><i id="usbPeak"></i></div><b id="usbDb">−∞ dBFS</b></div>`
  function pairs(name, val, allow, n) {
    return `<label>${t('Channels', 'Kanäle')}<select id="${name}" ${enabled(allow)}>
      ${count(n, (i) => opt(i, 2 * i + 1 + ' / ' + (2 * i + 2), val === i)).join('')}</select></label>`
  }
  function devices(type) {
    const input = type === 'input'
    const list = input ? inputs : outputs
    const asio = routes.output?.startsWith('asio:')
    return `<div class="usbDevices"><label>${
      input
        ? t('From TD-27  ·  Windows input', 'Vom TD-27  ·  Windows-Eingang')
        : t('To headphones  ·  audio interface', 'Zum Kopfhörer  ·  Audio-Interface')
    }
      <select id="${type}" ${enabled(!state.online && !lock())}>${opt('', t('Select device…', 'Gerät wählen…'), !routes[type])}
      ${list.map((item) => opt(item.key, item.label, routes[type] === item.key)).join('')}</select></label>
      ${pairs(type + 'Pair', routes[type + 'Pair'] || 0, (input || asio) && !state.online && !lock(), input ? 14 : asio ? 32 : 1)}
      </div>`
  }
  const gainControl =
    () => `<div class="usbGain"><label for="usbGain">${t('Listen level', 'Abhörpegel')}</label>
        <input type="range" min="0" max="100" id="usbGain" value="${routes.volume}"><b id="usbValue">${routes.volume}%</b></div>`
  function monitorPage() {
    return `<div class="usbCols"><section>
      ${devices('input')}${devices('output')}
      ${gainControl()}
      ${meter()}
      <div class="usbActions">
        ${button(
          'toggle',
          state.online
            ? t('Stop monitoring', 'Abhören stoppen')
            : ico('wave') + t('Start monitoring', 'Abhören starten'),
          state.online ? 'warn' : 'primary',
          !busy && (state.online || (!!routes.input && !!routes.output && !viActive())),
        )}
        ${button('hit', t('Play pad', 'Pad spielen') + ' · ' + esc(nameZ(S.z)), '', ready() && state.online)}
      </div>
    </section>
    <aside><h3>${t('Live return', 'Live-Rückweg')}</h3>
      <p>${t(
        'Set SYSTEM → USB AUDIO to VENDOR on the module. Restart it after a change. Use the Roland driver and the MASTER pair (1/2).',
        'Am Modul unter SYSTEM → USB AUDIO den Modus VENDOR wählen. Nach Änderung neu starten. Roland-Treiber und MASTER-Paar (1/2) verwenden.',
      )}</p>
      <p>${t(
        'Choose a different output, e.g. Focusrite USB ASIO. Start quietly. Close this window and click a pad in the active MIDI kit.',
        'Separaten Ausgang wählen, z. B. Focusrite USB ASIO. Leise starten. Fenster schließen und im aktiven MIDI-Kit ein Pad anklicken.',
      )}</p>
      <p>${t(
        'The module produces the sound. Its own outputs stay routed as before. Keep the return out of the input mix.',
        'Das Modul erzeugt den Ton. Die eigenen Ausgänge bleiben unverändert. Rückweg aus dem Eingangsmix heraushalten.',
      )}</p>
    </aside></div>
    <div class="usbLine">${
      state.online
        ? esc(sessionInfo)
        : viActive()
          ? t('Unload VSTi to use USB Audio.', 'Für USB Audio zuerst VSTi entladen.')
          : ready()
            ? t('MIDI connected · ready to audition', 'MIDI verbunden · bereit zum Vorhören')
            : t(
                'For screen hits, connect MIDI and select the active kit.',
                'Für Bildschirm-Pads MIDI verbinden und das aktive Kit wählen.',
              )
    }</div>`
  }
  function progress() {
    const take = state.current
    const title =
      state.phase === 'restore'
        ? t('Finishing…', 'Abschließen…')
        : state.stopping
          ? t('Finishing current take…', 'Letzte Aufnahme abschließen…')
          : take
            ? zoneLabel(take.zone) + '  ·  v' + take.velocity
            : t('Checking kit…', 'Kit wird geprüft…')
    return `<div class="usbStats"><b>${esc(title)}</b><span>${state.done} / ${state.total}</span></div>
      <progress value="${state.done}" max="${state.total}"></progress>
      <div class="usbStats"><span>≈ ${time(state.remaining)} ${t('left', 'übrig')}</span><span>${t('Silent', 'Stumm')} · ${state.missing.length}</span></div>
      ${button('pause', t('Stop after take', 'Nach Aufnahme stoppen'), 'warn', !state.stopping && state.phase !== 'restore')}`
  }
  const planFor = () => usbStudio.planCapture(scope, zone)
  let displayedSnapshot
  function changeSummary(plan) {
    const why = {
      masterEq: 'Master EQ',
      masterComp: t('Master compressor', 'Master-Kompressor'),
      room: t('Room', 'Raum'),
      overhead: 'Overhead',
      volume: t('Kit volume', 'Kit-Lautstärke'),
      tempo: t('Kit tempo', 'Kit-Tempo'),
      hat: 'Hi-Hat',
      stick: 'Cross-stick',
      brush: t('Brush mode', 'Besenmodus'),
      midi: t('MIDI mapping', 'MIDI-Zuordnung'),
      pending: t('Earlier change still pending', 'Frühere Änderung noch offen'),
      pad: t('Shared pad settings', 'Gemeinsame Pad-Einstellungen'),
      mix: t('Mix / layers', 'Mix / Layer'),
      main: 'Main',
      sub: 'Sub',
      mfx: 'MFX',
    }
    const scheduled = new Map()
    for (const { zone } of plan.takes) scheduled.set(zone, (scheduled.get(zone) || 0) + 1)
    const previous = plan.baseline
    const heading = previous ? t('Changes since', 'Änderungen seit') : t('Recording queue', 'Aufnahmeplan')
    const rows = [...scheduled].map(([z, n]) => {
      const reason = ['redo', 'replace'].includes(scope)
        ? t('Manual', 'Manuell')
        : why[plan.reasons?.[z]] || t('Missing', 'Fehlend')
      return `<li><div><b>${esc(zoneLabel(z))}</b><small>${esc(reason)}</small></div><strong>× ${n}</strong></li>`
    })
    const borrowed = plan.sources.filter((row) => row.slot !== S.kit)
    const donors = new Map(state.catalog.map((item) => [item.key, item]))
    let shared = 0
    const origins = borrowed.map(({ key, slot, zone, mask }) => {
      const n = kitVelocities.filter((_, bit) => mask & (1 << bit)).length
      shared += n
      const donor = donors.get(key)
      return `<li><div><b>${esc(zoneLabel(zone))}</b><small title="${esc(label(donor))}">← ${padNum(slot + 1)} · ${esc(donor.title)}</small></div><strong>× ${n}</strong></li>`
    })
    return `<h3>${heading}</h3>
      ${previous ? `<div class="usbPrior">${esc(label(previous))}</div>` : ''}
      ${
        rows.length
          ? `<ul class="usbQueue">${rows.join('')}</ul>`
          : `<p>${t('No new hits needed for this selection.', 'Für diese Auswahl sind keine neuen Anschläge nötig.')}</p>`
      }
      ${plan.reused ? `<div class="usbKept">${ico('check', 15)} ${plan.reused} ${t('takes to reuse', 'Aufnahmen übernehmen')}</div>` : ''}
      ${
        shared
          ? `<details class="usbShared" ${!rows.length || origins.length === 1 ? 'open' : ''}>
        <summary>${t('From other kits', 'Aus anderen Kits')} · ${shared}</summary>
        <ul class="usbQueue">${origins.join('')}</ul></details>`
          : ''
      }
      <p>${
        plan.reuseOnly
          ? t(
              'No audio input needed. The module kit will be verified over MIDI.',
              'Kein Audioeingang nötig. Der Editor prüft das Modul-Kit per MIDI.',
            )
          : t(
              'Use MASTER 1/2. Keep the module idle and turn off click and music. Read-only MIDI is enough.',
              'MASTER 1/2 wählen. Kit nicht spielen, Click und Musik ausschalten. Der MIDI-Lesemodus genügt.',
            )
      }</p>`
  }
  state.refreshCapture = () => {
    if (panel.open && tab === 'capture' && !lock() && displayedSnapshot !== kitSnapshot()) paint()
    if (
      panel.open &&
      tab === 'batch' &&
      !lock() &&
      (batchContext !== currentBatchContext() || (estimate && !validEstimate()))
    ) {
      estimate = null
      paint()
    }
  }
  function capturePage() {
    if (state.running)
      return `<section>${meter()}${state.online ? gainControl() : ''}<div id="usbProgress">${progress()}</div></section>`
    const block =
      folderBlock() || captureMidiReady() || (viActive() ? t('Unload VSTi.', 'VSTi entladen.') : '')
    const plan = planFor(),
      unavailable = plan.zones.filter((z) => z.reason)
    const single = ['one', 'redo'].includes(scope)
    displayedSnapshot = plan.snapshot
    const auto = scope === 'auto' && plan.baseline
    const name = padNum(S.kit + 1) + ' · ' + titleOf(S.kit)
    return `<div class="usbCols"><section>
      ${devices('input')}
      <label>${t('Current kit', 'Aktuelles Kit')} · ${esc(name)}<select id="usbScope">
        ${opt(
          'auto',
          plan.baseline
            ? t('Automatic · changes only', 'Automatisch · nur Änderungen')
            : t('Automatic · record or resume', 'Automatisch · aufnehmen oder fortsetzen'),
          scope === 'auto',
        )}
        ${opt('all', t('Whole kit · fill missing takes', 'Ganzes Kit · Fehlendes ergänzen'), scope === 'all')}
        ${opt('one', t('One zone · fill missing takes', 'Eine Zone · Fehlendes ergänzen'), scope === 'one')}
        ${opt('redo', t('One zone · record again', 'Eine Zone · neu aufnehmen'), scope === 'redo')}
        ${opt('replace', t('Whole kit · record again', 'Ganzes Kit · neu aufnehmen'), scope === 'replace')}</select></label>
      ${
        single
          ? `<select id="usbZone" aria-label="Zone">${plan.zones
              .map((z) =>
                opt(z.zone, zoneLabel(z.zone) + ' · ' + (z.reason || 'MIDI ' + z.note), zone === z.zone),
              )
              .join('')}</select>`
          : ''
      }
      <div class="usbStats"><b>${plan.takes.length} ${t('new takes', 'neue Aufnahmen')}</b><span>≈ ${time(plan.seconds)}</span></div>
      <div class="usbStats"><span>${t('At 48 kHz', 'Bei 48 kHz')} ≈ ${size(plan.seconds)}</span>
      <span>${(state.free / 1e9).toFixed(1)} GB ${t('free', 'frei')}</span></div>
      ${button(
        'start',
        ico('wave') +
          (plan.reuseOnly
            ? t('Reuse recordings', 'Aufnahmen übernehmen')
            : single
              ? t('Record zone', 'Zone aufnehmen')
              : auto
                ? t('Record changes', 'Änderungen aufnehmen')
                : t('Record this kit', 'Dieses Kit aufnehmen')),
        'primary',
        !lock() && !block && state.indexReady && (plan.reuseOnly || (!!routes.input && !!plan.takes.length)),
      )}
    </section><aside>${changeSummary(plan)}</aside></div><div class="usbLine">${esc(
      block ||
        plan.zones.length -
          unavailable.length +
          ' / 24 ' +
          t(
            'playable zones · 16 / 32 / 48 / 64 / 80 / 96 / 112 / 127',
            'spielbare Zonen · 16 / 32 / 48 / 64 / 80 / 96 / 112 / 127',
          ),
    )}</div>
    ${
      !block && unavailable.length
        ? `<details class="usbLine"><summary>${t('Skipped zones', 'Übersprungene Zonen')}</summary>
      ${unavailable.map((z) => esc(zoneLabel(z.zone) + ' · ' + z.reason)).join('<br>')}</details>`
        : ''
    }`
  }
  const chosen = new Set()
  let batchQuery = '',
    batchContext,
    estimate,
    scanPoint
  const currentBatchContext = () => [S.live, S.kit, liveKit, batchMidiReady(), viActive()].join('/')
  const batchTitle = (slot) =>
    S.live && kits[slot] ? estimate?.rows.find((r) => r.slot === slot)?.title || textAt(db[kits[slot].c]) : ''
  const batchSlots = () => [...chosen].sort((a, b) => a - b)
  const visibleSlots = () => {
    const query = batchQuery.trim().toLowerCase()
    return kits
      .map((_, i) => i)
      .filter((i) => !query || (padNum(i + 1) + ' ' + batchTitle(i)).toLowerCase().includes(query))
  }
  // Keep the entire selection visible in the confirmation, including kits
  // currently hidden by the search field.
  function slotRanges(sorted) {
    const ranges = []
    for (let i = 0; i < sorted.length; i++) {
      const start = sorted[i]
      while (sorted[i + 1] === sorted[i] + 1) i++
      ranges.push(padNum(start + 1) + (sorted[i] === start ? '' : '–' + padNum(sorted[i] + 1)))
    }
    return ranges.join(', ')
  }
  const estimateBlock = () =>
    folderBlock() ||
    batchMidiReady() ||
    (viActive() ? t('Unload VSTi.', 'VSTi entladen.') : '') ||
    (!state.indexReady ? t('Refresh the library.', 'Bibliothek aktualisieren.') : '')
  const validEstimate = () => estimate && usbStudio.estimateValid(estimate, routes, batchSlots())
  const batchBlock = () =>
    estimateBlock() ||
    (estimate?.takes && !routes.input ? t('Select the TD-27 audio input.', 'TD-27-Audioeingang wählen.') : '')
  const canRunBatch = () =>
    validEstimate() && !batchBlock() && !estimate.insufficient && (estimate.takes > 0 || estimate.reused > 0)
  function selectionChanged() {
    if (estimate) {
      estimate = null
      const list = $('#usbBatchList'),
        scroll = list.scrollTop,
        focus = document.activeElement?.dataset.slot
      paint()
      $('#usbBatchList').scrollTop = scroll
      if (focus) panel.querySelector(`[data-slot="${focus}"]`)?.focus({ preventScroll: true })
    } else updateBatchSelection()
  }
  function updateBatchSelection() {
    const list = $('#usbBatchList')
    if (!list) return
    const visible = visibleSlots()
    $('#usbBatchCount').textContent = chosen.size + ' / ' + kits.length + t(' selected', ' ausgewählt')
    $('#usbBatchSelection').textContent = chosen.size
      ? slotRanges(batchSlots())
      : t('Select kits on the left.', 'Links Kits auswählen.')
    panel.querySelector('[data-usb=batchAll]').disabled = lock() || visible.every((i) => chosen.has(i))
    panel.querySelector('[data-usb=batchClear]').disabled = lock() || !chosen.size
    panel.querySelector('[data-usb=batchEstimate]').disabled = lock() || !chosen.size || !!estimateBlock()
    panel.querySelector('[data-usb=batchStart]').disabled = lock() || !canRunBatch()
    for (const el of list.querySelectorAll('input')) el.checked = chosen.has(+el.dataset.slot)
  }
  function showBatchList() {
    const visible = visibleSlots()
    const list = $('#usbBatchList')
    list.innerHTML =
      visible
        .map(
          (i) => `<label>
      <input type="checkbox" data-slot="${i}" ${enabled(!lock())}>
      <b>${padNum(i + 1)}</b><span>${esc(batchTitle(i) || '—')}</span>
    </label>`,
        )
        .join('') || `<small>${t('No matching kits', 'Keine passenden Kits')}</small>`
    list.scrollTop = 0
    panel.querySelector('[data-usb=batchAll]').textContent = batchQuery.trim()
      ? t('Select shown', 'Treffer wählen')
      : t('Select all', 'Alle wählen')
    updateBatchSelection()
  }
  const batchCounts = (b) =>
    [
      b.saved + t(' new', ' neu'),
      b.reused + t(' reused', ' übernommen'),
      b.missing + t(' missing', ' fehlend'),
    ].join(' · ')
  const countdownText = (seconds) => '≈ ' + duration(Math.max(1, seconds))
  function tickBatchTime() {
    // Update just the clock text. Repainting progress here would replace the
    // stop button under the pointer and interrupt keyboard focus.
    const b = state.batch
    if (!state.running || state.estimating || !b || b.remaining == null) return
    const total = $('#usbBatchRemaining')
    const kit = $('#usbKitRemaining')
    if (total) total.textContent = countdownText(b.remaining)
    if (kit) kit.textContent = countdownText(b.kitRemaining)
  }
  function batchProgress() {
    const b = state.batch
    const recording = b.phase === 'recording'
    const heading = {
      checking: t('Checking library…', 'Bibliothek prüfen…'),
      selecting: t('Switching and reading kit…', 'Kit wechseln und lesen…'),
      planning: t('Comparing sounds…', 'Klänge vergleichen…'),
      recording: t('Recording…', 'Aufnahme läuft…'),
      returning: t('Returning to the original kit…', 'Zum Ausgangskit zurückkehren…'),
    }
    const canStop = !state.stopping && ['checking', 'selecting', 'planning', 'recording'].includes(b.phase)
    const name = batchTitle(b.slot)
    const title =
      b.phase === 'returning'
        ? heading.returning
        : 'Kit ' +
          (b.index + 1) +
          ' / ' +
          b.slots.length +
          '  ·  ' +
          padNum(b.slot + 1) +
          (name ? '  ·  ' + name : '')
    const take = recording && state.phase === 'capture' && state.current
    const detail =
      state.stopping && b.phase !== 'returning'
        ? t('Stopping…', 'Wird gestoppt…')
        : take
          ? zoneLabel(take.zone) + ' · v' + take.velocity
          : heading[b.phase] || t('Finishing…', 'Abschließen…')
    const showTime = b.remaining != null && !state.stopping
    const times = showTime
      ? `<div class="usbBatchTime">
      <span>${t('Time left for all kits', 'Restzeit für alle Kits')}</span>
      <strong id="usbBatchRemaining" role="timer">${countdownText(b.remaining)}</strong>
    </div>`
      : ''
    return `${times}<div class="usbStats" role="status"><b>${esc(title)}</b>
      <span>${b.completed} ${t('processed', 'bearbeitet')}</span></div>
      <progress aria-label="Kits" value="${b.completed}" max="${b.slots.length}"></progress>
      <div class="usbStats"><b>${esc(detail)}</b>
      ${recording && state.total ? `<span>${state.done} / ${state.total}${showTime ? ` · <span id="usbKitRemaining" role="timer">${countdownText(b.kitRemaining)}</span> ${t('in this kit', 'in diesem Kit')}` : ''}</span>` : ''}</div>
      ${recording && state.total ? `<progress aria-label="${t('Takes', 'Aufnahmen')}" value="${state.done}" max="${state.total}"></progress>` : ''}
      <div class="usbStats"><span>${t('Total', 'Gesamt')} · ${batchCounts(b)}</span>
        ${button('pause', take ? t('Stop after take', 'Nach Aufnahme stoppen') : t('Stop batch', 'Durchlauf stoppen'), 'warn', canStop)}</div>`
  }
  function batchResults() {
    const b = state.batch
    if (!b) return ''
    const phase = {
      finished: t('Finished', 'Fertig'),
      stopped: t('Stopped', 'Gestoppt'),
      error: t('Interrupted', 'Abgebrochen'),
    }[b.phase]
    if (!phase) return ''
    const labels = {
      complete: t('Complete', 'Fertig'),
      skipped: t('Already complete', 'Bereits vollständig'),
      partial: t('Incomplete', 'Unvollständig'),
      stopped: t('Stopped', 'Gestoppt'),
      error: t('Failed', 'Fehler'),
    }
    const rows = b.results.map(
      (r) => `<li class="${r.status}"><div><b>${padNum(r.slot + 1)} · ${esc(r.title || '—')}</b>
        <small>${batchCounts(r)}${r.unavailable ? ' · ' + r.unavailable + t(' zones unavailable', ' Zonen nicht spielbar') : ''}</small>
      </div><strong>${r.status === 'skipped' && r.unavailable === 24 ? t('No playable zones', 'Keine spielbaren Zonen') : labels[r.status]}</strong></li>`,
    )
    const skipped = b.skipped ? ' · ' + b.skipped + t(' skipped', ' übersprungen') : ''
    return `<details id="usbBatchResults" class="usbLine"><summary>${phase} · ${b.completed} / ${b.slots.length} Kits${skipped} · ${batchCounts(b)}</summary>
      <ul class="usbQueue">${rows.join('')}</ul></details>
      <small class="usbRestore ${b.restored ? '' : 'bad'}">${
        b.restored
          ? t(
              'Original kit confirmed at the end of the run.',
              'Ausgangskit am Ende des Durchlaufs bestätigt.',
            )
          : t('Return not confirmed. Check the active kit.', 'Rückkehr unbestätigt. Aktives Kit prüfen.')
      }</small>`
  }
  function duration(seconds) {
    const total = Math.ceil(seconds)
    const h = Math.floor(total / 3600),
      m = Math.floor(total / 60) % 60
    return (h ? h + ' h ' : '') + (h || m ? m + ' min ' : '') + (total % 60) + ' s'
  }
  const decimal = (n) => n.toLocaleString(S.lang === 'de' ? 'de-DE' : 'en-GB', { maximumFractionDigits: 2 })
  const storage = (bytes) => {
    if (bytes < 1000) return bytes + ' B'
    if (bytes < 1e6) return decimal(bytes / 1000) + ' kB'
    if (bytes < 1e9) return decimal(bytes / 1e6) + ' MB'
    return decimal(bytes / 1e9) + ' GB'
  }
  function estimateSummary(e) {
    const totals = [
      [t('New sounds', 'Neue Sounds'), e.sounds],
      [t('MIDI strikes', 'MIDI-Anschläge'), e.takes],
      [t('Run time', 'Gesamtdauer'), '≈ ' + duration(e.seconds)],
      [t('Extra space', 'Zusatzbedarf'), '≈ ' + storage(e.bytes)],
    ]
    const shortage = e.insufficient
      ? `<div class="usbShortage" role="alert">
      ${t('Short by ', 'Es fehlen ')}${storage(e.required - e.free)}. ${t('Allow ', 'Mit Reserve werden ')}${storage(e.required)} ${t('including reserve.', 'benötigt.')}</div>`
      : ''
    return `<div id="usbEstimateSummary" role="status">
      <dl>${totals.map(([key, value]) => `<div><dt>${key}</dt><dd>${value}</dd></div>`).join('')}</dl>
      ${shortage}
      <div class="usbEstimateActions"><span>${
        e.takes || e.reused
          ? e.reused + t(' hits to reuse', ' übernommen')
          : t('Nothing missing', 'Nichts fehlt')
      }</span>
      ${button('batchEstimate', ico('reload', 14) + t('Recalculate', 'Neu berechnen'), 'plain', false)}</div>
    </div>`
  }
  function estimateDetails(e) {
    const rate = decimal(e.rate / 1000) + ' kHz' + (e.assumedRate ? t(' assumed', ' angenommen') : '')
    const copies = !e.copyBytes
      ? ''
      : e.hardLinks
        ? t('If hard links fail, copies need up to ', 'Bei fehlenden Hardlinks brauchen Kopien bis zu ') +
          storage(e.copyBytes) +
          t(' more.', ' zusätzlich.')
        : t('Includes ', 'Enthält ') + storage(e.copyBytes) + t(' for file copies.', ' für Dateikopien.')
    return `<details id="usbEstimateKits" class="usbLine"><summary>${t('Estimate by kit', 'Schätzung je Kit')} · ${rate} · ${t('Includes kit switches and readback', 'Inklusive Kitwechsel und Auslesen')}</summary>
      <div tabindex="0"><table><thead><tr><th>Kit</th><th>${t('New sounds', 'Neue Sounds')}</th>
      <th>${t('Strikes', 'Anschläge')}</th><th>${t('Reused', 'Übernommen')}</th>
      <th>${t('Unavailable zones', 'Nicht spielbar')}</th><th>${t('Time', 'Dauer')}</th>
      <th>${t('Extra space', 'Zusatzbedarf')}</th></tr></thead>
      <tbody>${e.rows
        .map(
          (r) => `<tr><th scope="row">${padNum(r.slot + 1)} · ${esc(r.title || '—')}</th>
        <td>${r.sounds}</td><td>${r.takes}</td><td>${r.reused}</td><td>${r.unavailable}</td>
        <td>${duration(r.seconds)}</td><td>${storage(r.bytes)}</td></tr>`,
        )
        .join('')}</tbody></table></div>
      </details>${copies ? `<small class="usbRestore">${copies}</small>` : ''}`
  }
  function estimateProgressLabel() {
    const slot = scanPoint.slot
    return state.stopping
      ? t('Cancelling…', 'Abbruch läuft…')
      : t('Reading kit settings', 'Kit-Einstellungen lesen') +
          (Number.isInteger(slot) ? ' · ' + padNum(slot + 1) : '…')
  }
  function estimateProgress() {
    const { i, n } = scanPoint
    return `<div class="usbStats" role="status"><b>${estimateProgressLabel()}</b><span>${i} / ${n} Kits</span></div>
      <progress aria-label="Kits" value="${i}" max="${n}"></progress>
      <div class="usbStats"><span>${t('No kit changes or MIDI strikes.', 'Keine Kitwechsel oder MIDI-Anschläge.')}</span>
        ${button('cancelEstimate', t('Cancel', 'Abbrechen'), 'warn', !state.stopping)}</div>`
  }
  async function calculateBatch() {
    const slots = batchSlots()
    if (!slots.length || estimateBlock()) return paint()
    estimate = null
    scanPoint = { i: 0, n: slots.length }
    busy = true
    try {
      const pending = usbStudio.estimateBatch(routes, slots, (i, n, slot) => {
        scanPoint = { i, n, slot }
        const el = $('#usbEstimateProgress')
        if (el) {
          el.querySelector('b').textContent = estimateProgressLabel()
          el.querySelector('span').textContent = i + ' / ' + n + ' Kits'
          el.querySelector('progress').value = i
        }
      })
      paint()
      estimate = await pending
      if (!estimate) notify(t('Calculation cancelled.', 'Berechnung abgebrochen.'))
    } finally {
      busy = false
      scanPoint = null
      paint()
    }
  }
  function batchPage() {
    if (scanPoint) return `<section id="usbEstimateProgress">${estimateProgress()}</section>`
    if (state.running)
      return `<section>${meter()}${state.online ? gainControl() : ''}<div id="usbProgress">${batchProgress()}</div></section>`
    batchContext = currentBatchContext()
    if (!validEstimate()) estimate = null
    const search = t('Number or kit name', 'Nummer oder Kitname')
    return `<div class="usbCols usbBatch"><section>
      <div class="usbStats"><h3>${t('Module kits', 'Modul-Kits')}</h3>
        ${button('batchNames', t('Read names', 'Namen lesen'), '', !lock() && !batchMidiReady())}</div>
      <div class="usbBatchTools">
        <input id="usbBatchSearch" type="search" aria-label="${search}" placeholder="${search}" value="${esc(batchQuery)}" ${enabled(!lock())}>
        ${button('batchAll', '')}${button('batchClear', t('Clear all', 'Auswahl leeren'), 'plain')}
      </div>
      <div id="usbBatchList" role="group" aria-label="${t('Kit selection', 'Kit-Auswahl')}"></div>
    </section><aside>
      ${devices('input')}
      <div class="usbStats"><b id="usbBatchCount" role="status"></b>
        <span>${storage(estimate?.free ?? state.free)} ${t('free', 'frei')}</span></div>
      <div id="usbBatchSelection" tabindex="0"></div>
      ${
        estimate
          ? estimateSummary(estimate)
          : `<p>${t(
              'Read the selected kits to estimate time and space. Matching hits in the library and earlier kits count once. This can take several minutes.',
              'Die Berechnung liest die gewählten Kits aus und berücksichtigt passende Aufnahmen aus Bibliothek und Durchlauf. Das kann einige Minuten dauern.',
            )}</p>
      ${button('batchEstimate', t('Calculate', 'Vorab berechnen'), 'primary wide', false)}`
      }
      ${button('batchStart', ico('wave') + (estimate?.reused && !estimate.takes ? t('Reuse recordings', 'Aufnahmen übernehmen') : t('Record missing hits', 'Fehlendes aufnehmen')), estimate ? 'primary wide' : 'wide', false)}
    </aside></div>
    ${estimate ? estimateDetails(estimate) : ''}
    <div class="usbLine">${esc(
      batchBlock() ||
        t(
          'Enable Program Change RX in SYSTEM → MIDI → BASIC. Use MASTER 1/2 and turn off click and music.',
          'Unter SYSTEM → MIDI → BASIC Program Change RX einschalten. MASTER 1/2 wählen, Click und Musik ausschalten.',
        ),
    )}</div>${estimate ? '' : batchResults()}`
  }
  async function runBatch() {
    const slots = batchSlots()
    if (!canRunBatch()) return paint()
    const plan = estimate
    if (
      !confirm(
        (plan.takes
          ? t('Record missing hits for these kits?', 'Fehlende Anschläge für diese Kits aufnehmen?')
          : t('Reuse matching recordings for these kits?', 'Passende Aufnahmen für diese Kits übernehmen?')) +
          '\n' +
          slotRanges(slots) +
          '\n\n' +
          t('New sounds', 'Neue Sounds') +
          ' ' +
          plan.sounds +
          ' · ' +
          t('MIDI strikes', 'MIDI-Anschläge') +
          ' ' +
          plan.takes +
          ' · ' +
          plan.reused +
          t(' reused', ' übernommen') +
          '\n≈ ' +
          duration(plan.seconds) +
          ' · ' +
          storage(plan.bytes) +
          t(' extra space', ' Zusatzbedarf') +
          '\n\n' +
          t(
            'The editor switches kits via MIDI Program Change (RX required) and returns to the original kit when safe. Kit settings and existing recordings stay intact.',
            'Der Editor wechselt die Kits per MIDI Program Change (RX erforderlich) und kehrt nach Möglichkeit zum Ausgangskit zurück. Kit-Einstellungen und Aufnahmen bleiben erhalten.',
          ) +
          '\n\n' +
          t(
            'Keep the volume low and leave the module idle.',
            'Leise abhören und das Modul währenddessen nicht bedienen oder spielen.',
          ),
      )
    )
      return
    persist()
    estimate = null
    const timer = setInterval(tickBatchTime, 1000)
    try {
      await usbStudio.recordBatch(routes, slots, update, plan)
    } finally {
      clearInterval(timer)
      paint()
    }
  }
  function folderPanel() {
    const path = state.folder || (scanning ? t('Reading folder…', 'Ordner wird gelesen…') : '—')
    return `<aside class="usbFolder">
      <div class="usbStats"><h3>${ico('folder', 17)}${t('Recording folder', 'Aufnahmeordner')}</h3>
        ${
          folderChoice
            ? ''
            : `<div class="usbFolderActions">
          ${button('chooseFolder', t('Choose folder…', 'Ordner wählen…'), '', !lock())}
          ${button('defaultFolder', t('Use default', 'Standard verwenden'), 'plain', !lock() && !state.isDefault)}
        </div>`
        }</div>
      <div class="usbPath" id="usbCurrentFolder" tabindex="0">${esc(path)}</div>
      ${state.folderError ? `<div id="usbFolderError" role="alert">${esc(state.folderError)}</div>` : ''}
      <div class="usbSync"><b>OneDrive</b> · ${t(
        'Select the same synced folder on both PCs and choose “Always keep on this device”. Record on one PC at a time. Wait for sync, then refresh the library at the top right.',
        'Auf beiden PCs denselben synchronisierten Ordner wählen und „Immer auf diesem Gerät behalten“ aktivieren. Immer nur auf einem PC aufnehmen. Synchronisierung abwarten, dann oben rechts die Bibliothek aktualisieren.',
      )}</div>
    </aside>`
  }
  function confirmFolder() {
    const canCopy = state.indexReady && !state.folderError && recordedKits().length > 0
    return `<section class="usbFolder">
      <h3>${t('New recording folder', 'Neuer Aufnahmeordner')}</h3>
      <div class="usbPath" id="usbFolderTarget" tabindex="0">${esc(folderChoice.folder)}</div>
      <p>${t(
        'The editor will load recordings from this folder and save new takes here. The original folder stays intact.',
        'Der Editor lädt die Aufnahmen aus diesem Ordner und speichert neue Aufnahmen dort. Der bisherige Ordner bleibt erhalten.',
      )}</p>
      ${
        canCopy
          ? `<label class="usbCopy"><input type="checkbox" id="usbCopyMissing" ${folderChoice.copy ? 'checked' : ''} ${enabled(!lock())}>
        ${t('Copy missing recordings from the current folder. Keep existing files.', 'Fehlende Aufnahmen aus dem bisherigen Ordner kopieren. Vorhandene Dateien bleiben erhalten.')}</label>`
          : ''
      }
      <div class="usbActions">
        ${button('useFolder', t('Use folder', 'Ordner verwenden'), 'primary', !lock())}
        ${button('cancelFolder', t('Cancel', 'Abbrechen'), '', !lock())}
      </div>
    </section>`
  }
  function libraryPage() {
    return folderPanel() + (folderChoice ? confirmFolder() : state.folderError ? '' : libraryPlayer())
  }
  async function chooseFolder(useDefault) {
    busy = true
    stop()
    paint()
    try {
      // An earlier startup scan must settle before a new catalog can be installed.
      if (scanning) await scanning.catch(() => {})
      const target = await usbStudio.pickFolder(useDefault)
      if (!target) return
      if (target.same) {
        estimate = null
        await scan()
        if (!state.folderError)
          notify(
            t(
              'Folder already selected. Library refreshed.',
              'Ordner bereits aktiv. Bibliothek aktualisiert.',
            ),
          )
      } else folderChoice = { ...target, copy: false }
    } finally {
      busy = false
      paint()
      if (folderChoice) panel.querySelector('#usbCopyMissing, [data-usb=useFolder]')?.focus()
    }
  }
  async function useFolder() {
    if (!folderChoice) return
    busy = true
    estimate = null
    selectedKey = ''
    stop()
    const { token, copy } = folderChoice
    notify(
      copy
        ? t('Copying missing recordings…', 'Fehlende Aufnahmen werden kopiert…')
        : t('Opening folder…', 'Ordner wird geöffnet…'),
    )
    paint()
    try {
      const { copied } = await usbStudio.changeFolder(token, copy)
      if (!state.folderError)
        notify(
          t('Recording folder changed', 'Aufnahmeordner geändert') +
            (copy
              ? ' · ' +
                copied +
                (copied === 1
                  ? t(' WAV file copied', ' WAV-Datei kopiert')
                  : t(' WAV files copied', ' WAV-Dateien kopiert'))
              : ''),
        )
      else notify()
    } finally {
      busy = false
      folderChoice = null
      paint()
      renderStatus()
    }
  }
  function libraryPlayer() {
    const kit = selectedKit()
    if (!kit)
      return `<section><h3>${t('No kit recordings yet', 'Noch keine Kit-Aufnahmen')}</h3>
      <p>${t(
        'Connect the TD-27 and record your active kit in Auto capture. You can listen here after disconnecting.',
        'TD-27 verbinden und das aktive Kit unter Serienaufnahme aufnehmen. Hier kannst du es nach dem Trennen anhören.',
      )}</p></section>`
    if (!kit.masks[zone]) zone = kit.masks.findIndex(Boolean)
    const zones = kit.masks.filter(Boolean).length,
      total = kit.masks.reduce((n, _, z) => n + slots(kit, z), 0)
    return `<section>
      <div class="usbStats"><b>${zones} ${zones === 1 ? t('zone', 'Zone') : t('zones', 'Zonen')} · ${total} WAV</b>
        ${button('load', t('Open kit offline', 'Kit offline öffnen'), '', !S.live && !lock())}</div>
      <div class="usbFind"><select id="usbKit" aria-label="Kit" ${enabled(!lock())}>
        ${recordedKits()
          .map((k) => opt(k.key, label(k), kit.key === k.key))
          .join('')}</select>
        <select id="usbZone" aria-label="Zone" ${enabled(!lock())}>
        ${kit.masks.map((mask, z) => (mask ? opt(z, zoneLabel(z) + ' · ' + slots(kit, z) + '/8', z === zone) : '')).join('')}</select>
      </div>
      <div class="usbStats"><b>${t('Play a velocity', 'Anschlagstärke vorhören')}</b>
        ${button('hush', t('Stop', 'Stopp'), 'plain', !lock())}</div>
      <div id="usbLayers">${kitVelocities.map((v, i) => button('v' + v, v, '', !lock() && kit.masks[zone] & (1 << i))).join('')}</div>
      <p>${t(
        'Preview here through the Windows default output. Disconnect MIDI to open a kit offline. Pads use the closest take for matching settings. Only changed zones fall back to the normal preview until you update the recordings.',
        'Vorschau über den Windows-Standardausgang. Zum Offline-Öffnen MIDI trennen. Bei passenden Einstellungen spielt jedes Pad die nächste Aufnahme. Nur geänderte Zonen wechseln bis zur Aktualisierung zur normalen Vorschau.',
      )}</p>
    </section>`
  }
  function loadOffline() {
    const kit = selectedKit()
    if (!kit || S.live || link.busy) return
    const { slot, blocks } = JSON.parse(kit.snapshot)
    const map = relocate(checkProject(blocks), slot, slot)
    if (kit.snapshot !== kitSnapshot()) {
      if (
        offline[kits[slot].c] &&
        !confirm(
          t('Replace local kit ', 'Lokales Kit ersetzen ') +
            padNum(slot + 1) +
            ' · ' +
            textAt(offline[kits[slot].c]) +
            '?\n' +
            label(kit),
        )
      )
        return
      changeContext(slot, 'kit')
      compare = null
      S.source = 'module'
      commit(Object.entries(map).map(([a, b]) => [+a, 0, b]))
    }
    choosePad(phys(zone), zone)
    S.tab = 'kit'
    stop()
    panel.close()
    render()
  }
  function paint() {
    if (!panel.open) return
    const tabs = {
      monitor: t('Monitor', 'Abhören'),
      capture: t('Auto capture', 'Serienaufnahme'),
      batch: t('Batch capture', 'Mehrere Kits'),
      library: t('Offline library', 'Offline-Bibliothek'),
    }
    panel.innerHTML = `<div class="dhead"><h2 id="usbTitle">${ico('wave')} USB Audio</h2>
      <div class="seg">${Object.entries(tabs)
        .map(([k, title]) => button(k, title, tab === k ? 'active' : '', !lock() && !folderChoice))
        .join('')}</div>
      <div>${button('refresh', ico('reload'), 'square', !lock() && !folderChoice && (!state.online || tab === 'library'))}
      ${button('close', ico('close'), 'square', !lock())}</div></div>
      <div class="usbBody">${{ monitor: monitorPage, capture: capturePage, batch: batchPage, library: libraryPage }[tab]()}
        <div role="status" id="usbMessage"></div>
      </div>`
    if ($('#usbBatchList')) showBatchList()
    panel.querySelector('[data-usb=refresh]').title =
      tab === 'library'
        ? t('Refresh library', 'Bibliothek aktualisieren')
        : t('Refresh devices & library', 'Geräte und Bibliothek aktualisieren')
    panel.querySelector('[data-usb=close]').title = t('Close', 'Schließen')
    notify(message, danger)
  }
  function update() {
    if (!$('#usbProgress')) paint()
    else {
      const focused = document.activeElement?.dataset.usb === 'pause'
      $('#usbProgress').innerHTML = tab === 'batch' ? batchProgress() : progress()
      if (focused) panel.querySelector('[data-usb=pause]')?.focus({ preventScroll: true })
    }
  }
  async function devicesList() {
    const list = await rpc('list')
    inputs = list.inputs
    outputs = list.outputs
    if (!inputs.some((x) => x.key === routes.input)) {
      routes.input = inputs.find((x) => /td[- ]?27/i.test(x.label))?.key || ''
      routes.inputPair = 0
    }
    if (!outputs.some((x) => x.key === routes.output)) {
      routes.output =
        outputs.find((x) => x.key.startsWith('asio:') && /focusrite.*usb/i.test(x.label))?.key ||
        outputs.find((x) => x.key.startsWith('asio:') && /focusrite/i.test(x.label))?.key ||
        ''
      routes.outputPair = 0
    }
    paint()
  }
  function persist() {
    savePref('usbRoute', routes)
  }
  // Capture the route in use at start. Port keys and driver strings can
  // include personal names and stay out of the rehearsal report.
  let monitored
  function logMonitor(starting, rate) {
    try {
      if (starting) {
        monitored = {
          asio: routes.output?.startsWith('asio:') === true,
          inputFirstChannel: 2 * routes.inputPair + 1,
          outputFirstChannel: 2 * routes.outputPair + 1,
          rate: Number(rate),
        }
      }
      window.rehearsalLog?.event(
        starting ? 'usb.started' : 'usb.stopped',
        { ...monitored, volume: Number(routes.volume) },
        'pass',
        starting ? '3.4' : '3.5',
      )
    } catch {}
  }
  async function action(key) {
    if (key === 'cancelEstimate' && scanPoint) {
      state.stopping = true
      $('#usbEstimateProgress').innerHTML = estimateProgress()
      return
    }
    if (key === 'pause') {
      state.stopping = true
      update()
      return
    }
    if (lock()) return
    if (key === 'close') {
      stop()
      folderChoice = null
      return panel.close()
    }
    if (key === 'cancelFolder') {
      folderChoice = null
      notify()
      paint()
      panel.querySelector('[data-usb=chooseFolder]')?.focus()
      return
    }
    if (key === 'useFolder') return useFolder()
    if (folderChoice) return
    if (key === 'load') return loadOffline()
    if (key === 'hush') return stop()
    if (/^v\d+$/.test(key)) {
      stop()
      return window.playKitTake({ kit: selectedKit(), zone, velocity: +key.slice(1) })
    }
    if (key === 'hit') return audition()
    notify()
    if (key === 'chooseFolder' || key === 'defaultFolder') return chooseFolder(key === 'defaultFolder')
    if (['refresh', 'batchNames', 'start', 'toggle'].includes(key)) estimate = null
    if (['monitor', 'capture', 'batch', 'library'].includes(key)) {
      tab = key
      stop()
      paint()
      return
    }
    if (key === 'batchAll' || key === 'batchClear') {
      if (key === 'batchAll') visibleSlots().forEach((i) => chosen.add(i))
      else chosen.clear()
      return selectionChanged()
    }
    if (key === 'batchNames') {
      busy = true
      paint()
      try {
        await usbStudio.batchNames((i, n) =>
          notify(t('Reading kit names', 'Kitnamen lesen') + ' · ' + i + ' / ' + n),
        )
        notify()
      } finally {
        busy = false
        paint()
      }
      return
    }
    if (key === 'batchEstimate') return calculateBatch()
    if (key === 'batchStart') return runBatch()
    if (key === 'refresh') {
      busy = true
      stop()
      paint()
      try {
        if (tab === 'library') {
          await scan()
          if (!state.folderError) notify(t('Library refreshed.', 'Bibliothek aktualisiert.'))
        } else await Promise.all([devicesList(), scan()])
      } finally {
        busy = false
        paint()
      }
      return
    }
    if (key === 'toggle') {
      busy = true
      paint()
      try {
        if (state.online) {
          await rpc('off')
          state.online = false
          logMonitor(false)
        } else {
          const info = await rpc('on', routes)
          state.online = true
          logMonitor(true, info.rate)
          sessionInfo = info.input + ' · ' + info.rate + ' Hz  →  ' + info.output
          persist()
        }
        renderStatus()
      } catch (e) {
        if (!state.online) await rpc('off').catch(() => {})
        throw e
      } finally {
        busy = false
        paint()
      }
    }
    if (key === 'start') {
      const plan = planFor()
      if (displayedSnapshot !== plan.snapshot || folderBlock() || captureMidiReady()) {
        paint()
        return notify(
          t('Check the current kit and recording queue.', 'Aktuelles Kit und Aufnahmeplan prüfen.'),
          true,
        )
      }
      if (!plan.takes.length && !plan.reuseOnly) return
      const replacing = scope === 'replace' || scope === 'redo'
      if (
        !confirm(
          padNum(S.kit + 1) +
            ' · ' +
            titleOf(S.kit) +
            '\n' +
            (plan.reused
              ? plan.reused +
                t(' compatible takes will be reused.', ' passende Aufnahmen werden übernommen.') +
                '\n'
              : '') +
            (plan.reuseOnly
              ? t(
                  'Save this version without playing any notes?',
                  'Diesen Stand ohne neue Anschläge speichern?',
                )
              : (replacing
                  ? t('Replace existing local takes? ', 'Vorhandene lokale Aufnahmen ersetzen? ')
                  : '') +
                plan.takes.length +
                t(
                  ' MIDI strikes at the current module volume. Record now?',
                  ' MIDI-Anschläge mit aktueller Modullautstärke. Aufnahme starten?',
                ) +
                '\n' +
                t('Start at a low listening level.', 'Mit niedrigem Abhörpegel starten.')),
        )
      )
        return
      persist()
      try {
        await record(routes, plan, update)
        selectedKey = usbStudio.matchingKit()?.key || ''
        notify(
          (state.stopping ? t('Stopped. ', 'Gestoppt. ') : t('Finished. ', 'Fertig. ')) +
            state.saved +
            t(' new takes', ' neue Aufnahmen') +
            (state.inherited ? ' · ' + state.inherited + t(' reused', ' übernommen') : '') +
            (state.missing.length
              ? ' · ' +
                t('Silent takes to retry', 'Stumme Aufnahmen zum Wiederholen') +
                ' · ' +
                state.missing.length
              : ''),
          !!state.missing.length,
        )
      } finally {
        busy = true
        paint()
        try {
          await scan()
        } finally {
          busy = false
          paint()
        }
      }
    }
  }
  panel.addEventListener('cancel', (e) => {
    if (lock()) e.preventDefault()
    else if (folderChoice) {
      e.preventDefault()
      action('cancelFolder')
    } else stop()
  })
  panel.addEventListener('click', (e) => {
    const target = e.target.closest('[data-usb]')
    if (target && !target.disabled) action(target.dataset.usb).catch((e) => notify(e.message, true))
  })
  panel.addEventListener('change', ({ target: el }) => {
    if (lock()) return
    if (el.id === 'usbCopyMissing' && folderChoice) {
      folderChoice.copy = el.checked
      return
    }
    if (el.matches('#usbBatchList input[data-slot]')) {
      const i = +el.dataset.slot
      if (el.checked) chosen.add(i)
      else chosen.delete(i)
      return selectionChanged()
    }
    if (el.id === 'input' || el.id === 'inputPair') estimate = null
    if (el.id === 'usbScope') scope = el.value
    else if (el.id === 'usbZone') {
      stop()
      zone = +el.value
    } else if (el.id === 'usbKit') {
      stop()
      selectedKey = el.value
    } else if (['input', 'output'].includes(el.id)) {
      routes[el.id] = el.value
      routes[el.id + 'Pair'] = 0
    } else if (['inputPair', 'outputPair'].includes(el.id)) routes[el.id] = +el.value
    else return
    notify()
    paint()
  })
  panel.addEventListener('input', ({ target: el }) => {
    if (el.id === 'usbBatchSearch' && !lock()) {
      batchQuery = el.value
      return showBatchList()
    }
    if (el.id === 'usbGain') {
      routes.volume = +el.value
      $('#usbValue').textContent = el.value + '%'
      if (state.online) rpc('gain', { volume: routes.volume }).catch((e) => notify(e.message, true))
      persist()
    }
  })
  routes.volume = clamp(routes.volume ?? 20, 0, 100)
  routes.inputPair ??= 0
  routes.outputPair ??= 0
  if (window.chrome?.webview && !window.location.protocol.startsWith('file')) {
    scan()
      .then(() => {
        renderStatus()
        paint()
      })
      .catch((e) => {
        paint()
        notify(e.message, true)
      })
  }
  return async () => {
    tab = 'monitor'
    scope = 'auto'
    batchQuery = ''
    estimate = null
    folderChoice = null
    zone = S.z
    selectedKey = usbStudio.matchingKit()?.key || ''
    notify()
    panel.showModal()
    paint()
    try {
      await Promise.all([devicesList(), state.indexReady ? null : scan()])
      paint()
    } catch (e) {
      paint()
      notify(e.message, true)
    }
  }
})()
