'use strict'

// Immutable inputs to both views. Never fill gaps in a partially read kit.
// A new destination starts as a labelled editor demo, only on explicit save.
function kitToolSnapshot(slot, live = false) {
  const k = kits[slot],
    data = live ? hw : offline
  const demo = !live && !k.all.some((a) => data[a] !== undefined)
  if (!demo && !k.all.every((a) => full(a, data[a])))
    throw Error(
      t('Read or import a complete kit first.', 'Zuerst ein vollständiges Kit einlesen oder importieren.'),
    )
  return { k, live, demo, blocks: demo ? makeKit(slot) : subset(data, k.all) }
}

// Each row contains an indivisible set of byte ranges. Work from the editor's
// parameter tables so reserved bytes, MIDI notes and unrelated zones survive.
function kitDifferences(source, target, copy = null) {
  const { k: a, blocks: x } = source,
    { k: b, blocks: y } = target
  const rows = []
  let group,
    shared = false
  function add(name, left, right, parts = []) {
    if (parts.length && parts.every(([addr, o, bytes]) => eq(bytes, y[addr].slice(o, o + bytes.length))))
      return
    if (!parts.length && left === right) return
    rows.push({ group, name, left, right, parts, shared })
  }
  function part(from, to, f) {
    return [to, f.o, x[from].slice(f.o, f.o + f.n)]
  }
  function field(from, to, f, prefix = '', locked = false) {
    if (readField(x[from], f) === readField(y[to], f)) return
    add(
      prefix + f.name,
      format(f, readField(x[from], f)),
      format(f, readField(y[to], f)),
      locked ? [] : [part(from, to, f)],
    )
  }
  function block(from, to, label, typeOffset) {
    group = label
    if (eq(x[from], y[to])) return
    const controls = fields(from, x)
    // MFX and room parameters have different meanings for each algorithm.
    const changed = typeOffset !== undefined && x[from][typeOffset] !== y[to][typeOffset]
    for (const f of controls) {
      if (changed && f.o === typeOffset) {
        add(t('Type + parameters', 'Typ + Parameter'), format(f, x[from][f.o]), format(f, y[to][f.o]), [
          part(from, to, f),
          ...controls.filter((p) => p.o >= 6).map((p) => part(from, to, p)),
        ])
      } else if (!changed || f.o < 6) field(from, to, f)
    }
  }
  function layer(z, w, l) {
    const from = a.inst[l][z],
      to = b.inst[l][w],
      v = a.v[l][z],
      dest = b.v[l][w]
    const before = y[to],
      after = x[from],
      prefix = l ? 'Sub · ' : 'Main · '
    const active = (id) => (f) => {
      if (f.name === 'Low Level' || f.name === 'Low Decay') return id >= 1 && id <= 10
      if (f.name === 'Overtone') return id >= 100 && id <= 115
      if (f.name === 'Ping Color' || f.name === 'Ping Level') return [346, 348, 349, 351].includes(id)
      return true
    }
    const id = val(after, 0, 4),
      old = val(before, 0, 4)
    const vf = fields(v, x).filter(active(id))
    // Same-model comparisons can transfer tuning independently. Selecting
    // another model also selects its own V-Edit schema and values.
    // Never bridge the 4-byte level between the sound number and the bank.
    const changed = id !== old || after[8] !== before[8]
    const bundle =
      changed && (copy || groupOf(before) !== groupOf(after) || !eq(vf, fields(dest, y).filter(active(old))))
    if (changed) {
      const instrument = (b) => (b[8] ? '' : padNum(val(b, 0, 4)) + ' · ') + instName(b)
      add(prefix + (bundle ? 'Instrument + V-Edit' : 'Instrument'), instrument(after), instrument(before), [
        [to, 0, after.slice(0, 4)],
        [to, 8, [after[8]]],
        // Changing schema also initializes dormant fields such as Ping Level
        // that have non-zero minima even when the new ride hides them.
        ...(bundle ? fields(v, x).map((f) => part(v, dest, f)) : []),
      ])
    }
    if (!bundle) for (const f of vf) field(v, dest, f, prefix + 'V-Edit · ')
    for (const f of fields(from, x))
      if (f.o !== 0 && f.o !== 8 && !(copy && f.o === 4 && !copy.level)) field(from, to, f, prefix)
  }
  function zone(z, w) {
    group = zoneLabel(w)
    layer(z, w, 0)
    layer(z, w, 1)
    const from = a.common[z],
      to = b.common[w],
      controls = fields(from, x)
    for (const f of controls) {
      const o = f.o
      if (o === 42) continue
      if (o === 9) {
        const fade = (bytes) => val(bytes, 9, 4) + ' – ' + val(bytes, 42, 4)
        add(t('Layer fade range', 'Layer-Überblendung'), fade(x[from]), fade(y[to]), [
          part(from, to, f),
          part(
            from,
            to,
            controls.find((p) => p.o === 42),
          ),
        ])
        continue
      }
      if (copy) {
        const include = o <= 3 ? copy.level : o >= 13 && o < 24 ? copy.eq : o === 7 || o === 8 || copy.routing
        if (!include) continue
      }
      field(from, to, f)
    }
  }
  function input(p, q) {
    group = pads[q] + ' · ' + t('Shared input', 'Gemeinsamer Eingang')
    shared = starts[q + 1] - starts[q] > 1
    for (const f of fields(a.pad[p], x)) if (!copy || f.o > 0) field(a.pad[p], b.pad[q], f)
    shared = false
  }
  if (copy) {
    const { from, to, whole, comp } = copy,
      p = phys(from),
      q = phys(to)
    if (whole) {
      if (!kitWholePad(from, to))
        throw Error(t('Copy split inputs one zone at a time.', 'Geteilte Eingänge zonenweise kopieren.'))
      for (let j = 0; j < starts[p + 1] - starts[p]; j++) zone(starts[p] + j, starts[q] + j)
    } else zone(from, to)
    if (comp) input(p, q)
  } else {
    for (let z = 0; z < 24; z++) zone(z, z)
    for (let p = 0; p < 12; p++) input(p, p)
    group = t('Kit identity', 'Kitname')
    add(t('Name', 'Name'), textAt(x[a.c]), textAt(y[b.c]))
    add(t('Subtitle', 'Untertitel'), textAt(x[a.c], 16, 1, 12), textAt(y[b.c], 16, 1, 12))
    block(a.c, b.c, t('Kit settings', 'Kit-Einstellungen'))
    block(a.eq, b.eq, 'Master EQ')
    block(a.comp, b.comp, t('Master compressor', 'Master-Kompressor'))
    block(a.oh, b.oh, 'Overhead')
    block(a.room, b.room, t('Room', 'Raum'), 1)
    a.fx.forEach((addr, i) => block(addr, b.fx[i], 'MFX ' + (i + 1), 0))
    group = 'MIDI'
    for (const f of fields(a.m, x)) field(a.m, b.m, f, '', true)
  }
  return rows
}

