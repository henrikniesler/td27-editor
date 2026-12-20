'use strict'
// One transport per run. The caller serializes operations with busy().
// Pin the device, kit, channel, input bank and MIDI map for the run.
function calibrationMidi() {
  const slot = S.kit,
    kit = kits[slot],
    session = guard,
    device = link.dev,
    channel = link.ch,
    port = link,
    data = hw
  const mapping = data[kit?.m]?.slice()
  const verified = new Map()
  const changed = () =>
    Error(
      t(
        'Kit, MIDI mapping or connection changed. Restart calibration.',
        'Kit, MIDI-Zuordnung oder Verbindung geändert. Einmessung neu starten.',
      ),
    )
  const stale = () =>
    Error(
      t('Trigger input or bank changed. Read again.', 'Trigger-Eingang oder Bank geändert. Erneut lesen.'),
    )
  let bank,
    cancelled = false
  function check(write = false) {
    if (
      cancelled ||
      !S.live ||
      !kit ||
      liveKit !== slot ||
      S.kit !== slot ||
      session !== guard ||
      port !== link ||
      device !== link.dev ||
      channel !== link.ch ||
      !link.verified ||
      !link.opened ||
      !Number.isInteger(channel) ||
      channel < 0 ||
      channel > 15 ||
      link.cancel ||
      db !== data ||
      hw !== data ||
      learnSession ||
      window.usbStudio?.state.running ||
      queuedKit !== undefined ||
      !full(kit.m, mapping) ||
      !eq(mapping, data[kit.m] || [])
    )
      throw changed()
    if (bank !== undefined && data[setup[1]]?.[0] !== bank) throw stale()
    if (write && !link.arm) throw Error(t('Live editing is locked.', 'Live-Bearbeitung ist gesperrt.'))
  }
  check()
  function zone(note, ch) {
    try {
      check()
    } catch {
      return -1
    }
    const zones = matchHits(data, kit, note, ch, channel)
    if (zones.length !== 1) return -1
    // A foot chick shares the hi-hat bow channel. A brush sweep can
    // likewise share the snare head. Neither measures a stick strike.
    const z = zones[0]
    if ((z === 9 && val(mapping, 60, 4) === note) || (z === 1 && val(mapping, 12, 4) === note)) return -1
    return z
  }
  // Program Change TX can be off. Verify the module directly on both
  // sides of each transfer, also if no corresponding edit was received.
  async function verify(write) {
    const active = async () => {
      check(write)
      const [current] = await link.request(0, 1)
      check(write)
      if (current !== slot) throw changed()
    }
    await active()
    check(write)
    const bytes = await link.request(kit.m, mapping.length)
    check(write)
    if (!eq(mapping, bytes)) throw changed()
    await active()
  }
  async function finish(z, digital, result, write) {
    if (bank !== undefined && bank !== result.bank) throw stale()
    await verify(write)
    check(write)
    const [current] = await link.request(setup[1], 1)
    check(write)
    if (current !== result.bank) throw stale()
    bank = current
    data[setup[1]] = [bank]
    data[result.a] = result.bytes.slice()
    verified.set(result.a, result.bytes.slice())
    return { z, digital, bank, a: result.a, bytes: result.bytes.slice() }
  }
  async function read(z, digital = 0) {
    await verify(false)
    const result = await triggerAdjustment.read(z, digital, check)
    return finish(z, digital, result, false)
  }
  async function set(snapshot, raw, beforeWrite) {
    check(true)
    const { z, digital, a, bytes } = snapshot
    if (
      bank === undefined ||
      snapshot.bank !== bank ||
      triggerAdjustment.address(bank, z, digital) !== a ||
      !triggerAdjustment.valid(a, bytes) ||
      !eq(bytes, data[a] || []) ||
      !eq(bytes, verified.get(a) || []) ||
      !Number.isInteger(raw) ||
      raw < 0 ||
      raw > 62
    )
      throw stale()
    // Copy before the first await. No other offset (including rim gain)
    // can change, even if a UI action mutates the caller's snapshot.
    const before = { z, digital, bank, a, bytes: bytes.slice() }
    const draft = bytes.slice()
    draft[1] = raw
    await verify(true)
    check(true)
    const result = await triggerAdjustment.send(before, draft, () => check(true), beforeWrite)
    return finish(z, digital, result, true)
  }
  return {
    check,
    zone,
    read,
    set,
    get bank() {
      return bank
    },
    get slot() {
      return slot
    },
    cancel() {
      cancelled = true
    },
  }
}
