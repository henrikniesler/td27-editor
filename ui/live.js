'use strict'
// Only the native process sees plug-in paths and forwards hardware MIDI.
// The web view displays status and sends audition notes for screen hits.
const vi = {
  state: 'stopped',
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
      ? vi.format
      : t(
          'Only open plug-ins you trust. Audio plays on this PC.',
          'Öffne nur vertrauenswürdige Plug-ins. Die Audioausgabe läuft auf diesem PC.',
        ))
  $('.vstPanel .content').innerHTML =
    '<div id="vstState" role="status" class="' +
    (playing ? 'ready' : vi.error ? 'failed' : '') +
    '"><div>' +
    ico('keys', 24) +
    '</div><div><h3>' +
    esc(stateText) +
    '</h3><span>' +
    esc(info) +
    '</span></div></div>' +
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
          'Close this window to play the drum graphic. Set up note mapping in the plug-in. Unload the instrument before changing devices.',
          'Schließe dieses Fenster, um die Grafik zu spielen. Passe die Notenzuordnung im Plug-in an. Vor einem Gerätewechsel das Instrument entladen.',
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
          vi.plugin < 0 || !vi.outputs.length,
        ) +
        btn(
          'vstStart',
          ico('play', 16) + t('Load instrument', 'Instrument laden'),
          '',
          'primary',
          '',
          vi.plugin < 0 || !vi.outputs.length,
        )) +
    '</div>'
}
function viRefresh() {
  paintInstrument()
  renderNav()
  renderStatus()
}
function instrumentAction(a) {
  switch (a) {
    case 'vst':
      modal(t('Live instrument', 'Live-Instrument'), '', 'vstPanel')
      paintInstrument()
      if (!viActive()) sendHost('vstList')
      break
    case 'vstRefresh':
      sendHost('vstList')
      break
    case 'vstBrowse':
      sendHost('vstBrowse')
      break
    case 'vstStartPreset':
    case 'vstStart': {
      if (viActive() || vi.plugin < 0) return
      if (S.live) vi.input = -1
      Object.assign(vi, { state: 'loading', error: '', name: '', format: '' })
      const { plugin, output, input, latency, volume } = vi
      savePref('vstPlugin', vi.plugins[plugin])
      savePref('vstOutput', vi.outputs[output])
      savePref('vstLatency', latency)
      viRefresh()
      sendHost(a, { plugin, output, input, latency, volume })
      break
    }
    case 'vstStop':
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
  if (m.type === 'vstCaptured') return receiveCapture(m)
  if (m.type === 'vstRestore') {
    const { plugin, output, input, latency, volume, missingInput } = m
    Object.assign(vi, {
      state: 'loading',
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
        : m.error === 'output'
          ? t(
              'Reconnect the saved audio output and try again.',
              'Gespeicherten Audioausgang anschließen und erneut laden.',
            )
          : t(
              'The saved VSTi settings are missing or damaged.',
              'Gespeicherte VSTi-Einstellungen fehlen oder sind beschädigt.',
            )
    alert(t('Layout loaded. VSTi unchanged. ', 'Aufbau geladen. VSTi unverändert. ') + issue)
    return
  }
  if (m.type === 'vstForgetError') {
    toast(t('Could not remove the old VSTi file.', 'Alte VSTi-Datei konnte nicht gelöscht werden.'))
    return
  }
  if (m.type === 'vstIn') {
    if (vi.state !== 'ready') return
    const z = matchHit(db, K(), m.note, m.channel)
    if (z >= 0) {
      if (
        S.auto &&
        S.tab === 'kit' &&
        S.z !== z &&
        !dlg.open &&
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
  Object.assign(vi, { state: m.state, name: m.name || '', format: m.format || '', error: m.error || '' })
  if (vi.state === 'ready' && vi.missingInput)
    vi.error = t(
      'Saved MIDI input unavailable. Use screen pads or Connect MIDI.',
      'MIDI-Eingang fehlt. Bildschirm-Pads nutzen oder MIDI verbinden.',
    )
  if (vi.state !== 'loading') vi.missingInput = false
  presetAudioOptions()
  viRefresh()
  if (!(dlg.open && dlg.classList.contains('vstPanel'))) {
    if (vi.error) toast(vi.error)
    else if (vi.state === 'ready') toast('VSTi · ' + vi.name)
  }
}
document.addEventListener('change', (e) => {
  const id = e.target.id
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
