'use strict'
// The editor writes immutable snapshots into its selected Studio Files folder.
// OneDrive handles transport. Keep receipts, local IDs and paths off the wire.
function versionSync(local) {
  const format = 'TD27-KitVersion/1'
  const key = 'kitHistoryFolder'
  const destination = () => pref(key, '')
  const enabled = (folder) => !!folder && destination() === folder
  const revision = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
  const sent = (row, folder) => !!folder && row.shared?.folder === folder && revision(row.shared.revision)
  const changed = () =>
    Error(
      t(
        'Studio folder changed. Reopen Kit versions.',
        'Studio-Ordner geändert. Kit-Versionen erneut öffnen.',
      ),
    )
  let tail = Promise.resolve(),
    notified = false
  function select(folder) {
    if (!savePref(key, folder))
      throw Error(t('Cannot save the folder setting.', 'Ordnereinstellung konnte nicht gesichert werden.'))
    notified = false
  }
  function folderChanged(folder) {
    if (!destination() || enabled(folder)) return
    // A folder selected for kits may be shared with a different group.
    // Always require a separate opt-in before writing any history there.
    savePref(key, '')
    toast(
      t(
        'History sync paused. Enable it for the new folder in Kit versions.',
        'Verlaufsabgleich pausiert. Unter Kit-Versionen für den neuen Ordner einschalten.',
      ),
    )
  }
  function documentFor(row) {
    return JSON.stringify({
      format,
      time: row.time,
      name: row.name,
      reason: row.reason,
      kit: archive(row.blocks, row.slot, row.source),
    })
  }
  async function send(folder, slot, progress) {
    const rows = await local.rows(slot)
    const received = new Map()
    let error
    try {
      for (const row of rows) {
        if (sent(row, folder)) continue
        if (!enabled(folder)) throw changed()
        try {
          const entry = await studioFiles.historySave(folder, slot, documentFor(row))
          if (!revision(entry?.revision)) throw Error(t('Invalid receipt.', 'Ungültige Speicherbestätigung.'))
          received.set(row.id, entry.revision)
          progress?.(slot)
        } catch (e) {
          error ||= e
          // Do not hammer a disconnected drive. A malformed individual
          // file should not prevent later valid snapshots from being saved.
          if (e.code !== 'invalid') break
        }
      }
    } finally {
      if (received.size) await local.acknowledge(slot, folder, received)
    }
    if (error) throw error
  }
  // Serialize background checkpoints and manual backfills. The local database
  // is the persistent queue. An app restart replays any missing receipts.
  function flush(slot, progress) {
    const folder = destination()
    if (!folder) return Promise.resolve()
    const job = tail.then(async () => {
      if (!enabled(folder)) return
      const slots = slot == null ? await local.slots() : [slot]
      let error
      for (const i of slots) {
        if (!enabled(folder)) return
        try {
          await send(folder, i, progress)
        } catch (e) {
          if (e.code !== 'invalid') throw e
          error ||= e
        }
      }
      if (error) throw error
      notified = false
    })
    tail = job.catch(() => {})
    return job
  }
  function background(slot) {
    if (!destination()) return
    flush(slot).catch(() => {
      if (!notified && destination()) {
        notified = true
        toast(
          t(
            'Saved locally. Retry folder sync in Kit versions.',
            'Lokal gesichert. Unter Kit-Versionen den Abgleich wiederholen.',
          ),
        )
      }
    })
  }
  function start() {
    if (!destination()) return
    studioFiles
      .historyFolder()
      .then(({ folder }) => {
        if (folder && enabled(folder)) background()
        else if (folder) folderChanged(folder)
      })
      .catch(() => {}) // A missing library must not block local editing.
  }
  function combine(rows, remote, folder) {
    const remaining = new Map(remote.filter((e) => revision(e.revision)).map((e) => [e.revision, e]))
    const items = rows.map((r) => {
      const mirrored = sent(r, folder) && remaining.delete(r.shared.revision)
      return {
        id: r.id,
        time: r.time,
        name: r.name,
        reason: r.reason,
        title: textAt(r.blocks[kits[r.slot].c]),
        mirrored,
      }
    })
    for (const r of remaining.values())
      items.push({ revision: r.revision, time: r.time, name: r.name, reason: r.reason, title: r.title })
    return items.sort((a, b) => b.time - a.time)
  }
  async function read(folder, slot, item) {
    if (!enabled(folder) || !revision(item.revision)) throw changed()
    const doc = JSON.parse(await studioFiles.historyRead(folder, slot, item.revision))
    if (!enabled(folder)) throw changed()
    const kit = doc?.kit
    if (
      doc?.format !== format ||
      kit?.format !== 'TD27-Studio/1' ||
      kit.slot !== slot ||
      !['demo', 'file', 'module'].includes(kit.source) ||
      doc.name !== item.name ||
      doc.time !== item.time ||
      doc.reason !== item.reason ||
      Object.keys(kit.blocks || {}).length !== kits[slot].all.length
    )
      throw Error(t('Invalid kit version.', 'Ungültige Kit-Version.'))
    // Also check every expected block against the renderer's address map.
    return { ...item, slot, source: kit.source, blocks: relocate(checkProject(kit.blocks), slot, slot) }
  }
  return { start, background, flush, select, folderChanged, enabled, destination, sent, read, combine }
}
