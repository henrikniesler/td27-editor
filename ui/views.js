'use strict'
const btn = (action, label, x = '', cls = '', tip = '', off = false, extra = '') =>
  '<button type="button" class="' +
  cls +
  '" data-do="' +
  action +
  '" data-x="' +
  esc(x) +
  '"' +
  (tip ? ' title="' + esc(tip) + '" aria-label="' + esc(tip) + '"' : '') +
  (off ? ' disabled' : '') +
  ' ' +
  extra +
  '>' +
  label +
  '</button>'
const ib = (a, i, tip, x = '', off = false, cls = '') => btn(a, ico(i), x, 'square ' + cls, tip, off)
const opt = (v, s, sel) =>
  '<option value="' + esc(v) + '" ' + (sel ? 'selected' : '') + '>' + esc(s) + '</option>'
const selector = (key, items, x, cls = '') =>
  '<select aria-label="' +
  esc(key) +
  '" data-pick="' +
  key +
  '" class="' +
  cls +
  '">' +
  items.map((s, i) => opt(i, s, i === x)).join('') +
  '</select>'
const seg = (key, items, x) =>
  '<div class="seg">' + items.map((s, i) => btn(key, esc(s), i, i === x ? 'active' : '')).join('') + '</div>'
const head = (s, m = '') => '<div class="head"><h3>' + s + '</h3>' + m + '</div>'
const zoneselect = () =>
  selector(
    'zone',
    count(24, (z) => zoneLabel(z)),
    S.z,
  )
