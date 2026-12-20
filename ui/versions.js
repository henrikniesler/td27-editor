'use strict'
// Separate from the byte-level undo stack and the space-limited localStorage
// workspace. IndexedDB serializes writes, including retention, across windows.
window.kitHistory = (() => {
  const panel = $('#versions')
  const complete = (slot, data) => kits[slot]?.all.every((a) => full(a, data[a]))
  const limit = 30
  let database,
    group,
    session = 0
  function connect() {
    if (!database) {
      database = new Promise((resolve, reject) => {
        const req = indexedDB.open('td27-kit-versions', 1)
        req.onupgradeneeded = () => {
          const table = req.result.createObjectStore('versions', { keyPath: 'id', autoIncrement: true })
          table.createIndex('slot', 'slot')
        }
        req.onerror = req.onblocked = () => reject(Error('IndexedDB'))
        req.onsuccess = () => {
          req.result.onversionchange = () => {
            req.result.close()
            database = null
          }
          resolve(req.result)
        }
      }).catch((e) => {
        database = null
        throw e
      })
    }
    return database
  }
  async function access(slot, fn, write = false) {
    const storage = await connect()
    return new Promise((resolve, reject) => {
      const tx = storage.transaction('versions', write ? 'readwrite' : 'readonly')
      const table = tx.objectStore('versions')
      const req = table.index('slot').getAll(slot)
      let result
      tx.oncomplete = () => resolve(result)
      tx.onabort = () => reject(tx.error || Error('IndexedDB'))
      req.onsuccess = () => {
        try {
          result = fn(req.result.reverse(), table)
        } catch (e) {
          tx.abort()
          reject(e)
        }
      }
    })
  }
  // Old installations use the same schema. Receipts are optional fields on
  // individual rows, so no database migration or destructive reset is needed.
  const localRows = (slot) => access(slot, (rows) => rows)
  async function slots() {
    const storage = await connect()
    return new Promise((resolve, reject) => {
      const tx = storage.transaction('versions')
      const req = tx.objectStore('versions').index('slot').openKeyCursor(null, 'nextunique')
      const result = []
      req.onsuccess = () => {
        const cursor = req.result
        if (!cursor) return
        if (Number.isInteger(cursor.key) && kits[cursor.key]) result.push(cursor.key)
        cursor.continue()
      }
      tx.oncomplete = () => resolve(result)
      tx.onabort = () => reject(tx.error || Error('IndexedDB'))
    })
  }
  function trim(rows, table, reserve = 0) {
    const folder = sync.destination()
    for (const old of rows.filter((r) => !r.name).slice(limit - reserve))
      if (!folder || sync.sent(old, folder)) table.delete(old.id)
  }
  function acknowledge(slot, folder, receipts) {
    return access(
      slot,
      (rows, table) => {
        for (const r of rows) {
          if (!receipts.has(r.id)) continue
          r.shared = { folder, revision: receipts.get(r.id) }
          table.put(r)
        }
        trim(rows, table)
      },
      true,
    )
  }
  const sync = versionSync({ slots, rows: localRows, acknowledge })
  const failure = () =>
    t(
      'Could not save the version. Check free disk space.',
      'Version konnte nicht gesichert werden. Freien Speicher prüfen.',
    )
  async function checkpoint(slot, reason, name = '') {
    group = null
    if (!kits[slot]) return false
    if (!complete(slot, offline)) {
      if (!name && !kits[slot].all.some((a) => offline[a])) return true
      toast(t('Cannot back up an incomplete kit.', 'Unvollständiges Kit kann nicht gesichert werden.'))
      return false
    }
    const blocks = subset(offline, kits[slot].all)
    const row = { slot, time: Date.now(), reason, name, source: S.source, blocks }
    try {
      const added = await access(
        slot,
        (rows, table) => {
          if (!name && rows.length && kits[slot].all.every((a) => eq(rows[0].blocks[a], blocks[a]))) return
          table.add(row)
          if (!name) trim(rows, table, 1)
          return true
        },
        true,
      )
      if (added) sync.background(slot)
      return true
    } catch {
      toast(failure())
      return false
    }
  }
  function beforeEdit() {
    if (S.live) return
    const time = Date.now()
    if (group?.slot === S.kit && time - group.last < 8000 && time - group.start < 60000) {
      group.last = time
      return
    }
    const job = checkpoint(S.kit, 'edit')
    const current = (group = { slot: S.kit, start: time, last: time })
    job.then((ok) => {
      if (!ok && current === group) group = null
    })
  }
  async function beforeProject() {
    const jobs = kits.filter((k) => complete(k.i, offline)).map((k) => checkpoint(k.i, 'project'))
    return (await Promise.all(jobs)).every(Boolean)
  }
  function label(r) {
    return (
      r.name ||
      {
        edit: t('Before editing', 'Vor Bearbeitung'),
        reset: t('Before reset', 'Vor Zurücksetzen'),
        restore: t('Before restore', 'Vor Wiederherstellung'),
        copy: t('Before copy', 'Vor Kopie'),
        compare: t('Before transfer', 'Vor Übernahme'),
        load: t('Before import', 'Vor Import'),
        project: t('Before project import', 'Vor Projektimport'),
      }[r.reason] ||
      t('Automatic', 'Automatisch')
    )
  }
  async function open() {
    let pending = false,
      items = [],
      folder = '',
      isDefault = false,
      proposal
    const slot = S.kit,
      live = S.live,
      source = db,
      token = ++session
    const valid = () =>
      panel.open && session === token && slot === S.kit && db === source && S.live === live && !link.busy
    const q = (s) => panel.querySelector(s)
    const button = (key, title, icon = '', cls = '') =>
      `<button type="button" class="${cls}" data-version="${key}" title="${title}" aria-label="${title}">${icon ? ico(icon, 16) : ''}${cls === 'square' ? '' : title}</button>`
    const enableText = t('Sync history', 'Verlauf abgleichen')
    const searchText = t('Find a version, kit or date', 'Version, Kit oder Datum suchen')
    const fmt = new Intl.DateTimeFormat(S.lang, { dateStyle: 'medium', timeStyle: 'medium' })
    const about = t(
      'Includes existing and future versions of all kits on this PC. Choose the same synced folder on both PCs.',
      'Umfasst vorhandene und künftige Versionen aller Kits auf diesem PC. Auf beiden PCs denselben synchronisierten Ordner wählen.',
    )
    panel.innerHTML = `<div class="dhead"><h2 id="versionsTitle">${t('Kit versions', 'Kit-Versionen')} · ${padNum(slot + 1)} · ${esc(titleOf(slot))}</h2>
      ${button('close', t('Close', 'Schließen'), 'close', 'square')}</div>
      <div class="content">
      <section class="versionSync">
        <div class="row"><strong>${ico('folder', 18)} Studio · OneDrive</strong><small id="versionState"></small>
        <span class="space"></span>${button('choose', t('Choose folder…', 'Ordner wählen…'))}
        ${button('sync', enableText, 'reload')}
        ${button('refresh', t('Refresh', 'Aktualisieren'), 'reload', 'square')}</div>
        <div id="versionPath" tabindex="0"></div>
        <small id="versionHelp"></small>
        <div id="versionChoice" hidden>
          <strong>${t('Change the Studio folder and enable history sync?', 'Studio-Ordner ändern und Verlaufsabgleich aktivieren?')}</strong>
          <div id="versionTarget"></div>
          <p>${t('Also changes the folder for kits, layouts, set lists and VSTi presets. Existing files stay in place.', 'Ändert auch den Ordner für Kits, Aufbauten, Setlisten und VSTi-Presets. Bisherige Dateien bleiben erhalten.')} ${about}</p>
          <label><input id="versionCopy" type="checkbox"> ${t('Also copy missing Studio files. History from other PCs stays in the old folder.', 'Fehlende Studio-Dateien mitkopieren. Versionen anderer PCs bleiben im alten Ordner.')}</label>
          <div class="row">${button('cancel', t('Cancel', 'Abbrechen'))}${button('use', t('Use folder and sync', 'Ordner nutzen und abgleichen'), 'check', 'primary')}</div>
        </div>
      </section>
      <form class="versionForm"><input maxlength="72" required aria-label="${t('Version name', 'Versionsname')}" placeholder="${t('Version name', 'Versionsname')}"><button class="primary">${ico('save')} ${t('Save version', 'Version sichern')}</button></form>
      <div class="versionNotice" role="status"></div>
      <div class="versionFilters" hidden>
        <input id="versionSearch" type="search" aria-label="${searchText}" placeholder="${searchText}" autocomplete="off">
        <label><input id="versionNamed" type="checkbox"> ${t('Named only', 'Nur benannte')}</label>
        <small id="versionCount" aria-live="polite"></small>
      </div>
      <div class="versionsList"></div>
      <small>${t('Local history keeps named versions and 30 automatic snapshots per kit. Audio files and VSTi links stay separate.', 'Lokal bleiben benannte Versionen und 30 automatische Stände pro Kit. Audiodateien und VSTi-Verknüpfungen bleiben separat.')}</small></div>`
    const input = q('.versionForm input'),
      status = q('[role=status]')
    if (live) {
      q('.versionForm').hidden = true
      q('.versionForm').insertAdjacentHTML(
        'beforebegin',
        '<p>' +
          t(
            'TD-27 connected. Export is available. Disconnect to compare, copy or restore offline.',
            'TD-27 verbunden. Export ist möglich. Zum Vergleichen, Kopieren oder Wiederherstellen die Verbindung trennen.',
          ) +
          '</p>',
      )
    }
    const control = (key) => q('[data-version="' + key + '"]')
    function controls() {
      const on = sync.enabled(folder)
      q('#versionChoice').hidden = !proposal
      for (const el of panel.querySelectorAll('button')) {
        const key = el.dataset.version
        el.disabled =
          key !== 'close' &&
          (pending ||
            (!!proposal && !['cancel', 'use'].includes(key)) ||
            (live && ['delete', 'restore', 'compare', 'copy'].includes(key)))
      }
      q('#versionState').textContent = on ? t('Sync on', 'Abgleich aktiv') : t('Local only', 'Nur lokal')
      q('#versionState').classList.toggle('synced', on)
      q('#versionPath').textContent = folder || '—'
      const toggle = control('sync')
      toggle.hidden = !folder || (isDefault && !on)
      toggle.textContent = on ? t('Turn off', 'Ausschalten') : enableText
      toggle.title = toggle.textContent
      toggle.setAttribute('aria-label', toggle.title)
      toggle.classList.toggle('primary', !on)
      q('#versionHelp').textContent = on
        ? t(
            'KitVersions · Open or refresh to see new files. Removing a local copy keeps the folder copy.',
            'KitVersions · Zum Einlesen öffnen oder aktualisieren. Lokales Löschen lässt die Ordnerkopie bestehen.',
          )
        : about
    }
    function filter() {
      const query = q('#versionSearch').value.trim().toLowerCase()
      const named = q('#versionNamed').checked
      let count = 0
      for (const row of panel.querySelectorAll('.versionRow')) {
        const item = items[+row.dataset.entry]
        row.hidden =
          (named && !item.name) ||
          (query !== '' && ![label(item), item.title, fmt.format(item.time)].join(' ').toLowerCase().includes(query))
        if (!row.hidden) count++
      }
      q('#versionCount').textContent = count
        ? count + ' / ' + items.length
        : t('No matches', 'Keine Treffer')
    }
    q('#versionSearch').oninput = q('#versionNamed').onchange = filter
    function display(rows, shared = []) {
      items = sync.combine(rows, shared, folder)
      q('.versionsList').innerHTML =
        items
          .map((r, i) => {
            const where = r.mirrored
              ? t('Local + folder', 'Lokal + Ordner')
              : r.id
                ? t('Local', 'Lokal')
                : t('Folder', 'Ordner')
            return `<div class="versionRow" data-entry="${i}">
          <div><strong>${esc(label(r))}</strong><small>${esc(fmt.format(r.time))} · ${esc(r.title)}</small></div>
          <span class="versionOrigin ${r.mirrored || !r.id ? 'synced' : ''}">${where}</span>
          ${live ? '' : button('compare', t('Compare', 'Vergleichen')) + button('copy', t('Copy sound', 'Sound kopieren'), 'clone', 'square')}
          ${button('export', t('Export kit', 'Kit exportieren'), 'dl', 'square')}
          ${button('restore', t('Restore', 'Wiederherstellen'), 'undo')}
          ${r.id ? button('delete', t('Delete local copy', 'Lokale Kopie löschen'), 'trash', 'square') : '<span class="versionSpacer"></span>'}</div>`
          })
          .join('') || t('No versions yet.', 'Noch keine Versionen.')
      q('.versionFilters').hidden = !items.length
      filter()
      controls()
    }
    async function refresh(all = false) {
      const rows = await localRows(slot)
      if (!valid()) return
      display(rows)
      const info = await studioFiles.historyFolder()
      if (!valid()) return
      folder = info.folder
      isDefault = info.isDefault
      if (folder) sync.folderChanged(folder)
      controls()
      if (!sync.enabled(folder)) return
      status.textContent = t('Checking folder…', 'Prüfe Ordner…')
      let copied = 0,
        warning = ''
      try {
        await sync.flush(all ? null : slot, () => {
          if (valid()) status.textContent = t('Saved to folder · ', 'Im Ordner gesichert · ') + ++copied
        })
      } catch (e) {
        warning =
          t(
            'Some versions are still local. Retry with Refresh. ',
            'Einige Stände sind noch lokal. Mit Aktualisieren erneut versuchen. ',
          ) + e.message
      }
      if (!valid() || !sync.enabled(folder)) return
      const result = await studioFiles.historyList(folder, slot)
      const latest = await localRows(slot)
      if (!valid() || !sync.enabled(folder)) return
      display(latest, result.entries)
      if (result.skipped)
        warning +=
          ' ' +
          t(
            'Invalid or online-only files skipped. Choose “Always keep on this device” in Explorer.',
            'Ungültige oder nur online verfügbare Dateien übersprungen. Im Explorer „Immer auf diesem Gerät behalten“ wählen.',
          ) +
          ' (' +
          result.skipped +
          ')'
      status.classList.toggle('versionWarning', !!warning)
      status.textContent =
        warning ||
        t('Versions in folder for this kit · ', 'Versionen im Ordner für dieses Kit · ') +
          result.entries.length
    }
    async function act(action, index) {
      if (pending || !valid()) return
      if (live && ['save', 'delete', 'restore', 'compare', 'copy'].includes(action)) return
      pending = true
      status.textContent = ''
      status.classList.remove('versionWarning')
      controls()
      try {
        if (action === 'choose') {
          const choice = await studioFiles.pick()
          if (!valid() || !choice) return
          if (!choice.same) {
            proposal = choice
            q('#versionTarget').textContent = choice.folder
            q('#versionCopy').checked = false
            return
          }
          if (!choice.isDefault && !sync.enabled(folder)) action = 'sync'
          else return
        }
        if (action === 'cancel') {
          proposal = null
          return
        }
        if (action === 'use') {
          const choice = proposal
          proposal = null
          const view = await studioFiles.change(choice.token, q('#versionCopy').checked)
          if (!valid() || view.folder !== choice.folder) return
          if (view.folderError) throw Error(view.folderError)
          sync.select(view.folder)
        } else if (action === 'sync') {
          if (!folder || (isDefault && !sync.enabled(folder))) return
          if (sync.enabled(folder)) sync.select('')
          else {
            if (
              !confirm(
                about + '\n\n' + folder + '\n\n' + t('Enable history sync?', 'Verlaufsabgleich aktivieren?'),
              )
            )
              return
            sync.select(folder)
          }
        } else if (action === 'save') {
          if (!input.value.trim()) return input.focus()
          if (!(await checkpoint(slot, 'manual', input.value.trim()))) throw Error(failure())
          input.value = ''
        } else if (action !== 'list' && action !== 'refresh') {
          const item = items[index]
          if (!item) return
          const row = item.id
            ? await access(slot, (rows) => rows.find((r) => r.id === item.id))
            : await sync.read(folder, slot, item)
          if (!valid()) return
          if (!row)
            throw Error(
              t(
                'Version no longer available. Refresh.',
                'Version nicht mehr verfügbar. Bitte aktualisieren.',
              ),
            )
          if (action === 'compare' || action === 'copy') {
            if (S.live || link.opened || db !== offline || row.slot !== slot) return
            const version = { slot, blocks: row.blocks, title: label(row), date: fmt.format(row.time) }
            // Cancel returns to this exact filtered list. Successful edits close
            // both dialogs so no stale history remains after a new checkpoint.
            if (!window.kitTools.open(action, version, () => {
              if (valid()) panel.close()
            }))
              throw Error(t('Editor busy. Try again shortly.', 'Editor beschäftigt. Gleich erneut versuchen.'))
            return
          }
          if (action === 'delete' && row.id) {
            if (
              !confirm(
                t(
                  'Delete this local version? Any shared copy will remain. ',
                  'Lokale Version löschen? Eine Ordnerkopie bleibt erhalten. ',
                ) + label(row),
              )
            )
              return
            await access(slot, (_, table) => table.delete(row.id), true)
          } else {
            const data = relocate(checkProject(row.blocks), slot, slot)
            if (action === 'export')
              return download(
                fileName(slot) + '-v' + (row.id || row.revision.slice(0, 12)) + '.td27kit',
                archive(data, slot, row.source),
              )
            if (
              action !== 'restore' ||
              !confirm(
                t(
                  'Save the current kit and restore this version offline? ',
                  'Aktuelles Kit sichern und diese Version offline wiederherstellen? ',
                ) + label(row),
              )
            )
              return
            if (S.live || link.opened || db !== offline) return
            if (!(await checkpoint(slot, 'restore'))) throw Error(failure())
            if (!valid() || link.opened || db !== offline) return
            if (!savePref('offline', { ...offline, ...data })) throw Error(t('Storage full', 'Speicher voll'))
            Object.assign(offline, data)
            S.source = row.source === 'demo' ? 'demo' : 'file'
            savePref('source', S.source)
            resetHistory()
            render()
            panel.close()
            toast(t('Version restored offline', 'Version offline wiederhergestellt'))
            return
          }
        }
        await refresh(['use', 'sync', 'refresh'].includes(action))
      } catch (e) {
        if (valid()) {
          status.classList.add('versionWarning')
          status.textContent = e.message || failure()
        }
      } finally {
        pending = false
        if (valid()) controls()
      }
    }
    panel.querySelector('form').onsubmit = (e) => {
      e.preventDefault()
      if (!proposal) act('save')
    }
    panel.onclick = (e) => {
      const action = e.target.closest('[data-version]')?.dataset.version
      if (action === 'close') panel.close()
      else if (action) act(action, Number(e.target.closest('[data-entry]')?.dataset.entry))
    }
    panel.showModal()
    return act('list')
  }
  return {
    open,
    close: () => panel.close(),
    beforeEdit,
    checkpoint,
    beforeProject,
    start: sync.start,
    folderChanged: sync.folderChanged,
  }
})()
