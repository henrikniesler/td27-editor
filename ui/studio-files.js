'use strict'

// One modal session at a time. Keep its file selection separate from both
// the active TD-27 kit and the local layout shelf underneath this dialog.
function openStudioFiles(kind = 'kit', source = null) {
  const panel = $('#studioFiles')
  if (panel.open) return
  const layoutOnly = typeof shelf !== 'undefined' && shelf && shelf.target !== 'kit'
  if (layoutOnly) kind = 'layout'
  const isKit = () => kind === 'kit'
  const input = () => (isKit() ? null : source)
  const get = (selector) => panel.querySelector(selector)
  const date = new Intl.DateTimeFormat(S.lang === 'de' ? 'de-DE' : 'en-GB', {
    dateStyle: 'short',
    timeStyle: 'short',
  })
  let library = { folder: '', entries: [] },
    choice,
    busy = false,
    selected,
    matches = [],
    shown
  let query = '',
    name = '',
    status = '',
    error = false
  let importing = false,
    preferredVst = '',
    loadVst = true
  const available = () => !!library.folder && !library.folderError
  const button = (action, label, cls = '', allowed = true) =>
    `<button type="button" data-studio="${action}" class="${cls}" ${allowed ? '' : 'disabled'}>${label}</button>`
  const resetName = () => {
    name = (studioFiles.defaultName(kind, input()) || '').slice(0, 80)
  }
  const slots = () => library.entries.filter((e) => e.kind === kind)
  const kitLabel = () => padNum(S.kit + 1) + ' · ' + titleOf(S.kit)

  function message(text = '', failed = false) {
    status = text
    error = failed
    const box = get('#studioStatus')
    if (box) {
      box.textContent = text
      box.classList.toggle('studioWarn', failed)
    }
  }

  function folderArea() {
    const data = choice || library
    return `<div class="studioDirectory">
      <div class="studioPath">
        <b>${ico('folder', 16)}${choice ? t('New folder', 'Neuer Ordner') : t('Folder', 'Ordner')}</b>
        <span tabindex="0" id="${choice ? 'studioFolderTarget' : 'studioFolder'}">${esc(data.folder || '—')}</span>
      </div>
      ${
        choice || importing
          ? ''
          : `<div class="row">
        ${button('chooseFolder', t('Choose folder…', 'Ordner wählen…'))}
        ${button('defaultFolder', t('Use default', 'Standard verwenden'), 'plain', !library.isDefault)}
      </div>`
      }
    </div>
    ${
      library.folderError
        ? `<p class="studioWarn studioNotice" role="alert">${esc(library.folderError)}</p>`
        : library.skipped
          ? `<p class="studioWarn studioNotice">${t('Invalid or online-only files skipped', 'Ungültige oder nur online verfügbare Dateien übersprungen')} · ${library.skipped}</p>`
          : ''
    }`
  }

  function confirmFolder() {
    return `<section class="studioChange">
      <h3>${t('Switch folders for kits, layouts and set lists?', 'Ordner für Kits, Aufbauten und Setlisten wechseln?')}</h3>
      <p>${t(
        'Existing files stay in place. History sync pauses until enabled in Kit versions. The USB Audio recording folder stays separate.',
        'Bisherige Dateien bleiben erhalten. Den Abgleich unter Kit-Versionen neu aktivieren. Der Aufnahmeordner unter USB Audio bleibt unabhängig.',
      )}</p>
      ${
        available() && library.entries.length
          ? `<label><input id="studioCopyMissing" type="checkbox">
        ${t('Copy missing kits, layouts, set lists and kit preset links. Keep existing files.', 'Fehlende Kits, Aufbauten, Setlisten und Kit-Preset-Zuordnungen kopieren. Vorhandene Dateien bleiben erhalten.')}</label>`
          : ''
      }
      <div class="row">
        ${button('useFolder', t('Use folder', 'Ordner verwenden'), 'primary')}
        ${button('cancelFolder', t('Cancel', 'Abbrechen'))}
      </div>
    </section>`
  }

  function confirmImport() {
    return `<section class="studioChange">
      <h3>${t('Copy all saved local layouts?', 'Alle gespeicherten lokalen Aufbauten kopieren?')}</h3>
      <p>${t('Existing names will be skipped. Audio and MIDI devices stay local.', 'Vorhandene Namen werden übersprungen. Audio- und MIDI-Geräte bleiben lokal.')}</p>
      <label><input id="studioImportVst" type="checkbox">
        ${t('Include linked VSTi presets', 'Verknüpfte VSTi-Presets mitkopieren')}</label>
      <p>${t('If checked, layouts with unavailable presets will be skipped. Plug-ins and sound libraries must be installed separately on each PC.', 'Bei aktivierter Option werden Aufbauten mit fehlendem Preset übersprungen. Plug-ins und Soundbibliotheken müssen auf jedem PC installiert sein.')}</p>
      <div class="row">
        ${button('confirmImport', t('Copy layouts', 'Aufbauten kopieren'), 'primary')}
        ${button('cancelImport', t('Cancel', 'Abbrechen'))}
      </div>
    </section>`
  }

  function savePane() {
    const title = isKit() ? kitLabel() : source?.name || studioFiles.defaultName(kind, input())
    const help = isKit()
      ? t(
          'Includes kit settings and user sample references. WAV files stay separate.',
          'Enthält Kit-Einstellungen und Verweise auf User-Samples. WAV-Dateien bleiben separat.',
        )
      : t(
          'Pad positions and split inputs apply on the PC only. Audio and MIDI devices stay local.',
          'Pad-Positionen und geteilte Eingänge gelten nur am PC. Audio- und MIDI-Geräte bleiben lokal.',
        )
    return `<section class="studioSource">
      <h3>${isKit() ? t('Current kit', 'Aktuelles Kit') : source ? t('Selected layout', 'Gewählter Aufbau') : t('Current layout', 'Aktueller Aufbau')}</h3>
      <div class="studioOrigin">${ico(isKit() ? 'kit' : 'move')}<b title="${esc(title)}">${esc(title)}</b></div>
      <p>${help}</p>
      ${
        isKit()
          ? ''
          : `<label for="studioVstMode">${t('VSTi preset to save', 'VSTi-Preset zum Speichern')}</label>
        <select id="studioVstMode"></select>`
      }
      <label for="studioName">${t('New file name', 'Neuer Dateiname')}</label>
      <input id="studioName" maxlength="80" autocomplete="off" spellcheck="false" value="${esc(name)}">
      ${button('save', ico('save', 16) + t('Save as new', 'Als neue Datei speichern'), 'primary', false)}
      ${
        isKit()
          ? button(
              'importKits',
              ico('clone', 15) + t('Copy local kits', 'Lokale Kits kopieren'),
              '',
              available(),
            )
          : button(
              'importLayouts',
              ico('clone', 15) + t('Copy my local layouts', 'Lokale Aufbauten kopieren'),
              '',
              available(),
            )
      }
    </section>`
  }

  function filePane() {
    const term = isKit() ? t('Find kit', 'Kit suchen') : t('Find layout', 'Aufbau suchen')
    const help = !S.live
      ? t(
          'Opening a kit changes the offline workspace. Connect the TD-27 to transfer it.',
          'Öffnen ändert den Offline-Arbeitsbereich. Zum Übertragen das TD-27 verbinden.',
        )
      : 'TD-27 · ' +
        kitLabel() +
        ' · ' +
        (studioFiles.canTransfer()
          ? t(
              'Live editing enabled. Back up to SD before transfer.',
              'Bearbeitung aktiv. Vor dem Übertragen auf SD sichern.',
            )
          : t(
              'Read the active kit and enable live editing to transfer.',
              'Zum Übertragen das aktive Kit lesen und die Bearbeitung freigeben.',
            ))
    return `<section class="studioSaved">
      <div class="studioTools">
        <h3>${isKit() ? t('Saved kits', 'Gespeicherte Kits') : t('Saved layouts', 'Gespeicherte Aufbauten')} <small id="studioCount"></small></h3>
        <input type="search" id="studioSearch" placeholder="${term}" aria-label="${term}" value="${esc(query)}">
      </div>
      <div id="studioList"></div>
      ${
        isKit()
          ? `<p>${esc(help)}</p>`
          : `<div class="studioLoad">
        <label hidden><input type="checkbox" id="studioLoadVst"><span></span></label>
        <p>${t(
          'Loading replaces the current layout. Install the same trusted VSTi and sounds on each PC. You may need to pair the plug-in on first load.',
          'Laden ersetzt den aktuellen Aufbau. Auf jedem PC dasselbe vertrauenswürdige VSTi und die Sounds installieren. Beim ersten Laden ggf. das Plug-in zuordnen.',
        )}</p>
      </div>`
      }
      <div class="studioButtons">
        ${button('update', t('Overwrite', 'Überschreiben'), '', false)}
        ${button('open', isKit() ? t('Open offline', 'Offline öffnen') : t('Load layout', 'Aufbau laden'), isKit() && S.live ? '' : 'primary', false)}
        ${isKit() ? button('transfer', t('Transfer to this slot', 'Auf diesen Platz übertragen'), 'warn', false) : ''}
      </div>
    </section>`
  }

  function showVstOptions() {
    const options = []
    const saved = selected?.instrument
    if (source?.instrument?.id)
      options.push(['local', t('Local layout', 'Lokaler Aufbau') + ' · ' + source.instrument.name])
    if (vi.state === 'ready') options.push(['live', t('Active', 'Aktiv') + ' · ' + vi.name])
    if (saved) options.push(['keep', t('Keep saved VSTi', 'VSTi beibehalten') + ' · ' + saved.name])
    options.push(['none', t('Pads only', 'Nur Pads')])
    const field = get('#studioVstMode')
    field.replaceChildren(...options.map(([value, label]) => new Option(label, value)))
    field.value = options.some(([value]) => value === preferredVst)
      ? preferredVst
      : preferredVst
        ? 'none'
        : options[0][0]
    shown.plugin = vi.name
    saveLabel()
    const checkbox = get('#studioLoadVst')
    checkbox.parentElement.hidden = !saved
    checkbox.checked = !!saved && loadVst
    checkbox.nextElementSibling.textContent = saved
      ? t('Load VSTi preset', 'VSTi-Preset laden') + ' · ' + saved.name
      : ''
    checkbox.parentElement.title = checkbox.nextElementSibling.textContent
  }

  function saveLabel() {
    const field = get('#studioVstMode')
    field.title = field.selectedOptions[0].text
    get('[data-studio=save]').innerHTML =
      ico('save', 16) +
      (field.value === 'keep'
        ? t('Save new file · pads only', 'Neue Datei speichern · nur Pads')
        : t('Save as new', 'Als neue Datei speichern'))
  }

  function enableActions() {
    const writable = !busy && available() && studioFiles.canSave(kind, input())
    get('[data-studio=save]').disabled = !writable || !name.trim()
    get('[data-studio=update]').disabled = !writable || !selected
    get('[data-studio=open]').disabled = busy || !available() || !selected || (isKit() && S.live)
    if (isKit())
      get('[data-studio=transfer]').disabled = busy || !available() || !selected || !studioFiles.canTransfer()
  }

  function list() {
    const all = slots(),
      filter = query.trim().toLowerCase()
    matches = all.filter((e) => e.name.toLowerCase().includes(filter))
    selected = matches.find((e) => e.name === selected?.name) || matches[0]
    get('#studioCount').textContent = filter ? matches.length + ' / ' + all.length : all.length
    const area = get('#studioList')
    const empty = !available()
      ? t('Choose a folder to get started.', 'Zuerst einen Ordner wählen.')
      : filter
        ? t('No matching files.', 'Keine passenden Dateien.')
        : t('No files saved here yet.', 'Hier sind noch keine Dateien gespeichert.')
    area.innerHTML =
      matches
        .map(
          (e, index) =>
            `<button type="button" data-entry="${index}" aria-pressed="${e === selected}" title="${esc(e.name + (e.instrument ? '\nVSTi · ' + e.instrument.name : ''))}">
        ${ico(isKit() ? 'kit' : 'move', 16)}<span>${esc(e.name)}${e.instrument ? `<small>VSTi · ${esc(e.instrument.name)}</small>` : ''}</span><small>${esc(date.format(e.updated))}</small>
      </button>`,
        )
        .join('') || `<p>${empty}</p>`
    get('[data-entry][aria-pressed=true]')?.scrollIntoView({ block: 'nearest' })
    if (!isKit()) showVstOptions()
    enableActions()
  }

  function paint() {
    shown = { guard, db, live: S.live, current: liveKit, slot: S.kit, label: kitLabel() }
    panel.innerHTML = `<div class="dhead">
      <h2 id="studioTitle">${t('Kits & layouts', 'Kits & Aufbauten')}</h2>
      <div class="seg">
        ${button('kit', ico('kit', 16) + 'Kits', isKit() ? 'active' : '', !choice && !importing && !layoutOnly)}
        ${button('layout', ico('move', 16) + t('Layouts', 'Aufbauten'), isKit() ? '' : 'active', !choice && !importing)}
      </div>
      <div class="row">
        ${button('refresh', ico('reload'), 'square', !choice && !importing)}
        ${button('close', ico('close'), 'square')}
      </div>
    </div>
    ${folderArea()}
    ${choice ? confirmFolder() : importing ? confirmImport() : `<div class="studioContent">${savePane()}${filePane()}</div>`}
    <div class="studioFoot">
      <div role="status" id="studioStatus"></div>
      <small>${t('For OneDrive, keep files on this device and refresh after sync.', 'Bei OneDrive Dateien auf diesem Gerät behalten und nach der Synchronisierung aktualisieren.')}</small>
    </div>`
    get('[data-studio=refresh]').title = t('Refresh folder', 'Ordner aktualisieren')
    get('[data-studio=close]').title = t('Close', 'Schließen')
    if (!choice && !importing) list()
    message(status, error)
  }

  async function request(text, work) {
    busy = true
    message(text)
    panel.setAttribute('aria-busy', 'true')
    panel.querySelectorAll('button,input,select').forEach((el) => (el.disabled = true))
    const previous = shown
    try {
      const result = await work()
      if (!events.signal.aborted) message(result || '')
    } catch (e) {
      if (!events.signal.aborted) message(e.message || String(e), true)
    } finally {
      busy = false
      if (!events.signal.aborted && panel.open) {
        panel.removeAttribute('aria-busy')
        if (isKit() && previous && !matchesKit(previous)) resetName()
        paint()
      }
    }
  }

  function matchesKit(view) {
    return (
      view.guard === guard &&
      view.db === db &&
      view.live === S.live &&
      view.current === liveKit &&
      view.slot === S.kit &&
      view.label === kitLabel()
    )
  }
  async function refresh() {
    try {
      library = await studioFiles.index()
    } catch (e) {
      library = { ...library, entries: [], skipped: 0, folderError: e.message || String(e) }
    }
  }

  function chooseFolder(useDefault) {
    return request(t('Choosing folder…', 'Ordner auswählen…'), async () => {
      const next = await studioFiles.pick(useDefault)
      if (next?.same) return refresh()
      if (next) choice = next
    })
  }
  function changeFolder() {
    const copy = !!get('#studioCopyMissing')?.checked,
      token = choice.token
    choice = null
    return request(
      copy ? t('Copying files…', 'Dateien kopieren…') : t('Opening folder…', 'Ordner öffnen…'),
      async () => {
        library = await studioFiles.change(token, copy)
        selected = null
        query = ''
        if (!library.folderError)
          return copy
            ? t('Files copied', 'Dateien kopiert') + ' · ' + library.copied
            : t('Folder changed.', 'Ordner gewechselt.')
      },
    )
  }
  function importLocal() {
    if (
      isKit() &&
      !confirm(
        t(
          'Copy all complete kits from the local offline workspace, even while connected? Existing names will be skipped.',
          'Alle vollständigen Kits aus dem lokalen Offline-Arbeitsbereich kopieren, auch bei aktiver Verbindung? Bereits vorhandene Namen werden übersprungen.',
        ),
      )
    )
      return
    const includeVst = !!get('#studioImportVst')?.checked
    importing = false
    return request(t('Copying files…', 'Dateien kopieren…'), async () => {
      const result = isKit() ? await studioFiles.importKits() : await studioFiles.importLayouts(includeVst)
      query = ''
      await refresh()
      return (
        result.copied +
        t(' copied', ' kopiert') +
        ' · ' +
        result.skipped +
        t(' skipped', ' übersprungen') +
        (result.unavailable
          ? ' · ' + result.unavailable + t(' with missing VSTi presets', ' mit fehlendem VSTi-Preset')
          : '')
      )
    })
  }

  function overwriteMessage(entry, mode) {
    let text =
      t(
        'Replace this file with the current settings?',
        'Diese Datei mit den aktuellen Einstellungen überschreiben?',
      ) +
      '\n' +
      entry.name
    if (isKit()) return text
    const existing = entry.instrument?.name
    if (mode === 'keep')
      return (
        text +
        '\n\n' +
        t('Keep the saved VSTi preset', 'Gespeichertes VSTi-Preset beibehalten') +
        ' · ' +
        existing
      )
    if (mode === 'none')
      return existing
        ? text +
            '\n\n' +
            t('This removes the saved VSTi preset', 'Das gespeicherte VSTi-Preset wird entfernt') +
            ' · ' +
            existing
        : text
    if (existing)
      text +=
        '\n\n' +
        t('This replaces the saved VSTi preset', 'Das gespeicherte VSTi-Preset wird ersetzt') +
        ' · ' +
        existing
    return (
      text +
      '\n' +
      t('New VSTi preset', 'Neues VSTi-Preset') +
      ' · ' +
      get('#studioVstMode').selectedOptions[0].text
    )
  }

  function perform(key) {
    if (busy) return
    if (key === 'close') return panel.close()
    if (key === 'cancelFolder') {
      choice = null
      message()
      return paint()
    }
    if (key === 'useFolder') return changeFolder()
    if (choice) return
    if (key === 'importLayouts' || key === 'cancelImport') {
      importing = key === 'importLayouts'
      message()
      paint()
      if (importing) get('#studioImportVst').focus()
      else get('[data-studio=importLayouts]').focus()
      return
    }
    if (key === 'confirmImport' || key === 'importKits') return importLocal()
    if (importing) return
    if (key === 'kit' || key === 'layout') {
      if (key === kind) return
      kind = key
      query = ''
      selected = null
      resetName()
      message()
      return paint()
    }
    if (key === 'refresh') return request(t('Reading folder…', 'Ordner lesen…'), refresh)
    if (key === 'chooseFolder' || key === 'defaultFolder') return chooseFolder(key === 'defaultFolder')
    if (isKit() && !matchesKit(shown)) {
      resetName()
      message(
        t(
          'Kit changed. Check the current kit and try again.',
          'Kit gewechselt. Aktuelles Kit prüfen und erneut versuchen.',
        ),
        true,
      )
      return paint()
    }
    const entry = selected
    if (key === 'save' || key === 'update') {
      if (!studioFiles.canSave(kind, input())) return paint()
      const replace = key === 'update'
      const selection = get('#studioVstMode')?.value || 'none'
      const mode = !replace && selection === 'keep' ? 'none' : selection
      if (replace && (!entry || !confirm(overwriteMessage(entry, mode)))) return
      if (mode === 'live' && (vi.state !== 'ready' || vi.name !== shown.plugin)) {
        message(
          t(
            'Active VSTi changed. Check the preset before saving.',
            'Aktives VSTi geändert. Preset vor dem Speichern prüfen.',
          ),
          true,
        )
        return paint()
      }
      return request(t('Saving…', 'Speichern…'), async () => {
        selected = await studioFiles.save(
          kind,
          replace ? entry.name : name.trim(),
          replace ? entry.revision : '',
          input(),
          mode,
        )
        query = ''
        const saved = selected.name
        await refresh()
        return t('Saved', 'Gespeichert') + ' · ' + saved
      })
    }
    if (!entry) return
    if (key === 'open')
      return request(t('Opening…', 'Öffnen…'), async () => {
        if ((await studioFiles.load(entry, !!entry.instrument && loadVst)) && !events.signal.aborted)
          panel.close()
      })
    if (key === 'transfer' && studioFiles.canTransfer())
      return request(t('Checking kit…', 'Kit prüfen…'), async () => {
        await studioFiles.transfer(entry)
      })
  }

  // close events can arrive after this same dialog has opened again.
  panel.studioSession?.abort()
  const events = new AbortController()
  panel.studioSession = events
  const listen = (event, fn) => panel.addEventListener(event, fn, { signal: events.signal })
  listen('close', () => {
    if (!panel.open) events.abort()
  })
  listen('cancel', (e) => {
    if (busy || choice || importing) e.preventDefault()
    if (!busy && choice) perform('cancelFolder')
    if (!busy && importing) perform('cancelImport')
  })
  listen('click', (e) => {
    e.stopPropagation()
    const el = e.target.closest('button')
    if (busy || !el || el.disabled) return
    if (el.dataset.entry !== undefined) {
      selected = matches[+el.dataset.entry]
      get('[data-entry][aria-pressed=true]')?.setAttribute('aria-pressed', 'false')
      el.setAttribute('aria-pressed', 'true')
      message()
      if (!isKit()) showVstOptions()
      return enableActions()
    }
    if (el.dataset.studio) perform(el.dataset.studio)
  })
  listen('input', (e) => {
    e.stopPropagation()
    if (busy) return
    if (e.target.id === 'studioName') {
      name = e.target.value
      message()
      enableActions()
    } else if (e.target.id === 'studioSearch') {
      query = e.target.value
      list()
    }
  })
  listen('change', (e) => {
    e.stopPropagation()
    if (busy) return
    if (e.target.id === 'studioVstMode') {
      preferredVst = e.target.value
      message()
      saveLabel()
    } else if (e.target.id === 'studioLoadVst') loadVst = e.target.checked
  })
  listen('keydown', (e) => {
    e.stopPropagation()
    if (e.isComposing || busy) return
    if (e.key === 'Enter' && e.target.id === 'studioName') {
      e.preventDefault()
      get('[data-studio=save]').click()
    }
    if (e.ctrlKey && e.key.toLowerCase() === 's') e.preventDefault()
  })
  resetName()
  paint()
  panel.showModal()
  return request(t('Reading folder…', 'Ordner lesen…'), refresh)
}
