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
      await access(
        slot,
        (rows, table) => {
          if (!name && rows.length && kits[slot].all.every((a) => eq(rows[0].blocks[a], blocks[a]))) return
          table.add(row)
          if (!name) for (const old of rows.filter((r) => !r.name).slice(limit - 1)) table.delete(old.id)
        },
        true,
      )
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
    if (S.live)
      return toast(
        t('Disconnect to restore local kits.', 'Für lokale Versionen zuerst die Verbindung trennen.'),
      )
    let pending = false
    const slot = S.kit,
      token = ++session
    const valid = () =>
      panel.open && session === token && slot === S.kit && db === offline && !S.live && !link.busy
    panel.innerHTML = `<div class="dhead"><h2 id="versionsTitle">${t('Kit versions', 'Kit-Versionen')} · ${padNum(slot + 1)}</h2>
      <button data-version="close" aria-label="${t('Close', 'Schließen')}">${ico('close')}</button></div>
      <div class="content">
      <strong>${esc(titleOf(slot))}</strong>
      <p>${t('Saved on this PC. Keeps named versions and the last 30 automatic snapshots per kit. Audio files and VSTi links stay separate.', 'Auf diesem PC bleiben benannte Versionen und die letzten 30 automatischen Stände pro Kit erhalten. Audiodateien und VSTi-Verknüpfungen bleiben separat.')}</p>
      <form class="versionForm"><input maxlength="72" required aria-label="${t('Version name', 'Versionsname')}" placeholder="${t('Version name', 'Versionsname')}"><button class="primary">${ico('save')} ${t('Save version', 'Version sichern')}</button></form>
      <p role="status"></p><div class="versionsList"></div></div>`
    panel.showModal()
    const status = panel.querySelector('[role=status]'),
      input = panel.querySelector('input')
    async function refresh() {
      const rows = await access(slot, (rows) => rows)
      if (!valid()) return
      const fmt = new Intl.DateTimeFormat(S.lang, { dateStyle: 'medium', timeStyle: 'medium' })
      panel.querySelector('.versionsList').innerHTML =
        rows
          .map(
            (r) => `<div class="versionRow" data-entry="${r.id}">
        <div><strong>${esc(label(r))}</strong><small>${esc(fmt.format(r.time))} · ${esc(textAt(r.blocks[kits[slot].c]))}</small></div>
        <button data-version="export" title="${t('Export kit', 'Kit exportieren')}">${ico('dl')}</button>
        <button data-version="restore">${ico('undo')} ${t('Restore', 'Wiederherstellen')}</button>
        <button data-version="delete" title="${t('Delete version', 'Version löschen')}">${ico('trash')}</button></div>`,
          )
          .join('') || t('No versions yet.', 'Noch keine Versionen.')
    }
    async function act(action, id) {
      if (pending || !valid()) return
      pending = true
      status.textContent = ''
      try {
        if (action === 'save') {
          if (!input.value.trim()) return input.focus()
          if (!(await checkpoint(slot, 'manual', input.value.trim()))) throw Error(failure())
          input.value = ''
        } else if (action !== 'list') {
          const row = await access(slot, (rows) => rows.find((r) => r.id === id))
          if (!valid() || !row) return
          if (action === 'delete') {
            if (!confirm(t('Delete this local version? ', 'Lokale Version löschen? ') + label(row))) return
            await access(slot, (_, table) => table.delete(id), true)
          } else {
            const data = relocate(checkProject(row.blocks), slot, slot)
            if (action === 'export')
              return download(fileName(slot) + '-v' + id + '.td27kit', archive(data, slot, row.source))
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
            if (!(await checkpoint(slot, 'restore'))) throw Error(failure())
            if (!valid()) return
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
        await refresh()
      } catch (e) {
        status.textContent = e.message || failure()
      } finally {
        pending = false
      }
    }
    panel.querySelector('form').onsubmit = (e) => {
      e.preventDefault()
      act('save')
    }
    panel.onclick = (e) => {
      const action = e.target.closest('[data-version]')?.dataset.version
      if (action === 'close') panel.close()
      else if (action) act(action, Number(e.target.closest('[data-entry]')?.dataset.entry))
    }
    return act('list')
  }
  return { open, beforeEdit, checkpoint, beforeProject }
})()
