'use strict'
// Always project the current draft. Neither the wiring sheet nor a PDF owns routing data.
window.wiringPlan = (() => {
  const digital = (mode) => mode.startsWith('usb')
  const active = () => dlg.open && layoutTab === 'plan' && !!$('#layoutPanel .planSheet')
  const groupOfInput = (h, mode) => digital(mode) ? 2 : triggerLoom.has(h) ? 1 : 0
  let selected, lastSheet, exporting = false

  function rows(source, data, k) {
    const d = positionedLayout(source)
    const midi = data[k.m]
    const note = (offset) => {
      if (!full(k.m, midi)) return null
      const bytes = midi.slice(offset, offset + 4)
      if (bytes.length !== 4 || bytes.some((x) => x > 15)) return null
      const n = val(midi, offset, 4)
      return n <= 128 ? n : null
    }
    const ride = d.rows.filter(({ z }) => phys(z) === phys(15)).map((r) => r.z)
    const legacy = ride.some((z) => z !== 15)
    const list = []
    for (const h of routingCableHeads) {
      const mode = cableMode(d, h)
      const split = mode === 'split'
      const branches = split ? [h, h + 1] : h === 15 && legacy ? ride : [h]
      for (const z of branches) {
        const index = d.rows.findIndex((r) => r.z === z)
        const fixed = [0, 1, 9].includes(z)
        const used = fixed || index >= 0
        const part = h === 15 && legacy
        const branch = split ? (z === h ? 'A' : 'B') : ''
        const single = split || part || mode === 'mono'
        const zones = used ? (single ? [z] : count(starts[phys(h) + 1] - h, (i) => h + i)) : []
        const notes = zones.map((zone) => note(noteAt[zone]))
        const position = used ? padPosition(d, z) : null
        const instrument = k.inst[0][z]
        const lead = digital(mode) ? 'Digital ' + mode.slice(-1) : h === 15 && mode === 'mono' ? 'RD' : triggerLead(h)
        const hasSound = used && full(instrument, data[instrument])
        list.push({
          z, h, mode, used, lead, branch, zones,
          group: groupOfInput(h, mode),
          name: fixed ? pads[phys(z)] : used ? wireName(index, d) : t('Free', 'Frei'),
          pos: position ? [displayX(d, position[0]), position[1], position[2]] : null,
          cym: z === 9 || index >= d.nt,
          connection: part ? zoneName(z) : digital(mode) ? triggerSocket(h)
            : split ? (z === h ? 'A · Tip' : 'B · Ring')
            : mode === 'mono' ? 'Mono · TS' : mode === 'stereo' ? 'Stereo · TRS'
            : used ? t('Unspecified', 'Offen') : '—',
          notes: notes.includes(null) ? [] : notes,
          extra: h === 9 ? [note(52), note(56), note(60)] : h === 1 ? [note(16), note(12)] : [],
          sound: hasSound ? instName(data[instrument]) : '—',
          family: hasSound ? groupOf(data[instrument]) : '',
        })
      }
    }
    return list.sort((a, b) => a.group - b.group || (a.group === 2 ? a.mode.localeCompare(b.mode) : a.z - b.z))
  }

  const formatNotes = (notes) =>
    notes.map((v) => v == null ? '—' : v === 128 ? t('Off', 'Aus') : v).join(' / ') || '—'
  const color = (r) => r.branch ? 'pair' : digital(r.mode) ? 'usb' : r.group === 0 ? 'auxIn' : 'harness'
  const input = (r) => r.lead + (r.branch ? ' ' + r.branch : '')
  const describe = (r) => [r.name, r.lead, r.connection, r.sound, 'MIDI ' + formatNotes(r.notes)].join(' · ')
  // Paint labels after every shell. Move labels, never pads, if the player stacked pads.
  function diagram(used) {
    const labels = []
    const pads = used.map((r) => {
      const [x, y, radius] = r.pos
      const ry = r.z === 0 ? radius * .72 : radius
      const marks = r.cym
        ? [.42, .75, .86].map((s) => `<circle r="${radius * s}" class="planGroove"/>`).join('')
        : count(8, (j) => `<circle cx="${Math.cos(j * Math.PI / 4) * radius * .89}" cy="${Math.sin(j * Math.PI / 4) * ry * .89}" r="2.7" class="planBolt"/>`).join('')
      return `<g class="planPad ${r.cym ? 'bronze' : 'head'}" data-plan-z="${r.z}" transform="translate(${x} ${y})">
        <title>${esc(describe(r))}</title>
        <ellipse rx="${radius}" ry="${ry}" class="planSkin"/>
        <ellipse rx="${radius * .82}" ry="${ry * .82}" class="planRing"/>${marks}
      </g>`
    })
    for (const r of used) {
      const [cx, cy, radius] = r.pos
      const label = input(r).replace('Digital ', 'D').replace('HH + HHC', 'HH')
        .replace('RD + RDB', 'RD').replace('CRASH ', 'CR').replace('AUX ', 'AUX')
      const w = clamp(Math.max(label.length * 15, r.name.length * 10) + 12, 72, Math.min(120, radius * 2))
      let best = Infinity, pos
      for (let y = clamp(cy, 27, 493) % 8; y <= 493; y += 8) {
        if (y < 27 || Math.abs(y - cy) >= best) continue
        for (let x = cx % 8; x <= 800 - w / 2; x += 8) {
          if (x < w / 2) continue
          const distance = Math.hypot(x - cx, y - cy)
          if (distance >= best || labels.some((p) => Math.abs(x - p.x) < (w + p.w) / 2 + 4 && Math.abs(y - p.y) < 58)) continue
          best = distance
          pos = { x, y }
        }
      }
      labels.push({ r, label, w, ...(pos || { x: cx, y: cy }), line: best > 30 })
    }
    const lines = labels.map(({ r, x, y, line }) => line
      ? `<path class="planLeader" d="M${r.pos[0]} ${r.pos[1]}L${x} ${y}"/>` : '')
    const tags = labels.map(({ r, label, x, y, w }) => {
      const name = Array.from(r.name).length > 10 ? Array.from(r.name).slice(0, 9).join('') + '…' : r.name
      const fit = name.length * 15 > w - 8 ? ` textLength="${w - 10}" lengthAdjust="spacingAndGlyphs"` : ''
      const size = (s, max) => Math.min(max, (w - 8) / (s.length * .65))
      return `<g class="planTag ${color(r)}" data-plan-z="${r.z}" transform="translate(${x} ${y})">
        <title>${esc(describe(r))}</title>
        <rect x="${-w / 2}" y="-26" width="${w}" height="52" rx="8"/>
        <text y="-4" font-size="${size(label, 23)}">${esc(label)}</text>
        <text y="17" font-size="${size(name, 19)}"${fit}>${esc(name)}</text>
      </g>`
    })
    return [...pads, ...lines, ...tags].join('')
  }

  function tableRow(r) {
    const fields = [r.lead, r.connection, r.name, r.sound, formatNotes(r.notes)]
    const cells = fields.map((s) => '<span>' + esc(s) + '</span>').join('')
    return `<button type="button" class="planRow ${color(r)}" data-plan-z="${r.z}"
      title="${esc(describe(r))}" ${r.used ? '' : 'disabled'}>${cells}</button>`
  }

  function planName() {
    if (draftPreset && sameLayout(draftPreset.layout, draft)) return draftPreset.name
    if (sameLayout(layout, draft)) return currentLayoutName() || t('Custom layout', 'Eigener Aufbau')
    return matchingItem(draft, presetItems())?.name || t('Custom layout', 'Eigener Aufbau')
  }
  function sheet(list) {
    const k = K()
    const title = ['Kit ' + padNum(S.kit + 1), titleOf(S.kit), textAt(db[k.c], 16, 1, 12)].filter(Boolean).join(' · ')
    const source = S.live ? 'TD-27' : S.source === 'demo' ? t('Demo settings', 'Demowerte') : 'Offline'
    const groups = [t('Rear jacks', 'Einzelbuchsen') + ' · TRIGGER IN',
      t('Cable harness', 'Kabelbaum') + ' · DB-25', 'DIGITAL TRIGGER IN']
    const sections = groups.map((group, i) => {
      const groupRows = list.filter((r) => r.group === i)
      return groupRows.length ? '<div class="planGroup">' + group + '</div>' + groupRows.map(tableRow).join('') : ''
    }).join('')
    const used = list.filter((r) => r.used)
    const sn = list.find((r) => r.z === 1), hh = list.find((r) => r.z === 9)
    const more = [
      sn.mode !== 'mono' && 'X-Stick / Brush ' + formatNotes(sn.extra),
      (hh.mode === 'mono' ? t('Hi-hat closed', 'Hi-Hat zu') + ' ' + formatNotes([hh.extra[0]])
        : t('Hi-hat closed', 'Hi-Hat zu') + ' ' + formatNotes(hh.extra.slice(0, 2))),
      t('Pedal ', 'Pedal ') + formatNotes(hh.extra.slice(2)),
    ].filter(Boolean).join('  ·  ')
    const hints = []
    const pair = list.filter((r) => r.branch)
    if (pair.length === 2) {
      const parts = pair.map((r) => {
        const name = r.family && !r.name.toUpperCase().includes(r.family) ? ' (' + r.family + ')' : ''
        return r.branch + ' → ' + r.name + name
      })
      hints.push(pair[0].lead + ' · ' + parts.join('   /   '))
    }
    if (pair.length)
      hints.push(t('2× mono splitter · A = tip (head/bow), B = ring (rim/edge). One zone per pad, shared sensitivity.',
        '2× Mono mit Trigger-Splitter · A = Tip (Head/Bow), B = Ring (Rim/Edge). Eine Zone je Pad, gemeinsame Empfindlichkeit.'))
    const digitalInputs = list.filter((r) => digital(r.mode)).map((r) => triggerLead(r.h))
    if (digitalInputs.length)
      hints.push(t('Check DIGITAL ASSIGN on the TD-27. Leave these analog leads free', 'DIGITAL ASSIGN am TD-27 prüfen. Diese Analoganschlüsse frei lassen') + ' · ' + digitalInputs.join(', '))
    const analog = [
      !digital(hh.mode) && t('HH for the pad, HHC for pedal control', 'HH fürs Pad, HHC fürs Pedal'),
      used.some((r) => r.h === 15 && !digital(r.mode) && r.mode !== 'mono') && t('RD for ride, RDB for bell', 'RD fürs Ride, RDB für die Glocke'),
    ].filter(Boolean)
    if (analog.length) hints.push(analog.join(' · '))
    if (used.some((r) => !r.mode)) hints.push(t('Unspecified = cable unknown. Set TS, TRS or Digital on the Rear panel tab.', 'Offen = Kabel unbekannt. TS, TRS oder Digital unter Rückseite festlegen.'))
    if (used.some((r) => !r.notes.length)) hints.push(t('Read or load the kit for missing MIDI notes.', 'Für fehlende MIDI-Noten das Kit lesen oder laden.'))
    return `<div class="planHeading"><div>
      <strong>${esc(planName())}</strong>
      <span>${esc(title)} · ${source}</span></div>
      <b>${used.length} Pads · ${draft.nt} Toms · ${draft.nc} ${t('cymbals', 'Becken')} + Hi-Hat</b>
    </div>
    <div class="planBody"><div class="planLeft">
      <div class="planMap">
      <svg viewBox="-5 -5 810 530" role="img" aria-label="${t('Drummer’s view', 'Spieleransicht')}">
        ${diagram(used)}
      </svg></div>
      <div class="planHints">${hints.map((s) => '<div>' + esc(s) + '</div>').join('')}</div>
    </div>
    <div class="planList">
      <div class="planColumns"><span>${t('Input', 'Eingang')}</span><span>${t('Cable / zone', 'Kabel / Zone')}</span>
      <span>Pad</span><span>${t('Main sound', 'Hauptklang')}</span><span>MIDI</span></div>
      ${sections}
      <div class="planExtra">${esc(more)}</div>
    </div></div>
    <div class="planPrintNote">TD-27 · ${t('Wiring plan · Verify the physical cables and both sides of any splitter at the kit.',
      'Belegungsplan · Kabel und beide Splitterzweige am Set prüfen.')}</div>`
  }

  function status(message) {
    if (active()) $('#planStatus').textContent = message
  }
  function select(z, hit = false) {
    const row = lastSheet.find((r) => r.used && r.z === z)
    selected = row?.z
    for (const el of $$('#layoutPanel [data-plan-z]')) {
      const match = +el.dataset.planZ === selected
      el.classList.toggle('picked', match)
      if (el.matches('button')) el.setAttribute('aria-pressed', String(match))
    }
    status(row ? (hit ? 'MIDI  ·  ' : '') + describe(row)
      : t('Select a pad or row to locate its cable. Check the physical connections at the module.',
          'Pad oder Zeile anklicken, um das Kabel zu finden. Tatsächliche Anschlüsse am Modul prüfen.'))
  }
  function refresh(force = false) {
    if (!active()) return
    const list = rows(draft, db, K())
    const body = sheet(list)
    const container = $('.planSheet')
    if (!force && container.planContent === body) return
    container.classList.toggle('compactPlan', list.length >= 16 || list.filter((r) => r.name.length > 15).length > 4)
    container.planContent = body
    container.dataset.slot = S.kit
    container.innerHTML = body
    lastSheet = list
    select(selected)
  }
  function paint() {
    selected = undefined
    $('#layoutPanel').innerHTML = wiringTabs() +
      '<div class="planSheet"></div><div id="planStatus" role="status"></div><div class="row planButtons">' +
      layoutButton() + '<span class="space"></span>' +
      '<button type="button" id="planPrint">' + ico('print') + t('Print', 'Drucken') + '</button>' +
      '<button type="button" id="planPdf">' + ico('dl') + t('Save PDF', 'PDF speichern') + '</button>' +
      btn('close', t('Cancel', 'Abbrechen')) +
      btn('layoutSave', t('Apply layout', 'Aufbau übernehmen'), '', 'primary') + '</div>'
    refresh(true)
  }
  function midi(note, ch) {
    if (!active() || exporting || S.kit !== liveKit || $('#layoutLibrary').open || $('#studioFiles').open) return
    const hits = matchHits(hw, kits[liveKit], note, ch, link.ch)
    if (hits.length !== 1) return
    const r = lastSheet.find((row) => row.zones.includes(hits[0]))
    if (r) select(r.z, true)
  }
  function saved(result) {
    exporting = false
    if (!active()) return
    $('#planPdf').disabled = false
    refresh()
    if (result === 'cancel') select(selected)
    else status(result === 'saved' ? t('PDF saved.', 'PDF gespeichert.') : t('Could not save PDF. Try Print.', 'PDF nicht gespeichert. Bitte Drucken versuchen.'))
  }
  document.addEventListener('click', (e) => {
    if (!active() || exporting) return
    const pad = e.target.closest('[data-plan-z]')
    if (pad) return select(+pad.dataset.planZ)
    if (e.target.closest('#planPrint')) {
      refresh()
      return window.print()
    }
    if (!e.target.closest('#planPdf')) return
    refresh()
    if (!window.chrome?.webview) return window.print()
    exporting = true
    $('#planPdf').disabled = true
    status(t('Preparing PDF…', 'PDF wird erstellt…'))
    try {
      sendHost('planPdf', { lang: S.lang, slot: S.kit + 1 })
    } catch { saved('error') }
  })
  return { rows, paint, refresh, midi, saved }
})()
