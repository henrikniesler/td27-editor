'use strict'
// Passive Note On recognition only. The caller owns focus and visibility,
// and calls reset() when the checklist is paused, closed or changes step.
window.checklistGestures = (() => {
  const defaults = { pass: 1, skip: 0, repeat: 9, fail: 3 }
  const commands = Object.keys(defaults)
  const minGap = 160,
    span = 2000,
    quiet = 550,
    cooldown = 900

  function ready() {
    const k = kits[liveKit]
    if (
      !S.live ||
      !link.verified ||
      !link.opened ||
      link.cancel ||
      link.busy ||
      link.pending ||
      db !== hw ||
      !k ||
      S.kit !== liveKit ||
      queuedKit !== undefined ||
      learnSession ||
      window.usbStudio?.state.running ||
      window.usbStudio?.state.estimating ||
      window.rehearsalPads?.active ||
      window.groove?.active ||
      window.sensitivity?.active ||
      window.stage?.active ||
      window.padCalibration?.active ||
      window.kitInstruments?.busy ||
      window.document?.querySelector?.('#calibration')?.open ||
      !Number.isInteger(link.dev) ||
      link.dev < 16 ||
      link.dev > 31 ||
      !Number.isInteger(link.ch) ||
      link.ch < 0 ||
      link.ch > 15 ||
      !validLayout(layout) ||
      !full(k.m, hw[k.m]) ||
      hw[k.m].includes(undefined)
    )
      return false
    // matchHits validates all gate times, channels and note encodings, even
    // for zones outside the layout. Never fall back to the default notes.
    const z = noteAt.findIndex((o) => val(hw[k.m], o, 4) < 128)
    return z >= 0 && matchHits(hw, k, midiNote(hw, k, z), midiCh(hw, k, z)).includes(z)
  }

  function primary(z) {
    // The B side of a configured splitter is a pad of its own.
    if (
      ![0, 1, 9].includes(z) &&
      (!layout.rows.some((r) => r.z === z) || (starts[phys(z)] !== z && !routingSplit(layout, z)))
    )
      return false
    const k = kits[liveKit]
    const note = midiNote(hw, k, z)
    return (
      eq(matchHits(hw, k, note, midiCh(hw, k, z)), [z]) &&
      !hitAssignments.some(([o, x]) => x === z && o !== noteAt[z] && val(hw[k.m], o, 4) === note)
    )
  }
  const available = (z) => Number.isInteger(z) && ready() && primary(z)

  function create(onCommand, onProgress = () => {}) {
    let bindings = { ...defaults },
      pending,
      quietUntil = -Infinity,
      generation = 0

    function clear() {
      const old = pending
      if (!old) return
      pending = undefined
      clearTimeout(old.timer)
      onProgress(old.key, 0)
    }
    function reset() {
      generation++
      if (pending) quietUntil = Math.max(quietUntil, pending.last + quiet)
      clear()
    }
    function configure(values = defaults) {
      // Snapshot the settings. An invalid or duplicate assignment must
      // never pick a command by insertion order.
      const next = {}
      for (const key of commands) {
        const z = values?.[key]
        next[key] = Number.isInteger(z) && z >= 0 && z < 24 ? z : -1
      }
      bindings = next
      reset()
    }
    function reject(now) {
      // Every extra stroke extends the quiet period. Neither reset nor
      // configure can turn the tail of a roll into a second command.
      quietUntil = Math.max(quietUntil, now + quiet)
      clear()
    }
    function same(c) {
      return (
        ready() &&
        c.session === guard &&
        c.data === hw &&
        c.kit === kits[liveKit] &&
        c.dev === link.dev &&
        c.ch === link.ch &&
        c.revision === link.revision &&
        eq(c.ports, link.capturePorts || []) &&
        c.block === hw[c.kit.m] &&
        eq(c.map, c.block) &&
        c.layout === layout &&
        c.positions === JSON.stringify(layout)
      )
    }
    function wait(c, ms) {
      clearTimeout(c.timer)
      // A timer already in the event queue must not clear a later gesture,
      // including a newer count of the very same pad.
      const token = (c.token = {})
      c.timer = setTimeout(() => {
        if (pending !== c || c.token !== token) return
        const now = performance.now()
        if (c.count !== 3 || !same(c) || now - c.last > span) return reset()
        if (now - c.last < quiet) return wait(c, Math.ceil(quiet - (now - c.last)))
        quietUntil = now + cooldown
        const before = generation
        clear()
        // The progress callback can itself close or reconfigure the checklist.
        if (generation === before && same(c)) onCommand(c.key)
      }, ms)
    }
    function midi(note, ch, velocity) {
      if (!Number.isInteger(velocity) || velocity <= 0 || velocity > 127) return
      const now = performance.now()
      if (now < quietUntil || (pending ? !same(pending) : !ready())) return reject(now)
      const k = kits[liveKit]
      const hits = matchHits(hw, k, note, ch)
      const z = hits[0]
      // Either bow articulation can repeat a cue. Pedal notes share the
      // bow channel, so a closed bow with the pedal's note is unusable.
      const closedBow = z === 9 && note === val(hw[k.m], 52, 4) && note !== val(hw[k.m], 60, 4)
      if (hits.length !== 1 || (!closedBow && note !== midiNote(hw, k, z)) || !primary(z)) return reject(now)
      const keys = commands.filter((key) => bindings[key] === z)
      if (keys.length !== 1) return reject(now)
      if (
        pending &&
        (pending.key !== keys[0] ||
          pending.count === 3 ||
          now - pending.last < minGap ||
          now - pending.first > span)
      )
        return reject(now)
      if (!pending) {
        pending = {
          key: keys[0],
          count: 0,
          first: now,
          session: guard,
          data: hw,
          kit: k,
          dev: link.dev,
          ch: link.ch,
          revision: link.revision,
          ports: (link.capturePorts || []).slice(),
          block: hw[k.m],
          map: hw[k.m].slice(),
          layout,
          positions: JSON.stringify(layout),
        }
      }
      pending.count++
      pending.last = now
      wait(pending, pending.count === 3 ? quiet : pending.first + span + 1 - now)
      onProgress(pending.key, pending.count)
    }
    return { midi, reset, available, ready, configure }
  }
  return { create }
})()
