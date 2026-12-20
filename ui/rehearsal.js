'use strict'
window.rehearsal = (() => {
  const panel = $('#rehearsal'),
    log = window.rehearsalLog
  let probing = false,
    wavRun = null,
    viewContext = '',
    expanded = false,
    resumeGuide = false,
    notice = '',
    filter = false,
    notes = true,
    preview = false
  const outcomes = () => ({
    pass: 'OK',
    fail: t('Issue', 'Fehler'),
    skip: t('Skip', 'Auslassen'),
    warn: t('Check', 'Prüfen'),
    open: t('Open', 'Offen'),
  })
  function sections() {
    const pages = rehearsalSteps()
    if (validLayout(layout))
      pages[1].steps.push(
        ...learnOrder(layout).map((z) => ({
          id: 'pad-' + z,
          z,
          title: learnLabel(layout, z),
          text: zoneText(z) + (routingSplit(layout, z) ? ' · 2 × mono' : ''),
        })),
      )
    return pages
  }
  const button = (key, text, cls = '', off = false) =>
    `<button type="button" class="${cls}" data-r="${key}" ${off ? 'disabled' : ''}>${text}</button>`
  const displayTime = (at) =>
    new Date(at).toLocaleTimeString(S.lang, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  const labels = () => ({
    safety: t('Write lock', 'Schreibschutz'),
    playback: t('Audio tools', 'Audiofunktionen'),
    layout: t('Layout', 'Aufbau'),
    instrument: 'VSTi',
    preview: t('WAV index', 'WAV-Index'),
    connection: 'MIDI · SysEx',
    current: t('Active kit', 'Aktives Kit'),
    map: t('MIDI mapping', 'MIDI-Zuordnung'),
    bank: t('Trigger bank', 'Trigger-Bank'),
  })
  function checks() {
    const items = Object.entries(log.data.probes)
    if (!items.length && !probing)
      return `<p class="rHint">${t('Quick check reads the current kit and trigger bank. No writes or playback.', 'Der Schnelltest liest das aktuelle Kit und die Trigger-Bank. Keine Schreibzugriffe oder Tonausgabe.')}</p>`
    const flags = items.filter(([, x]) => ['fail', 'warn'].includes(x.status)).length
    return `<details id="rChecks" ${expanded ? 'open' : ''}>
<summary>${
      probing
        ? t('Reading…', 'Lese…')
        : [
            log.scanCurrent()
              ? t('Last check', 'Letzter Test')
              : t('Earlier results · repeat check', 'Frühere Werte · Test wiederholen'),
            displayTime(items[0][1].at),
            items.filter(([, x]) => x.status === 'pass').length + ' OK',
            flags + ' ' + t('to review', 'prüfen'),
            items.filter(([, x]) => x.status === 'skip').length + ' ' + t('skipped', 'ausgelassen'),
          ].join(' · ')
    }</summary>
<div class="rCards">${items
      .map(
        ([k, x]) => `<div data-probe="${esc(k)}" data-status="${x.status}">
<b>${esc(labels()[k])}<span>${x.status === 'skip' ? t('Skipped', 'Ausgelassen') : outcomes()[x.status]}</span></b>${esc(t(x.en, x.de))}</div>`,
      )
      .join('')}</div>
</details>`
  }
  const actions = {
    connect: () => ports(),
    arm: () => ports(),
    library: () => library(),
    display: () => {
      if (!window.moduleDisplay.active) window.moduleDisplay.toggle()
    },
    layout: () => openPresets(),
    learn: () => openPadLearn(),
    monitor: () => monitor(),
    panel: () => {
      showLayout()
      editLayout('rear')
    },
    calibrate: () => window.padCalibration.open(),
    usb: openUsbAudio,
    vst: () => instrumentAction('vst'),
    set: () => changeContext(S.kit, 'set'),
    files: () => openStudioFiles(),
    groove: () => editorTools.run('record'),
    analysis: () => editorTools.run('analysis'),
    check: () => editorTools.run('check'),
    stage: () => editorTools.run('stage'),
    versions: () => editorTools.run('versions'),
  }
  function task(x, current) {
    const d = log.data,
      manual = d.tasks[x.id],
      status = log.result(x.id, current),
      pad = x.z !== undefined
    const reading = pad && d.pads[x.z],
      recent = lastStepEvent(x.id)
    const note = manual?.note || ''
    return `<article data-task="${x.id}" data-status="${status}">
<div class="rMain"><h3>${pad ? '' : `<small>${x.id}</small>`}${esc(x.title)}</h3>
<p>${esc(x.text)}</p>
${reading ? `<div class="rMeasure" data-status="${reading.status}">${current ? t('Measured', 'Gemessen') : t('Earlier reading', 'Frühere Messung')} · ${outcomes()[reading.status]} · ${esc(t(reading.en, reading.de))}</div>` : ''}
${
  x.id === '3.8' && d.wav
    ? `<div class="rMeasure" data-status="${esc(d.wav.status)}">Kit ${esc(d.wav.facts.kit)} · ${displayTime(d.wav.at)} · ${esc(t(d.wav.en, d.wav.de))}</div>`
    : !pad && recent
      ? `<div class="rMeasure" data-status="${esc(recent.status)}">${t('Logged', 'Protokolliert')} · ${displayTime(recent.at)} · ${esc(recent.key)}</div>`
      : ''
}
<textarea rows="1" maxlength="800" aria-label="${t('Note', 'Notiz')} ${esc(x.title)}" placeholder="${t('Add a note…', 'Notiz ergänzen…')}" data-note="${x.id}">${esc(note)}</textarea>
</div>
<div class="rChoices">
<div>${['pass', 'fail', 'skip'].map((v) => `<button data-outcome="${v}" aria-pressed="${manual?.status === v}" class="${status === v ? 'chosen' : ''}">${outcomes()[v]}</button>`).join('')}</div>
${x.action && actions[x.action] ? `<button data-launch="${x.action}">${t('Open', 'Öffnen')} ${ico('right', 13)}</button>` : ''}
${x.id === '3.8' ? button('wav', t('Check WAVs silently', 'WAVs lautlos prüfen')) : ''}
</div></article>`
  }
  function lastStepEvent(id) {
    return log.data.events.findLast((e) => e.step === id && !['manual', 'open'].includes(e.key))
  }
  const context = () =>
    [S.kit, S.live, liveKit, link.arm, guard, log.scanCurrent(), log.padsCurrent()].join('/')
  function refresh() {
    if (window.checklistGuide?.active) return window.checklistGuide.refresh()
    if (
      panel.open &&
      !preview &&
      !probing &&
      !wavRun &&
      !window.rehearsalPads.active &&
      context() !== viewContext
    )
      draw()
  }
  function draw(top = false) {
    viewContext = context()
    const d = log.data,
      pages = sections(),
      current = log.padsCurrent(),
      page = pages[d.page - 1]
    const list = pages.flatMap((p) => p.steps),
      total = log.totals(list, current)
    const scroll = top ? 0 : panel.querySelector('.rPaper')?.scrollTop || 0
    const nav = top ? 0 : panel.querySelector('.rNav')?.scrollTop || 0
    const issues = list.filter(
      (x) =>
        ['warn', 'fail'].includes(log.result(x.id, current)) ||
        ['warn', 'fail'].includes(lastStepEvent(x.id)?.status) ||
        ['warn', 'fail'].includes(d.pads[x.z]?.status),
    )
    const steps = filter ? issues : page.steps
    const n = total.pass + total.warn + total.fail + total.skip
    panel.innerHTML = `<div class="dhead"><h2 id="rehearsalTitle">${t('Rehearsal test', 'Proberaumtest')}</h2>
<span class="rChip">${S.live ? 'TD-27 · ' + (liveKit + 1) : 'OFFLINE'}</span>
${button('scan', ico('reload', 15) + t('Quick check', 'Schnelltest'), 'primary', probing)}
${button('guide', ico('sound', 16) + t('Voice guide', 'Sprachführung'), 'rGuideButton', probing)}
${button('pads', ico('play', 15) + t('Pad test', 'Pad-Test'), '', probing)}
<button data-r="close" aria-label="${t('Close', 'Schließen')}" ${probing ? 'disabled' : ''}>${ico('close')}</button></div>
<div class="rBody"><div class="rNav">
<div class="rTally"><b>${n} / ${list.length}</b> ${t('reviewed', 'bearbeitet')}<progress max="${list.length}" value="${n}"></progress>
<span>${total.pass} OK · ${total.skip} ${t('skipped', 'ausgelassen')}</span></div>
${pages
  .map((p, i) => {
    const counts = log.totals(p.steps, current)
    return `<button data-page="${i + 1}" aria-current="${i === d.page - 1 && !filter ? 'step' : 'false'}">
<span>${i + 1}</span>${p.title}<small>${p.steps.length - counts.open}/${p.steps.length}</small></button>`
  })
  .join('')}
${button('filter', t('Issues', 'Auffällig') + ' · ' + issues.length, filter ? 'chosen' : '')}
</div><div class="rPaper">
${notice ? `<div class="rNotice" role="status">${esc(notice)}</div>` : ''}
${checks()}
<h2>${filter ? t('Issues to review', 'Auffällige Schritte') : page.title}</h2>
<p class="rLead">${filter ? t('Manual and pad results. See the quick check above for device issues.', 'Checkliste und Pads. Gerätefehler stehen oben im Schnelltest.') : page.lead}</p>
${!filter && d.page === 2 ? `<p class="rNotice">${t('Pad test follows this layout. Play each pad softly, normally, then firmly. MIDI alone cannot verify the socket.', 'Der Pad-Test folgt deinem Aufbau. Spiele jeweils leise, mittel und kräftig. Die Buchse lässt sich über MIDI allein nicht bestätigen.')}</p>` : ''}
${steps.map((x) => task(x, current)).join('') || `<p>${t('No issues marked.', 'Keine Auffälligkeiten markiert.')}</p>`}
${!filter && d.page < 7 ? button('next', t('Next section', 'Nächster Abschnitt') + ico('right', 14), 'rNext') : ''}
</div></div>
<div class="rFoot">
${button('new', t('New run', 'Neuer Test'), '', probing)}
${button('stop', t('End log', 'Test beenden'), '', probing)}
<span id="rLocal">${storageText()}</span>
${button('report', ico('save', 15) + t('Report', 'Protokoll'), 'primary', probing)}
</div>`
    panel.querySelector('.rPaper').scrollTop = scroll
    panel.querySelector('.rNav').scrollTop = nav
    const details = panel.querySelector('#rChecks')
    if (details)
      details.ontoggle = () => {
        if (details.isConnected) expanded = details.open
      }
    for (const el of panel.querySelectorAll('textarea')) resize(el)
  }
  function resize(el) {
    el.style.height = ''
    if (el.value) el.style.height = Math.min(100, el.scrollHeight + 3) + 'px'
  }
  function storageText() {
    return log.saved
      ? t(
          'Logging locally until you end the test or exit the editor.',
          'Lokales Protokoll bis zum Testende oder Schließen des Editors.',
        )
      : t(
          'Storage full. Save a report before closing.',
          'Speicher voll. Vor dem Schließen Protokoll speichern.',
        )
  }
  function showReport() {
    preview = true
    log.flush()
    panel.innerHTML = `<div class="dhead"><h2 id="rehearsalTitle">${t('Rehearsal report', 'Prüfprotokoll')}</h2>${button('back', t('Back', 'Zurück'))}</div>
<div class="rReport"><p>${t('Review before sharing. Only the text below will be exported. No automatic upload.', 'Vor der Weitergabe prüfen. Nur der folgende Text wird gespeichert. Kein automatischer Upload.')}</p>
<label><input type="checkbox" id="rNotes" ${notes ? 'checked' : ''}> ${t('Include my notes and pad names', 'Meine Notizen und Pad-Namen einschließen')}</label>
<textarea id="runReport" readonly spellcheck="false" aria-label="Report"></textarea></div>
<div class="rFoot"><span>${t('Save the TXT and attach it to your message.', 'Die TXT-Datei speichern und als Anhang schicken.')}</span>
${button('save', ico('save', 15) + t('Save TXT', 'TXT speichern'), 'primary')}</div>`
    const paint = () => {
      $('#runReport').textContent = log.report(sections(), notes)
    }
    $('#rNotes').onchange = (e) => {
      notes = e.target.checked
      paint()
    }
    paint()
  }
  function save() {
    const file = URL.createObjectURL(new Blob([$('#runReport').value], { type: 'text/plain;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = file
    a.download =
      'TD27-' +
      t('Rehearsal', 'Proberaumtest') +
      '-' +
      new Date().toISOString().slice(0, 19).replaceAll(':', '-') +
      '.txt'
    a.click()
    setTimeout(() => URL.revokeObjectURL(file), 60000)
  }
  function open() {
    if (panel.open) return
    log.begin()
    filter = false
    preview = false
    expanded = false
    notice = ''
    draw(true)
    panel.showModal()
    renderStatus()
    if (resumeGuide) {
      resumeGuide = false
      guide()
    }
  }
  function guide() {
    window.checklistGuide.open(sections(), async (action, id) => {
      filter = expanded = false
      if (action === 'report') return showReport()
      if (action && actions[action]) {
        resumeGuide = true
        log.event('open', { tool: action }, 'info', id)
        close()
        try {
          await actions[action]()
        } catch (e) {
          err(e)
        }
        return
      }
      draw()
      const row = panel.querySelector('[data-task="' + id + '"]')
      row?.scrollIntoView({ block: 'nearest' })
      panel.querySelector('[data-r="guide"]')?.focus({ preventScroll: true })
    })
  }
  function close() {
    log.flush()
    panel.close()
    renderStatus()
  }
  function page(n) {
    log.data.page = n
    log.flush()
    notice = ''
    filter = false
    expanded = false
    draw(true)
  }
  async function scan() {
    probing = true
    notice = ''
    expanded = true
    log.startScan()
    draw(true)
    try {
      await window.rehearsalChecks.run(log.probe, () => !panel.open)
    } catch (e) {
      log.error(e)
      notice = t(
        'Check interrupted. Reconnect and retry.',
        'Prüfung unterbrochen. Neu verbinden und wiederholen.',
      )
    } finally {
      probing = false
      log.flush()
      expanded = true
      draw(true)
    }
  }
  async function checkWav(b) {
    const cycle = (wavRun = {})
    b.classList.add('rCancel')
    try {
      const result = await window.rehearsalWav.run(
        (n, total) => {
          b.textContent = t('Cancel', 'Abbrechen') + ' · ' + n + '/' + total
        },
        () => cycle !== wavRun,
      )
      if (cycle === wavRun) log.wav(result)
    } catch (e) {
      log.error(e)
      if (cycle === wavRun)
        log.wav({
          status: 'fail',
          en: 'Could not check WAVs.',
          de: 'WAV-Prüfung fehlgeschlagen.',
          facts: { kit: S.kit + 1 },
        })
    } finally {
      if (cycle === wavRun) {
        wavRun = null
        draw()
      }
    }
  }
  function cancelWav() {
    wavRun = null
    log.event('wav.cancel', {}, 'info', '3.8')
    draw()
  }
  function testPads() {
    notice = ''
    const opened = window.rehearsalPads.open(log.pad, () => {
      notice = window.rehearsalPads.reason || ''
      log.event('pads.end', { measured: Object.keys(log.data.pads).length })
      log.flush()
      draw(true)
    })
    if (opened) {
      log.data.page = 2
      filter = false
      expanded = false
      log.startPads()
    } else {
      notice = window.rehearsalPads.reason
      log.event('pads.blocked', {}, 'warn', '2.3')
      draw(true)
    }
  }
  panel.addEventListener('input', (e) => {
    const id = e.target.dataset.note
    if (!id) return
    resize(e.target)
    log.item(id, log.data.tasks[id]?.status || 'open', e.target.value)
    $('#rLocal').textContent = storageText()
  })
  panel.onclick = async (e) => {
    const b = e.target.closest('button')
    if (!b || probing) return
    const { r, page: n, launch, outcome } = b.dataset
    if (wavRun) return r === 'wav' || r === 'close' ? cancelWav() : undefined
    if (r === 'wav') return checkWav(b)
    const id = b.closest('[data-task]')?.dataset.task
    if (n) return page(+n)
    if (outcome) {
      log.item(id, log.data.tasks[id]?.status === outcome ? 'open' : outcome)
      draw()
      return
    }
    if (launch) {
      log.event('open', { tool: launch }, 'info', id)
      close()
      try {
        await actions[launch]()
      } catch (ex) {
        err(ex)
      }
      return
    }
    switch (r) {
      case 'close':
        return close()
      case 'stop':
        log.end()
        return close()
      case 'report':
        return showReport()
      case 'save':
        return save()
      case 'back':
        preview = false
        return draw()
      case 'next':
        return page(log.data.page + 1)
      case 'filter':
        filter = !filter
        notice = ''
        return draw(true)
      case 'new':
        if (
          confirm(
            t(
              'Replace this local run, including notes? Save the TXT first if needed.',
              'Diesen lokalen Test samt Notizen ersetzen? Bei Bedarf zuerst die TXT speichern.',
            ),
          )
        ) {
          log.begin(true)
          page(1)
        }
        return
      case 'scan':
        return scan()
      case 'pads':
        return testPads()
      case 'guide':
        return guide()
    }
  }
  panel.oncancel = (e) => {
    e.preventDefault()
    if (wavRun) return cancelWav()
    if (probing) return
    if (preview) {
      preview = false
      draw()
    } else close()
  }
  return { open, refresh }
})()
