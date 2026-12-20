'use strict'
// Work in the module's half-step units. A level measured over MIDI is a
// response, not the force at the sensor. Only a fresh take can verify a change.
const calibrationPlan = (() => {
  const count = 5
  function group(zones, selected, registrations, layout) {
    const byInput = new Map(),
      digital = new Set()
    for (const z of zones) {
      if (!selected.has(z)) continue
      const input = phys(z)
      if (!byInput.has(input)) {
        const d = registrations.get(input) ?? 0
        if (!Number.isInteger(d) || d < 0 || d > 12 || (d && digital.has(d)))
          throw Error(
            t(
              'Choose a different digital number for each input.',
              'Je Eingang eine eigene Digital-Nummer wählen.',
            ),
          )
        if (d) digital.add(d)
        byInput.set(input, { z, digital: d, zones: [], passes: [], status: 'waiting' })
      }
      byInput.get(input).zones.push(z)
    }
    for (const item of byInput.values()) {
      item.unpaired = routingSplit(layout, item.z) && item.zones.length < 2
      if (
        item.zones.length !== zones.filter((z) => phys(z) === phys(item.z)).length ||
        (item.zones.length > 1 && item.digital)
      )
        throw Error(
          t(
            'Measure both split pads together on the analog input.',
            'Beide Split-Pads zusammen am analogen Eingang einmessen.',
          ),
        )
    }
    return [...byInput.values()]
  }
  function assess(hits) {
    if (hits.length !== count || !hits.every((v) => Number.isInteger(v) && v > 0 && v <= 127))
      throw Error('Invalid take')
    const sorted = hits.slice().sort((a, b) => a - b)
    const median = sorted[2],
      peak = sorted[4]
    // Ignore a single extreme hit. A very weak or uneven set may be
    // missed strikes or crosstalk, so ask the player to repeat the take.
    const delta =
      median < 48 || sorted[3] - sorted[1] > 24
        ? null
        : sorted[3] === 127
          ? -1
          : median < 110 && sorted[3] < 119
            ? 1
            : 0
    return { hits: hits.slice(), median, peak, delta }
  }
  function decide(item, current) {
    const last = item.passes.at(-1)
    if (!last || !Number.isInteger(current) || current < 0 || current > 62) throw Error('Invalid sensitivity')
    const directions = item.zones.map((z) => last.get(z)?.delta)
    if (item.unpaired) return { status: 'unpaired' }
    if (directions.some((d) => d == null)) return { status: 'uneven' }
    if (!directions.every((d) => d === directions[0])) return { status: 'split' }
    const direction = directions[0]
    if (!direction) return { status: current === item.initial ? 'ok' : 'verified' }
    if (item.passes.length >= 3 || direction * (current - item.initial) < 0) return { status: 'manual' }
    const next = current + direction
    return next < 0 || next > 62 ? { status: 'limit' } : { status: 'suggested', next }
  }

  // Keep the last run with changes on this PC. Record the intent before
  // sending DT1, so a failed readback or a closed app still has a recovery path.
  const key = 'triggerCalibration1'
  function previous() {
    const record = pref(key, null)
    if (
      !record ||
      !Number.isInteger(record.kit) ||
      !kits[record.kit] ||
      !Number.isInteger(record.bank) ||
      !trigger[record.bank] ||
      !Number.isInteger(record.dev) ||
      record.dev < 16 ||
      record.dev > 31 ||
      !Number.isSafeInteger(record.time) ||
      !Array.isArray(record.entries) ||
      !record.entries.length ||
      record.entries.length > 12
    )
      return null
    const used = new Set()
    try {
      for (const e of record.entries) {
        const a = triggerAdjustment.address(record.bank, e.z, e.digital)
        if (
          used.has(a) ||
          !triggerAdjustment.valid(a, e.bytes) ||
          ![e.before, e.after].every(
            (v) => Number.isInteger(v) && v >= 0 && v <= 62 && Math.abs(v - e.bytes[1]) <= 2,
          )
        )
          return null
        used.add(a)
      }
    } catch {
      return null
    }
    return record
  }
  function save(journal, snap, next) {
    const entry = journal.entries.find((e) => e.z === snap.z)
    if (entry) {
      entry.before = snap.bytes[1]
      entry.after = next
    } else {
      journal.entries.push({
        z: snap.z,
        digital: snap.digital,
        bytes: snap.bytes.slice(),
        before: snap.bytes[1],
        after: next,
      })
    }
    if (!savePref(key, journal))
      throw Error(t('Backup failed. Check free space.', 'Sicherung fehlgeschlagen. Speicherplatz prüfen.'))
  }
  function restoreValue(entry, current) {
    const raw = current.bytes[1]
    if (
      entry.digital !== current.digital ||
      entry.z !== current.z ||
      !eq(
        current.bytes,
        entry.bytes.map((v, i) => (i === 1 ? raw : v)),
      ) ||
      ![entry.bytes[1], entry.before, entry.after].includes(raw)
    )
      throw Error(
        t(
          'Input changed outside this run. Check the module.',
          'Eingang wurde anderweitig geändert. Modul prüfen.',
        ),
      )
    return entry.bytes[1]
  }
  return { count, group, assess, decide, previous, save, restoreValue, clear: () => savePref(key, null) }
})()
