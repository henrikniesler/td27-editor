'use strict'
let layoutTab = 'padmap'
function wiringTabs() {
  const n = routingPairs.filter((z) => routingSplit(draft, z)).length
  return (
    '<div class="wireTabs row">' +
    [
      ['padmap', 'kit', 'Pads'],
      ['wiring', 'mix', t('Inputs', 'Eingänge') + ' · 2× Mono'],
      ['rear', 'rear', t('Rear panel', 'Rückseite')],
      ['plan', 'plan', t('Wiring plan', 'Belegungsplan')],
    ].map(([id, icon, name]) => btn(id, ico(icon, 16) + name, '', layoutTab === id ? 'lit' : 'plain')).join('') +
    '<span class="space"></span><small>' +
    n +
    ' ' +
    t(n === 1 ? 'split input' : 'split inputs', n === 1 ? 'geteilter Eingang' : 'geteilte Eingänge') +
    '</small></div>'
  )
}
function padRoutingOptions(z) {
  const zones = routingZones(draft)
  if (!zones.includes(z)) zones.push(z)
  return zones
    .map((x) =>
      opt(
        x,
        zoneText(x) + (routingSplit(draft, x) ? ' · ' + (routingPairs.includes(x) ? 'A' : 'B') : ''),
        x === z,
      ),
    )
    .join('')
}
function wireName(i, source = draft) {
  const name = padLabel(source.rows[i].name)
  const base = i < source.nt ? 'Tom ' + (i + 1) : t('Cymbal ', 'Becken ') + (i + 1 - source.nt)
  if (!name) return base
  const duplicate = source.rows.some((r, j) => i !== j && padLabel(r.name) === name)
  return duplicate ? name + ' (' + base + ')' : name
}
function paintWiring(message = '', error = false, focus = '') {
  const root = $('#layoutPanel')
  const scroll = $('.wireTable')?.scrollTop ?? 0
  const allowed = routingZones(draft)
  const label = (h) => pads[phys(h)].toUpperCase()
  function jack(z) {
    const current = draft.rows.findIndex((r) => r.z === z)
    const addresses = draft.rows
      .map((r, i) => {
        const origin = routingSplit(draft, r.z) ? zoneText(r.z) : pads[phys(r.z)]
        return opt(i, wireName(i) + (i === current ? '' : '   ·   ' + origin), i === current)
      })
      .join('')
    return (
      '<select aria-label="' +
      esc(zoneText(z)) +
      '" data-jack="' +
      z +
      '" ' +
      (!addresses || !allowed.includes(z) ? 'disabled ' : '') +
      (current === -1 ? 'class="vacant"' : '') +
      '>' +
      (current === -1 ? '<option disabled selected value="">' + t('Free', 'Frei') + '</option>' : '') +
      addresses +
      '</select>'
    )
  }
  function socket(h) {
    const pair = routingSplit(draft, h)
    const single = h === 15 ? t('3 zones', '3 Zonen') : t('1 pad', '1 Pad')
    const mode =
      h === 15
        ? '<span class="wireFixed">' + ico('lock', 13) + single + '</span>'
        : '<select aria-label="' +
          label(h) +
          ' ' +
          t('mode', 'Modus') +
          '" data-input-mode="' +
          h +
          '">' +
          opt('single', single, !pair) +
          opt('pair', '2× Mono', pair) +
          '</select>'
    const legacy = h === 15 && !allowed.includes(h)
    const b = legacy
      ? t('See Pads', 'Siehe Pads')
      : h === 15
        ? 'Edge / Bell'
        : h === 11 || h === 13
          ? 'Edge'
          : 'Rim'
    return (
      '<div class="wireRow ' +
      (pair ? 'paired' : '') +
      '"><strong><i></i>' +
      label(h) +
      '</strong>' +
      mode +
      jack(h) +
      (pair
        ? jack(h + 1)
        : '<span class="wireSecondary">' + (legacy ? '' : ico('lock', 12)) + b + '</span>') +
      '</div>'
    )
  }
  const intro = t(
    'Select a pad to move it. Assigning to an occupied slot swaps both pads.',
    'Pad zum Verschieben auswählen. Bei belegten Plätzen tauschen die beiden Pads.',
  )
  root.innerHTML =
    wiringTabs() +
    '<p class="wireHint' +
    (error ? ' warn' : '') +
    '" role="status">' +
    esc(message || intro) +
    '</p>' +
    '<div class="wireRow wireHeading"><span>' +
    t('Input', 'Eingang') +
    '</span><span>' +
    t('Connection', 'Anschluss') +
    '</span><span>A · Head / Bow</span><span>B · Rim / Edge</span></div>' +
    '<div class="wireTable">' +
    routingHeads.map(socket).join('') +
    '</div>' +
    '<div class="wireFoot"><span>' +
    ico('lock', 12) +
    ' Kick · Snare · Hi-Hat</span>' +
    '<span>' +
    t('Fixed assignments', 'Feste Zuordnungen') +
    '</span></div>' +
    '<p class="note">' +
    t(
      '2× Mono uses separate sounds on A and B. Use only with a compatible analog input and splitter. Trigger settings are shared. This map leaves module settings and sounds unchanged.',
      '2× Mono nutzt getrennte Sounds auf A und B. Nur für passende analoge Eingänge und Splitter. Beide Pads teilen die Trigger-Einstellungen. Die Zuordnung ändert keine Modulwerte oder Sounds.',
    ) +
    '</p><div class="row">' +
    layoutButton() +
    '<span class="space"></span>' +
    btn('close', t('Cancel', 'Abbrechen')) +
    btn('layoutSave', t('Apply layout', 'Aufbau übernehmen'), '', 'primary') +
    '</div>'
  $('.wireTable').scrollTop = scroll
  if (focus) $(focus)?.focus({ preventScroll: true })
}
document.addEventListener('change', (e) => {
  if (layoutTab !== 'wiring' || !dlg.open || !$('#layoutPanel')) return
  const el = e.target
  if (el.hasAttribute('data-input-mode')) {
    const h = Number(el.dataset.inputMode)
    const pair = el.value === 'pair'
    const res = routingMode(draft, h, pair)
    const focus = '[data-input-mode="' + h + '"]'
    if (!res.ok) {
      const row = res.error === 'merge' ? wireName(res.index) : 'B'
      return paintWiring(
        t(
          'Move ' +
            row +
            ' to a free input before switching to one pad. Enable 2× Mono on another input if necessary.',
          row + ' zuerst an einen freien Eingang legen. Bei Bedarf dort vorher 2× Mono wählen.',
        ),
        true,
        focus,
      )
    }
    draft = res.layout
    return paintWiring(
      pads[phys(h)] +
        ' · ' +
        (pair
          ? t('A and B can now be assigned separately.', 'A und B sind jetzt getrennt belegbar.')
          : t('One pad with both zones.', 'Ein Pad mit beiden Zonen.')),
      false,
      focus,
    )
  }
  if (!el.hasAttribute('data-jack') || el.value === '') return
  const i = Number(el.value),
    z = Number(el.dataset.jack)
  const old = draft.rows[i].z,
    other = draft.rows.findIndex((r) => r.z === z)
  const focus = '[data-jack="' + z + '"]'
  const res = routingMove(draft, i, z, true)
  if (!res.ok)
    return paintWiring(
      t('Choose a free input for this pad.', 'Für dieses Pad einen freien Eingang wählen.'),
      true,
      focus,
    )
  draft = res.layout
  paintWiring(
    wireName(i) +
      ' → ' +
      zoneText(z) +
      (other >= 0 && other !== i ? '     ·     ' + wireName(other) + ' → ' + zoneText(old) : ''),
    false,
    focus,
  )
})
