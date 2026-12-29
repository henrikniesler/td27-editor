'use strict'
// A named layout is a snapshot. Ordinary edits affect only the working copy.
function getTemplates() {
  return [
    { id: 'original', name: 'Original', layout: positionedLayout(defaultLayout(3, 3)) },
    { id: 'extended', name: t('Extended', 'Erweitert'), layout: positionedLayout(defaultLayout()) },
  ]
}
function presetText(s) {
  return typeof s === 'string' ? s.trim().normalize('NFC') : ''
}
function presetKey(s) {
  return presetText(s).toLowerCase()
}
function readPresets() {
  try {
    const data = JSON.parse(localStorage.getItem('studio.layoutPresets') ?? '[]')
    if (Array.isArray(data) && data.every((p) => p && presetText(p.name) && validLayout(p.layout)))
      return data
  } catch {}
  return null // never overwrite an unreadable library
}
function validInstrument(ref) {
  return ref && typeof ref.id === 'string' && /^[a-f0-9]{32}$/.test(ref.id) && !!presetText(ref.name)
}
function changePresets(action, index, name, source, instrument) {
  const data = readPresets()
  if (!data || !Number.isInteger(index) || (action === 'save' ? index !== -1 : !data[index])) return false
  if (action === 'save' || action === 'rename') {
    name = presetText(name)
    if (
      !name ||
      name.length > 40 ||
      data.some((x, i) => i !== index && presetKey(x.name) === presetKey(name))
    )
      return false
  }
  if ((action === 'save' || action === 'update') && !validLayout(source)) return false
  if (instrument != null && !validInstrument(instrument)) return false
  const link = instrument ? { instrument: { id: instrument.id, name: instrument.name } } : {}
  switch (action) {
    case 'save':
      data.push({ name, layout: positionedLayout(source), ...link })
      break
    case 'rename':
      data[index].name = name
      break
    case 'update':
      data[index].layout = positionedLayout(source)
      if (instrument !== undefined) {
        delete data[index].instrument
        Object.assign(data[index], link)
      }
      break
    case 'remove':
      data.splice(index, 1)
      break
    default:
      return false
  }
  return savePref('layoutPresets', data)
}
// Rebuild the portable fields in a fixed order, including legacy split
// assignments. Plug-in references never belong in the shared pad layout.
function portableLayout(d) {
  const { nt, nc, left, graphite, fixed, rows, splits, cables } = routingNormalize(positionedLayout(d))
  return {
    nt,
    nc,
    rows: rows.map(({ name, z, pos }) => ({ name, z, pos })),
    left,
    graphite: !!graphite,
    fixed,
    splits,
    ...(cables && Object.keys(cables).length ? { cables } : {}),
  }
}
function sameLayout(a, b) {
  return (
    validLayout(a) &&
    validLayout(b) &&
    JSON.stringify(portableLayout(a)) === JSON.stringify(portableLayout(b))
  )
}
function presetItems() {
  return [
    ...(readPresets() ?? []).map((p, index) => ({ ...p, index, id: 'user' + index })),
    ...getTemplates(),
  ]
}
function matchingItem(d, items) {
  const last = pref('chosenLayout', '')
  return (
    items.find((p) => p.name === last && sameLayout(d, p.layout)) ??
    items.find((p) => sameLayout(d, p.layout))
  )
}
function currentLayoutName() {
  const shared = pref('studioLayout', null)
  return shared && sameLayout(shared.layout, layout) ? shared.name : matchingItem(layout, presetItems())?.name
}
function layoutButton(detail = false) {
  const label = t('Layouts', 'Aufbauten')
  const info = detail ? '<strong>' + esc(currentLayoutName() ?? t('Custom', 'Eigener')) + '</strong>' : ''
  return btn('layouts', ico('folder', 16) + label + info + ico('down', 13), '', 'layoutButton')
}
let shelf,
  captureSequence = 0
