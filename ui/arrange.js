'use strict'
// A direct drag commits at pointer-up. The larger editor keeps a separate, cancellable draft.
let arrangement, padDrag, lastMove
function arrangeOpen() {
  return dlg.open && dlg.classList.contains('arrangeBox')
}
function openArrangement() {
  const d = positionedLayout(layout)
  const z = selectedBase()
  arrangement = { d, z: padPosition(d, z) ? z : 1, history: [] }
  if (lastMove?.after === layout) arrangement.history.push(structuredClone(lastMove.before))
  modal(
    t('Arrange your kit', 'Kit anordnen'),
    '<div class="arrange-body"><div class="arrange-stage canvas"></div><aside class="arrange-tools">' +
      '<h3>' +
      t('Add a pad', 'Pad hinzufügen') +
      '</h3><div class="row">' +
      btn('addTom', ico('plus', 15) + 'Tom') +
      btn('addCym', ico('plus', 15) + t('Cymbal', 'Becken')) +
      '</div><div class="note" id="padCount"></div><hr>' +
      '<label for="arrangePick">' +
      t('Selected pad', 'Ausgewähltes Pad') +
      '</label>' +
      '<select id="arrangePick"></select><div id="padInput"></div>' +
      '<label class="row" for="padSize">' +
      t('Pad size', 'Padgröße') +
      '<span class="space"></span><output id="sizeValue"></output></label>' +
      '<input type="range" min="36" max="112" id="padSize">' +
      btn('removePad', ico('trash', 15) + t('Remove pad', 'Pad entfernen')) +
      '<hr><label for="finish">' +
      t('Cymbals', 'Becken') +
      '</label><select id="finish">' +
      opt('dark', t('Graphite', 'Graphit'), d.graphite) +
      opt('gold', t('Bronze', 'Bronze'), !d.graphite) +
      '</select>' +
      '<div class="space"></div><div class="note">' +
      t(
        'Drag any pad or use the arrow keys. Use Kit layout to edit names and inputs.',
        'Pads ziehen oder mit den Pfeiltasten bewegen. Namen und Eingänge unter Kit-Aufbau ändern.',
      ) +
      '</div></aside></div><div class="arrange-footer row">' +
      btn('arrangeUndo', ico('undo') + t('Undo', 'Rückgängig')) +
      btn('arrangeReset', ico('reload', 15) + t('Reset positions', 'Positionen zurücksetzen'), '', 'plain') +
      layoutButton() +
      '<div class="space"></div>' +
      btn('arrangeCancel', t('Cancel', 'Abbrechen')) +
      btn('arrangeSave', ico('check') + t('Apply layout', 'Aufbau übernehmen'), '', 'primary') +
      '</div>',
    'arrangeBox',
  )
  paintArrangement()
}
function paintRack() {
  const { d, z } = arrangement
  $('.arrange-stage').innerHTML = drums(d)
  for (const pad of $$('.arrange-stage [data-zone]')) {
    pad.classList.toggle('picked', +pad.dataset.zone === z)
    pad.setAttribute('aria-pressed', String(+pad.dataset.zone === z))
  }
  const r = padPosition(d, z)[2]
  $('#padSize').value = r
  $('#sizeValue').textContent = Math.round((r / 70) * 100) + '%'
}
function paintArrangement() {
  const { d, z, history } = arrangement
  const fixed = [0, 1, 9].map((z) => ({ z, name: pads[phys(z)] }))
  $('#arrangePick').innerHTML = [...fixed, ...d.rows]
    .map((row) => opt(row.z, padLabel(row.name), row.z === z))
    .join('')
  $('#padCount').textContent = d.nt + ' / 6 Toms   ·   ' + d.nc + ' / 6 ' + t('cymbals', 'Becken')
  $('#padInput').textContent = zoneText(z) + (routingSplit(d, z) ? '   ·   SPLIT' : '')
  $('#finish').value = d.graphite ? 'dark' : 'gold'
  $('[data-do=addTom]').disabled = d.nt >= 6
  $('[data-do=addCym]').disabled = d.nc >= 6
  $('[data-do=arrangeUndo]').disabled = !history.length
  $('[data-do=removePad]').disabled = !!d.fixed[z]
  paintRack()
}
function rememberArrangement() {
  const { history, d, z } = arrangement
  history.push({ d: structuredClone(d), z, pending: arrangement.pending })
  if (history.length > 60) history.shift()
  $('[data-do=arrangeUndo]').disabled = false
}
function handleArrange(a, j) {
  if (a === 'arrange') return openArrangement()
  if (a === 'close' || a === 'arrangeCancel') {
    stopPadDrag()
    dlg.close()
    return
  }
  if (padDrag) return
  const state = arrangement
  const { d, z, history } = state
  switch (a) {
    case 'pad':
    case 'zonepad':
      state.z = j
      break
    case 'addTom':
    case 'addCym':
      rememberArrangement()
      state.z = appendPad(d, a === 'addTom') ?? z
      break
    case 'removePad':
      if (d.fixed[z]) return
      rememberArrangement()
      const i = d.rows.findIndex((row) => row.z === z)
      removePad(d, z)
      state.z = d.rows[i]?.z ?? d.rows.at(-1)?.z ?? 1
      break
    case 'arrangeReset':
      rememberArrangement()
      state.d = positionedLayout(d, true)
      break
    case 'arrangeUndo':
      if (history.length) Object.assign(state, { pending: null }, history.pop())
      break
    case 'arrangeSave': {
      const previous = selectedBase()
      if (!saveLayout(d, true)) return
      applyLayoutInstrument(state.pending)
      lastMove = null
      const keep = new Set(layoutChannels().map((ch) => ch.z))
      for (const set of [S.mute, S.solo]) for (const key of set) if (!keep.has(key)) set.delete(key)
      if (z !== previous || z !== selectedBase()) choosePad(phys(z), z)
      dlg.close()
      render()
      return
    }
    default:
      return
  }
  paintArrangement()
  if (a === 'zonepad' || a === 'pad') $('.arrange-stage .picked').focus({ preventScroll: true })
}
document.addEventListener('change', (e) => {
  if (!arrangeOpen()) return
  const { id, value } = e.target
  if (id === 'finish') {
    rememberArrangement()
    arrangement.d.graphite = value === 'dark'
    paintRack()
  }
  if (id === 'padSize') arrangement.resizing = false
  if (id === 'arrangePick') {
    arrangement.z = +value
    paintArrangement()
    $('.arrange-stage .picked').focus({ preventScroll: true })
  }
})
document.addEventListener('input', (e) => {
  if (!arrangeOpen() || e.target.id !== 'padSize') return
  if (!arrangement.resizing) {
    rememberArrangement()
    arrangement.resizing = true
  }
  const { d, z } = arrangement
  const [x, y] = padPosition(d, z)
  movePad(d, z, x, y, +e.target.value)
  paintRack()
})
function stopPadDrag() {
  const drag = padDrag
  if (!drag) return
  padDrag = null
  drag.pad.style.cssText = drag.originalStyle
  drag.pad.classList.remove('moving')
  if (drag.pad.hasPointerCapture(drag.id)) drag.pad.releasePointerCapture(drag.id)
  // Escape can leave the pointer over the original button until mouse-up.
  // Retire that click target so a cancelled drag cannot send an audition note.
  if (drag.pad.isConnected) drag.pad.replaceWith(drag.pad.cloneNode(true))
}
document.addEventListener('pointerdown', (e) => {
  const pad = e.target.closest('.rack button[data-zone]')
  if (!pad || !e.isPrimary || e.button !== 0 || link.busy || padDrag || learnSession) return
  const editing = arrangeOpen()
  if (editing !== !!pad.closest('.arrange-stage')) return
  const z = +pad.dataset.zone
  const d = positionedLayout(editing ? arrangement.d : layout)
  const [x, y, r] = padPosition(d, z)
  pad.setPointerCapture(e.pointerId)
  padDrag = {
    pad,
    z,
    d,
    x,
    y,
    r,
    editing,
    id: e.pointerId,
    clientX: e.clientX,
    clientY: e.clientY,
    box: pad.closest('.rack').getBoundingClientRect(),
    originalStyle: pad.style.cssText,
  }
})
document.addEventListener('pointermove', (e) => {
  if (padDrag?.id !== e.pointerId) return
  const { pad, z, x, y, r, d, box, clientX, clientY } = padDrag
  const dx = e.clientX - clientX,
    dy = e.clientY - clientY
  if (!padDrag.moved && Math.hypot(dx, dy) < 5) return
  padDrag.moved = true
  movePad(d, z, x + ((dx * 800) / box.width) * (d.left ? -1 : 1), y + (dy * 520) / box.height, r)
  const [cx, cy] = padPosition(d, z)
  pad.style.left = displayX(d, cx) / 8 + '%'
  pad.style.top = cy / 5.2 + '%'
  pad.classList.add('moving')
})
document.addEventListener('pointerup', (e) => {
  if (padDrag?.id !== e.pointerId) return
  const { moved, pad, d, z, editing } = padDrag
  padDrag = null
  if (!moved || !pad.isConnected) return
  // Replacing a captured button before the synthesized click prevents a drag from auditioning it.
  if (editing) {
    rememberArrangement()
    arrangement.d = d
    arrangement.z = z
    paintArrangement()
    $('.arrange-stage .picked').focus({ preventScroll: true })
  } else {
    const before = { d: positionedLayout(layout), z }
    if (saveLayout(d)) lastMove = { before, after: d }
    render()
  }
})
for (const name of ['pointercancel', 'lostpointercapture']) {
  document.addEventListener(name, (e) => {
    if (padDrag?.id === e.pointerId) stopPadDrag()
  })
}
window.addEventListener('blur', stopPadDrag)
document.addEventListener('keydown', (e) => {
  if ($('#layoutLibrary').open || $('#studioFiles')?.open) return
  if (padDrag && e.key === 'Escape') {
    e.preventDefault()
    stopPadDrag()
    return
  }
  if (!arrangeOpen() || padDrag) return
  if (e.ctrlKey && e.key.toLowerCase() === 'z') {
    e.preventDefault()
    handleArrange('arrangeUndo')
    return
  }
  if (e.target.matches('input,select')) return
  if (e.key === 'Delete' && !e.repeat) return handleArrange('removePad')
  const dir = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key]
  if (!dir) return
  e.preventDefault()
  const { d, z } = arrangement
  const [x, y, r] = padPosition(d, z)
  if (!e.repeat) rememberArrangement()
  const step = e.shiftKey ? 10 : 1
  movePad(d, z, x + dir[0] * step * (d.left ? -1 : 1), y + dir[1] * step, r)
  paintRack()
  $('.arrange-stage .picked').focus({ preventScroll: true })
})
document.addEventListener(
  'close',
  (e) => {
    if (e.target === dlg && !dlg.open && dlg.classList.contains('arrangeBox')) {
      stopPadDrag()
      arrangement = null
      dlg.replaceChildren()
    }
  },
  true,
)
