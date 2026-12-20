'use strict'
const editorTools = (() => {
  const panel = $('#tools'),
    check = $('#soundcheck')
  const entries = () => [
    [
      'rehearsal',
      'check',
      t('Rehearsal test', 'Proberaumtest'),
      t('Run checks, test pads and save a report', 'Checkliste, Pad-Test und Prüfprotokoll'),
    ],
    [
      'copy',
      'clone',
      t('Copy a sound', 'Sound kopieren'),
      t('From a kit or saved version', 'Aus Kit oder gespeicherter Version'),
    ],
    [
      'compare',
      'mix',
      t('Compare kits', 'Kits vergleichen'),
      t('Transfer selected parameters', 'Einzelne Werte übernehmen'),
    ],
    [
      'record',
      'wave',
      t('Groove recorder', 'Groove-Recorder'),
      t('Record MIDI and loop it', 'MIDI aufnehmen und wiederholen'),
    ],
    [
      'analysis',
      'fx',
      t('Trigger analysis', 'Trigger-Analyse'),
      t('Measure hits and adjust sensitivity', 'Anschläge messen und Empfindlichkeit einstellen'),
    ],
    [
      'versions',
      'undo',
      t('Kit versions', 'Kit-Versionen'),
      t('Compare, restore and sync', 'Vergleichen und abgleichen'),
    ],
    [
      'songs',
      'folder',
      t('Set list sync', 'Setlisten abgleichen'),
      t('Songs, BPM and notes in Studio Files', 'Songs, BPM und Notizen in Studio-Dateien'),
    ],
    ['check', 'check', 'Soundcheck', t('Check every step in the set', 'Alle Schritte der Setliste prüfen')],
    [
      'stage',
      'play',
      t('Stage mode', 'Bühnenmodus'),
      t('Full screen and MIDI switch', 'Vollbild mit MIDI-Schalter'),
    ],
  ]
  function open() {
    panel.innerHTML = `<div class="dhead"><h2 id="toolsTitle">${t('Tools', 'Werkzeuge')}</h2>
      <button aria-label="${t('Close', 'Schließen')}" data-dismiss>${ico('close')}</button></div>
      <div class="toolGrid">${entries()
        .map(([id, icon, label, desc]) =>
          btn(
            'tool',
            ico(icon, 24) + `<span><strong>${label}</strong><small>${desc}</small></span>` + ico('right', 15),
            id,
          ),
        )
        .join('')}</div>`
    panel.querySelector('[data-dismiss]').onclick = () => panel.close()
    panel.showModal()
  }
  function run(id) {
    panel.close()
    switch (id) {
      case 'rehearsal':
        return window.rehearsal.open()
      case 'copy':
      case 'compare':
        return window.kitTools.open(id)
      case 'record':
      case 'analysis':
        return window.groove.open(id)
      case 'versions':
        return kitHistory.open()
    }
    if (S.tab !== 'set') changeContext(S.kit, 'set')
    if (id === 'songs') return window.songs.open()
    if (!db[sets[S.set]]) return toast(t('Read the set list first.', 'Zuerst die Setliste einlesen.'))
    if (id === 'stage') return window.stage.open()
    if (id === 'check') return soundcheck()
  }

  // Match auto capture: only audible strikes on playable zones are expected.
  // Compatible takes from other slots and previous versions also count.
  function coverage(data, slot, catalog, zones, used) {
    const { masks } = resolveKitTakes(catalog, kitSnapshot(data, slot), data, slot)
    const missing = []
    let total = 0,
      available = 0,
      skipped = 0
    for (const { z } of used) {
      if (zones[z].reason) {
        skipped++
        continue
      }
      const absent = []
      for (const [bit, v] of kitVelocities.entries()) {
        if (!captureZoneAudible(data, kits[slot], z, v)) continue
        total++
        if (masks[z] & (1 << bit)) available++
        else absent.push(v)
      }
      if (absent.length) missing.push(zoneLabel(z) + ' · ' + absent.join(', '))
    }
    const label =
      t('Offline previews', 'Offline-Vorschau') +
      ' · ' +
      (total
        ? available +
          '/' +
          total +
          t(' audible strikes available locally', ' hörbare Anschläge lokal verfügbar')
        : t('No playable strikes', 'Keine spielbaren Anschläge')) +
      (skipped
        ? ' · ' +
          skipped +
          (skipped === 1 ? t(' pad skipped', ' Pad ausgelassen') : t(' pads skipped', ' Pads ausgelassen'))
        : '')
    return { label, missing }
  }
  // Check primary zones of the visible pads, including both halves of a
  // split. Look for user-sample references on all active kit layers.
  function analyze(data, slot, slots, catalog) {
    const k = kits[slot],
      issues = []
    if (!k.all.every((a) => full(a, data[a])))
      return {
        issues: [
          t(
            'Kit data incomplete. Read or load this kit.',
            'Kitdaten unvollständig. Kit einlesen oder laden.',
          ),
        ],
      }
    const zones = captureKitZones(data, k)
    const used = layoutChannels()
    for (const { z } of used) if (zones[z].reason) issues.push(zoneLabel(z) + ' · ' + zones[z].reason)
    for (const { zone: z } of zones) {
      for (let l = 0; l <= Number(data[k.common[z]][7] === 1); l++) {
        const inst = data[k.inst[l][z]],
          number = val(inst, 0, 4) + 1
        if (inst[8] === 1 && slots && !slots.has(number))
          issues.push(
            zoneLabel(z) +
              (l ? ' · Sub' : ' · Main') +
              t(' · Local WAV not found for U', ' · Lokale WAV fehlt für U') +
              padNum(number),
          )
      }
    }
    if (!slots) issues.push(t('Sample inventory unavailable', 'Sample-Bestand nicht lesbar'))
    return { issues, preview: catalog && coverage(data, slot, catalog, zones, used) }
  }
  function inspect(data, slot, slots, catalog) {
    const { issues, preview } = analyze(data, slot, slots, catalog)
    if (preview?.missing.length) issues.push(preview.label, ...preview.missing)
    return issues
  }
  function pluginIssues(report, required) {
    const labels = {
      online: t('Cloud file is online only', 'Cloud-Datei ist nur online verfügbar'),
      missing: t('Preset file missing', 'Preset-Datei fehlt'),
      invalid: t('Invalid or unreadable link or preset', 'Verknüpfung oder Preset fehlerhaft oder unlesbar'),
      unknown: t(
        'Plug-in not located. Open VSTi and check the local installation.',
        'Plug-in nicht gefunden. Lokale Installation unter VSTi prüfen.',
      ),
      untrusted: t('Load once to approve on this PC', 'Einmal auf diesem PC laden und bestätigen'),
      unlinked: required ? t('No preset linked', 'Kein Preset verknüpft') : '',
      ready:
        required && !kitInstruments.enabled
          ? t('Automatic preset loading disabled', 'Automatisches Laden ausgeschaltet')
          : '',
    }
    return labels[report?.state] ?? t('Preset not checked', 'Preset nicht geprüft')
  }
  const missingLabel = () => t('Missing velocities by pad', 'Fehlende Anschlagstärken pro Pad')
  function rowView({ number, title, detail, issues, preview, warning }) {
    const row = document.createElement('div')
    row.className = 'checkRow' + (warning ? ' checkWarning' : '')
    const missing = preview?.missing || []
    row.innerHTML = `<b>${number}</b><div><strong>${esc(title)}</strong>
      <small>${esc(detail)}</small>
      ${issues.map((m) => `<div>${esc(m)}</div>`).join('')}
      ${preview ? `<small>${esc(preview.label)}</small>` : ''}
      ${
        missing.length
          ? `<details><summary>${missingLabel()} (${missing.length})</summary>
        ${missing.map((m) => `<div>${esc(m)}</div>`).join('')}</details>`
          : ''
      }
      </div><b>${warning ? t('Check', 'Prüfen') : ico('check')}</b>`
    return row
  }
  function reportText({ title, summary, checks, entries }) {
    const lines = [
      'TD-27 Editor · ' + title,
      new Date().toLocaleString(S.lang === 'de' ? 'de-DE' : 'en-US'),
      summary,
      '',
      ...checks,
    ]
    for (const { number, title, detail, issues, preview, warning } of entries) {
      lines.push('', number + ' · ' + title + ' · ' + (warning ? t('Review', 'Prüfen') : 'OK'), '  ' + detail)
      for (const issue of issues) lines.push('  - ' + issue)
      if (preview) lines.push('  ' + preview.label)
      if (preview?.missing.length) {
        lines.push('  ' + missingLabel())
        for (const pad of preview.missing) lines.push('    - ' + pad)
      }
    }
    return lines.join('\r\n') + '\r\n'
  }
  function exportReport(set, text) {
    const url = URL.createObjectURL(new Blob(['\ufeff', text], { type: 'text/plain;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'TD27-Soundcheck-' + padNum(set + 1, 2) + '.txt'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 20000)
  }
  let scan = 0
  function soundcheck() {
    const source = db,
      set = S.set,
      live = S.live,
      session = guard,
      block = source[sets[set]].slice(),
      list = stepsOf(block),
      names = [...new Set(list.map((i) => padNum(i + 1)))],
      serial = ++scan
    let inspected = null,
      readRequested = false,
      checking = false,
      reading = false,
      report = ''
    const valid = () =>
      check.open &&
      serial === scan &&
      source === db &&
      S.set === set &&
      live === S.live &&
      session === guard &&
      eq(block, db[sets[set]] || [])
    const title = 'Soundcheck · ' + padNum(set + 1, 2) + ' · ' + textAt(block, 12, 2)
    const scope = t(
      'Checks primary pad assignments, local WAV slots and linked presets. Check samples on the TD-27, plug-in libraries and audio output by ear.',
      'Prüft Hauptzonen der Pads, lokale WAV-Slots und verknüpfte Presets. Samples im TD-27, Plug-in-Libraries und Audioausgabe bitte probehören.',
    )
    check.innerHTML = `<div class="dhead"><h2>${esc(title)}</h2>
      <button data-check="close" aria-label="${t('Close', 'Schließen')}">${ico('close')}</button></div>
      <div class="content">
      <div class="checkOpts">
        <label><input id="needVst" type="checkbox" ${list.some((i) => kitInstruments.get(i)) ? 'checked' : ''}> ${t('Require VSTi on every step', 'VSTi für jeden Schritt erforderlich')}</label>
        <label><input id="needPreview" type="checkbox"> ${t('Check offline previews', 'Offline-Vorschau prüfen')}</label>
        <button data-check="refresh">${ico('reload')} ${t('Refresh', 'Aktualisieren')}</button>
        ${live ? `<button data-check="read">${ico('dl')} ${t('Read kits', 'Kits lesen')}</button>` : ''}
      </div>
      <p>${scope}</p>
      <div class="checkOpts checkActions">
        <label><input id="checkProblems" type="checkbox" disabled> ${t('Problems only', 'Nur Probleme')}</label>
        <button data-check="export" disabled>${ico('dl')} ${t('Full report (.txt)', 'Gesamtbericht (.txt)')}</button>
      </div>
      <div class="checkSummary" role="status"></div><div class="checkList"></div></div>`
    const summary = check.querySelector('.checkSummary'),
      rows = check.querySelector('.checkList'),
      filter = check.querySelector('#checkProblems'),
      save = check.querySelector('[data-check="export"]'),
      buttons = check.querySelectorAll('.checkOpts button,.checkOpts input')
    function reset(message) {
      rows.replaceChildren()
      report = ''
      filter.disabled = save.disabled = true
      summary.textContent = message
    }
    function stale() {
      reset(
        t(
          'List or connection changed. Reopen Soundcheck.',
          'Liste oder Verbindung geändert. Soundcheck erneut öffnen.',
        ),
      )
    }
    function filterRows() {
      for (const row of rows.children) row.hidden = filter.checked && !row.classList.contains('checkWarning')
    }
    async function runCheck(read = false) {
      if (!valid()) return stale()
      if (checking) return
      if (!list.length) return reset(t('Empty list', 'Leere Liste'))
      checking = true
      buttons.forEach((b) => (b.disabled = true))
      reset(t('Checking…', 'Prüfe…'))
      try {
        if (read && live) {
          readRequested = true
          inspected = null
          if (link.busy) throw Error(t('MIDI busy. Retry later.', 'MIDI belegt. Später erneut versuchen.'))
          const keys = names.flatMap((n) => kits[+n - 1].all)
          reading = true
          let result
          await busy(t('Reading kits', 'Lese Kits'), async () => {
            result = await link.fetch(keys, (i, n) => {
              summary.textContent = t('Reading', 'Lesen') + ' · ' + i + ' / ' + n
            })
          })
          reading = false
          if (!valid()) return
          if (!result)
            throw Error(
              t(
                'Read interrupted. Check MIDI and retry.',
                'Lesen unterbrochen. MIDI prüfen und wiederholen.',
              ),
            )
          inspected = result
        }
        const data = inspected || source
        const required = $('#needVst').checked,
          previews = $('#needPreview').checked
        const [reports, slots, catalog] = await Promise.all([
          studioFiles.soundcheck(names).catch(() => null),
          window.td27SampleSlots().catch(() => null),
          previews
            ? usbStudio
                .index()
                .then(() => (usbStudio.state.folderError ? null : usbStudio.state.catalog))
                .catch(() => null)
            : null,
        ])
        if (!valid()) return
        const cache = new Map(),
          entries = []
        for (const [i, slot] of list.entries()) {
          if (!valid()) return
          const name = padNum(slot + 1),
            plugin = reports?.[name],
            song = songs.get(i)
          if (!cache.has(slot)) {
            const result = analyze(data, slot, slots, catalog)
            const reason = pluginIssues(plugin, required)
            if (reason) result.issues.push('VSTi · ' + reason)
            if (previews && !catalog)
              result.issues.push(
                t(
                  'Offline previews not checked. Verify the preview folder.',
                  'Offline-Vorschau nicht geprüft. Aufnahmeordner prüfen.',
                ),
              )
            cache.set(slot, result)
          }
          const { issues, preview } = cache.get(slot)
          const kit = textAt(data[kits[slot].c])
          const instrument =
            plugin?.plugin?.split(/[\\/]/).pop() ||
            (plugin?.state === 'unlinked' ? t('No VSTi link', 'Keine VSTi-Verknüpfung') : 'VSTi')
          entries.push({
            number: padNum(i + 1, 2),
            title: song.title || kit || titleOf(slot),
            detail: ['Kit ' + name, song.title && kit, song.bpm && song.bpm + ' BPM', instrument]
              .filter(Boolean)
              .join(' · '),
            issues,
            preview,
            warning: !!(issues.length || preview?.missing.length),
          })
          if (i % 3 === 2) await delay(1)
        }
        if (!valid()) return
        const count = entries.filter((row) => row.warning).length
        const result = [
          list.length + ' ' + (list.length === 1 ? t('step', 'Schritt') : t('steps', 'Schritte')),
          names.length + (names.length === 1 ? ' Kit' : ' Kits'),
          count + ' ' + t('to review', 'zu prüfen'),
          inspected ? t('TD-27 read', 'TD-27 ausgelesen') : t('editor data', 'Editor-Daten'),
        ].join(' · ')
        const checks = [
          scope,
          required
            ? t('VSTi required on every step', 'VSTi bei jedem Schritt erforderlich')
            : 'VSTi optional',
          previews
            ? t(
                'Offline previews · audible velocities of visible primary pads',
                'Offline-Vorschau · hörbare Anschlagstärken der sichtbaren Hauptzonen',
              )
            : t('Offline previews not requested', 'Offline-Vorschau nicht angefordert'),
        ]
        rows.replaceChildren(...entries.map(rowView))
        filterRows()
        summary.textContent = result
        report = reportText({ title, summary: result, checks, entries })
      } catch (e) {
        if (valid()) reset(e.message)
      } finally {
        if (serial === scan) {
          buttons.forEach((b) => (b.disabled = false))
          filter.disabled = save.disabled = !report
          checking = reading = false
          if (!valid()) stale()
        }
      }
    }
    function close() {
      if (reading) link.cancel = true
      scan++
      check.close()
    }
    check.oncancel = (e) => {
      e.preventDefault()
      close()
    }
    check.onclick = (e) => {
      const action = e.target.closest('button')?.dataset.check
      if (!action) return
      if (action === 'close') return close()
      if (!valid()) return stale()
      if (action === 'export') {
        if (report) exportReport(set, report)
        return
      }
      return runCheck(action === 'read' || readRequested)
    }
    check.onchange = (e) => {
      if (!valid()) return stale()
      if (e.target === filter) return filterRows()
      return runCheck()
    }
    check.showModal()
    return runCheck()
  }
  return { open, run, inspect, pluginIssues }
})()
