'use strict'
// A split jack still shares its input compressor and trigger electronics.
// Layout rows point to actual TD-27 zones. The app never creates MIDI ports.
const availableZones = [3, 5, 7, 18, 20, 22, 11, 13, 15, 19, 21, 23, 4, 6, 8, 12, 14, 16, 17]
function defaultLayout(nt = 5, nc = 5) {
  let rows = [],
    inUse = new Set()
  function add(name, z) {
    if (inUse.has(z)) z = availableZones.find((x) => !inUse.has(x))
    inUse.add(z)
    rows.push({ name, z })
  }
  count(nt, (i) => add('Tom ' + (i + 1), [3, 5, 7, 18, 20, 22][i]))
  const cy = nc === 1 ? [15] : [11, 15, 13, 22, 21, 19]
  count(nc, (i) => add(cy[i] === 15 ? 'Ride' : 'Crash ' + (i ? i : 1), cy[i]))
  // Prefer a free main input to a split unless the standard 5+5 mapping requires a split.
  for (let i = nt; i < rows.length; i++) {
    const item = rows[i],
      free = [18, 20, 22, 3, 5, 7].find((z) => !inUse.has(z))
    if (free !== undefined && item.z !== starts[phys(item.z)]) {
      inUse.delete(item.z)
      item.z = free
      inUse.add(free)
    }
  }
  if (nc >= 3) [rows[nt + 1], rows[nt + 2]] = [rows[nt + 2], rows[nt + 1]]
  if (nc >= 2) {
    let rides = rows.splice(
      rows.findIndex((r) => r.z === 15),
      1,
    )
    rows.push(...rides)
  }
  if (nc === 5) {
    rows[nt + 3].name = 'Cymbal 5'
    ;[rows[nt + 3], rows[nt + 4]] = [rows[nt + 4], rows[nt + 3]]
  }
  if (nc >= 6) {
    rows[nt + 3].name = 'Splash'
    rows[nt + 4].name = 'China'
  }
  return { nt, nc, rows, left: false, graphite: nt === 5 && nc === 5 }
}
function validLayout(x) {
  return (
    x &&
    [x.nt, x.nc].every((n) => Number.isInteger(n) && n >= 0 && n <= 6) &&
    Array.isArray(x.rows) &&
    x.rows.length === x.nt + x.nc &&
    x.rows.every(
      (r) =>
        r &&
        availableZones.includes(r.z) &&
        typeof r.name === 'string' &&
        r.name.trim() &&
        r.name.length <= 12,
    ) &&
    routingValid(x)
  )
}
let layout = pref('layout', null),
  draft,
  draftPreset,
  learning = -1
