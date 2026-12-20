'use strict'
const editorTools = (() => {
  const panel = $('#tools'),
    check = $('#soundcheck')
  const entries = () => [
    [
      'copy',
      'clone',
      t('Copy a sound', 'Sound kopieren'),
      t('One pad to several kits', 'Ein Pad in mehrere Kits'),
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
      t('Velocity, doubles and crosstalk', 'Dynamik, Doppeltrigger und Übersprechen'),
    ],
    [
      'versions',
      'undo',
      t('Kit versions', 'Kit-Versionen'),
      t('Local versions and folder sync', 'Lokale Stände und Ordnerabgleich'),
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

  // Check primary zones of the visible pads, including both halves of a
  // split. Look for user-sample references on all active kit layers.
  function inspect(data, slot, slots, catalog) {
    const k = kits[slot],
      issues = [],
      missing = new Set()
    if (!k.all.every((a) => full(a, data[a])))
      return [
        t('Kit data incomplete. Read or load this kit.', 'Kitdaten unvollständig. Kit einlesen oder laden.'),
      ]
    const zones = captureKitZones(data, k)
    const used = layoutChannels()
    for (const { z } of used) if (zones[z].reason) issues.push(zoneLabel(z) + ' · ' + zones[z].reason)
    for (const { zone: z } of zones) {
      for (let l = 0; l <= Number(data[k.common[z]][7] === 1); l++) {
        const inst = data[k.inst[l][z]],
          number = val(inst, 0, 4) + 1
        if (inst[8] === 1 && !slots?.has(number)) missing.add('U' + padNum(number))
      }
    }
    if (missing.size)
      issues.push(t('Local WAV not found for ', 'Lokale WAV fehlt für ') + [...missing].join(', '))
    if (catalog) {
      const { masks } = resolveKitTakes(catalog, kitSnapshot(data, slot), data, slot)
      const absent = used.filter(({ z }) => !zones[z].reason && masks[z] !== 255)
      if (absent.length)
        issues.push(
          t('Incomplete offline previews for ', 'Unvollständige Offline-Vorschau für ') +
            absent.map((p) => p.name).join(', '),
        )
    }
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
  let scan = 0,
    checking = false,
    reading = false
  function soundcheck() {
    const list = stepsOf(db[sets[S.set]]),
      names = [...new Set(list.map((i) => padNum(i + 1)))]
    const source = db,
      set = S.set,
      serial = ++scan
    let inspected = null
    const valid = () =>
      check.open && serial === scan && source === db && S.set === set && eq(list, stepsOf(db[sets[set]]))
    check.innerHTML = `<div class="dhead"><h2>Soundcheck · ${esc(textAt(db[sets[set]], 12, 2))}</h2>
      <button data-check="close" aria-label="${t('Close', 'Schließen')}">${ico('close')}</button></div>
      <div class="content">
      <div class="checkOpts">
        <label><input id="needVst" type="checkbox" ${list.some((i) => kitInstruments.get(i)) ? 'checked' : ''}> ${t('Require VSTi on every step', 'VSTi für jeden Schritt erforderlich')}</label>
        <label><input id="needPreview" type="checkbox"> ${t('Check offline previews', 'Offline-Vorschau prüfen')}</label>
        <button data-check="refresh">${ico('reload')} ${t('Refresh', 'Aktualisieren')}</button>
        ${S.live ? `<button data-check="read">${ico('dl')} ${t('Read kits', 'Kits lesen')}</button>` : ''}
      </div>
      <p>${t('Checks editor data, primary pad assignments, local WAV slot numbers and linked presets. No kit switches. Check actual TD-27 samples, plug-in libraries and audio output by ear.', 'Prüft Editor-Daten, Hauptzonen der Pads, lokale WAV-Slots und verknüpfte Presets ohne Kitwechsel. Samples im TD-27, Plug-in-Libraries und Audioausgabe bitte probehören.')}</p>
      <div class="checkSummary" role="status"></div><div class="checkList"></div></div>`
    const summary = check.querySelector('.checkSummary'),
      rows = check.querySelector('.checkList')
    const buttons = check.querySelectorAll('.checkOpts button,.checkOpts input')
    async function runCheck(read = false) {
      if (!valid()) {
        summary.textContent = t('Reopen the check after changing lists.', 'Nach Listenwechsel erneut öffnen.')
        return
      }
      if (checking || !list.length) {
        summary.textContent = t('Empty list', 'Leere Liste')
        return
      }
      checking = true
      buttons.forEach((b) => (b.disabled = true))
      summary.textContent = t('Checking…', 'Prüfe…')
      rows.replaceChildren()
      try {
        if (read && S.live && !link.busy) {
          const keys = names.flatMap((n) => kits[+n - 1].all)
          reading = true
          let result
          await busy(t('Reading kits', 'Lese Kits'), async () => {
            result = await link.fetch(keys, (i, n) => {
              summary.textContent = t('Reading', 'Lesen') + ' · ' + i + ' / ' + n
            })
          })
          reading = false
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
        const [reports, slots] = await Promise.all([
          studioFiles.soundcheck(names).catch(() => null),
          window.td27SampleSlots().catch(() => null),
          previews ? usbStudio.index() : null,
        ])
        if (!valid()) return
        if (previews && usbStudio.state.folderError) throw Error(usbStudio.state.folderError)
        let count = 0
        const cache = new Map()
        for (const [i, slot] of list.entries()) {
          if (!valid()) return
          const name = padNum(slot + 1),
            report = reports?.[name],
            song = songs.get(i)
          if (!cache.has(slot)) {
            const issues = inspect(data, slot, slots, previews ? usbStudio.state.catalog : null)
            const reason = pluginIssues(report, required)
            if (reason) issues.push('VSTi · ' + reason)
            if (!slots) issues.push(t('Sample inventory unavailable', 'Sample-Bestand nicht lesbar'))
            cache.set(slot, issues)
          }
          const issues = cache.get(slot)
          if (issues.length) count++
          const row = document.createElement('div')
          row.className = 'checkRow' + (issues.length ? ' checkWarning' : '')
          row.innerHTML = `<b>${padNum(i + 1, 2)}</b><div><strong>${esc(song.title || textAt(data[kits[slot].c]) || titleOf(slot))}</strong>
            <small>Kit ${name} · ${esc(report?.plugin || (report?.state === 'unlinked' ? t('No VSTi link', 'Keine VSTi-Verknüpfung') : 'VSTi'))}</small>
            ${issues.map((m) => `<div>${esc(m)}</div>`).join('')}</div><b>${issues.length ? t('Check', 'Prüfen') : ico('check')}</b>`
          rows.appendChild(row)
          if (i % 3 === 2) await delay(1)
        }
        summary.textContent =
          list.length +
          ' ' +
          t('steps', 'Schritte') +
          ' · ' +
          names.length +
          ' Kits · ' +
          count +
          ' ' +
          t('to review', 'zu prüfen') +
          (inspected ? ' · TD-27' : t(' · editor data', ' · Editor-Daten'))
      } catch (e) {
        if (valid()) summary.textContent = e.message
      } finally {
        if (serial === scan) {
          buttons.forEach((b) => (b.disabled = false))
          checking = reading = false
          if (!valid())
            summary.textContent = t('Reopen after list changes.', 'Nach Listenwechsel erneut öffnen.')
        }
      }
    }
    function close() {
      if (reading) link.cancel = true
      scan++
      checking = reading = false
      check.close()
    }
    check.oncancel = (e) => {
      e.preventDefault()
      close()
    }
    check.onclick = (e) => {
      const action = e.target.closest('button')?.dataset.check
      if (action === 'close') close()
      else if (action) runCheck(action === 'read' || !!inspected)
    }
    check.onchange = () => runCheck()
    check.showModal()
    return runCheck()
  }
  return { open, run, inspect, pluginIssues }
})()