function applyLayoutInstrument(selected) {
  if (!selected) return
  if (selected.sharedPreset || selected.instrument) window.kitInstruments?.cancel()
  savePref('chosenLayout', selected.name)
  savePref('studioLayout', selected.shared ? { name: selected.name, layout: selected.layout } : null)
  // Drafts are allowed to change until the user applies them. Only now may
  // the host restore a preset from the exact selected shared file revision.
  if (selected.shared && selected.sharedPreset) return studioFiles.recall(selected.sharedPreset)
  if (!selected.instrument) return
  // Even identical pad layouts can have completely different sounds.
  const id = selected.instrument.id
  if (!validInstrument(selected.instrument) || !readPresets()?.some((p) => p.instrument?.id === id)) {
    toast(
      t(
        'Saved instrument unavailable. Load the layout again.',
        'Gespeichertes Instrument fehlt. Aufbau neu laden.',
      ),
    )
    return
  }
  sendHost('vstLoadPreset', { id })
}
function libraryAction(key, text, cls = '') {
  return '<button type="button" class="' + cls + '" data-lib="' + key + '">' + text + '</button>'
}
function presetStatus(message = '', error = false) {
  const area = $('#presetStatus')
  area.textContent = message
  area.classList.toggle('error', error)
}
function openPresets() {
  const target = arrangeOpen() ? 'arrange' : dlg.open && $('#layoutPanel') ? 'map' : 'kit'
  const source = target === 'arrange' ? arrangement.d : target === 'map' ? draft : layout
  if (!validLayout(source)) return alert(t('Please name each pad first.', 'Bitte zuerst jedes Pad benennen.'))
  if (target === 'map') layoutRows()
  const items = presetItems(),
    previous = pref('previousLayout', null)
  const prior =
    validLayout(previous) && !sameLayout(source, previous)
      ? { id: 'previous', name: t('Previous layout', 'Vorheriger Aufbau'), layout: previous }
      : null
  const working = {
    id: 'working',
    name: t('Current layout', 'Aktueller Aufbau'),
    layout: positionedLayout(source),
  }
  shelf = { target, working, items, prior, selected: matchingItem(source, items) ?? working }
  const el = $('#layoutLibrary')
  el.innerHTML =
    '<div class="dhead"><h2 id="presetsTitle">' +
    t('Kit layouts', 'Aufbauten') +
    '</h2>' +
    libraryAction('studio', ico('folder', 16) + t('Kits & layouts', 'Kits & Aufbauten')) +
    '<button data-lib="close" class="square" aria-label="' +
    t('Close', 'Schließen') +
    '">' +
    ico('close') +
    '</button></div>' +
    '<div class="saveLayoutRow row"><label for="presetName" id="presetLabel"></label>' +
    '<input id="presetName" maxlength="40" autocomplete="off" placeholder="' +
    t('e.g. Rehearsal or Live', 'z. B. Proberaum oder Live') +
    '">' +
    libraryAction('save', ico('save', 16) + t('Save', 'Speichern')) +
    '<span id="presetStatus" role="status"></span></div>' +
    '<div id="presetAudio" class="row"><label class="row"><input type="checkbox" id="includeVst"><span></span></label><small></small></div>' +
    '<div class="presetBody"><aside id="layoutChoices"></aside><div class="presetPane canvas">' +
    '<div class="presetHeading"><h3 id="presetTitle"></h3><span class="space"></span><small>' +
    t('Preview', 'Vorschau') +
    '</small></div>' +
    '<div id="layoutPreview" inert></div><div class="presetDetails"></div></div></div>' +
    '<div class="row presetFooter">' +
    libraryAction('rename', ico('edit', 15) + t('Rename', 'Umbenennen')) +
    libraryAction('update', ico('save', 15) + t('Overwrite', 'Überschreiben')) +
    libraryAction('remove', ico('trash', 15) + t('Delete', 'Löschen'), 'plain') +
    '<span class="space"></span>' +
    libraryAction('cancel', t('Close', 'Schließen')) +
    libraryAction('load', ico('check') + t('Load layout', 'Aufbau laden'), 'primary') +
    '</div>'
  el.showModal()
  showPresets()
  if (!readPresets())
    presetStatus(
      t(
        'Could not read the library. Your files are unchanged.',
        'Bibliothek nicht lesbar. Daten bleiben erhalten.',
      ),
      true,
    )
}
function showPresets(msg = '') {
  const { selected, items, prior, working } = shelf
  const saved = items.filter((p) => p.index !== undefined)
  const item = (p) =>
    '<button type="button" data-item="' +
    p.id +
    '" aria-pressed="' +
    (p.id === selected.id) +
    '" title="' +
    esc(p.name) +
    '">' +
    ico(p.instrument ? 'keys' : p.index !== undefined ? 'kit' : 'lock', 16) +
    '<span>' +
    esc(p.name) +
    '</span><small>' +
    p.layout.nt +
    ' + ' +
    p.layout.nc +
    '</small></button>'
  const oldTop = $('#layoutChoices').scrollTop
  $('#layoutChoices').innerHTML =
    '<h4>' +
    t('My layouts', 'Meine Aufbauten') +
    '</h4>' +
    (saved.map(item).join('') ||
      '<p class="note">' +
        t(
          'Save your current layout above to keep a copy here.',
          'Speichere oben deinen aktuellen Aufbau. Hier findest du deine Kopien.',
        ) +
        '</p>') +
    '<h4>' +
    t('Presets', 'Vorlagen') +
    '</h4>' +
    items
      .filter((p) => p.index === undefined)
      .map(item)
      .join('') +
    (prior
      ? libraryAction('previous', ico('undo', 15) + prior.name, selected === prior ? 'lit' : 'plain')
      : '')
  $('#layoutChoices').scrollTop = oldTop
  $('#layoutChoices [aria-pressed=true]')?.scrollIntoView({ block: 'nearest' })
  const d = selected.layout
  $('#presetTitle').textContent =
    selected.name + (selected.instrument ? '  ·  VSTi  /  ' + selected.instrument.name : '')
  $('#layoutPreview').innerHTML = drums(d)
  for (const pad of $$('#layoutPreview button')) {
    pad.classList.remove('picked')
    for (const attr of ['data-hit', 'data-do', 'data-zone']) pad.removeAttribute(attr)
  }
  $('.presetDetails').textContent =
    d.nt +
    ' Toms   ·   ' +
    d.nc +
    t(' cymbals', ' Becken') +
    '   +   Hi-Hat   ·   ' +
    (d.left ? t('Left-handed', 'Linkshänder') : t('Right-handed', 'Rechtshänder')) +
    (routingPairs.some((h) => routingSplit(d, h)) ? '   ·   SPLIT' : '')
  for (const b of $$(
    '.presetFooter [data-lib=rename],.presetFooter [data-lib=update],.presetFooter [data-lib=remove]',
  ))
    b.disabled = selected.index === undefined
  $('#layoutLibrary [data-lib=load]').disabled = selected === working
  shelf.rename = false
  presetAudioOptions()
  $('#presetName').value = ''
  $('#presetLabel').textContent = t('Save current layout as', 'Aktuellen Aufbau speichern als')
  $('#layoutLibrary [data-lib=save]').innerHTML = ico('save', 16) + t('Save', 'Speichern')
  presetStatus(msg)
}
function presetAudioOptions() {
  if (!shelf || shelf.saving) return
  const ready = vi.state === 'ready'
  const keep = shelf.selected.instrument
  const box = $('#includeVst')
  $('#presetAudio').hidden = shelf.rename || !(ready || keep)
  box.checked = ready || !!keep
  $('#presetAudio span').textContent = ready
    ? t('Save VSTi settings', 'VSTi-Einstellungen speichern') + '  ·  ' + vi.name
    : t('Keep saved VSTi on overwrite', 'Beim Überschreiben gespeichertes VSTi behalten')
  $('#presetAudio small').textContent = ready
    ? t('Includes the current plug-in kit', 'Mit dem aktuellen Kit des Plug-ins')
    : (keep?.name ?? '')
}
function dismissPresets() {
  if (shelf?.saving) return
  $('#layoutLibrary').close()
  $('#layoutLibrary').replaceChildren()
  shelf = null
  window.wiringPlan?.refresh()
  const b = $('#main [data-do=layouts]')
  if (b) b.outerHTML = layoutButton(true)
}
function loadPreset() {
  const { selected, target } = shelf
  return applyPresetLayout(selected, target)
}
function applyPresetLayout(selected, target) {
  const d = positionedLayout(selected.layout)
  if (target === 'arrange') {
    rememberArrangement()
    arrangement.d = d
    arrangement.pending = selected
    if (!padPosition(d, arrangement.z)) arrangement.z = 1
    paintArrangement()
  } else if (target === 'map') {
    draft = d
    draftPreset = selected
    layoutRows()
  } else {
    const old = selectedBase()
    if (!saveLayout(d, true)) return false
    if (!padPosition(d, old)) choosePad(1)
    else if (selectedBase() !== old) choosePad(phys(old), old)
    S.mute.clear()
    S.solo.clear()
    lastMove = null
    applyLayoutInstrument(selected)
    render()
  }
  if (shelf) dismissPresets()
  return true
}
function presetCommand(action) {
  if (shelf.saving) return
  const { selected, items } = shelf
  if (action === 'cancel' || action === 'close') return dismissPresets()
  if (action === 'load') return loadPreset()
  if (action === 'studio') return openStudioFiles('layout', selected)
  if (action === 'previous') {
    shelf.selected = shelf.prior
    return showPresets()
  }
  const input = $('#presetName')
  if (action === 'rename') {
    shelf.rename = true
    presetAudioOptions()
    $('#presetLabel').textContent = t('Rename selected layout', 'Auswahl umbenennen')
    $('#layoutLibrary [data-lib=save]').innerHTML = ico('check', 16) + t('Rename', 'Umbenennen')
    input.value = selected.name
    input.select()
    presetStatus()
    return
  }
  if (action === 'save' && shelf.rename) action = 'rename'
  const index = action === 'save' ? -1 : selected.index
  const name = presetText(input.value)
  if (action === 'save' || action === 'rename') {
    if (!name || name.length > 40)
      return presetStatus(t('Enter a name with 1–40 characters.', 'Bitte 1–40 Zeichen eingeben.'), true)
    if (
      items.some((p) => p.index !== undefined && p.index !== index && presetKey(p.name) === presetKey(name))
    )
      return presetStatus(t('This name is already in use.', 'Dieser Name ist bereits vergeben.'), true)
  }
  const include = $('#includeVst').checked
  const capture = include && vi.state === 'ready' && !shelf.rename
  const detail = capture
    ? t(' Save current VSTi settings too.', ' Aktuelle VSTi-Einstellungen werden mitgespeichert.')
    : selected.instrument && !include
      ? t(' This will remove the saved VSTi.', ' Das gespeicherte VSTi wird entfernt.')
      : ''
  if (
    action === 'update' &&
    !confirm(
      t(
        'Replace “' + selected.name + '” with the current layout?' + detail,
        '„' + selected.name + '“ durch den aktuellen Aufbau ersetzen?' + detail,
      ),
    )
  )
    return
  if (
    action === 'remove' &&
    !confirm(
      t(
        'Delete the saved layout “' + selected.name + '”?',
        'Gespeicherten Aufbau „' + selected.name + '“ löschen?',
      ),
    )
  )
    return
  if ((action === 'save' || action === 'update') && capture) {
    const request = ++captureSequence
    shelf.saving = { request, action, index, name }
    $('#layoutLibrary').setAttribute('aria-busy', 'true')
    for (const el of $$('#layoutLibrary button:enabled,#layoutLibrary input:enabled')) {
      el.dataset.pending = ''
      el.disabled = true
    }
    presetStatus(t('Saving instrument…', 'Instrument wird gespeichert…'))
    sendHost('vstCapture', { request })
    return
  }
  finishPreset(action, index, name, include ? undefined : null)
}
function receiveCapture(m) {
  const job = shelf?.saving
  if (!job || m.request !== job.request) return
  shelf.saving = null
  $('#layoutLibrary').removeAttribute('aria-busy')
  for (const el of $$('#layoutLibrary [data-pending]')) {
    delete el.dataset.pending
    el.disabled = false
  }
  if (m.error || !validInstrument(m)) {
    presetAudioOptions()
    return presetStatus(
      m.error && m.error !== 'capture'
        ? m.error
        : t('Could not save VSTi. Layout unchanged.', 'VSTi nicht gespeichert. Aufbau unverändert.'),
      true,
    )
  }
  finishPreset(job.action, job.index, job.name, { id: m.id, name: m.name })
}
function finishPreset(action, index, name, instrument) {
  const { working, selected } = shelf
  if (!changePresets(action, index, name, working.layout, instrument)) {
    if (instrument) sendHost('vstForget', { id: instrument.id })
    return presetStatus(
      t('Could not save changes on this PC.', 'Änderungen konnten nicht gespeichert werden.'),
      true,
    )
  }
  shelf.items = presetItems()
  if (
    (action === 'update' || action === 'remove') &&
    validInstrument(selected.instrument) &&
    !shelf.items.some((p) => p.instrument?.id === selected.instrument.id)
  ) {
    sendHost('vstForget', { id: selected.instrument.id })
  }
  shelf.selected =
    action === 'remove'
      ? (matchingItem(working.layout, shelf.items) ?? working)
      : shelf.items.find((p) =>
          action === 'save' ? p.index !== undefined && p.name === name : p.index === index,
        )
  if (shelf.target === 'kit' && sameLayout(shelf.selected.layout, layout))
    savePref('chosenLayout', shelf.selected.name)
  showPresets(
    action === 'remove'
      ? t('Layout deleted.', 'Aufbau gelöscht.')
      : t('Saved on this PC.', 'Auf diesem PC gespeichert.'),
  )
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('#layoutLibrary button')
  if (!b || b.disabled || !shelf || shelf.saving) return
  if (b.dataset.item) {
    shelf.selected = shelf.items.find((p) => p.id === b.dataset.item)
    showPresets()
    $('#layoutChoices [aria-pressed=true]')?.focus({ preventScroll: true })
  } else if (b.dataset.lib) presetCommand(b.dataset.lib)
})
document.addEventListener('keydown', (e) => {
  if (!shelf || e.isComposing || $('#studioFiles')?.open) return
  if (e.key === 'Enter' && e.target.id === 'presetName') {
    e.preventDefault()
    presetCommand('save')
  }
  if (e.key === 'Escape') {
    e.preventDefault()
    if (shelf.rename) showPresets()
    else dismissPresets()
  }
})
document.addEventListener(
  'cancel',
  (e) => {
    if (e.target.id === 'layoutLibrary') {
      e.preventDefault()
      dismissPresets()
    }
  },
  true,
)