if (!validLayout(layout)) layout = defaultLayout()
function nameZ(z) {
  let n =
    layout.rows.find((r) => r.z === z)?.name ||
    layout.rows.find((r) => r.z === starts[phys(z)])?.name ||
    pads[phys(z)]
  return padLabel(n)
}
function padLabel(n) {
  return /^Cymbal \d+$/.test(n) ? t(n, n.replace('Cymbal', 'Becken')) : n
}
function splitZone(z, rows = layout.rows) {
  return rows.filter((r) => phys(r.z) === phys(z)).length > 1
}
function zoneLabel(z) {
  let name = nameZ(z)
  return name === pads[phys(z)] ? zoneText(z) : name + ' · ' + zoneText(z)
}
function layoutChannels() {
  return [
    { z: 0, name: 'Kick' },
    { z: 1, name: 'Snare' },
    ...layout.rows.slice(0, layout.nt),
    { z: 9, name: 'Hi-Hat' },
    ...layout.rows.slice(layout.nt),
  ].map((r) => ({ ...r, name: nameZ(r.z) }))
}
function selectedBase(z = S.z) {
  let r = layout.rows.find((r) => r.z === z)
  return r ? r.z : starts[phys(z)]
}
function showLayout() {
  learning = -1
  wiringOpen = false
  draftPreset = null
  draft = structuredClone(layout)
  modal(t('Kit layout', 'Kit-Aufbau'), '<div id="layoutPanel"></div>', 'layoutBox')
  layoutRows()
}
function layoutRows() {
  let root = $('#layoutPanel')
  dlg.classList.toggle('wiringBox', wiringOpen)
  if (wiringOpen) return paintWiring()
  root.innerHTML =
    wiringTabs() +
    '<div class="row counts"><label>Toms <select id="nt">' +
    count(7, (i) => opt(i, i, draft.nt === i)).join('') +
    '</select></label><label>' +
    t('Cymbals', 'Becken') +
    ' <select id="nc">' +
    count(7, (i) => opt(i, i, draft.nc === i)).join('') +
    '</select></label><div class="space"></div><label><input id="mirror" type="checkbox" ' +
    (draft.left ? 'checked' : '') +
    '> ' +
    t('Left-handed', 'Linkshänder') +
    '</label></div>' +
    '<p class="note">' +
    t(
      'Use Inputs to set up a splitter. Selecting an occupied zone swaps pads. Learn listens to the active kit.',
      'Unter Eingänge legst du Splitter fest. Bei belegten Zonen tauschen die Pads. Lernen nutzt das aktive Kit.',
    ) +
    '</p>' +
    '<div class="maprows">' +
    draft.rows
      .map(
        ({ name, z }, i) =>
          '<div class="maprow"><small>' +
          (i < draft.nt ? 'Tom ' + (i + 1) : t('Cymbal ', 'Becken ') + (i - draft.nt + 1)) +
          '</small><input maxlength="12" data-padname="' +
          i +
          '" value="' +
          esc(name) +
          '"><select data-address="' +
          i +
          '">' +
          padRoutingOptions(z) +
          '</select><span class="tag">' +
          (routingSplit(draft, z) ? 'SPLIT' : '') +
          '</span>' +
          btn(
            'learn',
            learning === i ? t('Hit…', 'Spielen…') : t('Learn', 'Lernen'),
            i,
            learning === i ? 'lit' : '',
            t('Learn by MIDI note', 'Per MIDI-Note lernen'),
            !S.live || S.kit !== liveKit,
          ) +
          '</div>',
      )
      .join('') +
    '</div>' +
    '<p class="note">' +
    t(
      'Each zone has its own sound and level. Split pads share trigger settings and compressor. This layout only changes the editor.',
      'Jede Zone hat eigenen Klang und Pegel. Geteilte Pads teilen Trigger-Einstellungen und Kompressor. Der Aufbau ändert nur den Editor.',
    ) +
    '</p>' +
    '<div class="row">' +
    btn('stock', '3 + 3') +
    btn('large', '5 + 5') +
    layoutButton() +
    '<div class="space"></div>' +
    btn('layoutSave', t('Apply layout', 'Aufbau übernehmen'), '', 'primary') +
    '</div>'
}
function remap(i, z) {
  if (routingPairs.includes(z - 1) && !routingSplit(draft, z) && learning === i) {
    if (!confirm(t('Use two mono pads on ', 'Zwei Mono-Pads an ') + pads[phys(z)] + '?')) return
    const res = routingMode(draft, z - 1, true)
    if (!res.ok) return
    draft = res.layout
  }
  const result = routingMove(draft, i, z, true)
  if (result.ok) draft = result.layout
  else
    alert(
      t(
        'Choose a free input or enable 2× Mono first.',
        'Freien Eingang wählen oder zuerst 2× Mono aktivieren.',
      ),
    )
  learning = -1
  layoutRows()
}
function learnPad(z) {
  if ($('#layoutLibrary')?.open) return false
  if (!$('#dialog').open || !$('#layoutPanel') || learning < 0) return false
  if (availableZones.includes(z)) remap(learning, z)
  return true
}
function editLayout(a, i) {
  if (a === 'layout') showLayout()
  if (a === 'wiring' || a === 'padmap') {
    learning = -1
    // Record the cable choice even when its last pad is removed later.
    draft = routingNormalize(draft)
    wiringOpen = a === 'wiring'
    layoutRows()
  }
  if (a === 'learn') {
    learning = learning === i ? -1 : i
    layoutRows()
  }
  if (a === 'stock' || a === 'large') {
    learning = -1
    draftPreset = null
    draft = a === 'stock' ? defaultLayout(3, 3) : defaultLayout()
    layoutRows()
  }
  if (a === 'layoutSave') {
    if (!validLayout(draft)) {
      alert(t('Please name each pad.', 'Bitte jedes Pad benennen.'))
      return
    }
    const previous = selectedBase()
    if (!saveLayout(draft, true)) return
    applyLayoutInstrument(draftPreset)
    if (!layoutChannels().some((row) => row.z === previous)) choosePad(1)
    learning = -1
    dlg.close()
    S.mute.clear()
    S.solo.clear()
    render()
  }
}
document.addEventListener('change', (e) => {
  let u = e.target
  if (u.hasAttribute('data-address')) remap(+u.dataset.address, +u.value)
  if (u.id === 'mirror') draft.left = u.checked
  if (u.id === 'nt' || u.id === 'nc') {
    const tom = u.id === 'nt',
      n = +u.value
    if (!Number.isInteger(n) || n < 0 || n > 6) return
    draft = positionedLayout(draft)
    learning = -1
    const total = () => (tom ? draft.nt : draft.nc)
    while (total() > n) removePad(draft, draft.rows[(tom ? draft.nt : draft.rows.length) - 1].z)
    while (total() < n) if (appendPad(draft, tom) === null) break
    layoutRows()
  }
})
document.addEventListener('input', (e) => {
  if (e.target.hasAttribute('data-padname'))
    draft.rows[+e.target.dataset.padname].name = e.target.value.trim()
})
// Positions are in rack units from the drummer's seat. Mirroring only affects the display.
function presets(nt, nc) {
  if (nt === 5 && nc === 5)
    return {
      fixed: { 0: [484, 89, 73], 1: [372, 371, 90], 9: [211, 322, 76] },
      rows: [
        [288, 220, 51],
        [402, 205, 57],
        [528, 206, 61],
        [565, 331, 66],
        [636, 444, 70],
        [190, 108, 93],
        [613, 99, 90],
        [385, 75, 63],
        [695, 249, 99],
        [78, 290, 69],
      ],
    }
  let toms = [
    [],
    [[398, 242, 92]],
    [
      [353, 217, 92],
      [567, 377, 108],
    ],
    [
      [314, 213, 84],
      [495, 209, 90],
      [581, 393, 105],
    ],
    [
      [313, 222, 84],
      [489, 213, 88],
      [501, 392, 92],
      [681, 399, 91],
    ],
    [
      [239, 220, 72],
      [389, 212, 74],
      [542, 218, 76],
      [506, 389, 91],
      [681, 407, 88],
    ],
    [
      [241, 215, 71],
      [390, 204, 72],
      [539, 217, 74],
      [485, 383, 82],
      [640, 405, 85],
      [108, 428, 75],
    ],
  ][nt]
  let high = nt >= 5 || nc >= 4
  let cymbals = [
    [],
    [[687, 246, 106]],
    [
      [141, 119, 100],
      [687, 245, 104],
    ],
    [
      [145, 113, 102],
      [640, 105, 98],
      [687, 265, 105],
    ],
    [
      [116, 126, 96],
      [268, 80, 73],
      [592, 99, 94],
      [687, 247, 100],
    ],
    [
      [103, 143, 90],
      [244, 82, 74],
      [542, 79, 71],
      [692, 257, 93],
      [688, 101, 77],
    ],
    [
      [94, 173, 84],
      [186, 74, 68],
      [292, 75, 60],
      [534, 80, 70],
      [670, 99, 74],
      [690, 252, 95],
    ],
  ][nc]
  return {
    fixed: {
      0: [400, 94, 112],
      1: [nt === 6 ? 291 : nt >= 5 ? 284 : 269, nt >= 5 ? 399 : 404, nt >= 5 ? 94 : 103],
      9: [101, nt === 6 ? 295 : high ? 323 : 303, nt === 6 ? 75 : 85],
    },
    rows: [...toms, ...cymbals],
  }
}
function placed(x, y, r, z) {
  const radius = clamp(Math.round(r), 36, 112)
  const halfHeight = z === 0 ? Math.ceil(radius * 0.72) : radius
  return [
    clamp(Math.round(x), radius, 800 - radius),
    clamp(Math.round(y), halfHeight, 520 - halfHeight),
    radius,
  ]
}
function positionedLayout(cfg, reset = false) {
  const d = structuredClone(cfg),
    base = presets(d.nt, d.nc)
  const point = (p, fallback, z) => {
    if (reset || !Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)) p = fallback
    return placed(...p, z)
  }
  d.left = !!d.left
  d.graphite = d.graphite ?? (d.nt === 5 && d.nc === 5)
  d.fixed = Object.fromEntries([0, 1, 9].map((z) => [z, point(cfg.fixed?.[z], base.fixed[z], z)]))
  d.rows.forEach((row, i) => {
    row.pos = point(row.pos, base.rows[i], row.z)
  })
  return d
}
function padPosition(d, z) {
  return d.fixed[z] ?? d.rows.find((r) => r.z === z)?.pos
}
function movePad(d, z, x, y, r) {
  const target = padPosition(d, z)
  if (target) target.splice(0, 3, ...placed(x, y, r, z))
}
function removePad(d, z) {
  const i = d.rows.findIndex((row) => row.z === z)
  if (i < 0) return false
  if (i < d.nt) d.nt--
  else d.nc--
  d.rows.splice(i, 1)
  return true
}
// Score free space to avoid moving any existing pad when a new one is added.
function freeSpot(d, tom) {
  const occupied = [...Object.values(d.fixed), ...d.rows.map((row) => row.pos)]
  let best = -Infinity,
    pos
  for (let y = 42; y <= 478; y += 8)
    for (let x = 42; x <= 758; x += 8) {
      const space = Math.min(
        x,
        800 - x,
        y,
        520 - y,
        ...occupied.map(([a, b, r]) => Math.hypot(a - x, b - y) - r),
      )
      const score = Math.min(space, tom ? 65 : 80) - 0.035 * Math.abs(y - (tom ? 340 : 120))
      if (score > best) {
        best = score
        pos = placed(x, y, clamp(space - 5, 40, tom ? 60 : 75))
      }
    }
  return pos
}
function appendPad(d, tom) {
  if ((tom ? d.nt : d.nc) >= 6) return null
  const preferred = tom ? [3, 5, 7, 18, 20, 22] : [11, 13, 15, 22, 20, 18, 3, 5, 7, 21, 19, 23]
  const z = routingFree(d, preferred, true)
  if (z === null) return null
  if (d.splits && routingPairs.includes(z - 1) && !d.splits.includes(z - 1)) {
    d.splits.push(z - 1)
    d.splits.sort((a, b) => a - b)
  }
  const prefix = tom ? 'Tom ' : 'Cymbal '
  const group = tom ? d.rows.slice(0, d.nt) : d.rows.slice(d.nt)
  const taken = new Set(group.map((row, i) => Number(row.name.match(/\d+$/)?.[0]) || i + 1))
  let i = group.length + 1
  if (taken.has(i)) i = 1
  while (taken.has(i) || d.rows.some((row) => row.name === prefix + i)) i++
  const row = { name: prefix + i, z, pos: freeSpot(d, tom) }
  if (tom) d.rows.splice(d.nt++, 0, row)
  else {
    d.rows.push(row)
    d.nc++
  }
  return z
}
function saveLayout(d, keepPrevious = false) {
  if (
    !validLayout(d) ||
    (keepPrevious && !sameLayout(layout, d) && !savePref('previousLayout', positionedLayout(layout))) ||
    !savePref('layout', d)
  ) {
    alert(
      t(
        'Could not save your kit layout on this PC.',
        'Der Aufbau konnte auf diesem PC nicht gespeichert werden.',
      ),
    )
    return false
  }
  layout = d
  return true
}
function displayX(d, x) {
  return d.left ? 800 - x : x
}
function stagePads(d = positionedLayout(layout)) {
  const stage = ({ z, name, pos }, cym) =>
    drum(phys(z), displayX(d, pos[0]), pos[1], pos[2], z, padLabel(name), cym)
  const fixed = (z) => stage({ z, name: pads[phys(z)], pos: d.fixed[z] }, z === 9)
  return (
    d.rows
      .slice(0, d.nt)
      .map((r) => stage(r, false))
      .join('') +
    fixed(1) +
    d.rows
      .slice(d.nt)
      .map((r) => stage(r, true))
      .join('') +
    fixed(9)
  )
}
