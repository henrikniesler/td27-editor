'use strict'

// One MIDI strike plays the existing mix of both instruments, including
// their velocity-dependent layer switch/fade. USER SAMPLE index 0 is slot 1.
function captureZoneAudible(data, k, zone, velocity) {
  const common = data[k.common[zone]]
  if (!common || !data[k.c] || val(data[k.c], 28, 4, true) === -601) return false
  return [0, 1].some((layer) => {
    const inst = data[k.inst[layer][zone]]
    if (!inst || val(inst, 4, 4, true) === -601 || layerGain(common, velocity, layer) <= 0) return false
    const id = val(inst, 0, 4)
    return inst[8] === 1 ? id < 500 : inst[8] === 0 && id > 0 && id < INST.length
  })
}

// Follow the kit's 24 trigger zones, independent of the visible layout. A
// split rim is a separate target. Alternate playing techniques participate
// in collision checks, but are not substituted for the primary note.
function captureKitZones(data = db, k = K()) {
  return count(24, (zone) => {
    const note = midiNote(data, k, zone),
      channel = midiCh(data, k, zone)
    let reason = ''
    const required = [k.c, k.m, k.common[zone], k.inst[0][zone], k.inst[1][zone]]
    if (!required.every((a) => full(a, data[a]))) reason = t('Incomplete kit', 'Kit unvollständig')
    else if (note === 128) reason = t('Note OFF', 'Note AUS')
    else if (
      !eq(matchHits(data, k, note, channel), [zone]) ||
      hitAssignments.some(
        ([offset, z]) => z === zone && offset !== noteAt[zone] && val(data[k.m], offset, 4) === note,
      )
    )
      reason = t('Ambiguous or invalid note', 'Mehrdeutige oder ungültige Note')
    else if (!captureZoneAudible(data, k, zone, 1) && !captureZoneAudible(data, k, zone, 127))
      reason = t('Muted or no instrument', 'Stumm oder kein Instrument')
    return { zone, note, channel, reason }
  })
}

let activeBatch
function batchMidiReady(batch) {
  if ((batch ? batch !== activeBatch || !batch.available() : link.busy) || link.pending || learnSession)
    return t('Finish the current MIDI operation.', 'Bitte den aktuellen MIDI-Vorgang beenden.')
  if (!S.live || !link.verified || !link.opened || link.revision !== 2)
    return t('Connect and read a TD-27 with firmware 2.x.', 'TD-27 mit Firmware 2.x verbinden und lesen.')
  if (!Number.isInteger(link.ch) || link.ch < 0 || link.ch > 15)
    return t('Check the MIDI channel.', 'MIDI-Kanal prüfen.')
  if (liveKit !== S.kit || !K() || queuedKit !== undefined || !K().all.every((a) => full(a, db[a])))
    return t('Read the active module kit first.', 'Zuerst das aktive Modul-Kit lesen.')
  return ''
}
function captureMidiReady(batch) {
  const reason = batchMidiReady(batch)
  if (reason) return reason
  if (!captureKitZones().some((z) => !z.reason))
    return t('No playable MIDI zones in this kit.', 'Keine spielbaren MIDI-Zonen in diesem Kit.')
  return ''
}

async function releaseCaptureMidi() {
  link.busy = false
  S.busy = ''
  render()
  if (queuedKit !== undefined && S.live) {
    const current = queuedKit
    queuedKit = undefined
    if (current !== S.kit) await loadKit(current, false)
  }
}

