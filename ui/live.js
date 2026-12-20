'use strict'
// Only the native process sees plug-in paths and forwards hardware MIDI.
// The web view displays status and sends audition notes for screen hits.
const vi = {
  state: 'stopped',
  switching: '',
  canLoadPreset: false,
  canPreload: false,
  canRingOut: false,
  tail: 0,
  host: 'naudio',
  nativeAvailable: false,
  showLatency: false,
  runs: { naudio: null, native: null },
  name: '',
  format: '',
  error: '',
  plugins: [],
  outputs: [],
  inputs: [],
  plugin: -1,
  output: 0,
  input: -1,
  latency: pref('vstLatency', 20),
  volume: pref('vstVolume', 35),
}
function viActive() {
  return ['ready', 'loading', 'stopping'].includes(vi.state)
}
const viHosts = { naudio: 'NAudio', native: 'Universal Host (C++)' }
function viCanLoad() {
  return (
    !viActive() && vi.plugin >= 0 && vi.outputs.length > 0 && (vi.host === 'naudio' || vi.nativeAvailable)
  )
}
function viRun(host) {
  const run = vi.runs[host]
  const live = vi.host === host && vi.state === 'ready'
  const unavailable = host === 'native' && !vi.nativeAvailable && !live
  const status = unavailable
    ? t('Unavailable', 'Nicht verfügbar')
    : live
      ? 'Live'
      : run
        ? t('Last run', 'Letzter Lauf')
        : t('No run yet', 'Noch kein Lauf')
  const ms = (n) => (run?.hits && Number.isFinite(n) ? n.toFixed(2).replace('.', t('.', ',')) : '—')
  const samples = (n) => (Number.isInteger(n) && n >= 0 ? n : '—')
  const format = run?.rate && run?.frames ? run.rate + ' Hz · ' + run.frames + t(' frames', ' Frames') : '—'
  const devices = run
    ? [run.plugin, run.input || t('Screen pads', 'Bildschirm-Pads'), run.output].join(' · ')
    : ''
  const details = run
    ? `<div class="viFormat" title="${esc(devices)}">${esc(format)} · ${esc(run.plugin)}</div>
       <small>${t('Reported delay (samples)', 'Gemeldete Latenz (Samples)')} · Plug-in ${samples(run.pluginSamples)} · ${t('Out', 'Ausgang')} ${samples(run.outputSamples)}</small>`
    : unavailable
      ? '<small>' +
        t(
          'Place VST3-Host.exe next to the editor and refresh the list.',
          'VST3-Host.exe neben die Editor-EXE legen und die Liste aktualisieren.',
        ) +
        '</small>'
      : ''
  return `<div class="viRun${live ? ' live' : ''}" data-host="${host}">
    <div class="row"><strong>${viHosts[host]}</strong><small>${status}</small></div>
    <dl>
      <div><dt>${t('Hits', 'Schläge')}</dt><dd>${samples(run?.hits)}</dd></div>
      <div><dt>${t('Mean', 'Mittel')} · ms</dt><dd>${ms(run?.meanMs)}</dd></div>
      <div><dt>Max · ms</dt><dd>${ms(run?.maxMs)}</dd></div>
    </dl>
    ${details}
  </div>`
}
function viCompare() {
  const { naudio: a, native: b } = vi.runs
  const different = []
  if (a && b) {
    if (a.plugin !== b.plugin) different.push(t('plug-in', 'Plug-in'))
    if (a.input !== b.input) different.push(t('MIDI input', 'MIDI-Eingang'))
    if (a.output !== b.output) different.push(t('output', 'Ausgang'))
    if (a.rate !== b.rate) different.push(t('sample rate', 'Abtastrate'))
    if (a.frames !== b.frames) different.push(t('block size', 'Blockgröße'))
  }
  const warning = different.length
    ? '<div class="note viWarning">' +
      t('Runs differ in ', 'Unterschiede bei ') +
      different.join(', ') +
      '.</div>'
    : ''
  return viRun('naudio') + viRun('native') + warning
}
function viKitPane() {
  const slots = window.kitInstruments
  const entry = slots?.get(S.kit)
  const busy = !slots?.ready || slots.busy || ['loading', 'stopping'].includes(vi.state)
  const enabled = !!slots?.enabled
  const caption = entry
    ? entry.instrument.name
    : slots?.ready
      ? t('No preset linked', 'Kein Preset verknüpft')
      : slots?.busy
        ? t('Reading presets…', 'Presets werden gelesen…')
        : t('Presets unavailable', 'Presets nicht verfügbar')
  const saved =
    entry &&
    new Date(entry.updated).toLocaleString(S.lang === 'de' ? 'de-DE' : 'en-GB', {
      dateStyle: 'short',
      timeStyle: 'short',
    })
  const warning =
    slots?.error ||
    (slots?.skipped
      ? t(
          'Invalid or online-only links skipped',
          'Ungültige oder nur online verfügbare Zuordnungen übersprungen',
        ) +
        ' · ' +
        slots.skipped
      : '')
  const save = entry
    ? t('Update preset', 'Preset aktualisieren')
    : t('Link current preset', 'Aktuelles Preset verknüpfen')
  const hint =
    vi.state !== 'ready'
      ? t(
          'Load an instrument to link its settings to this kit number. The pad layout stays the same.',
          'Lade ein Instrument, um seine Einstellungen mit dieser Kitnummer zu verknüpfen. Der Aufbau bleibt gleich.',
        )
      : vi.canLoadPreset
        ? t(
            'The same plug-in stays open on kit changes. Samples may take time to load.',
            'Beim Kitwechsel bleibt dasselbe Plug-in geöffnet. Samples können noch Ladezeit benötigen.',
          )
        : t(
            'This host restarts on kit changes. Use Universal Host 0.2.0 or later to keep the plug-in open.',
            'Dieser Host startet beim Kitwechsel neu. Ab Universal Host 0.2.0 bleibt das Plug-in geöffnet.',
          )
  return `<div class="viKit">
    <div class="viKitCard">
      <div class="row"><strong>Kit ${padNum(S.kit + 1)}</strong><h3>${esc(titleOf(S.kit))}</h3></div>
      <div class="row viKitPreset${entry ? ' linked' : ''}" role="status">
        ${ico('keys')}<b title="${esc(caption)}">${esc(caption)}</b>
        ${saved ? '<small>' + esc(saved) + '</small>' : ''}
      </div>
      <div class="row viKitActions">
        ${btn('vstKitSave', ico('save', 15) + save, '', 'primary', '', busy || vi.state !== 'ready')}
        ${
          entry
            ? btn('vstKitLoad', t('Load', 'Laden'), '', '', '', busy) +
              ib('vstKitRemove', 'trash', t('Unlink preset', 'Verknüpfung lösen'), '', busy)
            : ''
        }
      </div>
      <div class="note">${hint}</div>
    </div>
    ${btn(
      'vstKitAuto',
      t('Load preset on kit change', 'Preset beim Kitwechsel laden') + toggle(enabled),
      '',
      'viKitAuto',
      '',
      !slots,
      'role="switch" aria-checked="' + enabled + '"',
    )}
    <div class="note">${t(
      'Loading a preset discards unsaved plug-in changes. Kits without a link keep the current sound.',
      'Beim Laden gehen ungespeicherte Änderungen im Plug-in verloren. Ohne Zuordnung bleibt der Klang erhalten.',
    )}</div>
    <div class="viKitFolder">
      <div class="row">
        ${btn('studio', ico('folder') + t('Kits & layouts', 'Kits & Aufbauten'), '', 'plain', '', !!slots?.busy)}
        ${ib('vstKitRefresh', 'reload', t('Refresh kit links', 'Kit-Zuordnungen aktualisieren'), '', !slots || slots.busy)}
      </div>
      <small tabindex="0">${esc(slots?.folder || '—')}</small>
      ${
        warning
          ? '<div class="note viWarning" role="alert">' + esc(warning) + '</div>'
          : '<div class="note">' +
            t(
              'To sync presets, use the same OneDrive folder and kit numbers on both PCs.',
              'Verwende für die Synchronisierung auf beiden PCs denselben OneDrive-Ordner und dieselben Kitnummern.',
            ) +
            '</div>'
      }
    </div>
  </div>`
}
function paintInstrument() {
  if (!dlg.open || !dlg.classList.contains('vstPanel')) return
  const playing = vi.state === 'ready',
    busy = viActive()
  const select = (id, items, value, auto, disable = busy) =>
    '<select id="' +
    id +
    '" ' +
    (disable ? 'disabled' : '') +
    '>' +
    (auto ? opt(-1, auto, value < 0) : '') +
    items.map((s, i) => opt(i, s, i === value)).join('') +
    '</select>'
  const label = (id, name) => '<label for="' + id + '">' + name + '</label>'
  const asio = vi.outputs[vi.output]?.startsWith('ASIO')
  const stateText =
    vi.state === 'loading'
      ? t('Loading instrument…', 'Instrument wird geladen…')
      : vi.state === 'stopping'
        ? t('Stopping…', 'Wird beendet…')
        : vi.state === 'error'
          ? t('Instrument unavailable', 'Instrument nicht verfügbar')
          : playing
            ? vi.name
            : t('Choose a VST3 instrument', 'VST3-Instrument auswählen')
  const info =
    vi.error ||
    (playing
      ? vi.switching
        ? t('Changing preset · Kit ', 'Presetwechsel · Kit ') + vi.switching
        : vi.format
      : t(
          'Only open plug-ins you trust. Audio plays on this PC.',
          'Öffne nur vertrauenswürdige Plug-ins. Die Audioausgabe läuft auf diesem PC.',
        ))
  $('.vstPanel .content').innerHTML =
    '<section><div id="vstState" role="status" class="' +
    (playing ? 'ready' : vi.error ? 'failed' : '') +
    '"><div>' +
    ico('keys', 24) +
    '</div><div><h3>' +
    esc(stateText) +
    '</h3><span>' +
    esc(info) +
    '</span></div></div>' +
    '<div class="row viHost">' +
    label('vstHost', 'Host') +
    '<select id="vstHost" ' +
    (busy ? 'disabled' : '') +
    '>' +
    opt('naudio', viHosts.naudio, vi.host === 'naudio') +
    (vi.nativeAvailable
      ? opt('native', viHosts.native, vi.host === 'native')
      : '<option value="native" disabled' +
        (vi.host === 'native' ? ' selected' : '') +
        '>' +
        viHosts.native +
        t(' · unavailable', ' · nicht verfügbar') +
        '</option>') +
    '</select></div>' +
    label('vstPlugin', t('Instrument · VST3 x64', 'Instrument · VST3 x64')) +
    '<div class="row">' +
    select('vstPlugin', vi.plugins, vi.plugin, t('Select a plug-in…', 'Plug-in auswählen…')) +
    btn('vstBrowse', ico('folder', 16) + t('Browse…', 'Suchen…'), '', '', '', busy) +
    ib(
      'vstRefresh',
      'reload',
      t('Refresh devices and plug-ins', 'Geräte und Plug-ins aktualisieren'),
      '',
      busy,
    ) +
    '</div>' +
    label('vstInput', t('MIDI input', 'MIDI-Eingang')) +
    select(
      'vstInput',
      vi.inputs,
      S.live ? -1 : vi.input,
      S.live
        ? t('Connected TD-27 + screen pads', 'Verbundenes TD-27 + Bildschirm-Pads')
        : t('Screen pads + connected TD-27', 'Bildschirm-Pads + verbundenes TD-27'),
      busy || S.live,
    ) +
    '<div class="note">' +
    (playing
      ? t(
          'Close this window to play the screen pads. Set up note mapping in the plug-in. Unload the instrument to change hosts or devices.',
          'Schließe dieses Fenster, um die Bildschirm-Pads zu spielen. Passe die Notenzuordnung im Plug-in an. Vor dem Host- oder Gerätewechsel entladen.',
        )
      : t(
          'For live playing, select the module’s MIDI input here or use Connect MIDI. No write access is needed.',
          'Wähle zum Spielen den MIDI-Eingang des Moduls oder nutze MIDI verbinden. Der Schreibschutz kann aktiv bleiben.',
        )) +
    '</div>' +
    '<div class="audioOptions"><div>' +
    label('vstOutput', t('Audio output', 'Audioausgang')) +
    select(
      'vstOutput',
      vi.outputs.map((s, i) => (i ? s : t('WASAPI · Windows default', 'WASAPI · Windows-Standard'))),
      vi.output,
      '',
    ) +
    '</div><div>' +
    label('vstLatency', t('Buffer target', 'Pufferziel')) +
    '<select id="vstLatency" ' +
    (busy || asio ? 'disabled' : '') +
    '>' +
    (asio
      ? opt(0, t('ASIO driver', 'ASIO-Treiber'), true)
      : [5, 10, 20, 40, 80, 120].map((ms) => opt(ms, ms + ' ms', vi.latency === ms)).join('')) +
    '</select></div></div>' +
    '<div class="row viVolume">' +
    label('vstVolume', t('Volume', 'Lautstärke')) +
    '<input type="range" min="0" max="100" id="vstVolume" value="' +
    vi.volume +
    '"><output id="vstLevel">' +
    vi.volume +
    '%</output>' +
    btn('vstTest', ico('play', 15) + t('Test snare', 'Snare testen'), '', '', '', !playing) +
    '</div>' +
    '<div class="row viActions">' +
    btn('vstPanic', t('Panic', 'Panik'), '', '', t('Silence all notes', 'Alle Noten stoppen'), !playing) +
    '<div class="space"></div>' +
    (busy
      ? btn('vstStop', t('Unload', 'Entladen'), '', '', '', vi.state === 'stopping') +
        btn('vstEditor', ico('keys') + t('Open plug-in', 'Plug-in öffnen'), '', 'primary', '', !playing)
      : btn(
          'vstStartPreset',
          ico('folder', 16) + t('Load preset…', 'Preset laden…'),
          '',
          '',
          '.vstpreset',
          !viCanLoad(),
        ) +
        btn(
          'vstStart',
          ico('play', 16) + t('Load instrument', 'Instrument laden'),
          '',
          'primary',
          '',
          !viCanLoad(),
        )) +
    '</div></section>' +
    '<section class="viCompare"><div class="seg viSwitch">' +
    btn(
      'vstKits',
      ico('kit') + t('Kit presets', 'Kit-Presets'),
      '',
      vi.showLatency ? '' : 'active',
      '',
      false,
      'aria-pressed="' + !vi.showLatency + '"',
    ) +
    btn(
      'vstTiming',
      ico('wave') + t('Host latency · A/B', 'Host-Latenz · A/B'),
      '',
      vi.showLatency ? 'active' : '',
      '',
      false,
      'aria-pressed="' + vi.showLatency + '"',
    ) +
    '</div>' +
    (vi.showLatency ? viTimingPane() : viKitPane()) +
    '</section>'
}
function viTimingPane() {
  return (
    '<div class="note">' +
    t(
      'Time from the MIDI bridge to the scheduled sample in the audio block, including its offset. Excludes pad, plug-in, driver and speaker latency.',
      'Zeit ab der MIDI-Brücke bis zum geplanten Sample im Audioblock inklusive Offset. Pad, Plug-in, Treiber und Lautsprecher sind ausgenommen.',
    ) +
    '</div>' +
    '<div id="vstMetrics">' +
    viCompare() +
    '</div>' +
    '<div class="note">' +
    t(
      'Play the same pattern with the same preset and devices on each host. Unload to switch. Loading resets only the selected host’s results.',
      'Spiele dasselbe Muster mit identischem Preset und denselben Geräten. Zum Wechseln entladen. Beim Laden beginnt für diesen Host ein neuer Lauf.',
    ) +
    '</div>'
  )
}
function viRefresh() {
  paintInstrument()
  renderNav()
  renderStatus()
}
function instrumentAction(a) {
  switch (a) {
    case 'vst':
      vi.showLatency = false
      modal(t('Live instrument', 'Live-Instrument'), '', 'vstPanel')
      paintInstrument()
      if (!viActive()) sendHost('vstList')
      return window.kitInstruments?.refresh()
    case 'vstKitRefresh':
      return window.kitInstruments?.refresh()
    case 'vstKits':
    case 'vstTiming':
      vi.showLatency = a === 'vstTiming'
      paintInstrument()
      dlg.querySelector('[data-do="' + a + '"]')?.focus()
      break
    case 'vstKitSave':
      return window.kitInstruments?.save()
    case 'vstKitLoad':
      return window.kitInstruments?.recall()
    case 'vstKitRemove':
      return window.kitInstruments?.remove()
    case 'vstKitAuto':
      return window.kitInstruments?.setEnabled(!window.kitInstruments.enabled)
    case 'vstRefresh':
      sendHost('vstList')
      break
    case 'vstBrowse':
      sendHost('vstBrowse')
      break
    case 'vstStartPreset':
    case 'vstStart': {
      if (!viCanLoad()) return
      window.kitInstruments?.cancel()
      if (window.usbStudio?.state.online)
        return alert(t('Stop USB monitoring first.', 'Zuerst USB-Monitoring stoppen.'))
      if (S.live) vi.input = -1
      Object.assign(vi, { state: 'loading', error: '', name: '', format: '' })
      const { host, plugin, output, input, latency, volume } = vi
      savePref('vstPlugin', vi.plugins[plugin])
      savePref('vstOutput', vi.outputs[output])
      savePref('vstLatency', latency)
      viRefresh()
      sendHost(a, { host, plugin, output, input, latency, volume })
      break
    }
    case 'vstStop':
      window.kitInstruments?.cancel()
      vi.state = 'stopping'
      viRefresh()
      sendHost('vstStop')
      break
    case 'vstEditor':
    case 'vstPanic':
      sendHost(a)
      break
    case 'vstTest':
      if (vi.state === 'ready') audition(1, 82)
      break
  }
}
function instrumentEvent(m) {
  if (m.type === 'vstPreset') {
    // The existing audio session stays ready and its latency counters continue.
    vi.switching = m.state === 'loading' ? m.kitSlot : ''
    if (m.preloaded && m.state === 'ready') {
      vi.tail = m.ringing ? m.activation : 0
      window.setPlayer?.sync()
    }
    paintInstrument()
    renderStatus()
    return
  }
  if (m.type === 'vstMetrics') {
    // Cumulative snapshots. Refresh only the readout, preserving focus and volume drags.
    if (m.host !== vi.host || !['ready', 'stopping'].includes(vi.state)) return
    // Ignore delayed metering from before this particular switch. A manual
    // preset load during the tail does not make the old instance available.
    if (vi.tail === 'pending' && m.activation) vi.tail = m.activation
    if (vi.tail && vi.tail === m.activation && m.ringing === false) {
      vi.tail = 0
      window.setPlayer?.sync()
    }
    vi.runs[m.host] = {
      ...m,
      plugin: vi.plugins[vi.plugin] || vi.name,
      output: vi.outputs[vi.output],
      input: vi.inputs[vi.input] ?? (S.live ? 'TD-27' : null),
    }
    const panel = $('.vstPanel[open] #vstMetrics')
    if (panel) panel.innerHTML = viCompare()
    return
  }
  if (m.type === 'vstCaptured') return receiveCapture(m)
  if (m.type === 'vstRestore') {
    vi.tail = 0
    window.setPlayer?.invalidate()
    const { plugin, output, input, latency, volume, missingInput } = m
    Object.assign(vi, {
      state: 'loading',
      host: m.host === 'native' ? 'native' : 'naudio',
      error: '',
      format: '',
      name: vi.plugins[plugin],
      plugin,
      output,
      input,
      latency,
      volume,
      missingInput,
    })
    viRefresh()
    presetAudioOptions()
    return
  }
  if (m.type === 'vstRecallError') {
    const issue =
      m.error === 'plugin'
        ? t('Plug-in not found.', 'Plug-in nicht gefunden.')
        : m.error === 'host'
          ? t(
              'Place VST3-Host.exe next to the editor and try again.',
              'VST3-Host.exe neben die Editor-EXE legen und erneut laden.',
            )
          : m.error === 'output'
            ? t(
                'Reconnect the saved audio output and try again.',
                'Gespeicherten Audioausgang anschließen und erneut laden.',
              )
            : t(
                'The saved VSTi settings are missing or damaged.',
                'Gespeicherte VSTi-Einstellungen fehlen oder sind beschädigt.',
              )
    const target = m.kitSlot ? 'Kit ' + m.kitSlot + ' · ' : t('Layout loaded. ', 'Aufbau geladen. ')
    alert(target + t('VSTi unchanged. ', 'VSTi unverändert. ') + issue)
    return
  }
  if (m.type === 'vstForgetError') {
    toast(t('Could not remove the old VSTi file.', 'Alte VSTi-Datei konnte nicht gelöscht werden.'))
    return
  }
  if (m.type === 'vstMidi') {
    if (vi.state !== 'ready') return
    const b = m.bytes
    if (window.stage?.midi(b)) return
    window.groove?.midi(b)
    if ((b[0] & 240) !== 144 || !b[2]) return
    m = { type: 'vstIn', note: b[1], velocity: b[2], channel: b[0] & 15 }
  }
  if (m.type === 'vstIn') {
    if (vi.state !== 'ready') return
    const z = matchHit(db, K(), m.note, m.channel)
    if (z >= 0) {
      if (
        S.auto &&
        S.tab === 'kit' &&
        S.z !== z &&
        !document.querySelector('dialog[open]') &&
        !$('#layoutLibrary').open &&
        !document.activeElement?.matches('input,select')
      ) {
        choosePad(phys(z), z)
        queueRender()
      }
      flash(phys(z), m.velocity, z)
    }
    return
  }
  if (m.type === 'vstList') {
    const plugin = vi.plugins[vi.plugin] ?? pref('vstPlugin', null)
    const output = vi.outputs[vi.output] ?? pref('vstOutput', null)
    const input = vi.inputs[vi.input]
    vi.plugins = m.plugins
    vi.nativeAvailable = !!m.nativeAvailable
    if (!vi.nativeAvailable && !viActive()) vi.host = 'naudio'
    vi.inputs = m.inputs
    vi.outputs = m.outputs
    vi.plugin = m.selected >= 0 ? m.selected : vi.plugins.indexOf(plugin)
    vi.output = Math.max(0, vi.outputs.indexOf(output))
    vi.input = S.live ? -1 : vi.inputs.indexOf(input)
    paintInstrument()
    return
  }
  if (m.type === 'vstAuto') {
    vi.input = -1
    paintInstrument()
    return
  }
  if (m.type === 'vstWarning') {
    vi.error = m.error
    paintInstrument()
    toast(vi.error)
    return
  }
  if (m.type !== 'vst') return
  vi.switching = ''
  vi.canLoadPreset = m.state === 'ready' && !!m.canLoadPreset
  vi.canPreload = m.state === 'ready' && !!m.canPreload
  vi.canRingOut = vi.canPreload && !!m.canRingOut
  vi.tail = 0
  if (m.state === 'ready' && vi.state !== 'ready') vi.runs[vi.host] = null
  Object.assign(vi, { state: m.state, name: m.name || '', format: m.format || '', error: m.error || '' })
  if (vi.state === 'ready' && vi.missingInput)
    vi.error = t(
      'Saved MIDI input unavailable. Use screen pads or Connect MIDI.',
      'MIDI-Eingang fehlt. Bildschirm-Pads nutzen oder MIDI verbinden.',
    )
  if (vi.state !== 'loading') vi.missingInput = false
  window.kitInstruments?.hostChanged()
  presetAudioOptions()
  viRefresh()
  if (!(dlg.open && dlg.classList.contains('vstPanel'))) {
    if (vi.error) toast(vi.error)
    else if (vi.state === 'ready') toast(viHosts[vi.host] + ' · ' + vi.name)
  }
}
document.addEventListener('change', (e) => {
  const id = e.target.id
  if (id === 'vstHost' && !viActive()) {
    vi.host = e.target.value === 'native' && vi.nativeAvailable ? 'native' : 'naudio'
  }
  if (id === 'vstVolume') savePref('vstVolume', vi.volume)
  const property = { vstOutput: 'output', vstInput: 'input', vstPlugin: 'plugin', vstLatency: 'latency' }[id]
  if (property && !viActive()) {
    vi[property] = +e.target.value
    if (id === 'vstOutput' || id === 'vstPlugin') paintInstrument()
  }
})
document.addEventListener('input', (e) => {
  if (e.target.id !== 'vstVolume') return
  vi.volume = +e.target.value
  $('#vstLevel').textContent = vi.volume + '%'
  if (viActive()) sendHost('vstGain', { volume: vi.volume })
})
