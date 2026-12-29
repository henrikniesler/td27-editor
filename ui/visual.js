'use strict'
const icons = {
  plan: 'M6 3H3v4h4V3H6M7 5h6v14H7M3 17h4v4H3ZM13 12h4M17 10h4v4h-4Z',
  print: 'M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6zM17 11h1',
  display: 'M3 4H21V17H3ZM7 21H17M12 17V21M6 11H9L11 7L13 14L15 10H18',
  rear: 'M2 5H22V19H2ZM6 10H10M6 14H10M14 10H15M18 10H19M14 14H15M18 14H19',
  keys: 'M2 5h20v14H2zM7 5v8H5V5m7 0v8h-2V5m8 0v8h-2V5M6 13v6m5-6v6m6-6v6',
  move: 'M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  wave: 'M3 9v6 M7.5 5v14 M12 2v20 M16.5 6v12 M21 9v6',
  kit: 'M3 8a9 4 0 1 0 18 0a9 4 0 1 0-18 0 M3 8v9a9 4 0 0 0 18 0V8 M4 10l4 9 4-7 4 7 4-9 M2 2l12 6M22 2L10 8',
  mix: 'M5 3v6m0 4v8 M12 3v12m0 4v2 M19 3v3m0 4v11 M2 9h6v4H2zM9 15h6v4H9zM16 6h6v4h-6z',
  fx: 'M2 12h3l3-9 5 18 3-13 3 8 2-4h1',
  list: 'M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1',
  sample: 'M3 11v2 M6 7v10 M9 3v18 M12 8v8 M15 5v14 M18 9v6 M21 11v2',
  sys: 'M4 4h16v6H4zM4 14h16v6H4zM7 7h1M7 17h1M15 7h2M15 17h2',
  usb: 'M12 21V3M9 5l3-3 3 3M12 15l6-4V8M12 18l-6-4V9M5 8a1 1 0 1 0 2 0a1 1 0 1 0-2 0 M17 6h2v2h-2z M10 20a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  search: 'M3 10a7 7 0 1 0 14 0a7 7 0 1 0-14 0M15 15l6 6',
  star: 'M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  down: 'M5 9l7 7 7-7',
  up: 'M5 15l7-7 7 7',
  reload: 'M20 5v6h-6M20 11a8 8 0 1 0-2 7',
  save: 'M4 3h12l5 5v13H3V3z M8 3v6h8V3M7 21v-8h10v8',
  folder: 'M3 18V5h7l3 3h8v3 M3 19l3-8h16l-3 8z',
  clone: 'M8 8h12v13H8z M4 16H3V3h12v2',
  undo: 'M4 5v7h7M4 12Q8 5 15 7t5 12',
  redo: 'M20 5v7h-7M20 12Q16 5 9 7T4 19',
  edit: 'M4 16L16 4l4 4L8 20l-5 1z M13 7l4 4',
  play: 'M6 4l13 8-13 8z',
  close: 'M5 5l14 14M19 5L5 19',
  plus: 'M4 12h16M12 4v16',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  help: 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0 M9 9a3 3 0 1 1 4 3q-1 0-1 2M12 17v.3',
  sound: 'M3 9h4l5-4v14l-5-4H3z M16 9q3 3 0 6M19 6q6 6 0 12',
  dl: 'M4 16v4h16v-4 M12 3v12m-5-5 5 5 5-5',
  check: 'M4 12l5 5L20 6',
  pin: 'M12 2v3M12 19v3M2 12h3M19 12h3M5 12a7 7 0 1 0 14 0a7 7 0 1 0-14 0 M11 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0',
  more: 'M5 12h.2M12 12h.2M19 12h.2',
}
function ico(k, s = 17) {
  return (
    '<svg class="ico" width="' +
    s +
    '" height="' +
    s +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' +
    (k === 'more' ? 4 : 1.75) +
    '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' +
    icons[k] +
    '"/></svg>'
  )
}
function drum(p, x, y, r, z = starts[p], name = pads[p], cym = p >= 5 && p < 9) {
  let lugs = count(
    p === 1 ? 10 : 8,
    (i) => '<i style="transform:rotate(' + (360 * i) / (p === 1 ? 10 : 8) + 'deg)"></i>',
  ).join('')
  const body = cym
    ? '<div class="metal"><div class="bell"></div></div>'
    : '<div class="silver"><div class="skin"></div>' + lugs + '</div>'
  return (
    '<button class="roundpad ' +
    (cym ? 'cym' : 'drum') +
    (p === 5 ? ' hat' : '') +
    (p === 1 ? ' sn' : '') +
    (z === selectedBase() ? ' picked' : '') +
    '" title="' +
    esc(zoneText(z)) +
    '" data-hit="' +
    p +
    '" data-zone="' +
    z +
    '" data-do="zonepad" data-x="' +
    z +
    '" style="left:' +
    x / 8 +
    '%;top:' +
    y / 5.2 +
    '%;width:' +
    r / 4 +
    '%" aria-label="' +
    esc(name) +
    '">' +
    body +
    '<span>' +
    esc(name) +
    '</span></button>'
  )
}
function footboard([x, y, r], kick) {
  const top = Math.min(382, y + (kick ? 218 : r - 54))
  return (
    '<g transform="translate(' +
    x +
    ' ' +
    top +
    ') rotate(' +
    (kick ? 6 : -16) +
    ')">' +
    '<path d="M-19 0H19L15 119Q0 128-15 119Z" fill="#12171e" stroke="#525961" stroke-width="2"/>' +
    '<path d="M-17 8Q0 2 17 8L10 100Q0 106-10 100Z" fill="#303941" stroke="#88929a" stroke-width="2"/>' +
    '<path d="M-10 17L-5 86M10 17L5 86M0 24V91" stroke="#161c22" stroke-width="3"/>' +
    '<path d="M-12 109H12M-12 116H12" stroke="#525b65" stroke-width="3"/>' +
    '<rect x="-20" width="40" height="5" rx="1" fill="#9ea7b0"/></g>'
  )
}
function drums(cfg = layout) {
  const d = positionedLayout(cfg)
  const [x, y, r] = d.fixed[0]
  return (
    '<div class="stage' +
    (d.graphite ? ' graphite' : '') +
    '"><div class="rack">' +
    '<svg viewBox="0 0 800 520" class="stands" aria-hidden="true" ' +
    (d.left ? 'style="transform:scaleX(-1)"' : '') +
    '>' +
    '<g fill="none" stroke-linecap="round">' +
    ['#080c11', '#283039', '#66717c', '#363d43']
      .map(
        (c, i) =>
          '<path d="M86 305 Q95 146 275 131 Q467 106 616 131 Q746 162 666 401" stroke="' +
          c +
          '" stroke-width="' +
          [19, 15, 9, 5][i] +
          '"/>',
      )
      .join('') +
    footboard(d.fixed[0], true) +
    footboard(d.fixed[9], false) +
    '</g></svg>' +
    '<button class="kick ' +
    (S.pad === 0 ? 'picked' : '') +
    '" data-hit="0" data-zone="0" data-do="pad" data-x="0" style="left:' +
    displayX(d, x) / 8 +
    '%;top:' +
    y / 5.2 +
    '%;width:' +
    r / 4 +
    '%;height:' +
    (r * 1.44) / 5.2 +
    '%"><b></b><span>Kick</span></button>' +
    stagePads(d) +
    '</div></div>'
  )
}
function knobSvg(r) {
  const arc = (r, frac) => {
    let a = ((135 + 270 * frac) * Math.PI) / 180
    return (
      'M ' +
      (32 - r * 0.7071) +
      ' ' +
      (32 + r * 0.7071) +
      ' A ' +
      r +
      ' ' +
      r +
      ' 0 ' +
      (frac > 2 / 3 ? 1 : 0) +
      ' 1 ' +
      (32 + r * Math.cos(a)) +
      ' ' +
      (32 + r * Math.sin(a))
    )
  }
  return (
    '<svg viewBox="0 0 64 64"><path d="' +
    arc(28, 1) +
    '" stroke="#424c56" stroke-width="3" fill="none"/><path d="' +
    arc(28, Math.max(0.0001, r)) +
    '" stroke="currentColor" stroke-width="3.1" fill="none"/><g transform="rotate(' +
    (-135 + 270 * r) +
    ' 32 32)"><circle cx="32" cy="32" r="22.8" stroke="#05080b" fill="#222932"/><circle cx="32" cy="32" r="19" stroke="#59616b" fill="#333d47"/><path d="M32 13v9" stroke="#f8f9fa" stroke-width="2.6"/></g></svg>'
  )
}