const liveLock = () => S.live && !link.arm
const toggle = (v) => '<span class="toggle ' + (v ? 'on' : '') + '"><i></i></span>'
function renderNav() {
  let tabs = [
    ['kit', t('Drum Kit', 'Drumkit')],
    ['mix', 'Mixer'],
    ['fx', t('Effects', 'Effekte')],
    ['set', t('Set Lists', 'Setlisten')],
    ['samples', 'Samples'],
    ['sys', 'System'],
  ]
  $('#nav').innerHTML =
    '<div class="brand"><div>' +
    ico('wave', 23) +
    '</div>TD-27 <span>Editor</span></div><nav>' +
    tabs
      .map(([a, s]) =>
        btn(
          'tab',
          ico(a === 'set' ? 'list' : a === 'samples' ? 'sample' : a, 18) + s,
          a,
          S.tab === a ? 'active' : '',
        ),
      )
      .join('') +
    '</nav><div class="space"></div>' +
    btn(
      'vst',
      ico('keys', 17) + 'VSTi',
      '',
      'plug vstLaunch ' + (vi.state === 'ready' ? 'online' : vi.state),
    ) +
    btn(
      'connect',
      '<i class="led ' +
        (S.live ? 'green' : '') +
        '"></i>' +
        (S.live ? 'TD-27 USB / MIDI' : t('Connect MIDI', 'MIDI verbinden')),
      '',
      'plug',
    ) +
    btn(
      'lang',
      S.lang.toUpperCase() + ico('down', 12),
      '',
      'lang',
      t('Auf Deutsch wechseln', 'Switch to English'),
    ) +
    ib('help', 'help', t('Help', 'Hilfe'))
}
function renderBar() {
  let i = S.kit,
    k = K(),
    b = db[k.c]
  $('#bar').innerHTML =
    ib('prev', 'left', t('Previous kit', 'Voriges Kit'), '', i === 0) +
    ib('next', 'right', t('Next kit', 'Nächstes Kit'), '', i === 99) +
    '<div class="kitid">' +
    padNum(i + 1) +
    '</div><div class="kitname"><strong>' +
    esc(titleOf(i)) +
    '</strong><small>' +
    esc(textAt(b, 16, 1, 12) || t('Drum kit', 'Drumkit')) +
    '</small></div>' +
    ib('rename', 'edit', t('Edit kit name', 'Kit umbenennen'), '', liveLock() || !b) +
    '<span class="split"></span>' +
    btn('tempo', '<b>♩</b> ' + (b ? val(b, 46, 4) : '—') + ' BPM', '', 'plain') +
    '<div class="space"></div>' +
    (S.live
      ? btn(
          'arm',
          ico('lock') + (link.arm ? t('Live write', 'Live schreiben') : t('Read only', 'Nur Lesen')),
          '',
          link.arm ? 'warn' : '',
        ) + ib('read', 'reload', t('Read this page from the module', 'Diese Seite vom Modul lesen'))
      : btn(
          'compare',
          compare ? compare.side + ' ↔ ' + (compare.side === 'B' ? 'A' : 'B') : 'A / B',
          '',
          compare ? 'lit' : '',
          t('Compare versions of this kit', 'Kit-Versionen vergleichen'),
        )) +
    ib('undo', 'undo', t('Undo', 'Rückgängig') + ' · Ctrl+Z', '', !undo.length) +
    ib('redo', 'redo', t('Redo', 'Wiederholen') + ' · Ctrl+Y', '', !redo.length) +
    '<span class="split"></span>' +
    ib('copy', 'clone', t('Copy kit', 'Kit kopieren')) +
    btn(
      'tools',
      ico('sys', 16) + '<span>' + t('Tools', 'Werkzeuge') + '</span>',
      '',
      'toolLaunch',
      t('Tools', 'Werkzeuge'),
    ) +
    btn('files', ico('folder') + t('Library', 'Bibliothek')) +
    btn('save', ico('save') + t('Save kit', 'Kit sichern'), '', 'primary')
}
function renderStatus() {
  $('#status').innerHTML =
    '<i class="led ' +
    (S.live || vi.state === 'ready' ? 'green' : '') +
    '"></i><strong>' +
    (S.live ? 'TD-27  ·  ID ' + (link.dev + 1) : vi.state === 'ready' ? 'VSTi LIVE' : 'OFFLINE') +
    '</strong><span class="split"></span><span class="desc">' +
    (S.live
      ? t('Active kit ', 'Aktives Kit ') +
        padNum(liveKit + 1) +
        ' · ' +
        (link.arm
          ? t('Writing directly to the module', 'Direkte Änderungen am Modul')
          : t('Write protection on', 'Schreibschutz aktiv'))
      : (S.source === 'demo' ? t('Demo settings', 'Demowerte') : t('Local project', 'Lokales Projekt')) +
        ' · ' +
        (vi.state === 'ready'
          ? t('Pad preview', 'Pad-Vorschau')
          : window.usbStudio?.previewKit()?.masks[S.z]
            ? t('Recorded kit · WAV', 'Kit-Aufnahme · WAV')
            : t('Synthesized preview', 'Synthetische Vorschau'))) +
    (vi.state === 'ready'
      ? ' · <b class="instOn">VSTi · ' + esc(vi.switching ? 'Kit ' + vi.switching + '…' : vi.name) + '</b>'
      : '') +
    '</span>' +
    '<div class="space"></div><span class="meter"><i id="level"></i></span><span id="vel">' +
    esc(nameZ(S.z)) +
    '  ' +
    S.vel +
    '</span><span class="split"></span>' +
    (window.rehearsalLog?.active
      ? btn('rehearsal', ico('check', 14) + 'Test', '', 'runLaunch', t('Return to rehearsal test', 'Zurück zum Proberaumtest'))
      : '') +
    btn(
      'display',
      ico('display', 15) + t('Live display', 'Live-Anzeige'),
      '',
      'screenLaunch',
      t('TD-27 live data', 'TD-27-Livedaten'),
      false,
      'aria-controls="moduleDisplay"',
    ) +
    btn(
      'usb',
      ico('wave', 15) + (window.usbStudio?.state.online ? 'USB · MON' : 'USB Audio'),
      '',
      'usbLaunch ' + (window.usbStudio?.state.online ? 'online' : ''),
    ) +
    btn('monitor', 'MIDI  ↓ ' + link.inCount + '   ↑ ' + link.outCount, '', 'plain') +
    '<span class="split"></span>v0.36.0'
  let busyEl = $('#busy')
  if (link.busy && !busyEl) {
    busyEl = document.createElement('div')
    busyEl.id = 'busy'
    busyEl.innerHTML =
      '<div class="busybox"><strong id="progress">' +
      esc(S.busy) +
      '</strong><div><i id="progressbar"></i></div>' +
      btn('stop', t('Stop', 'Stopp')) +
      '</div>'
    document.body.appendChild(busyEl)
  }
  if (!link.busy) busyEl?.remove()
  window.usbStudio?.state.refreshCapture?.()
  window.moduleDisplay?.refresh()
  window.rehearsal?.refresh?.()
}
function render() {
  let scrollers = $$('[data-scroll]'),
    loc = Object.fromEntries(scrollers.map((n) => [n.dataset.scroll, n.scrollTop]))
  prep()
  window.wiringPlan?.refresh()
  window.setPlayer?.sync()
  document.documentElement.lang = S.lang
  renderNav()
  renderBar()
  renderStatus()
  const root = $('#main')
  root.className = 'page-' + S.tab
  if (S.tab === 'samples') {
    if (root.dataset.samples !== S.lang) {
      root.innerHTML = ''
      root.dataset.samples = S.lang
      window.renderSamples(root)
    }
    return
  }
  delete root.dataset.samples
  let missing = currentKeys().some((a) => !db[a])
  root.innerHTML = missing
    ? '<div class="empty"><div>' +
      ico('usb', 40) +
      '<h2>' +
      t('Read settings from TD-27', 'Einstellungen vom TD-27 einlesen') +
      '</h2>' +
      btn('read', ico('dl') + t('Read now', 'Jetzt einlesen'), '', 'primary') +
      '</div></div>'
    : { kit: kitView, mix: mixView, fx: fxView, set: setView, sys: sysView }[S.tab]()
  for (let n of $$('[data-scroll]')) n.scrollTop = loc[n.dataset.scroll] || 0
  if ($('#kitList')) {
    fillKitList()
    let active = $('#kitList .chosen')
    if (
      active &&
      (active.offsetTop < $('#kitList').scrollTop ||
        active.offsetTop > $('#kitList').scrollTop + $('#kitList').clientHeight - 36)
    )
      active.scrollIntoView({ block: 'nearest' })
  }
}
function fillKitList() {
  let a = $('#kitList'),
    q = S.q.toLowerCase(),
    list = kits.filter(
      ({ i }) =>
        (!S.favOnly || S.favs.includes(i)) && (padNum(i + 1) + ' ' + titleOf(i)).toLowerCase().includes(q),
    )
  const kitButton = (i) => {
    const name = titleOf(i),
      number = padNum(i + 1),
      instrument = window.kitInstruments?.get(i)?.instrument
    return btn(
      'kit',
      '<small>' + number + '</small><span>' + esc(name) + '</span>' + (instrument ? ico('keys', 14) : ''),
      i,
      instrument ? 'viLinked' : '',
      instrument ? number + ' · ' + name + ' · VSTi · ' + instrument.name : '',
    )
  }
  a.innerHTML =
    list
      .map(
        ({ i }) =>
          '<div class="slot ' +
          (S.kit === i ? 'chosen' : '') +
          '">' +
          kitButton(i) +
          ib('star', 'star', t('Favorite', 'Favorit'), i, false, S.favs.includes(i) ? 'starred' : '') +
          '</div>',
      )
      .join('') || '<p class="note">' + t('No matching kits', 'Keine passenden Kits') + '</p>'
  $('#kitCount').textContent = list.length
}
function kitView() {
  let k = K(),
    b = db[Ka()]
  return (
    '<aside class="library">' +
    head(
      t('Drum kits', 'Drumkits') + ' <small id="kitCount"></small>',
      ib('filter', 'star', t('Show favorites', 'Favoriten anzeigen'), '', false, S.favOnly ? 'starred' : ''),
    ) +
    '<div class="search">' +
    ico('search', 16) +
    '<input autocomplete="off" id="kitSearch" value="' +
    esc(S.q) +
    '" placeholder="' +
    t('Find kit…', 'Kit suchen…') +
    '"></div><div id="kitList" data-scroll="kits"></div>' +
    (S.live
      ? btn('names', ico('dl') + t('Read all names', 'Alle Namen laden'), '', 'libraryBottom')
      : btn('open', ico('folder') + t('Import…', 'Importieren…'), '', 'libraryBottom')) +
    '</aside>' +
    '<section class="canvas"><div class="tools">' +
    btn('auto', ico('pin') + t('Select by hit', 'Anschlagwahl') + toggle(S.auto), '', 'plain') +
    '<div class="space"></div>' +
    layoutButton(true) +
    '<div class="space"></div>' +
    ico('sound') +
    t('Velocity', 'Anschlag') +
    '<input aria-label="Velocity" type="range" min="1" max="127" id="velocity" value="' +
    S.velocity +
    '"><b id="vv">' +
    S.velocity +
    '</b></div>' +
    drums() +
    '<div class="aux">' +
    btn('arrange', ico('move', 16) + t('Arrange', 'Anordnen')) +
    ib('showPlan', 'plan', t('Wiring plan', 'Belegungsplan')) +
    btn('layout', ico('mix', 16) + t('Kit layout', 'Kit-Aufbau') + ' · ' + layout.nt + ' + ' + layout.nc) +
    zoneselect() +
    '</div>' +
    '<div class="canvasBottom">' +
    btn('kitSettings', ico('mix') + t('Kit settings', 'Kit-Parameter')) +
    btn('padLearn', ico('wave') + t('MIDI Learn', 'Pad anlernen')) +
    '<div class="space"></div><span class="playHelp">' +
    t('Click to play · Drag to move', 'Klick zum Hören · Ziehen zum Verschieben') +
    '</span><kbd class="playHelp">' +
    t('Space', 'Leertaste') +
    '</kbd></div></section>' +
    '<aside class="inspect"><div class="inshead"><div class="row"><i class="marker"></i><h2>' +
    esc(nameZ(S.z)) +
    '</h2><div class="space"></div>' +
    seg(
      'rim',
      count(starts[S.pad + 1] - starts[S.pad], (j) => zoneName(starts[S.pad] + j)),
      S.z - starts[S.pad],
    ) +
    '</div>' +
    (S.pad >= 9 || routingSplit(layout, S.z)
      ? '<small class="connection">' +
        zoneText(S.z) +
        (routingSplit(layout, S.z) ? ' · SPLIT' : '') +
        '</small>'
      : '') +
    '<div class="layers">' +
    [0, 1]
      .map((l) => btn('layer', l ? 'Sub ' + (db[Ca()][7] ? '●' : '○') : 'Main', l, S.l === l ? 'active' : ''))
      .join('') +
    '</div>' +
    '<div class="instrument">' +
    btn(
      'instrument',
      '<div><small>' +
        esc(groupOf(b)) +
        ' &nbsp; / &nbsp; ' +
        padNum(val(b, 0, 4) + b[8]) +
        '</small><strong>' +
        esc(instName(b)) +
        '</strong></div>' +
        ico('down', 16),
    ) +
    ib('play', 'play', t('Play pad', 'Pad spielen')) +
    '</div></div>' +
    '<div class="smalltabs">' +
    [
      ['sound', 'V-Edit'],
      ['layer', t('Layer', 'Layer')],
      ['shaper', 'Transient'],
      ['send', t('Routing', 'Routing')],
    ]
      .map(([key, label]) => btn('section', label, key, S.sel === key ? 'active' : ''))
      .join('') +
    '</div>' +
    '<div class="insbody" data-scroll="ins' +
    S.sel +
    S.pad +
    '">' +
    inspector() +
    '</div><div class="insfoot">' +
    btn('eq', 'EQ / Comp') +
    btn('midiNote', 'MIDI · ' + (midiNote(db, k, S.z) === 128 ? 'Off' : midiNote(db, k, S.z))) +
    '</div></aside>'
  )
}
function format(f, v) {
  let name = f.special?.[v] ?? f.labels?.[v - f.min]
  if (name != null) return name
  if (f.name === 'Pan') return (v < 0 ? 'L' : 'R') + Math.abs(v)
  let x = v * (f.scale ?? 1) + (f.shift ?? 0)
  return +x.toFixed(3) + (f.unit ? ' ' + f.unit : '')
}
const fld = (a, o) => fields(a, db, S.model).find((v) => v.o === o)
function control(a, f, style = '', label = '') {
  if (!f) return ''
  let { o, min, max } = f,
    v = readField(db[a], f),
    s = esc(label || f.name),
    id =
      ' data-addr="' + a + '" data-off="' + o + '" aria-label="' + s + '" ' + (liveLock() ? 'disabled' : '')
  let r = clamp((v - min) / (max - min || 1), 0, 1),
    valTxt = esc(format(f, v))
  let slider =
    '<input class="param" type="range" ' +
    id +
    ' min="' +
    min +
    '" max="' +
    max +
    '" value="' +
    v +
    '" step="1" style="--pct:' +
    100 * r +
    '%">'
  if (style === 'knob')
    return (
      '<label class="knob field"><span>' +
      s +
      '</span><div class="dial">' +
      knobSvg(r) +
      slider +
      '</div><output>' +
      valTxt +
      '</output></label>'
    )
  if (style === 'fader')
    return '<label class="fader field"><div>' + slider + '</div><output>' + valTxt + '</output></label>'
  let widget
  if (f.labels && max - min === 1 && f.labels[0] === 'OFF' && f.labels[1] === 'ON')
    widget = '<button class="param bool" ' + id + ' data-v="' + (1 - v) + '">' + toggle(v) + '</button>'
  else if (f.labels)
    widget =
      '<select class="param" ' +
      id +
      '>' +
      f.labels.map((x, i) => opt(i + min, x, i + min === v)).join('') +
      '</select>'
  else widget = '<div class="sl">' + slider + '<output>' + valTxt + '</output></div>'
  return '<div class="field settings"><span title="' + s + '">' + s + '</span>' + widget + '</div>'
}
function panel(a, filter = () => true) {
  return fields(a, db, S.model)
    .filter(filter)
    .map((f) => control(a, f))
    .join('')
}
function inspector() {
  let a = Ka(),
    v = Va(),
    c = Ca(),
    id = val(db[a], 0, 4)
  let sub = S.l ? control(c, fld(c, 7)) : ''
  if (S.sel === 'layer')
    return (
      panel(c, (f) => [7, 8, 9, 42, 2, 3].includes(f.o)) +
      head(t('Sub instrument', 'Zweites Instrument')) +
      btn('subPick', esc(instName(db[Ka(1)])) + ico('down'), '', 'wide')
    )
  if (S.sel === 'shaper') return panel(a, (f) => [9, 10, 11, 13, 15, 17, 25, 26].includes(f.o))
  if (S.sel === 'send') return panel(c, (f) => [24, 28, 33, 37, 41, 5, 6, 29, 31, 32].includes(f.o))
  let vf = fields(v, db).filter(
    (f) =>
      !(
        (/^Low /.test(f.name) && id > 10) ||
        (f.name === 'Overtone' && id > 115) ||
        (/^Ping/.test(f.name) && ![346, 348, 349, 351].includes(id))
      ),
  )
  let knobs = [
    [a, fld(a, 4)],
    [c, fld(c, 0)],
    ...vf
      .filter((f) => ['Tuning', 'Muffling', 'Size', 'Pitch', 'Decay'].includes(f.name))
      .slice(0, 2)
      .map((f) => [v, f]),
  ]
  if (vf.length === 0) knobs.push([a, fld(a, 19)], [a, fld(a, 18)])
  return (
    sub +
    '<div class="knobs">' +
    knobs.map(([addr, f]) => control(addr, f, 'knob')).join('') +
    '</div>' +
    vf
      .filter((f) => !knobs.some((pair) => pair[1] === f))
      .map((f) => control(v, f))
      .join('') +
    '<details><summary>' +
    t('Pitch & decay', 'Tonhöhe & Ausklang') +
    '</summary>' +
    panel(a, (f) => [18, 19, 23].includes(f.o)) +
    '</details>'
  )
}
function mixView() {
  let channels =
    S.mixZone === 0
      ? layoutChannels()
      : pads.map((name, i) => ({ name, z: starts[i] + S.mixZone - 1 })).filter((r, i) => r.z < starts[i + 1])
  let names = [t('Main level', 'Main-Pegel'), t('Sub level', 'Sub-Pegel'), 'Room', 'Overhead', 'MFX']
  return (
    '<section class="page">' +
    head(
      t('Mixer', 'Mixer'),
      seg('mixMode', names, S.mix) +
        seg('mixZone', ['Layout', 'Head / Bow', 'Rim / Edge', 'Bell'], S.mixZone),
    ) +
    '<div class="mix">' +
    count(channels.length + 1, (i) => {
      let master = i === channels.length,
        z = master ? 0 : channels[i].z,
        a = master ? K().c : S.mix < 2 ? Ka(S.mix, z) : K().common[z],
        o = master ? 28 : [4, 4, 33, 37, 24][S.mix]
      let index = selectedBase(z)
      return (
        '<div class="strip ' +
        (master ? 'master' : index === selectedBase() ? 'hot' : '') +
        '" data-zone="' +
        index +
        '" data-hit="' +
        (master ? -1 : phys(z)) +
        '">' +
        (master ? '<b>Kit</b>' : btn('mixHit', esc(channels[i].name), z, 'track', zoneText(z))) +
        (master ? '<div class="knob"></div>' : control(K().common[z], fld(K().common[z], 0), 'knob')) +
        control(a, fld(a, o), 'fader') +
        (!S.live
          ? master
            ? '<div class="ms" style="height:26px"></div>'
            : '<div class="ms">' +
              btn('mute', 'M', index, S.mute.has(index) ? 'lit' : '', 'Mute') +
              btn('solo', 'S', index, S.solo.has(index) ? 'lit' : '', 'Solo') +
              '</div>'
          : '') +
        btn('stripFx', 'EQ', master ? 99 : z) +
        '</div>'
      )
    }).join('') +
    '</div><p class="note">' +
    (S.live
      ? t(
          'Select a channel name to audition. Edits apply to the selected zone.',
          'Kanalname zum Vorhören anklicken. Änderungen betreffen die gewählte Zone.',
        )
      : t(
          'M / S affect the offline preview only. Click the channel name to listen.',
          'M / S wirken auf die Offline-Vorschau. Zum Vorhören Kanalnamen anklicken.',
        )) +
    '</p></section>'
  )
}
function graph(a) {
  const fs = fields(a, db).filter((f) => /Gain/.test(f.name)),
    freq = fields(a, db).filter((f) => /Freq/.test(f.name))
  const pts = fs.map((f, i) => {
    let b = db[a],
      s = format(freq[i], readField(b, freq[i]))
    return [clamp(Math.log10((parseFloat(s) * (s.includes('k') ? 1000 : 1)) / 20) / 3, 0, 1), readField(b, f)]
  })
  let path = count(201, (i) => {
    let y = pts.reduce((s, [x, v]) => s + v * Math.exp(-((x - i / 200) ** 2) * 55), 0)
    return (i ? 'L' : 'M') + i * 4 + ' ' + (75 - clamp(y, -18, 18) * 3.8)
  }).join(' ')
  return (
    '<div class="graph"><svg viewBox="0 0 800 150" preserveAspectRatio="none"><path d="' +
    path +
    ' L800 150 L0 150Z" fill="#ff75471c"/><path d="' +
    path +
    '" stroke="#ff8758" stroke-width="2.5" fill="none"/></svg><div>20 Hz<span>200 Hz</span><span>2 kHz</span>20 kHz</div></div>'
  )
}
function fxView() {
  let k = K(),
    tabs = ['Pad EQ', 'Pad Comp', 'MFX 1', 'MFX 2', 'MFX 3', 'Room', 'Overhead', 'Master EQ', 'Master Comp']
  let a = [Ca(), Pa(), ...k.fx, k.room, k.oh, k.eq, k.comp][S.fx]
  return (
    '<section class="page">' +
    head(t('Effects', 'Effekte'), zoneselect() + ib('play', 'play', t('Play pad', 'Pad spielen'))) +
    '<div class="workspace"><aside>' +
    tabs.map((s, i) => btn('fx', s + ico('right', 13), i, i === S.fx ? 'chosen' : '')).join('') +
    '</aside><article data-scroll="fx' +
    S.fx +
    '">' +
    head(tabs[S.fx] + (S.fx < 2 ? ' · ' + (S.fx === 1 ? pads[S.pad] : zoneText(S.z)) : '')) +
    ([0, 7].includes(S.fx)
      ? graph(a) + '<small>' + t('Illustrative gain curve', 'Schematische Pegelkurve') + '</small>'
      : '') +
    '<div class="grid">' +
    panel(a, (f) => S.fx !== 0 || (f.o >= 13 && f.o <= 22)) +
    '</div></article></div></section>'
  )
}
function sysView() {
  let tabs = [
      'Trigger · Analog',
      'Trigger · Bank',
      'Trigger · Digital',
      'Kit MIDI',
      t('Outputs', 'Ausgänge'),
      'Control',
      'Click',
      'USB / Mix In',
    ],
    x = S.sys
  let a = x < 3 ? trigger[S.bank][[S.pad + 1, 0, 13 + S.dig][x]] : x === 3 ? K().m : setup[x - 4]
  let tools =
    x < 3
      ? selector(
          'bank',
          count(8, (i) => 'Bank ' + (i + 1)),
          S.bank,
        )
      : ''
  if (x === 0) tools += selector('pad', pads, S.pad)
  if (x === 2)
    tools +=
      selector(
        'dig',
        count(12, (i) => 'Digital ' + (i + 1)),
        S.dig,
      ) +
      selector(
        'model',
        [t('Choose model', 'Modell wählen'), ...Object.keys(DIGITAL_PARAMS)],
        Object.keys(DIGITAL_PARAMS).indexOf(S.model) + 1,
      )
  return (
    '<section class="page">' +
    head('System', tools) +
    '<div class="workspace"><aside>' +
    tabs.map((s, i) => btn('sys', s + ico('right', 13), i, i === x ? 'chosen' : '')).join('') +
    '</aside><article data-scroll="sys' +
    x +
    '">' +
    head(tabs[x] + (x === 1 ? ' · ' + esc(textAt(db[a], 16, 2)) : '')) +
    (x === 2
      ? '<p class="note">' +
        t(
          'Digital numbers follow registration order. Check the model on the module before editing.',
          'Nummern folgen der Registrierung. Vor dem Bearbeiten Modell am Modul prüfen.',
        ) +
        '</p>'
      : '') +
    '<div class="grid">' +
    panel(a) +
    '</div></article></div></section>'
  )
}
function songCaption(id, i) {
  const info = window.songs?.get(i)
  const kit = padNum(id + 1) + ' &nbsp; ' + esc(titleOf(id))
  const bpm = info?.bpm ? ' · ' + info.bpm + ' BPM' : ''
  if (!info?.title && !info?.notes && !bpm) return kit
  return (
    esc(info.title || titleOf(id)) +
    bpm +
    '<small>' +
    kit +
    (info.notes ? ' · ' + esc(info.notes) : '') +
    '</small>'
  )
}
function setView() {
  let a = sets[S.set],
    b = db[a],
    steps = stepsOf(b),
    name = textAt(b, 12, 2)
  return (
    '<section class="page">' +
    head(
      t('Set lists', 'Setlisten'),
      S.live
        ? btn('getList', t('Copy to offline', 'Lokal sichern')) +
            btn(
              'sendList',
              t('Use offline list', 'Lokale Liste laden'),
              '',
              '',
              '',
              liveLock() || !offline[a],
            ) +
            btn('readLists', ico('dl') + t('Read all lists and kit names', 'Alle Listen und Kitnamen lesen'))
        : '',
    ) +
    '<div class="workspace"><aside data-scroll="lists">' +
    sets
      .map((x, i) =>
        btn(
          'list',
          padNum(i + 1, 2) + '  ' + esc(textAt(db[x], 12, 2) || (S.live ? '—' : 'Set ' + padNum(i + 1, 2))),
          i,
          S.set === i ? 'chosen' : '',
        ),
      )
      .join('') +
    '</aside><article data-scroll="steps' +
    S.set +
    '">' +
    head(
      esc(name) + ' · ' + steps.length + ' / 32',
      ib('listName', 'edit', t('Rename', 'Umbenennen')) +
        btn('tool', ico('folder') + t('Sync', 'Abgleich'), 'songs') +
        btn('tool', ico('check') + 'Soundcheck', 'check') +
        btn('tool', ico('play') + t('Stage', 'Bühne'), 'stage', 'primary', '', !steps.length),
    ) +
    '<div id="setPlayer"></div>' +
    '<p class="note">' +
    t('Drag steps to reorder. Press ▶ to select a kit.', 'Schritte zum Sortieren ziehen. ▶ wählt das Kit.') +
    '</p>' +
    '<div class="stepAdd"><select id="stepKit">' +
    kits.map((k) => opt(k.i, padNum(k.i + 1) + '  ' + titleOf(k.i), k.i === S.kit)).join('') +
    '</select>' +
    btn(
      'addStep',
      ico('plus') + t('Add kit', 'Kit hinzufügen'),
      '',
      'primary',
      '',
      steps.length >= 32 || liveLock(),
    ) +
    '</div>' +
    steps
      .map(
        (id, i) =>
          '<div class="step" data-step="' +
          i +
          '" draggable="' +
          !liveLock() +
          '"><span class="drag">⠿</span><small>' +
          padNum(i + 1, 2) +
          '</small><strong>' +
          songCaption(id, i) +
          '</strong><div class="space"></div>' +
          ib('songEdit', 'edit', t('Song, tempo and notes', 'Song, Tempo und Notizen'), i) +
          ib('goStep', 'play', t('Select kit', 'Kit auswählen'), i) +
          ib('moveUp', 'up', t('Move up', 'Nach oben'), i, i === 0 || liveLock()) +
          ib('moveDown', 'down', t('Move down', 'Nach unten'), i, i === steps.length - 1 || liveLock()) +
          ib('removeStep', 'close', t('Remove', 'Entfernen'), i, liveLock()) +
          '</div>',
      )
      .join('') +
    '</article></div></section>'
  )
}
