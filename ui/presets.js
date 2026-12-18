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
function changePresets(action, index, name, source) {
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
  switch (action) {
    case 'save':
      data.push({ name, layout: positionedLayout(source) })
      break
    case 'rename':
      data[index].name = name
      break
    case 'update':
      data[index].layout = positionedLayout(source)
      break
    case 'remove':
      data.splice(index, 1)
      break
    default:
      return false
  }
  return savePref('layoutPresets', data)
}
function sameLayout(a, b) {
  return (
    validLayout(a) &&
    validLayout(b) &&
    JSON.stringify(positionedLayout(a)) === JSON.stringify(positionedLayout(b))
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
function layoutButton(detail = false) {
  const label = t('Layouts', 'Aufbauten')
  const info = detail
    ? '<strong>' + esc(matchingItem(layout, presetItems())?.name ?? t('Custom', 'Eigener')) + '</strong>'
    : ''
  return btn('layouts', ico('folder', 16) + label + info + ico('down', 13), '', 'layoutButton')
}
let shelf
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
  learning = -1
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
    ico(p.index !== undefined ? 'kit' : 'lock', 16) +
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
  $('#presetTitle').textContent = selected.name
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
    (d.rows.some((r) => splitZone(r.z, d.rows)) ? '   ·   SPLIT' : '')
  for (const b of $$(
    '.presetFooter [data-lib=rename],.presetFooter [data-lib=update],.presetFooter [data-lib=remove]',
  ))
    b.disabled = selected.index === undefined
  $('#layoutLibrary [data-lib=load]').disabled = selected === working
  shelf.rename = false
  $('#presetName').value = ''
  $('#presetLabel').textContent = t('Save current layout as', 'Aktuellen Aufbau speichern als')
  $('#layoutLibrary [data-lib=save]').innerHTML = ico('save', 16) + t('Save', 'Speichern')
  presetStatus(msg)
}
function dismissPresets() {
  $('#layoutLibrary').close()
  $('#layoutLibrary').replaceChildren()
  shelf = null
  const b = $('#main [data-do=layouts]')
  if (b) b.outerHTML = layoutButton(true)
}
function loadPreset() {
  const { selected, target } = shelf
  const d = positionedLayout(selected.layout)
  if (target === 'arrange') {
    rememberArrangement()
    arrangement.d = d
    if (!padPosition(d, arrangement.z)) arrangement.z = 1
    paintArrangement()
  } else if (target === 'map') {
    draft = d
    layoutRows()
  } else {
    const old = selectedBase()
    if (!saveLayout(d, true)) return
    if (!padPosition(d, old)) choosePad(1)
    else if (selectedBase() !== old) choosePad(phys(old), old)
    S.mute.clear()
    S.solo.clear()
    lastMove = null
    savePref('chosenLayout', selected.name)
    render()
  }
  dismissPresets()
}
function presetCommand(action) {
  const { working, selected, items } = shelf
  if (action === 'cancel' || action === 'close') return dismissPresets()
  if (action === 'load') return loadPreset()
  if (action === 'previous') {
    shelf.selected = shelf.prior
    return showPresets()
  }
  const input = $('#presetName')
  if (action === 'rename') {
    shelf.rename = true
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
  if (
    action === 'update' &&
    !confirm(
      t(
        'Replace “' + selected.name + '” with the current layout?',
        '„' + selected.name + '“ durch den aktuellen Aufbau ersetzen?',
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
  if (!changePresets(action, index, name, working.layout))
    return presetStatus(
      t('Could not save changes on this PC.', 'Änderungen konnten nicht gespeichert werden.'),
      true,
    )
  shelf.items = presetItems()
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
  if (!b || b.disabled || !shelf) return
  if (b.dataset.item) {
    shelf.selected = shelf.items.find((p) => p.id === b.dataset.item)
    showPresets()
    $('#layoutChoices [aria-pressed=true]')?.focus({ preventScroll: true })
  } else if (b.dataset.lib) presetCommand(b.dataset.lib)
})
document.addEventListener('keydown', (e) => {
  if (!shelf || e.isComposing) return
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