// Program Change selects an existing kit. Never send a kit parameter write.
// The module's current-kit query, not a local PC echo, confirms the selection.
async function beginBatchMidi() {
  const reason = batchMidiReady()
  if (reason) throw Error(reason)
  const original = S.kit,
    target = db,
    session = guard,
    dev = link.dev,
    channel = link.ch,
    ports = (link.capturePorts || []).slice(),
    onVoice = link.onVoice,
    onEdit = link.onEdit,
    changed = t(
      'Kit or connection changed. Check the active kit.',
      'Kit oder Verbindung geändert. Aktives Kit prüfen.',
    ),
    disturbed = t(
      'MIDI input during batch capture. Keep the module idle.',
      'MIDI-Eingang während der Kit-Serie. Modul bitte nicht spielen.',
    )
  let physical = original,
    displayed = original,
    expected = -1,
    unconfirmed = false,
    fault = '',
    selecting = false
  const batch = { original, select, restore, check, interrupt, available }
  function available() {
    return !selecting && link.onVoice === watchVoice && link.onEdit === watchEdit
  }
  function interrupt() {
    fault = changed
  }
  function watchVoice(bytes) {
    if (expected >= 0 && bytes[0] === 192 + channel && bytes[1] === expected) return
    const status = bytes[0] & 240
    if ((status === 144 && bytes[2]) || (status === 160 && bytes[2]) || status === 192) fault = disturbed
    onVoice?.(bytes)
  }
  function watchEdit(addr, values) {
    if (expected >= 0 && addr === 0 && values.length === 1 && values[0] === expected) return
    interrupt()
    onEdit?.(addr, values)
  }
  function connected() {
    return (
      activeBatch === batch &&
      link.busy &&
      guard === session &&
      S.live &&
      db === target &&
      link.opened &&
      link.verified &&
      link.revision === 2 &&
      link.dev === dev &&
      link.ch === channel &&
      eq(link.capturePorts || [], ports) &&
      liveKit === displayed &&
      S.kit === displayed &&
      queuedKit === undefined
    )
  }
  function check() {
    if (fault) throw Error(fault)
    if (!connected()) throw Error(changed)
    if (link.cancel) throw Error(t('Recording stopped.', 'Aufnahme gestoppt.'))
  }
  async function current() {
    check()
    const [slot] = await link.request(0, 1)
    check()
    if (!Number.isInteger(slot) || !kits[slot] || (slot !== physical && slot !== expected)) {
      interrupt()
      if (Number.isInteger(slot) && kits[slot]) followKit(slot)
      throw Error(changed)
    }
    return slot
  }
  async function program(slot) {
    check()
    expected = slot
    unconfirmed = true
    link.send([192 + channel, slot])
    // Some modules still report the outgoing slot during a transition.
    // Poll briefly, never resend PC or accept a different third slot.
    for (let attempt = 0; attempt < 6; attempt++) {
      await delay(150)
      if ((await current()) === slot) {
        physical = slot
        unconfirmed = false
        return
      }
    }
    // Every reply confirmed the previous slot.
    unconfirmed = false
    throw Error(
      t(
        'Kit unchanged. Check Program Change Rx and the MIDI channel.',
        'Kit unverändert. Program Change Rx und MIDI-Kanal prüfen.',
      ),
    )
  }
  async function select(slot, stopping = () => false) {
    check()
    if (!Number.isInteger(slot) || !kits[slot]) throw Error('TD-27 kit ID')
    if (!available() || link.pending) throw Error(changed)
    if (stopping()) return false
    selecting = true
    const stopped = Symbol()
    try {
      await current()
      if (stopping()) return false
      if (slot !== physical) await program(slot)
      check()
      const fresh = await link.fetch(kits[slot].all, () => {
        check()
        if (stopping()) throw stopped
      })
      await current()
      check()
      if (stopping()) return false
      if (!kits[slot].all.every((a) => full(a, fresh[a])))
        throw Error(t('Incomplete kit', 'Kit unvollständig'))
      // Only expose a fully read kit. Keep the original undo stack across
      // temporary selections unless its backing data changed.
      if (slot === original && kits[slot].all.some((a) => !eq(fresh[a], target[a]))) resetHistory()
      Object.assign(target, fresh)
      S.kit = liveKit = displayed = slot
      renderStatus()
      return true
    } catch (e) {
      if (e === stopped) return false
      throw e
    } finally {
      expected = -1
      selecting = false
    }
  }
  async function restore() {
    if (activeBatch !== batch) return false
    try {
      // A manual change owns the last word. On a normal stop, confirm that
      // the last slot is still selected before sending the return PC.
      if (fault || !connected() || link.pending || !available()) return false
      link.cancel = false
      if (physical !== original || displayed !== original) return await select(original)
      await current()
      unconfirmed = false
      return true
    } finally {
      if (link.onVoice === watchVoice) link.onVoice = onVoice
      if (link.onEdit === watchEdit) link.onEdit = onEdit
      const stale = unconfirmed || physical !== displayed
      if (guard === session && db === target && (S.kit !== original || stale)) {
        resetHistory()
        if (stale && queuedKit === undefined) {
          liveKit = -1
          link.arm = false
        }
      }
      activeBatch = undefined
      await releaseCaptureMidi()
    }
  }
  activeBatch = batch
  link.busy = true
  link.cancel = false
  S.busy = t('Reading selected kits', 'Ausgewählte Kits lesen')
  link.onVoice = watchVoice
  link.onEdit = watchEdit
  try {
    await current()
    return batch
  } catch (error) {
    interrupt()
    await restore()
    throw error
  }
}