function kitWholePad(from, to) {
  const size = (z) => starts[phys(z) + 1] - starts[phys(z)]
  const single = (z) =>
    !routingSplit(layout, z) &&
    !splitZone(z) &&
    !layout.rows.some((r) => phys(r.z) === phys(z) && r.z !== starts[phys(z)])
  return size(from) > 1 && size(from) === size(to) && single(from) && single(to)
}

function validateToolKit(k, data) {
  const invalid = t('Invalid kit data in slot ', 'Ungültige Kitdaten auf Platz ') + padNum(k.i + 1)
  for (const a of k.all) {
    const b = data[a],
      type = byAddr.get(a).type
    if (!full(a, b)) throw Error(invalid)
    for (const f of fields(a, data)) {
      const n = readField(b, f)
      if (n < f.min || n > f.max || !eq(pack(f.n, n), b.slice(f.o, f.o + f.n)))
        throw Error(invalid + ' · ' + f.name)
    }
    if (type === 'KitPadInst' && b[8] === 1 && val(b, 0, 4) >= 500) throw Error(invalid + ' · User Sample')
    if (type === 'KitPadCommon' && val(b, 9, 4) > val(b, 42, 4)) throw Error(invalid + ' · Fade')
  }
}

// A historical kit is independent of the current contents of its slot.
// Validate it, then retain a private read-only copy across both tool tabs.
function kitVersionSnapshot({ slot, blocks, title, date }) {
  const k = kits[slot]
  if (!k || slot !== S.kit || S.live || link.opened || db !== offline)
    throw Error(t('Reopen the version offline.', 'Version offline erneut öffnen.'))
  if (Object.keys(checkProject(blocks)).length !== k.all.length)
    throw Error(t('Invalid kit version.', 'Ungültige Kit-Version.'))
  const copy = relocate(blocks, slot, slot)
  validateToolKit(k, copy)
  for (const a of k.all) Object.freeze(copy[a])
  return Object.freeze({
    k,
    blocks: Object.freeze(copy),
    version: Object.freeze({ title, date, session: guard }),
  })
}

