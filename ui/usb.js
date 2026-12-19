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
  let scanning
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
  }
  function capturePage() {
    if (state.running)
      return `<section>${meter()}${state.online ? gainControl() : ''}<div id="usbProgress">${progress()}</div></section>`
    const block = captureMidiReady() || (viActive() ? t('Unload VSTi.', 'VSTi entladen.') : '')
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
  function libraryPage() {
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
      <div class="usbStats"><b>${zones} ${t('zones', 'Zonen')} · ${total} WAV</b>
        ${button('load', t('Open kit offline', 'Kit offline öffnen'), '', !S.live && !lock())}</div>
      <div class="usbFind"><select id="usbKit" aria-label="Kit">
        ${recordedKits()
          .map((k) => opt(k.key, label(k), kit.key === k.key))
          .join('')}</select>
        <select id="usbZone" aria-label="Zone">
        ${kit.masks.map((mask, z) => (mask ? opt(z, zoneLabel(z) + ' · ' + slots(kit, z) + '/8', z === zone) : '')).join('')}</select>
      </div>
      <div class="usbStats"><b>${t('Play a velocity', 'Anschlagstärke vorhören')}</b>
        ${button('hush', t('Stop', 'Stopp'), 'plain')}</div>
      <div id="usbLayers">${kitVelocities.map((v, i) => button('v' + v, v, '', kit.masks[zone] & (1 << i))).join('')}</div>
      <p>${t(
        'Preview here through the Windows default output. Disconnect MIDI to open a kit offline. Pads use the closest take for matching settings. Only changed zones fall back to the normal preview until you update the recordings.',
        'Vorschau über den Windows-Standardausgang. Zum Offline-Öffnen MIDI trennen. Bei passenden Einstellungen spielt jedes Pad die nächste Aufnahme. Nur geänderte Zonen wechseln bis zur Aktualisierung zur normalen Vorschau.',
      )}</p>
      <div class="usbPath">${esc(state.folder)}</div>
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
      library: t('Offline library', 'Offline-Bibliothek'),
    }
    panel.innerHTML = `<div class="dhead"><h2 id="usbTitle">${ico('wave')} USB Audio</h2>
      <div class="seg">${Object.entries(tabs)
        .map(([k, title]) => button(k, title, tab === k ? 'active' : '', !lock()))
        .join('')}</div>
      <div>${button('refresh', ico('reload'), 'square', !lock() && !state.online)}
      ${button('close', ico('close'), 'square', !lock())}</div></div>
      <div class="usbBody">${{ monitor: monitorPage, capture: capturePage, library: libraryPage }[tab]()}
        <div role="status" id="usbMessage"></div>
      </div>`
    panel.querySelector('[data-usb=refresh]').title = t(
      'Refresh devices & library',
      'Geräte und Bibliothek aktualisieren',
    )
    panel.querySelector('[data-usb=close]').title = t('Close', 'Schließen')
    notify(message, danger)
  }
  function update() {
    if (!$('#usbProgress')) paint()
    else $('#usbProgress').innerHTML = progress()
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
  async function action(key) {
    if (key === 'pause') {
      state.stopping = true
      update()
      return
    }
    if (lock()) return
    if (key === 'close') {
      stop()
      return panel.close()
    }
    if (key === 'load') return loadOffline()
    if (key === 'hush') return stop()
    if (/^v\d+$/.test(key)) {
      stop()
      return window.playKitTake({ kit: selectedKit(), zone, velocity: +key.slice(1) })
    }
    if (key === 'hit') return audition()
    notify()
    if (['monitor', 'capture', 'library'].includes(key)) {
      tab = key
      stop()
      paint()
      return
    }
    if (key === 'refresh') {
      busy = true
      paint()
      try {
        await Promise.all([devicesList(), scan()])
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
        } else {
          const info = await rpc('on', routes)
          state.online = true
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
      if (displayedSnapshot !== plan.snapshot || captureMidiReady()) {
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
            (state.done - state.missing.length) +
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
    else stop()
  })
  panel.addEventListener('click', (e) => {
    const target = e.target.closest('[data-usb]')
    if (target && !target.disabled) action(target.dataset.usb).catch((e) => notify(e.message, true))
  })
  panel.addEventListener('change', ({ target: el }) => {
    if (lock()) return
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
      .catch((e) => notify(e.message, true))
  }
  return async () => {
    tab = 'monitor'
    scope = 'auto'
    zone = S.z
    selectedKey = usbStudio.matchingKit()?.key || ''
    notify()
    panel.showModal()
    paint()
    try {
      await Promise.all([devicesList(), state.indexReady ? null : scan()])
      paint()
    } catch (e) {
      notify(e.message, true)
    }
  }
})()