// The per-kit transaction only sends RQ1 and note on/off. A batch retains
// ownership of MIDI between kits and handles the final slot restoration.
async function beginCaptureMidi(batch) {
  const reason = captureMidiReady(batch)
  if (reason) throw Error(reason)
  batch?.check()
  const slot = S.kit,
    k = K(),
    target = db,
    session = guard,
    dev = link.dev,
    channel = link.ch,
    ports = (link.capturePorts || []).slice(),
    original = subset(target, k.all),
    zones = captureKitZones(original, k),
    onVoice = link.onVoice,
    onEdit = link.onEdit,
    changed = t(
      'Kit or connection changed. Read the active kit again.',
      'Kit oder Verbindung geändert. Aktives Kit erneut lesen.',
    ),
    disturbed = t(
      'MIDI input during recording. Keep the module idle.',
      'MIDI-Eingang während der Aufnahme. Modul bitte nicht spielen.',
    ),
    stopped = t('Recording stopped.', 'Aufnahme gestoppt.')
  let closed = false,
    fault = '',
    last = -1
  function watchVoice(bytes) {
    const status = bytes[0] & 240
    if ((status === 144 && bytes[2]) || (status === 160 && bytes[2]) || status === 192) fault = disturbed
    onVoice?.(bytes)
  }
  function watchEdit(addr, values) {
    // Requested RQ1 replies are consumed by link.request. Anything here is
    // an unsolicited edit or a kit selection from the module.
    fault = changed
    onEdit?.(addr, values)
  }
  function check() {
    batch?.check()
    if (closed || link.cancel) throw Error(stopped)
    if (fault) throw Error(fault)
    if (
      !link.busy ||
      guard !== session ||
      !S.live ||
      !link.opened ||
      !link.verified ||
      link.revision !== 2 ||
      link.dev !== dev ||
      link.ch !== channel ||
      !eq(link.capturePorts || [], ports) ||
      db !== target ||
      liveKit !== slot ||
      S.kit !== slot ||
      queuedKit !== undefined
    )
      throw Error(changed)
  }
  async function active() {
    check()
    const [current] = await link.request(0, 1)
    check()
    if (current !== slot) {
      if (Number.isInteger(current) && kits[current]) followKit(current)
      throw Error(changed)
    }
  }
  async function compare(addresses) {
    await active()
    const fresh = await link.fetch(addresses, check)
    await active()
    if (
      !addresses.every(
        (a) =>
          full(a, target[a]) && full(a, fresh[a]) && eq(original[a], fresh[a]) && eq(original[a], target[a]),
      )
    ) {
      fault = changed
      batch?.interrupt()
      throw Error(changed)
    }
  }
  async function verify() {
    // Recheck both layers, note mapping and shared effects even if the
    // device did not announce an edit. The whole kit was compared at entry.
    if (last < 0) return active()
    const z = last
    await compare([
      k.c,
      k.m,
      k.comp,
      k.eq,
      ...k.fx,
      k.room,
      k.oh,
      k.pad[phys(z)],
      k.common[z],
      k.inst[0][z],
      k.v[0][z],
      k.inst[1][z],
      k.v[1][z],
    ])
  }
  async function hit(zone, velocity, beforeNote) {
    check()
    const z = Number.isInteger(zone) && zones[zone]
    if (
      !z ||
      z.reason ||
      !Number.isInteger(velocity) ||
      velocity < 1 ||
      velocity > 127 ||
      !captureZoneAudible(original, k, zone, velocity)
    )
      throw Error(z?.reason || t('Invalid zone or velocity.', 'Ungültige Zone oder Anschlagstärke.'))
    await active()
    if (beforeNote) await beforeNote()
    // Audio setup can take time. Verify the selected batch slot again
    // before Note On, including silent manual switches during that wait.
    if (batch && beforeNote) await active()
    check()
    last = zone
    link.send([144 + z.channel, z.note, velocity])
    try {
      await delay(130)
    } finally {
      if (session === guard && link.opened && dev === link.dev && eq(link.capturePorts || [], ports))
        link.send([128 + z.channel, z.note, 64])
    }
    check()
  }
  async function restore() {
    if (closed) return
    closed = true
    if (link.onVoice === watchVoice) link.onVoice = onVoice
    if (link.onEdit === watchEdit) link.onEdit = onEdit
    if (!batch) await releaseCaptureMidi()
  }
  link.busy = true
  link.cancel = false
  S.busy = t('Recording active kit', 'Aktives Kit aufnehmen')
  link.onVoice = watchVoice
  link.onEdit = watchEdit
  try {
    await compare(k.all)
    return { hit, verify, restore }
  } catch (error) {
    await restore()
    throw error
  }
}