async function commitKitEdits(source, plans, reason) {
  const patch = {}
  const changed = plans.filter((plan) => plan.rows.some((r) => r.parts.length))
  if (!changed.length) return 0
  function check(snapshot) {
    const { k, live, demo, blocks, version } = snapshot,
      data = live ? hw : offline
    const history = source.version
    if (
      (live && (!S.live || S.kit !== k.i)) ||
      (history && (S.live || link.opened || db !== offline || guard !== history.session || S.kit !== source.k.i)) ||
      link.busy ||
      window.usbStudio?.state.running ||
      (!version && !k.all.every((a) => (demo ? data[a] === undefined : full(a, data[a]) && eq(data[a], blocks[a]))))
    )
      throw Error(
        t(
          'Kit changed or editor busy. Reopen the tools.',
          'Kit geändert oder Editor beschäftigt. Werkzeuge erneut öffnen.',
        ),
      )
  }
  check(source)
  validateToolKit(source.k, source.blocks)
  for (const { target, rows } of changed) {
    const { k } = target
    if (target.live || target.version || patch[k.c]) throw Error(t('Invalid destination', 'Ungültiges Ziel'))
    check(target)
    const draft = subset(target.blocks, k.all)
    for (const row of rows)
      for (const [a, o, bytes] of row.parts) {
        if (!draft[a] || a === k.m || (a === k.c && o < 28) || o < 0 || o + bytes.length > draft[a].length)
          throw Error(t('Invalid change', 'Ungültige Änderung'))
        put(draft[a], o, bytes)
      }
    validateToolKit(k, draft)
    Object.assign(patch, draft)
  }
  // Wait for every backup before publishing even the first change. A second
  // check catches incoming program changes or edits during asynchronous I/O.
  for (const { target } of changed) {
    check(target)
    if (!target.demo && !(await window.kitHistory?.checkpoint(target.k.i, reason)))
      throw Error(t('Backup failed. No kits changed.', 'Sicherung fehlgeschlagen. Keine Kits geändert.'))
  }
  check(source)
  changed.forEach((p) => check(p.target))
  if (!savePref('offline', { ...offline, ...patch }))
    throw Error(t('Storage full. No kits changed.', 'Speicher voll. Keine Kits geändert.'))
  Object.assign(offline, patch)
  if (!S.live && patch[K().c]) resetHistory()
  return changed.length
}

