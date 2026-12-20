'use strict'
// File -> one previously selected, active kit. No packet address or packet
// length is taken from the file. Only fields of the known TD-27 v2 layout
// are eligible. Derived fields are compared again after selector changes.
async function transferKit(file) {
  if (!file || link.busy) return
  const slot = S.kit,
    kit = kits[slot],
    session = guard,
    device = link.dev,
    target = db
  let sent = false,
    delivered = 0,
    phase = 'validation',
    outcome = 'cancelled',
    reads = 0,
    backupSaved = false
  const requireState = (ok, message) => {
    if (!ok) throw Error(message)
  }
  const invalid = t('Invalid or incomplete TD-27 kit.', 'Ungültiges oder unvollständiges TD-27-Kit.')
  const stopped = t('Transfer stopped.', 'Übertragung gestoppt.')
  const changed = t(
    'Target changed. Read the active kit again.',
    'Ziel geändert. Bitte aktives Kit neu lesen.',
  )
  function check() {
    requireState(!link.cancel, stopped)
    requireState(
      S.live && link.opened && link.verified && link.arm && link.revision === 2,
      t(
        'Verified TD-27 revision 2 and live editing required.',
        'Verifiziertes TD-27 mit Kennung 2 und freigegebene Live-Bearbeitung erforderlich.',
      ),
    )
    requireState(
      guard === session &&
        link.dev === device &&
        db === target &&
        kit &&
        liveKit === slot &&
        S.kit === slot &&
        (queuedKit === undefined || queuedKit === slot),
      changed,
    )
  }
  async function active() {
    check()
    const [current] = await link.request(0, 1)
    check()
    if (current !== slot) {
      if (current >= 0 && current < 100) followKit(current)
      throw Error(changed)
    }
  }
  function validate(data) {
    for (const a of kit.all) requireState(full(a, data[a]), invalid)
    requireState(
      data[kit.c].slice(0, 28).every((x) => x >= 1 && x <= 126),
      invalid,
    )
    for (const a of kit.all) {
      const b = data[a],
        type = byAddr.get(a).type
      for (const f of fields(a, data)) {
        const x = readField(b, f)
        requireState(
          x >= f.min && x <= f.max && eq(pack(f.n, x), b.slice(f.o, f.o + f.n)),
          invalid + ' ' + f.name + ' (' + hex(split7(a + f.o)) + ')',
        )
      }
      if (type === 'KitPadInst' && b[8] === 1) requireState(val(b, 0, 4) < 500, invalid)
      if (type === 'KitPadCommon') requireState(val(b, 9, 4) <= val(b, 42, 4), invalid + ' Fade Point / End')
      if (type === 'KitPadVEdit') requireState(b[0] === 0 && b.slice(1).every((x) => x < 16), invalid)
      if (type === 'KitMfx' || type === 'KitRoom')
        requireState(
          b.slice(2).every((x) => x < 16),
          invalid,
        )
    }
  }
  async function readKit(label) {
    S.busy = label
    await active()
    const data = await link.fetch(kit.all, (i, n) => {
      check()
      progress(i, n)
    })
    await active()
    validate(data)
    reads++
    return data
  }
  function unchanged(snapshot, reference) {
    if (kit.all.every((a) => eq(snapshot[a], target[a]) && (!reference || eq(snapshot[a], reference[a]))))
      return
    Object.assign(target, snapshot)
    resetHistory()
    throw Error(
      t(
        'Target changed and was reloaded. Nothing written.',
        'Das Ziel wurde geändert und neu gelesen. Nichts geschrieben.',
      ),
    )
  }
  function parse(text) {
    const bad = t(
      'Select a complete .td27kit exported by this editor.',
      'Bitte ein vollständiges .td27kit dieses Editors wählen.',
    )
    let project
    try {
      project = JSON.parse(text)
    } catch {
      throw Error(bad)
    }
    requireState(
      project?.format === 'TD27-Studio/1' &&
        Number.isInteger(project.slot) &&
        kits[project.slot] &&
        ['module', 'demo', 'file'].includes(project.source) &&
        Object.keys(project).length === 4 &&
        project.blocks &&
        !Array.isArray(project.blocks) &&
        typeof project.blocks === 'object' &&
        Object.keys(project.blocks).length === kit.all.length,
      bad,
    )
    const from = kits[project.slot]
    for (const a of from.all) requireState(full(a, project.blocks[a]), bad)
    const data = relocate(project.blocks, project.slot, slot)
    validate(data)
    return { data, demo: project.source === 'demo' }
  }
  function eligible(a, f, src) {
    if (byAddr.get(a).type !== 'KitPadVEdit') return true
    const id = val(src[a - 64 * 128], 0, 4)
    if (f.name === 'Low Level' || f.name === 'Low Decay') return id >= 1 && id <= 10
    if (f.name === 'Overtone') return id >= 100 && id <= 115
    if (f.name === 'Ping Color' || f.name === 'Ping Level') return [346, 348, 349, 351].includes(id)
    return true
  }
  function differences(from, to, selectorsOnly) {
    const list = []
    for (const a of kit.all) {
      const type = byAddr.get(a).type,
        before = from[a],
        after = to[a]
      if (eq(before, after)) continue
      let controls = fields(a, to).filter((f) => eligible(a, f, to))
      if (selectorsOnly) {
        const selects = {
          KitCommon: 44,
          KitRoom: 1,
          KitMfx: 0,
          KitMasterComp: 1,
          KitPad: 2,
          KitPadCommon: 8,
          KitPadInst: 0,
        }
        controls = controls.filter((f) => f.o === selects[type])
        // Bank and instrument index must change atomically. Include the
        // intervening volume value so no intermediate index can be invalid.
        if (type === 'KitPadInst' && before[8] !== after[8]) controls = [{ o: 0, n: 9 }]
      } else {
        if (type === 'KitCommon') controls = [{ o: 0, n: 12 }, { o: 12, n: 16 }, ...controls]
        // Raise the end before raising a start beyond the previous end.
        if (type === 'KitPadCommon' && val(after, 9, 4) > val(before, 42, 4))
          controls = [...controls.filter((f) => f.o === 42), ...controls.filter((f) => f.o !== 42)]
      }
      for (const { o, n } of controls) {
        const bytes = after.slice(o, o + n)
        if (eq(before.slice(o, o + n), bytes)) continue
        const prev = list.at(-1)
        if (prev && prev.a === a && prev.o + prev.bytes.length === o) prev.bytes.push(...bytes)
        else list.push({ a, o, bytes })
      }
    }
    return list
  }
  async function writeBatch(list) {
    if (!list.length) return
    S.busy = t('Writing kit', 'Schreibe Kit')
    for (let i = 0; i < list.length; i++) {
      if (i % 12 === 0) await active()
      check()
      const { a, o, bytes } = list[i]
      sent = true
      link.write(a, o, bytes)
      delivered++
      progress(i + 1, list.length)
      await delay(28)
    }
    await delay(90)
    check()
  }
  await busy(t('Checking kit', 'Prüfe Kit'), async () => {
    try {
      check()
      requireState(
        kit.all.every((a) => full(a, target[a])),
        changed,
      )
      requireState(
        /\.td27kit$/i.test(file.name) && file.size > 0 && file.size <= 131072,
        t('Expected .td27kit up to 128 KiB.', 'Erwartet wird .td27kit bis 128 KiB.'),
      )
      const { data: source, demo } = parse(await file.text())
      check()
      const name = textAt(source[kit.c]) || '—'
      const targetName = '#' + padNum(slot + 1) + ' · ' + (textAt(target[kit.c]) || '—')
      const warning = demo
        ? t('\nThis file contains demo settings.', '\nDiese Datei enthält Demo-Einstellungen.')
        : ''
      const sampleNote = t(
        '\nOnly user sample references are transferred. No WAV files.',
        '\nNur Sample-Verweise werden übertragen. Keine WAV-Dateien.',
      )
      const action =
        t('Replace the active TD-27 kit ', 'Aktives TD-27-Kit ') +
        targetName +
        t(' with “', ' durch „') +
        name +
        t('”?', '“ ersetzen?')
      if (
        !confirm(
          action +
            warning +
            sampleNote +
            t(
              '\nBack up to SD with user samples first. Do not play or edit the module during transfer.',
              '\nZuerst ein SD-Backup mit User-Samples anlegen. Während der Übertragung weder spielen noch am Modul bearbeiten.',
            ),
        )
      )
        return
      phase = 'target'
      const before = await readKit(t('Reading target', 'Lese Ziel'))
      unchanged(before)
      if (!differences(before, source, false).length) {
        outcome = 'unchanged'
        toast(t('Kit already matches. Nothing written.', 'Kit stimmt bereits überein. Nichts geschrieben.'))
        return
      }
      if (
        !confirm(
          t('Permanently overwrite ', 'Speicherplatz ') +
            targetName +
            t(' with “', ' endgültig mit „') +
            name +
            t('”?', '“ überschreiben?') +
            warning +
            sampleNote +
            t(
              '\nThis replaces the previous local rescue copy. Stopping may leave the kit partially changed.',
              '\nDie vorherige lokale Notfallkopie wird ersetzt. Ein Abbruch kann das Kit teilweise verändert hinterlassen.',
            ),
        )
      )
        return
      // Re-read after the blocking dialog so stale data cannot become a backup.
      phase = 'backup'
      const fresh = await readKit(t('Backing up', 'Sichere Ziel'))
      unchanged(fresh, before)
      const backup = archive(fresh, slot, 'module')
      requireState(
        savePref('rescue', backup) && JSON.stringify(pref('rescue', null)) === JSON.stringify(backup),
        t(
          'Could not save the rescue copy. Nothing written.',
          'Notfallkopie konnte nicht gesichert werden. Nichts geschrieben.',
        ),
      )
      backupSaved = true
      let baseline = fresh
      const select = differences(fresh, source, true)
      if (select.length) {
        phase = 'selectors'
        await writeBatch(select)
        baseline = await readKit(t('Checking instruments and effects', 'Prüfe Instrumente und Effekte'))
        requireState(
          !differences(baseline, source, true).length,
          t('The module did not accept a selector.', 'Das Modul hat eine Auswahl nicht übernommen.'),
        )
      }
      phase = 'write'
      await writeBatch(differences(baseline, source, false))
      phase = 'verify'
      const actual = await readKit(t('Verifying kit', 'Prüfe Ergebnis'))
      const mismatch = differences(actual, source, false)[0]
      if (mismatch)
        throw Error(
          t('Readback mismatch at ', 'Abweichung beim Rücklesen bei ') + hex(split7(mismatch.a + mismatch.o)),
        )
      Object.assign(target, actual)
      resetHistory()
      outcome = 'verified'
      toast(
        t(
          'Kit written and verified. Back in read-only mode.',
          'Kit geschrieben und geprüft. Wieder im Lesemodus.',
        ),
      )
    } catch (error) {
      outcome = 'failed'
      if (!sent) throw error
      link.arm = false
      if (S.live && session === guard) closeLink()
      throw Error(
        t(
          'Disconnected. Kit may be partially changed. Rescue copy saved. ',
          'Getrennt. Kit eventuell teilweise geändert. Notfallkopie gespeichert. ',
        ) +
          delivered +
          ' DT1. ' +
          error.message,
      )
    } finally {
      if (session === guard) link.arm = false
      // Emit only after transport and write protection have settled. Never
      // include file names, raw addresses, parameter bytes or error messages.
      try {
        window.rehearsalLog?.event(
          'kit.transfer',
          { kit: slot + 1, outcome, phase, reads, backupSaved, attemptedWrite: sent, delivered },
          outcome === 'verified' ? 'pass' : outcome === 'failed' ? 'fail' : 'info',
          '5.7',
        )
      } catch {}
    }
  })
}
