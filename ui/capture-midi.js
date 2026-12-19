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

function captureMidiReady() {
  if (link.busy || link.pending || learnSession)
    return t('Finish the current MIDI operation.', 'Bitte den aktuellen MIDI-Vorgang beenden.')
  if (!S.live || !link.verified || !link.opened || link.revision !== 2)
    return t('Connect and read a TD-27 with firmware 2.x.', 'TD-27 mit Firmware 2.x verbinden und lesen.')
  if (liveKit !== S.kit || !K() || queuedKit !== undefined || !K().all.every((a) => full(a, db[a])))
    return t('Read the active module kit first.', 'Zuerst das aktive Modul-Kit lesen.')
  if (!captureKitZones().some((z) => !z.reason))
    return t('No playable MIDI zones in this kit.', 'Keine spielbaren MIDI-Zonen in diesem Kit.')
  return ''
}

// Read-only session. Only RQ1 and note on/off are sent. The editor's live
// write permission is neither required nor changed. No kit switch or restore.
async function beginCaptureMidi() {
  const reason = captureMidiReady()
  if (reason) throw Error(reason)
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
    link.busy = false
    S.busy = ''
    render()
    if (queuedKit !== undefined && S.live) {
      const current = queuedKit
      queuedKit = undefined
      if (current !== S.kit) loadKit(current, false)
    }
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
