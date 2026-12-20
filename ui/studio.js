'use strict'
// Kit and layout files are explicit snapshots. History mirroring is opt-in.
// The host owns folder selection and file operations, never the MIDI connection.
const studioFiles = (() => {
  let serial = 0
  const pending = new Map()
  window.chrome?.webview?.addEventListener('message', ({ data: m }) => {
    if (m?.type !== 'studioReply') return
    const job = pending.get(m.request)
    if (!job) return
    pending.delete(m.request)
    if (m.error) job.reject(Object.assign(Error(m.error), { code: m.code }))
    else job.resolve(m.result)
  })
  function rpc(op, data = {}) {
    return new Promise((resolve, reject) => {
      if (!window.chrome?.webview?.postMessage)
        return reject(Error(t('Open the Windows app.', 'Windows-App öffnen.')))
      const request = ++serial
      pending.set(request, { resolve, reject })
      try {
        sendHost('studioFiles', { request, op, lang: S.lang, ...data })
      } catch (e) {
        pending.delete(request)
        reject(e)
      }
    })
  }
  function showLibrary(view) {
    window.kitInstruments?.libraryChanged(view)
    return view
  }
  const index = () => rpc('index').then(showLibrary)
  const pick = (useDefault = false) => rpc('pick', { useDefault })
  const change = (token, copy = false) =>
    rpc('change', { token, copy }).then((view) => {
      window.kitHistory?.folderChanged?.(view.folder)
      return showLibrary(view)
    })
  const read = ({ kind, name, revision }) => rpc('read', { kind, name, revision })
  const cleanName = (s) =>
    String(s)
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
      .trim()
      .replace(/[. ]+$/, '')
      .slice(0, 80)
  const complete = (data, slot) => Number.isInteger(slot) && kits[slot]?.all.every((a) => full(a, data?.[a]))
  const draftOpen = () => typeof shelf !== 'undefined' && shelf && shelf.target !== 'kit'
  const idle = () => !link.busy && !window.usbStudio?.state.running
  const canTransfer = () =>
    !!(
      idle() &&
      !draftOpen() &&
      S.live &&
      link.opened &&
      link.verified &&
      link.revision === 2 &&
      link.arm &&
      liveKit === S.kit &&
      (queuedKit === undefined || queuedKit === S.kit) &&
      complete(db, S.kit)
    )
  const canSave = (kind, source) =>
    !!(
      idle() &&
      (kind === 'kit'
        ? !draftOpen() && (!S.live || liveKit === S.kit) && complete(db, S.kit)
        : kind === 'layout' && validLayout(source?.layout ?? layout))
    )
  function defaultName(kind, source) {
    if (kind === 'kit') return cleanName(padNum(S.kit + 1) + '-' + titleOf(S.kit))
    return cleanName(source?.name || currentLayoutName() || t('My layout', 'Mein Aufbau'))
  }
  const invalid = () => Error(t('Invalid kit or layout file.', 'Ungültige Kit- oder Aufbaudatei.'))
  // The host adds the VST3 reference after safely storing its preset. The
  // renderer never provides a plug-in path, preset path or device identifiers.
  function portable(d) {
    if (!validLayout(d)) throw invalid()
    return portableLayout(d)
  }
  function kitData(data, slot, source) {
    if (!complete(data, slot)) throw invalid()
    return archive(subset(data, kits[slot].all), slot, source)
  }
  const layoutData = (d) => ({ format: 'TD27-Layout/1', layout: portable(d) })
  const write = (kind, name, revision, data, mode = 'none', id) =>
    rpc('save', {
      kind,
      name,
      revision,
      json: JSON.stringify(data),
      mode,
      ...(mode === 'local' ? { id } : {}),
    })
  async function save(kind, name, revision = '', source = null, mode = 'none') {
    if (!['none', 'live', 'local', 'keep'].includes(mode) || (kind !== 'layout' && mode !== 'none'))
      throw invalid()
    if (mode === 'live' && vi.state !== 'ready')
      throw Error(t('Load an instrument first.', 'Zuerst ein Instrument laden.'))
    if (mode === 'local' && !validInstrument(source?.instrument))
      throw Error(t('Local VSTi settings unavailable.', 'Lokale VSTi-Einstellungen fehlen.'))
    if (mode === 'keep' && !revision) mode = 'none'
    if (!canSave(kind, source))
      throw Error(
        t(
          'Read the current kit or check your layout first.',
          'Zuerst das aktuelle Kit einlesen oder den Aufbau prüfen.',
        ),
      )
    return write(
      kind,
      name,
      revision,
      kind === 'kit'
        ? kitData(db, S.kit, S.live ? 'module' : S.source)
        : layoutData(source?.layout ?? layout),
      mode,
      source?.instrument?.id,
    )
  }
  // Existing slots and local presets stay intact. Import is additive and can
  // safely be repeated after an interrupted sync.
  async function importItems(kind, items, includeVst = false) {
    const view = await index()
    if (view.folderError) throw Error(view.folderError)
    const used = new Set(view.entries.filter((x) => x.kind === kind).map((x) => presetKey(x.name)))
    let copied = 0,
      skipped = 0,
      unavailable = 0
    for (const { name, data, instrument } of items) {
      const key = presetKey(name)
      if (!key || used.has(key)) {
        skipped++
        continue
      }
      try {
        const linked = includeVst && instrument != null
        if (linked && !validInstrument(instrument)) {
          unavailable++
          continue
        }
        await write(kind, name, '', data, linked ? 'local' : 'none', instrument?.id)
        used.add(key)
        copied++
      } catch (e) {
        if (includeVst && e.code === 'preset') {
          unavailable++
          continue
        }
        if (e.code !== 'conflict' && e.code !== 'name') throw e
        skipped++
      }
    }
    return includeVst ? { copied, skipped, unavailable } : { copied, skipped }
  }
  async function importLayouts(includeVst = false) {
    const presets = readPresets()
    if (!presets) throw Error(t('Local layouts are unreadable.', 'Lokale Aufbauten sind nicht lesbar.'))
    return importItems(
      'layout',
      presets.map((p) => ({ name: cleanName(p.name), data: layoutData(p.layout), instrument: p.instrument })),
      includeVst,
    )
  }
  async function importKits() {
    const items = []
    for (const [slot, k] of kits.entries())
      if (complete(offline, slot)) {
        const name = cleanName(padNum(slot + 1) + '-' + textAt(offline[k.c]))
        items.push({ name, data: kitData(offline, slot, S.source) })
      }
    return importItems('kit', items)
  }
  function guardTarget() {
    const slot = S.kit,
      session = guard,
      device = link.dev,
      target = db,
      live = S.live
    return () => {
      if (
        !idle() ||
        slot !== S.kit ||
        session !== guard ||
        device !== link.dev ||
        target !== db ||
        live !== S.live
      )
        throw Error(t('Target changed. Reopen the folder.', 'Ziel geändert. Ordner erneut öffnen.'))
    }
  }
  function closePresets() {
    if (typeof shelf !== 'undefined' && shelf) dismissPresets()
  }
  function linked(data, entry) {
    const ref = data.instrument
    return (
      data.format === 'TD27-Layout/2' &&
      Object.keys(data).length === 3 &&
      ref &&
      typeof ref.name === 'string' &&
      ref.name.trim() &&
      Object.keys(ref).length === 3 &&
      /^[0-9a-f]{32}$/i.test(ref.classId) &&
      /^[0-9a-f]{64}$/.test(ref.digest) &&
      ref.name === entry.instrument?.name &&
      ref.classId === entry.instrument.classId &&
      ref.digest === entry.instrument.digest
    )
  }
  async function recall({ name, revision }) {
    try {
      if (window.usbStudio?.state.online || !idle() || ['loading', 'stopping'].includes(vi.state))
        throw Error(
          t(
            'Stop USB monitoring or wait for the host, then reload the layout.',
            'USB-Abhören stoppen oder auf den Host warten und den Aufbau erneut laden.',
          ),
        )
      await rpc('recall', { name, revision, volume: vi.volume, latency: vi.latency })
    } catch (e) {
      const message = t('Layout loaded. VSTi unchanged. ', 'Aufbau geladen. VSTi unverändert. ') + e.message
      vi.error = message
      toast(message)
    }
  }
  async function load(entry, withVst = true) {
    if (!idle() || (entry.kind === 'kit' && (S.live || draftOpen()))) return false
    const check = guardTarget()
    const raw = await read(entry)
    check()
    let data
    try {
      data = JSON.parse(raw)
    } catch {
      throw invalid()
    }
    if (entry.kind === 'layout') {
      const withPreset = data && linked(data, entry)
      if (
        !withPreset &&
        (data?.format !== 'TD27-Layout/1' || Object.keys(data).length !== 2 || entry.instrument)
      )
        throw invalid()
      const selected = { name: entry.name, layout: portable(data.layout), shared: true }
      if (withPreset && withVst) selected.sharedPreset = { name: entry.name, revision: entry.revision }
      return applyPresetLayout(selected, typeof shelf !== 'undefined' && shelf ? shelf.target : 'kit')
    }
    if (
      entry.kind !== 'kit' ||
      data?.format !== 'TD27-Studio/1' ||
      !['demo', 'file', 'module'].includes(data.source) ||
      Object.keys(data).length !== 4 ||
      !complete(data.blocks, data.slot) ||
      Object.keys(data.blocks).length !== kits[data.slot].all.length
    )
      throw invalid()
    const map = relocate(checkProject(data.blocks), data.slot, S.kit)
    const target = padNum(S.kit + 1) + ' · ' + titleOf(S.kit)
    if (
      !confirm(
        t(
          'Open “' + entry.name + '” in local slot ' + target + '?',
          '„' + entry.name + '“ auf dem lokalen Platz ' + target + ' öffnen?',
        ),
      )
    )
      return false
    check()
    if (S.live || link.opened || draftOpen()) return false
    if (complete(db, S.kit) && window.kitHistory) {
      if (!(await window.kitHistory.checkpoint(S.kit, 'load'))) return false
      check()
      if (S.live || link.opened || draftOpen()) return false
    }
    closePresets()
    compare = null
    const previousSource = S.source
    S.source = data.source === 'demo' ? 'demo' : 'file'
    S.tab = 'kit'
    if (commit(Object.entries(map).map(([a, b]) => [+a, 0, b])) === false) {
      S.source = previousSource
      return false
    }
    return true
  }
  async function transfer(entry) {
    if (entry.kind !== 'kit' || !canTransfer()) return false
    const check = guardTarget()
    const text = await read(entry)
    check()
    if (!canTransfer()) return false
    const file = new File([text], entry.name + '.td27kit', { type: 'application/json' })
    $('#studioFiles')?.close()
    closePresets()
    // Delegate all checks, user confirmations, backup and readback to the
    // existing single-slot transfer. No MIDI data comes from the folder API.
    await transferKit(file)
    return true
  }
  return {
    historyFolder: () => rpc('historyFolder'),
    historyList: (folder, slot) => rpc('historyList', { folder, slot }),
    historySave: (folder, slot, json) => rpc('historySave', { folder, slot, json }),
    historyRead: (folder, slot, revision) => rpc('historyRead', { folder, slot, revision }),
    soundcheck: (names) => rpc('soundcheck', { names }),
    setLists: () => rpc('setlists'),
    saveSetList: (name, revision, data) => write('setlist', name, revision, data),
    readSetList: ({ name, revision }) => read({ kind: 'setlist', name, revision }),
    slots: (name) => rpc('slots', name ? { name } : {}),
    saveSlot: (name, revision) => rpc('saveSlot', { name, revision }),
    removeSlot: ({ name, revision }) => rpc('removeSlot', { name, revision }),
    recallSlot: ({ name, revision }, preloaded = false) =>
      rpc('recallSlot', {
        name,
        revision,
        volume: vi.volume,
        latency: vi.latency,
        ...(preloaded ? { preloaded } : {}),
      }),
    prepareSlot: ({ name, revision }) => rpc('prepareSlot', { name, revision }),
    discardStandby: () => rpc('discardStandby'),
    cancelSlot: () => rpc('cancelSlot'),
    index,
    pick,
    change,
    load,
    recall,
    save,
    transfer,
    importKits,
    importLayouts,
    canTransfer,
    canSave,
    defaultName,
  }
})()
window.studioFiles = studioFiles