window.kitTools = (() => {
  function open(mode = 'copy', version = null, afterApply = null) {
    const dlg = $('#kitTools')
    if (dlg.open || link.busy || window.usbStudio?.state.running || learnSession) return
    const q = (s) => dlg.querySelector(s),
      all = (s) => [...dlg.querySelectorAll(s)]
    const slots = kits.filter(
      (k) => k.all.every((a) => full(a, offline[a])) || k.all.every((a) => offline[a] === undefined),
    )
    const local = slots.filter((k) => offline[k.c])
    const live = S.live && K().all.every((a) => full(a, hw[a])) ? kitToolSnapshot(S.kit, true) : null
    const archived = version && kitVersionSnapshot(version)
    if (archived && !slots.includes(archived.k))
      throw Error(t('Offline kit is incomplete.', 'Offline-Kit ist unvollständig.'))
    if ((!local.length && !live && !archived) || !slots.length)
      return toast(
        t('Read or import a complete kit first.', 'Zuerst ein vollständiges Kit einlesen oder importieren.'),
      )
    let source = archived || live || kitToolSnapshot(local.includes(K()) ? S.kit : local[0].i)
    let target,
      rows = [],
      busy = false
    const options = { from: S.z, to: S.z, whole: false, level: false, eq: false, comp: false, routing: false }
    const selected = new Map()
    if (archived) selected.set(archived.k.i, kitToolSnapshot(archived.k.i))
    const label = (k, data = offline) =>
      padNum(k.i + 1) + '  ' + (textAt(data[k.c]) || TITLES[k.i][0]) + (data[k.c] ? '' : ' · Demo')
    const radio = (id, name, on = false, disabled = false) =>
      `<label class="kt-check"><input type="checkbox" data-kt-option="${id}" ${on ? 'checked' : ''} ${disabled ? 'disabled' : ''}>${esc(name)}</label>`
    const picker = (id, title, items) =>
      `<label class="kt-picker">${title}<select id="${id}">${items}</select></label>`
    const zonePicker = (id, title, z) =>
      picker(
        id,
        title,
        count(24, (j) => opt(j, zoneLabel(j) + (routingSplit(layout, j) ? ' · 2× mono' : ''), j === z)).join(
          '',
        ),
      )
    const button = (key, label, cls = '') =>
      `<button type="button" class="${cls}" data-kt="${key}">${label}</button>`
    const search = (label) =>
      `<input type="search" class="kt-search" aria-label="${label}" placeholder="${label}">`
    const copyTitle = t('Copy sound', 'Sound kopieren'),
      compareTitle = t('Compare kits', 'Kits vergleichen')
    const destList = () => slots.filter((k) => archived || source.live || k !== source.k)
    function initTarget() {
      const choices = destList()
      const k =
        archived?.k || choices.find((k) => k === K() && offline[k.c]) || choices.find((k) => offline[k.c]) || choices[0]
      target = k && kitToolSnapshot(k.i)
      rows = target ? kitDifferences(source, target) : []
    }
    function sourcePicker() {
      if (archived)
        return `<div class="kt-picker kt-version">
          <span>${t('Version · read-only', 'Version · schreibgeschützt')} · ${esc(archived.version.date)}</span>
          <strong>${esc(archived.version.title)}</strong>
          <small>${esc(label(archived.k, archived.blocks))}</small></div>`
      return picker(
        'kt-source',
        t('Source kit', 'Quellkit'),
        (live ? opt('live', 'TD-27 · ' + label(live.k, live.blocks), source.live) : '') +
          local.map((k) => opt(k.i, 'Offline · ' + label(k), !source.live && source.k === k)).join(''),
      )
    }
    function copyView() {
      const allowed = kitWholePad(options.from, options.to)
      if (!allowed) options.whole = false
      const { from, to } = options
      const split = routingSplit(layout, from) || routingSplit(layout, to)
      const sounds = [0, 1].map((l) => esc(instName(source.blocks[source.k.inst[l][from]])))
      return `<div class="kt-copy">
        <div class="kt-options">${sourcePicker()}${zonePicker('kt-from', t('Source zone', 'Quellzone'), from)}
        <div class="kt-instrument"><strong>${sounds[0]}</strong><span>Sub · ${source.blocks[source.k.common[from]][7] ? sounds[1] : 'OFF'}</span></div>
        ${zonePicker('kt-to', t('Destination zone', 'Zielzone'), to)}
        ${radio('whole', t('All zones of both pads', 'Alle Zonen beider Pads'), options.whole, !allowed)}
        ${split ? `<p class="kt-note">${t('Split input. Only the chosen mono zone is copied.', 'Geteilter Eingang. Nur die gewählte Mono-Zone wird kopiert.')}</p>` : ''}
        <div class="kt-caption">${t('Included', 'Enthalten')}</div>
        <p>${t('Main + sub, tuning, decay, transients and layer settings. User samples are linked by number.', 'Main + Sub, Stimmung, Ausklang, Transienten und Layer-Einstellungen. User-Samples werden per Nummer verknüpft.')}</p>
        <div class="kt-extra">
        ${radio('level', t('Level + pan', 'Pegel + Panorama'), options.level)}
        ${radio('eq', 'Pad EQ', options.eq)}
        ${radio('routing', t('Sends + routing', 'Sends + Routing'), options.routing)}
        ${radio('comp', t('Input compressor', 'Eingangskompressor'), options.comp)}
        </div>
        <p class="kt-note">${t('Compressor changes affect all zones of the input, including a second mono pad.', 'Der Kompressor wirkt auf alle Zonen des Eingangs, auch auf ein zweites Mono-Pad.')}</p>
        </div>
        <div class="kt-targets"><div class="kt-caption">${t('Offline destinations', 'Offline-Ziele')}</div>
        <div class="kt-actions">${search(t('Number or name', 'Nummer oder Name'))}
        ${button('local', t('All saved', 'Alle vorhandenen'))}${button('clear', t('Clear', 'Abwählen'))}</div>
        <div class="kt-list">${slots
          .map((k) => {
            const exclude =
              !archived && k === source.k && !source.live && (from === to || (options.whole && phys(from) === phys(to)))
            if (exclude) {
              selected.delete(k.i)
              return ''
            }
            return `<label class="kt-check kt-dest"><input type="checkbox" data-kt-dest="${k.i}" ${selected.has(k.i) ? 'checked' : ''}>
          <span>${esc(label(k))}</span><small>${offline[k.c] ? esc(instName(offline[k.inst[0][to]])) : t('New', 'Neu')}</small></label>`
          })
          .join('')}</div>
        <p>${t('New slots start with editor demo data. Existing kit names and MIDI assignments stay intact.', 'Neue Plätze starten mit Demo-Daten. Bestehende Kitnamen und MIDI-Zuordnungen bleiben erhalten.')}</p>
        </div></div>`
    }
    function compareView() {
      if (!target)
        return `<p class="kt-empty">${t('Open a second complete kit first.', 'Zuerst ein zweites vollständiges Kit öffnen.')}</p>`
      const groups = new Map()
      rows.forEach((row, i) => {
        if (!groups.has(row.group)) groups.set(row.group, [])
        groups.get(row.group)
          .push(`<label class="kt-row" ${row.parts.length ? '' : 'aria-disabled="true"'}><span>
          <input type="checkbox" data-kt-row="${i}" ${row.parts.length ? '' : 'disabled'}>${esc(row.name)}</span>
          <span>${esc(row.left)}</span><span>${esc(row.right)}</span></label>`)
      })
      const swap = archived || source.live || target.demo ? '→' : button('swap', t('Swap', 'Tauschen'))
      return `<div class="kt-compare">
        <div class="kt-pair">${sourcePicker()}${swap}
          ${picker(
            'kt-target',
            t('Offline destination', 'Offline-Ziel'),
            destList()
              .map((k) => opt(k.i, label(k), target.k === k))
              .join(''),
          )}
        </div>
        <div class="kt-actions">${search(t('Filter differences', 'Unterschiede filtern'))}
          ${button('visible', t('Select visible', 'Sichtbare wählen'))}${button('clear', t('Clear', 'Abwählen'))}
        </div>
        <div class="kt-row kt-columns"><span>${rows.length} ${t('differences', 'Unterschiede')}</span><span>${t('Source', 'Quelle')} →</span><span>${t('Destination now', 'Bisheriges Ziel')}</span></div>
        <div class="kt-list">${
          Array.from(
            groups,
            ([title, items]) => `<div class="kt-group"><div class="kt-group-name"><b>${esc(title)}</b>
          ${button('group', t('Select group', 'Gruppe wählen'))}</div>${items.join('')}</div>`,
          ).join('') ||
          `<p class="kt-empty">${t('No parameter differences.', 'Keine Parameterunterschiede.')}</p>`
        }</div>
        <p>${target.demo ? t('New slot with editor demo data. ', 'Neuer Platz mit Demo-Daten. ') : ''}${t('Kit names and MIDI are read-only. Changing model families includes V-Edit. Input changes affect every zone on that jack.', 'Kitnamen und MIDI sind schreibgeschützt. Ein Modellwechsel übernimmt V-Edit. Eingangsänderungen wirken auf alle Zonen derselben Buchse.')}</p></div>`
    }
    function choices() {
      return all('[data-kt-row]:checked').map((el) => rows[+el.dataset.ktRow])
    }
    function status(message = '', failed = false) {
      const n = mode === 'copy' ? selected.size : choices().length
      q('[data-kt="apply"]').disabled = !n || busy
      const el = q('.kt-status')
      el.classList.toggle('kt-failed', failed)
      el.textContent =
        message ||
        n +
          (mode === 'copy'
            ? n === 1
              ? t(' kit selected', ' Kit ausgewählt')
              : t(' kits selected', ' Kits ausgewählt')
            : n === 1
              ? t(' change selected', ' Änderung ausgewählt')
              : t(' changes selected', ' Änderungen ausgewählt'))
    }
    function paint() {
      dlg.setAttribute('aria-label', mode === 'copy' ? copyTitle : compareTitle)
      dlg.innerHTML = `<div class="kt-head"><div class="seg">
      ${button('copy', copyTitle, mode === 'copy' ? 'active' : '')}${button('compare', compareTitle, mode === 'compare' ? 'active' : '')}
      </div>${button('close', t('Close', 'Schließen'), 'plain')}</div>
      ${mode === 'copy' ? copyView() : compareView()}
      <div class="kt-footer"><span role="status" class="kt-status"></span>
      ${button('apply', mode === 'copy' ? t('Copy offline', 'Offline kopieren') : t('Apply offline', 'Offline übernehmen'), 'primary')}</div>`
      for (const group of all('.kt-group'))
        if (!group.querySelector('input:enabled')) group.querySelector('button').remove()
      status()
    }
    function filter() {
      const pattern = q('.kt-search').value.toLowerCase().trim()
      for (const el of all('.kt-dest,.kt-group .kt-row')) {
        const name = el.closest('.kt-group')?.querySelector('b').textContent || ''
        el.hidden = !(name + ' ' + el.textContent).toLowerCase().includes(pattern)
      }
      for (const group of all('.kt-group')) group.hidden = !group.querySelector('.kt-row:not([hidden])')
    }
    function chooseDest(el) {
      const i = +el.dataset.ktDest
      if (el.checked) selected.set(i, kitToolSnapshot(i))
      else selected.delete(i)
    }
    async function apply() {
      if (busy) return
      const plans =
        mode === 'copy'
          ? Array.from(selected.values(), (target) => ({
              target,
              rows: kitDifferences(source, target, options),
            })).filter((plan) => plan.rows.length)
          : [{ target, rows: choices() }]
      if (!plans.length || !plans[0].rows.length) return status(t('Already identical.', 'Bereits identisch.'))
      const numbers = plans.map((p) => padNum(p.target.k.i + 1)).join(', ')
      const changes = plans.reduce((n, p) => n + p.rows.length, 0)
      const shared = plans.some((plan) => plan.rows.some((r) => r.shared))
      const demos = plans.filter((plan) => plan.target.demo).length
      const msg = [
        archived ? 'Version · ' + archived.version.title + ' · ' + archived.version.date : '',
        t('Apply changes to these offline slots?', 'Änderungen an diesen Offline-Plätzen übernehmen?'),
        numbers,
        changes + (changes === 1 ? t(' change', ' Änderung') : t(' changes', ' Änderungen')),
        demos === 1
          ? t('1 new slot with demo data.', '1 neuer Platz mit Demo-Daten.')
          : demos
            ? demos + t(' new slots with demo data.', ' neue Plätze mit Demo-Daten.')
            : '',
        shared
          ? t(
              'Shared settings affect all pads on the same input.',
              'Gemeinsame Einstellungen betreffen alle Pads am selben Eingang.',
            )
          : '',
        t('The TD-27 stays unchanged.', 'Das TD-27 bleibt unverändert.'),
      ]
        .filter(Boolean)
        .join('\n')
      if (!confirm(msg)) return
      busy = true
      status(t('Saving backups…', 'Sicherungen werden erstellt…'))
      for (const el of all('button,input,select')) el.disabled = true
      try {
        const n = await commitKitEdits(source, plans, mode)
        dlg.close()
        afterApply?.()
        render()
        toast(
          n +
            (n === 1
              ? t(' offline kit updated', ' Offline-Kit aktualisiert')
              : t(' offline kits updated', ' Offline-Kits aktualisiert')),
        )
      } finally {
        busy = false
        if (dlg.open) {
          const values = choices()
          paint()
          for (const el of all('[data-kt-row]:enabled')) el.checked = values.includes(rows[+el.dataset.ktRow])
        }
      }
    }
    dlg.onkeydown = (e) => e.stopPropagation()
    dlg.oncancel = (e) => {
      if (busy) e.preventDefault()
    }
    dlg.oninput = (e) => {
      if (e.target.matches('.kt-search')) filter()
    }
    dlg.onchange = (e) => {
      if (busy) return
      const el = e.target,
        key = el.dataset.ktOption
      if (el.id === 'kt-source' && !archived) {
        source = el.value === 'live' ? live : kitToolSnapshot(+el.value)
        selected.clear()
        if (mode === 'compare') initTarget()
        paint()
      } else if (el.id === 'kt-target') {
        target = kitToolSnapshot(+el.value)
        rows = kitDifferences(source, target)
        paint()
      } else if (el.id === 'kt-from' || el.id === 'kt-to' || key === 'whole') {
        if (el.id === 'kt-from') options.from = options.to = +el.value
        else if (el.id === 'kt-to') options.to = +el.value
        else options.whole = el.checked
        paint()
      } else if (key) options[key] = el.checked
      else if (el.hasAttribute('data-kt-dest')) chooseDest(el)
      status()
    }
    dlg.onclick = (e) => {
      const key = e.target.closest('button')?.dataset.kt
      if (!key || busy || key === mode) return
      if (key === 'close') return dlg.close()
      if (key === 'copy' || key === 'compare') {
        mode = key
        if (mode === 'compare') initTarget()
        paint()
      } else if (key === 'swap') {
        if (archived) return
        ;[source, target] = [target, source]
        selected.clear()
        rows = kitDifferences(source, target)
        paint()
      } else if (key === 'apply') apply().catch((e) => status(e.message, true))
      else {
        const scope = key === 'group' ? e.target.closest('.kt-group') : dlg
        for (const el of scope.querySelectorAll('input[type="checkbox"]:enabled:not([data-kt-option])')) {
          if (key !== 'clear' && el.closest('[hidden]')) continue
          if (key === 'local' && !offline[kits[+el.dataset.ktDest].c]) continue
          el.checked = key !== 'clear'
          if (mode === 'copy') chooseDest(el)
        }
        status()
      }
    }
    if (mode === 'compare') initTarget()
    paint()
    dlg.showModal()
    return true
  }
  return { open }
})()
