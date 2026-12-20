'use strict'
// Original schematic, viewed from behind. See TD-27 Reference Manual p. 10.
// Physical USB sockets are independent of digital trigger registration numbers.
window.rearPanel = (() => {
  const loom = new Map([
    [0, 'KIK'],
    [1, 'SNR'],
    [3, 'T1'],
    [5, 'T2'],
    [7, 'T3'],
    [9, 'HH + HHC'],
    [11, 'CR1'],
    [15, 'RD + RDB'],
  ])
  const jacks = [22, 20, 18, 13]
  const heads = [...loom.keys(), ...jacks]
  const ports = ['usb3', 'usb2', 'usb1']
  const socket = (h) => pads[phys(h)].toUpperCase()
  const lead = (h) => loom.get(h) ?? socket(h)
  const usb = (mode) => ports.includes(mode)
  const portName = (mode) => 'Digital ' + mode.slice(-1)
  const assigned = (mode) => heads.find((h) => cableMode(draft, h) === mode)
  const cable = (mode) =>
    usb(mode)
      ? portName(mode)
      : {
          split: '2× Mono',
          mono: 'Mono · TS',
          stereo: 'Stereo · TRS',
          '': t('Unspecified', 'Offen'),
        }[mode]
  const physical = (h) => (usb(cableMode(draft, h)) ? cableMode(draft, h) : loom.has(h) ? 'loom' : String(h))
  const path = (h) => (usb(cableMode(draft, h)) ? 'USB · ' + portName(cableMode(draft, h)) : lead(h))
  const root = () => $('#layoutPanel')
  const active = () => dlg.open && rearOpen && !!$('#rearMap')
  let selected, emptyPort
  const jack = (x, y, label, special = '') => `<g transform="translate(${x} ${y})">
    <text y="-32">${label}</text><circle r="23" fill="#141820" stroke="#131519" stroke-width="2"/>
    <path d="M-22 0 -11 -19 11 -19 22 0 11 19 -11 19Z" fill="url(#rearMetal)" stroke="#d4dae0"/>
    <circle r="15.5" fill="#343a41" stroke="#171b1f" stroke-width="2"/>
    <circle r="11.5" fill="#040506" stroke="#626770"/>${special}</g>`
  function drawing() {
    const midi = (x, label) => `<g transform="translate(${x} 71)"><text y="-38">${label}</text>
      <circle r="32" fill="#080a0c" stroke="#555961" stroke-width="3"/><circle r="25" fill="#23262d" stroke="#454a51" stroke-width="2"/>
      <path d="M-5 -23H5V-14H-5Z" fill="#07090b"/>${count(5, (i) => `<circle transform="rotate(${i * 45})" cx="16" r="4" fill="black"/>`).join('')}</g>`
    function overlay(id, x, y, w, height, label, h) {
      const inUse = h !== undefined && physical(h) === id && occupants(h).some((x) => x.used)
      const title = label + (inUse ? ' · ' + summary(h) : '')
      return `<button type="button" data-port="${id}" class="rearSocket ${inUse ? 'wired' : ''}" aria-label="${esc(title)}" title="${esc(title)}" style="left:${x / 10}%;top:${y / 2.3}%;width:${w / 10}%;height:${height / 2.3}%"></button>`
    }
    const xs = [582, 653, 724, 795]
    return `<div id="rearMap">
      <svg viewBox="0 0 1000 230" role="img" aria-label="${t('TD-27 viewed from behind', 'TD-27 von hinten')}">
        <defs>
         <linearGradient id="rearMetal" x2="0.35" y2="1"><stop stop-color="#f6fbff"/><stop offset="0.37" stop-color="#8f949b"/><stop offset="0.65" stop-color="#50545d"/><stop offset="1" stop-color="#ccd2d9"/></linearGradient>
         <linearGradient id="rearCase" x2="0" y2="1"><stop stop-color="#40464e"/><stop offset="0.2" stop-color="#30353c"/><stop offset="1" stop-color="#22262d"/></linearGradient>
        </defs>
        <path d="M4 5H996V143L895 223H105L4 143Z" stroke="#0c1013" stroke-width="6" fill="url(#rearCase)"/>
        <path d="M8 9H992M10 15H990" stroke="#626971"/>
        ${[28, 972].flatMap((x) => [34, 129].map((y) => `<circle cx="${x}" cy="${y}" r="8" fill="#14181d" stroke="#61666c"/><path d="M${x - 4} ${y}h8m-4 -4v8" stroke="#4d5256" stroke-width="2"/>`)).join('')}
        <text x="84" y="46">DC IN</text><rect x="61" y="57" width="46" height="46" rx="6" fill="#141619" stroke="#50555b"/>
        <circle cx="84" cy="80" r="16" fill="#060708" stroke="#757a81"/><circle cx="84" cy="80" r="4" fill="#999"/>
        <text x="155" y="46">POWER</text><rect x="122" y="60" width="66" height="42" rx="4" fill="#0e1012" stroke="#4a5056"/>
        <path d="M130 67H180V94H130Z" fill="#353a41" stroke="#73797c"/><path d="M140 80h10" stroke="#ccc" stroke-width="2"/><circle cx="165" cy="80" r="5" stroke="#ccc" fill="none"/>
        ${midi(249, 'OUT/THRU')}${midi(363, 'IN')}
        <text x="306" y="79">MIDI</text>
        ${['MIX IN', '2', '1', 'R', 'L/MONO', 'PHONES'].map((l, i) => jack(511 + i * 71, 81, l)).join('')}
        <text x="617" y="31">DIRECT OUT</text><text x="759" y="31">MASTER OUT</text>
        <text x="166" y="163" class="rearModel">TD-27</text>
        <path d="M224 124H294M410 124H462M544 124H630M747 124H826" stroke="#9da4b1"/>
        <text x="352" y="128">DIGITAL TRIGGER IN</text>
        ${ports
          .map(
            (p, i) => `<g transform="translate(${264 + i * 86} 180)">
        <text y="-32">${p[3]}</text><rect x="-32" y="-16" width="64" height="32" rx="2" fill="#0c0e0e" stroke="url(#rearMetal)" stroke-width="4"/>
        <rect x="-26" y="2" width="52" height="10" rx="2" fill="#9da0a4"/>
        ${count(4, (n) => `<path d="M${n * 12 - 18} 3v5" stroke="#eac697" stroke-width="4"/>`).join('')}</g>`,
          )
          .join('')}
        <text x="689" y="128">TRIGGER IN</text>
        ${jack(511, 180, 'FOOT SW')}${jacks.map((h, i) => jack(xs[i], 180, socket(h))).join('')}
        <rect x="854" y="168" width="24" height="15" rx="4" stroke="#696f76" fill="#0b0e12"/>
      </svg>
      ${ports.map((p, i) => overlay(p, 225 + i * 86, 155, 78, 50, portName(p), assigned(p))).join('')}
      ${jacks.map((h, i) => overlay(String(h), xs[i] - 29, 151, 58, 58, lead(h), h)).join('')}
    </div>`
  }
  function occupants(h) {
    const fixed = [0, 1, 9].includes(h)
    const zones = routingSplit(draft, h)
      ? [h, h + 1]
      : h === 15
        ? draft.rows.filter((r) => phys(r.z) === phys(h)).map((r) => r.z)
        : [h]
    return (zones.length ? zones : [h]).map((z) => {
      const i = draft.rows.findIndex((r) => r.z === z)
      return {
        z,
        used: fixed || i >= 0,
        name: fixed ? pads[phys(h)] : i < 0 ? t('Free', 'Frei') : wireName(i),
      }
    })
  }
  function summary(h) {
    return occupants(h)
      .map((x) => x.name)
      .join(' + ')
  }
  function card(h) {
    const m = cableMode(draft, h)
    const used = occupants(h).some((x) => x.used)
    const label = summary(h)
    return `<button type="button" data-rear="${h}" class="rearCard ${m === 'split' ? 'dual' : usb(m) ? 'digital' : ''} ${used ? '' : 'free'}"
      title="${esc(path(h) + ' · ' + label + ' · ' + cable(m))}">
      <span><b>${esc(path(h))}</b><small>${usb(m) ? lead(h) : cable(m)}</small></span><strong>${esc(label)}</strong></button>`
  }
  function reset() {
    const h = starts[phys(S.z)]
    selected = heads.includes(h) ? h : 1
    emptyPort = null
  }
  function paint(error = '') {
    const el = root()
    el.innerHTML =
      wiringTabs() +
      `<div class="rearGrid">
      <div id="rearInputs">${drawing()}
        <div class="rearCaption"><span>TRIGGER IN</span><small>${t('Rear jacks · 6.35 mm', 'Rückseite · 6,35 mm')}</small></div>
        <div class="rearRow">${jacks.map(card).join('')}</div>
        <div class="rearCaption" id="rearLoom"><span>TRIGGER INPUT</span>
        <svg viewBox="0 0 80 22" width="66" height="20" aria-hidden="true"><path d="M2 2H78L73 20H7Z" stroke="currentColor" stroke-width="2" fill="#11161b"/>
        ${count(25, (i) => `<circle cx="${i < 13 ? 10 + i * 5 : 12.5 + (i - 13) * 5}" cy="${i < 13 ? 8 : 14}" r="1.6" fill="currentColor"/>`).join('')}</svg>
        <small>${t('Underside · DB-25 harness', 'Unterseite · DB-25-Kabelbaum')}</small></div>
        <div class="rearRow">${[...loom.keys()].map(card).join('')}</div>
      </div>
      <aside id="rearDetail"></aside></div>
      <footer class="row">${layoutButton()}<small id="rearStatus" role="status"></small><span class="space"></span>
      ${btn('close', t('Cancel', 'Abbrechen'))}${btn('layoutSave', t('Apply layout', 'Aufbau übernehmen'), '', 'primary')}</footer>`
    highlight()
    message(error)
  }
  function message(error) {
    const el = $('#rearStatus')
    el.textContent =
      error ||
      t('Layout plan only. Check cables on the module.', 'Anschlussplan des Aufbaus. Kabel am Modul prüfen.')
    el.classList.toggle('warn', !!error)
  }
  function routeInfo(h, mode) {
    if (usb(mode))
      return t(
        'Use this USB-A trigger port. Leave ' +
          lead(h) +
          ' unused. Check the digital assignment on the TD-27. The port number is independent of the digital registration number.',
        'USB-A-Triggerbuchse nutzen. ' +
          lead(h) +
          ' frei lassen. Die Zuordnung am TD-27 prüfen. Buchse und digitale Registriernummer sind unabhängig.',
      )
    if (mode === 'split')
      return t(
        'Use a compatible trigger splitter. Both mono pads share sensitivity. Change the pad assignments under Inputs.',
        'Passenden Trigger-Splitter nutzen. Beide Mono-Pads teilen sich die Empfindlichkeit. Die Zuordnung änderst du unter Eingänge.',
      )
    const help =
      h === 9
        ? t('HH for the pad, HHC for pedal control.', 'HH fürs Pad, HHC für die Pedalsteuerung.')
        : h === 15
          ? t(
              'For an analog three-zone ride use RD and RDB (bell).',
              'Für ein analoges Drei-Zonen-Ride RD und RDB (Glocke) nutzen.',
            )
          : loom.has(h)
            ? t('Follow the label on the cable harness.', 'Beschriftung am Kabelbaum beachten.')
            : t('Use a separate cable on the rear panel.', 'Eigenes Kabel an der Rückseite verwenden.')
    return (
      help +
      ' ' +
      (mode === 'mono'
        ? t('TS has one insulating ring.', 'TS hat einen Isolierring.')
        : mode === 'stereo'
          ? t(
              'TRS has two insulating rings. Available zones depend on the pad.',
              'TRS hat zwei Isolierringe. Die Zonen hängen vom Pad ab.',
            )
          : t(
              'Choose the actual pad connection. MIDI alone cannot identify its plug.',
              'Wähle die Anschlussart am Pad. Über MIDI ist der Stecker nicht erkennbar.',
            ))
    )
  }
  function plug(mode) {
    const ts = mode === 'mono',
      digital = usb(mode)
    if (!mode) return ''
    if (mode === 'split')
      return `<svg width="200" height="50" viewBox="0 0 200 50" role="img" aria-label="TRS → 2 × TS">
      <path d="M56 25H79Q93 25 99 16T115 12H130M79 25Q93 25 99 34T115 38H130" fill="none" stroke="#718192" stroke-width="5"/>
      <path d="M2 25 9 20 15 23 19 20H43V30H19L15 27 9 30Z" fill="#c6d1de"/>
      <path d="M21 20V30M33 20V30" stroke="#14191e" stroke-width="3"/>
      <rect x="42" y="16" width="27" height="18" rx="3" fill="#475666"/>
      ${['A', 'B']
        .map(
          (side, i) => `<g transform="translate(126 ${i ? 38 : 12})">
        <rect x="-5" y="-9" width="25" height="18" rx="3" fill="#475666"/>
        <path d="M20 -5H41L46 -2 52 -5 59 0 52 5 46 2 41 5H20Z" fill="#c6d1de"/>
        <path d="M39 -5V5" stroke="#14191e" stroke-width="3"/>
        <text x="4" y="4" fill="white" font-size="12">${side}</text>
      </g>`,
        )
        .join('')}</svg>`
    return `<svg width="155" height="32" viewBox="0 0 174 36" aria-hidden="true">
     <path d="M1 18H42" stroke="#73818e" stroke-width="9"/>
     <rect x="28" y="6" width="56" height="24" rx="4" fill="#404853" stroke="#798490"/>
     ${count(4, (i) => `<path d="M${35 + i * 6} 9v18" stroke="#232930" stroke-width="3"/>`).join('')}
     ${
       digital
         ? `<path d="M84 6H134V30H84Z" fill="#c6d1de"/><path d="M104 12h9M104 24h9" stroke="#252932" stroke-width="5"/>`
         : `<path d="M84 10H143L151 14 160 10 170 16V20L160 26 151 22 143 26H84Z" fill="#c6d1de"/>
       <path d="M140 10v16${ts ? '' : 'M116 10v16'}" stroke="#10161d" stroke-width="5"/>`
     }
     </svg>`
  }
  function highlight(hit) {
    const h = selected,
      detail = $('#rearDetail')
    const port = emptyPort || physical(h)
    for (const el of root().querySelectorAll('[data-rear]'))
      el.setAttribute('aria-pressed', String(!emptyPort && +el.dataset.rear === h))
    for (const el of root().querySelectorAll('[data-port]'))
      el.setAttribute('aria-pressed', String(el.dataset.port === port))
    $('#rearLoom').classList.toggle('picked', port === 'loom')
    const hint = t('Pad connection', 'Pad-Anschluss')
    if (emptyPort) {
      detail.innerHTML = `<small>DIGITAL TRIGGER IN</small><h2>${portName(port)}</h2>
      <label>${t('Assign an input', 'Eingang zuordnen')}<select id="rearAssign">${opt('', t('Free', 'Frei'), true)}
      ${heads
        .filter(
          (i) => !routingSplit(draft, i) && !usb(cableMode(draft, i)) && occupants(i).some((x) => x.used),
        )
        .map((i) => opt(i, socket(i) + ' · ' + summary(i), false))
        .join('')}</select></label>
      <p>${t('Choose a compatible digital pad. This records the plan in the layout. Assign it on the TD-27 as well.', 'Passendes Digital-Pad wählen. Der Aufbau speichert den Plan. Das Pad auch am TD-27 zuweisen.')}</p>`
      return
    }
    const m = cableMode(draft, h)
    const options = [
      '',
      'mono',
      'stereo',
      ...(routingPairs.includes(h) ? ['split'] : []),
      ...ports
        .slice()
        .reverse()
        .filter((p) => assigned(p) === undefined || p === m),
    ]
    const names = occupants(h)
      .map(
        (x) =>
          `<div class="rearPad ${x.z === hit ? 'struck' : ''}"><b>${esc(x.name)}</b>${m === 'split' ? '<span>' + (x.z === h ? 'A · Tip' : 'B · Ring') + '</span>' : h === 15 && x.z !== 15 ? zoneName(x.z) : ''}</div>`,
      )
      .join('')
    detail.innerHTML = `<small>${usb(m) ? 'DIGITAL TRIGGER IN' : loom.has(h) ? 'DB-25 · ' + socket(h) : 'TRIGGER IN'}</small>
      <h2>${esc(path(h))}</h2>${names}
      <label>${hint}<select id="cableMode">${options.map((x) => opt(x, cable(x), x === m)).join('')}</select></label>
      ${plug(m)}<p>${routeInfo(h, m)}</p>
      ${m === 'split' ? btn('wiring', ico('mix', 14) + t('Assign pads', 'Pads zuweisen')) : ''}`
  }
  function choose(h, hit) {
    selected = h
    emptyPort = null
    highlight(hit)
    message()
  }
  function change(h, mode) {
    let d = structuredClone(draft)
    if ((mode === 'split') !== routingSplit(d, h)) {
      const res = routingMode(d, h, mode === 'split')
      if (!res.ok)
        return paint(
          t('Move the second pad under Inputs first.', 'Zweites Pad zuerst unter Eingänge verschieben.'),
        )
      d = res.layout
    }
    if (mode !== 'split' && !cableSet(d, h, mode))
      return paint(t('Check the input assignment.', 'Eingangszuordnung prüfen.'))
    selected = h
    emptyPort = null
    draft = d
    paint()
    $('#cableMode')?.focus({ preventScroll: true })
  }
  document.addEventListener('click', (e) => {
    if (!active()) return
    const el = e.target.closest('[data-port],[data-rear]')
    if (!el) return
    if (!el.dataset.port) return choose(+el.dataset.rear)
    const p = el.dataset.port
    if (!usb(p)) return choose(+p)
    const h = assigned(p)
    if (h !== undefined) return choose(h)
    emptyPort = p
    highlight()
    message()
  })
  document.addEventListener('change', (e) => {
    if (!active()) return
    if (e.target.id === 'cableMode') change(selected, e.target.value)
    if (e.target.id === 'rearAssign' && e.target.value && emptyPort) change(+e.target.value, emptyPort)
  })
  function midi(note, ch) {
    if (!active() || S.kit !== liveKit || $('#rearDetail select:focus')) return
    const zones = matchHits(hw, kits[liveKit], note, ch, link.ch)
    if (zones.length !== 1) return
    const z = zones[0],
      h = starts[phys(z)]
    const targets = occupants(h)
    const row = targets.find((x) => x.z === z) || (targets.length === 1 ? targets[0] : null)
    if (!row?.used) return
    choose(h, row.z)
    $('#rearStatus').textContent =
      'MIDI · ' + row.name + '  →  ' + path(h) + (routingSplit(draft, h) ? (z === h ? ' · A' : ' · B') : '')
  }
  return { reset, paint, midi }
})()
