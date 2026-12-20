'use strict'
// Kit numbers are stable across renames and do not depend on the layout.
// Browsing the library and startup only read links. A successful loadKit()
// selection or the explicit Load button can start the local VST3 host.
window.kitInstruments = (() => {
  const links = new Map()
  const number = (slot) => padNum(slot + 1)
  let enabled = pref('followKitVst', true) === true
  let folder = '',
    error = '',
    skipped = 0,
    ready = false
  let scan = 0,
    reading = null,
    editing = false,
    recalling = false,
    cancelSent = false
  let pending = null,
    timer

  function paint(list = false) {
    if (list && $('#kitList')) fillKitList()
    paintInstrument()
    window.setPlayer?.sync()
  }
  function apply(view, slot) {
    const previous = new Map(links)
    const partial = slot !== undefined && view.folder === folder
    if (partial) links.delete(slot)
    else links.clear()
    folder = view.folder || ''
    error = view.folderError || ''
    if (!partial) skipped = view.skipped || 0
    ready = !!folder && !error
    if (ready)
      for (const entry of view.entries)
        if (entry.kind === 'slot' && entry.instrument && /^(00[1-9]|0[1-9]\d|100)$/.test(entry.name))
          links.set(+entry.name - 1, entry)
    // Avoid replacing the kit buttons under a second click on an unchanged list.
    paint(
      links.size !== previous.size || [...links].some(([i, e]) => e.revision !== previous.get(i)?.revision),
    )
  }
  function libraryChanged(view) {
    if (folder !== view.folder) cancel()
    window.setPlayer?.invalidate()
    ++scan
    // A full library scan counts invalid kits and layouts too. Only the
    // dedicated slot scan has a meaningful count for the VSTi dialog.
    apply({ ...view, skipped: 0 })
  }
  function refresh(slot) {
    if (reading) return reading
    if (editing) return
    const id = ++scan
    reading = studioFiles
      .slots(slot === undefined ? undefined : number(slot))
      .then(
        (view) => {
          if (scan === id) apply(view, slot)
        },
        (e) => {
          if (scan === id) apply({ folder, folderError: e.message, entries: [] }, slot)
        },
      )
      .finally(() => {
        reading = null
        paint()
        run()
      })
    paint()
    return reading
  }
  function warn(e) {
    error = e.message || String(e)
    toast(error)
  }
  function cancel() {
    clearTimeout(timer)
    timer = undefined
    pending = null
    if (recalling && !cancelSent) {
      cancelSent = true
      studioFiles.cancelSlot().catch(() => {})
    }
    paint()
  }
  function setEnabled(value) {
    enabled = !!value
    if (!enabled) cancel()
    if (!savePref('followKitVst', enabled))
      toast(t('Setting applies to this session only.', 'Einstellung gilt nur für diese Sitzung.'))
    paint()
  }
  const hostBusy = () => ['loading', 'stopping'].includes(vi.state)
  const usbBusy = () => window.usbStudio?.state.online || window.usbStudio?.state.running
  const busy = () => !!(reading || editing || recalling || pending)

  async function edit(remove) {
    if (!ready || busy() || window.setPlayer?.working || hostBusy() || link.busy) return
    const slot = S.kit,
      name = number(slot),
      entry = links.get(slot)
    if (remove ? !entry : vi.state !== 'ready') return
    if (
      entry &&
      !confirm(
        (remove
          ? t('Unlink the VSTi preset from kit ', 'VSTi-Verknüpfung lösen für Kit ')
          : t('Replace the saved VSTi preset for kit ', 'Gespeichertes VSTi-Preset ersetzen für Kit ')) +
          name +
          ' · ' +
          titleOf(slot) +
          '?\n' +
          folder,
      )
    )
      return
    if (slot !== S.kit || links.get(slot) !== entry) return
    editing = true
    error = ''
    paint()
    try {
      if (remove) {
        await studioFiles.removeSlot(entry)
        links.delete(slot)
      } else {
        const saved = await studioFiles.saveSlot(name, entry?.revision || '')
        links.set(slot, saved)
      }
      toast(
        'Kit ' +
          name +
          ' · ' +
          (remove ? t('Preset unlinked', 'Verknüpfung gelöst') : t('Preset linked', 'Preset verknüpft')),
      )
      window.setPlayer?.invalidate()
    } catch (e) {
      warn(e)
    } finally {
      editing = false
      paint(true)
      run()
    }
  }

  // Keep the latest selection while the host applies a preset. A cold start
  // has a separate ready notification and needs a longer debounce.
  function schedule(manual, confirmed = false) {
    cancel()
    if (!manual && !enabled) return
    if (usbBusy()) {
      if (manual || links.has(S.kit))
        toast(
          t(
            'Stop USB monitoring or capture before loading a preset.',
            'Vor dem Laden USB-Abhören oder Aufnahme stoppen.',
          ),
        )
      return
    }
    pending = { slot: S.kit, manual, confirmed }
    if (manual || confirmed || window.setPlayer?.expected(S.kit)) return run()
    timer = setTimeout(
      () => {
        timer = undefined
        run()
      },
      vi.state === 'ready' ? 16 : 160,
    )
    paint()
  }
  async function run() {
    if (
      !pending ||
      timer !== undefined ||
      editing ||
      recalling ||
      reading ||
      hostBusy() ||
      window.setPlayer?.working
    )
      return
    const job = pending
    if (job.slot !== S.kit || (link.busy && !job.confirmed) || usbBusy()) return cancel()
    // Refresh on selection to pick up completed OneDrive syncs. Never let a
    // delayed scan or an already superseded host request win the race.
    if (!job.manual && !job.scanned) {
      job.scanned = true
      return refresh(job.slot)
    }
    const entry = links.get(job.slot)
    if (!entry) {
      if (error) toast(error)
      else if (skipped)
        toast(t('Check skipped kit links in VSTi.', 'Übersprungene Kit-Zuordnungen unter VSTi prüfen.'))
      return cancel()
    }
    recalling = true
    cancelSent = false
    error = ''
    paint()
    try {
      const preloaded = window.setPlayer?.take(entry, folder)
      await studioFiles.recallSlot(entry, preloaded)
    } catch (e) {
      if (pending === job) warn(e)
    } finally {
      recalling = false
      if (pending === job) pending = null
      paint()
      run()
    }
  }
  return {
    get enabled() {
      return enabled
    },
    get busy() {
      return busy() || !!window.setPlayer?.working
    },
    get selecting() {
      return busy()
    },
    get ready() {
      return ready
    },
    get folder() {
      return folder
    },
    get skipped() {
      return skipped
    },
    get error() {
      return error
    },
    get: (slot) => links.get(slot),
    refresh,
    libraryChanged,
    setEnabled,
    cancel,
    save: () => edit(false),
    remove: () => edit(true),
    recall: () => schedule(true),
    follow: (confirmed) => schedule(false, confirmed),
    resume: run,
    hostChanged() {
      window.setPlayer?.hostChanged()
      return run()
    },
  }
})()
