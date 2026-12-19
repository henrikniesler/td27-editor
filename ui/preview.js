// Offline audition bus. Prefer a local hardware take, then fall back to synthesis.
;(() => {
  'use strict'
  let engine
  const clamp = (x, min, max, fallback = 0) =>
    Math.min(max, Math.max(min, Number.isFinite(+x) ? +x : fallback))
  const random = () => Math.random() * 2 - 1
  const fallbackGroups = [
    'KICK',
    'SNARE',
    'TOM',
    'TOM',
    'TOM',
    'HI-HAT',
    'CRASH',
    'CRASH',
    'RIDE',
    'TOM',
    'CLAP',
    'SPLASH',
  ]

  function makeEngine() {
    const ctx = new AudioContext({ latencyHint: 'interactive' })
    const rate = ctx.sampleRate
    const master = ctx.createGain(),
      limiter = ctx.createDynamicsCompressor(),
      out = ctx.createGain()
    limiter.threshold.value = -10
    limiter.knee.value = 5
    limiter.ratio.value = 16
    limiter.attack.value = 0.001
    limiter.release.value = 0.095
    out.gain.value = 0.68
    // Keep normal strikes linear. Reserve headroom for several simultaneous
    // accents during the compressor's attack interval.
    const guard = ctx.createWaveShaper()
    guard.curve = Float32Array.from({ length: 4097 }, (_, i) => {
      const x = i / 2048 - 1
      return Math.abs(x) <= 0.78 ? x : Math.sign(x) * (0.78 + 0.18 * Math.tanh((Math.abs(x) - 0.78) / 0.18))
    })
    master.connect(limiter).connect(out).connect(guard).connect(ctx.destination)

    // Each strike starts at a different offset and excites independent filter bands.
    const noise = ctx.createBuffer(1, rate * 4, rate)
    const white = noise.getChannelData(0)
    for (let i = 0; i < white.length; ++i) white[i] = random()

    // One shared stereo room. Asymmetric early reflections establish apparent
    // width and the diffuse part loses top end faster than the drum body.
    const room = ctx.createConvolver()
    const ir = ctx.createBuffer(2, Math.ceil(rate * 1.14), rate)
    for (let c = 0; c < 2; ++c) {
      const x = ir.getChannelData(c)
      let prev = 0
      for (let i = Math.floor(rate * 0.018); i < x.length; ++i) {
        const time = i / rate,
          amount = 0.65 * Math.exp(-2.2 * time) + 0.12
        prev += (random() - prev) * amount
        x[i] = prev * Math.exp(-6.3 * time) * Math.sqrt(21 / rate)
      }
      ;[0.013, 0.021, 0.033, 0.045, 0.059].forEach((time, i) => {
        x[Math.round((time + (c ? 0.0024 : 0) * (i % 2 ? -1 : 1)) * rate)] += 0.19 * Math.pow(-0.77, i)
      })
    }
    room.normalize = false
    room.buffer = ir
    const rolloff = ctx.createBiquadFilter()
    rolloff.type = 'highpass'
    rolloff.frequency.value = 100
    room.connect(rolloff).connect(master)
    return { ctx, master, room, noise, voices: new Set() }
  }

  function voice(p) {
    const id = Math.trunc(clamp(p.id, 0, 728))
    const pad = Math.round(clamp(p.pad, 0, 11)),
      zone = Math.round(clamp(p.zone, 0, 2))
    const [label, type] = window.INST?.[id] || []
    const group = String(p.group || type || fallbackGroups[pad]).toUpperCase()
    const name = String(p.name || label || '').toUpperCase()
    const db = clamp(p.level, -60, 6),
      v = clamp(p.velocity, 0, 127, 100) / 127
    if (!id || !v || db <= -60 || group === 'OFF' || name === 'OFF') return

    if (!engine || engine.ctx.state === 'closed') engine = makeEngine()
    const { ctx, master, room, noise, voices } = engine
    const now = ctx.currentTime + 0.002
    const muted = clamp(p.muffle, 0, 1),
      attack = clamp(p.attack, -1, 1)
    const wet = clamp(p.room, 0, 1),
      pan = clamp(p.pan, -30, 30) / 30
    const pitch = 2 ** (clamp(p.tune, -24, 24) / 12)
    const electronic = group.includes('ELEC') || /ANALOG|808|909/.test(name)
    const tight = /DRY|SHORT|TIGHT|MUTE|CLOSE/.test(name)
    const dark = /DARK|WARM|SOFT|LO-FI/.test(name)
    const brush = /BRUSH/.test(group + name)
    const edge = zone === 1
    const hat = group.startsWith('HI-HAT')
    const color = (id * 0.61803398875) % 1
    const variation = 0.89 + 0.22 * color
    const scatter = 1 + random() * (electronic ? 0.001 : 0.006)
    const tuning = pitch * variation * scatter * (0.983 + 0.021 * v)
    const decay =
      clamp(p.decay, 0.1, 1.5, 1) *
      (1 - 0.76 * muted) *
      (tight ? 0.67 : 1) *
      (0.83 + 0.17 * v) *
      (0.93 + 0.14 * ((id * 0.71) % 1))
    const bright = (dark ? 0.76 : 1) * (0.58 + 0.42 * v) * (1 - 0.36 * muted)
    const gain = ctx.createGain(),
      filter = ctx.createBiquadFilter(),
      stereo = ctx.createStereoPanner()
    filter.type = 'lowpass'
    filter.frequency.value = Math.min(0.44 * ctx.sampleRate, 16500 * bright)
    filter.Q.value = -3
    const trim = hat ? 1.58 : group === 'CROSS STICK' ? 1.42 : 1
    const amp = 0.37 * trim * 10 ** (db / 20) * v ** 1.13
    gain.gain.setValueAtTime(amp * (1 + attack * 0.74), now)
    gain.gain.linearRampToValueAtTime(amp, now + 0.025)
    stereo.pan.value = pan
    filter.connect(gain).connect(stereo).connect(master)
    if (wet) {
      const send = ctx.createGain()
      send.gain.value = wet * 0.98
      stereo.connect(send).connect(room)
    }

    const sources = new Set()
    const hit = {
      hat,
      pad,
      release() {
        const t = ctx.currentTime
        gain.gain.cancelAndHoldAtTime(t)
        gain.gain.linearRampToValueAtTime(0, t + 0.012)
        for (const source of sources) source.stop(t + 0.014)
        voices.delete(hit)
      },
    }
    // Choke an earlier hat at the next strike. Release old voices under heavy rolls.
    for (const older of voices) {
      if ((hat && older.hat && pad === older.pad) || voices.size >= 24) older.release()
    }
    voices.add(hit)

    const safeHz = (f) => clamp(f, 24, ctx.sampleRate * 0.44, 100)
    function excite(source, node, volume, duration, rise, delay) {
      const start = now + delay,
        peak = start + rise,
        end = peak + Math.max(0.009, duration)
      const env = ctx.createGain()
      env.gain.setValueAtTime(0, start)
      env.gain.linearRampToValueAtTime(volume, peak)
      env.gain.exponentialRampToValueAtTime(volume * 0.002, end)
      env.gain.linearRampToValueAtTime(0, end + 0.002)
      node.connect(env).connect(filter)
      sources.add(source)
      source.onended = () => {
        source.disconnect()
        sources.delete(source)
        if (!sources.size) {
          voices.delete(hit)
          stereo.disconnect()
        }
      }
      if (source.buffer) source.start(start, Math.random() * noise.duration)
      else source.start(start)
      source.stop(end + 0.003)
    }

    // Modal partials with a brief tension-dependent pitch drop.
    function tone(hz, volume, length, bend = 1, glide = 0.022, shape = 'sine', delay = 0) {
      const f = hz * tuning
      if (f > ctx.sampleRate * 0.43) return
      const osc = ctx.createOscillator()
      osc.type = shape
      osc.frequency.setValueAtTime(safeHz(f * bend), now + delay)
      if (bend !== 1) osc.frequency.exponentialRampToValueAtTime(safeHz(f), now + delay + glide)
      excite(osc, osc, volume, length * decay, 0.0007, delay)
    }
    function hiss(hz, q, volume, length, rise = 0.001, delay = 0, mode = 'bandpass') {
      const src = ctx.createBufferSource(),
        band = ctx.createBiquadFilter()
      src.buffer = noise
      src.loop = true
      band.type = mode
      band.Q.value = q
      band.frequency.value = safeHz(hz * Math.sqrt(tuning) * (0.78 + 0.22 * bright))
      src.connect(band)
      excite(src, band, volume, length * decay, rise, delay)
    }

    if (group.startsWith('KICK') || /KICK|STOMP|SUB DROP|LOW BOOM/.test(name)) {
      const sub = /808|SUB|LOW FREQ/.test(name)
      const low = /24|DEEP|FAT|HIP HOP/.test(name)
      const f = sub ? 47 : low ? 52 : /18|TIGHT/.test(name) ? 70 : 59
      const tail = sub ? 1.22 : electronic ? 0.78 : 0.56
      tone(f, 0.94, tail, (electronic ? 2.8 : 1.82) + v * 0.48, electronic ? 0.048 : 0.032)
      tone(f * 1.96, sub ? 0.08 : 0.29, 0.24, 1.56, 0.028)
      tone(f * 3.13, 0.14, 0.095, 1.55, 0.014)
      hiss(680, 0.7, 0.65, 0.13)
      hiss(/WOOD|PLASTIC|TACK/.test(name) ? 4800 : 3100, 0.9, (sub ? 0.18 : 0.48) * bright, 0.043)
    } else if (group === 'CROSS STICK' || /CLAVE|BLOCK|CASTANET|CLICK|CLAPSTICK/.test(name)) {
      const f = group === 'CROSS STICK' ? 510 : /HI|CLAVE/.test(name) ? 1090 : 720
      tone(f, 0.41, 0.15, 1.04)
      tone(f * 1.61, 0.39, 0.094)
      tone(f * 2.76, 0.28, 0.056)
      hiss(3100, 0.86, 0.62, 0.048)
    } else if (group.startsWith('SNARE') || name.includes('SNARE')) {
      const rim = edge || / SR$|RIM/.test(name)
      const f = /FAT|DEEP|LOW/.test(name) ? 167 : /PICCOLO|HIGH/.test(name) ? 252 : 197
      tone(f, brush ? 0.19 : 0.54, 0.38, 1.16 + 0.17 * v)
      tone(f * 1.54, 0.27, 0.29, 1.12)
      tone(f * 2.18, rim ? 0.29 : 0.09, 0.35, 1.04)
      if (rim) tone(f * 4.12, 0.27, 0.108, 1.15)
      const snappy = brush ? 0.47 : electronic ? 1.14 : 0.93
      hiss(1900, 0.62, snappy, brush ? 0.72 : 0.31, brush ? 0.025 : 0.0015)
      hiss(5600, 0.8, bright * snappy * 0.77, electronic ? 0.49 : 0.36, 0.004)
      hiss(3900, 0.9, (rim ? 1.1 : 0.52) * bright, 0.054)
    } else if (hat || /CYMBAL|CRASH|CHINA|SPLASH|RIDE/.test(group)) {
      const ride = group === 'RIDE' || name.includes('RIDE')
      const bell = zone === 2 || /RDB$/.test(name)
      const trash = /CHINA|STACKED/.test(group)
      const length = hat
        ? edge
          ? 0.39
          : 0.185
        : group === 'SPLASH'
          ? 0.94
          : group === 'STACKED CYMBAL'
            ? 0.55
            : ride
              ? 2.65
              : 2.13
      const wash = hat ? 0.62 : ride && !edge ? 0.37 : 0.8
      const size = hat ? 1.32 : ride ? 0.85 : 1
      // Short bright spray followed by a slower, darker wash and metallic bands.
      hiss(7700 * size, 0.76, wash * bright, length * 0.6, hat ? 0.001 : 0.007)
      hiss(4200 * size, 0.88, wash * 0.78, length, hat ? 0.002 : 0.016)
      hiss(2750 * size, 1.15, wash * (trash ? 0.86 : 0.34), length * 1.23, hat ? 0.003 : 0.021)
      hiss(8300, 0.8, (edge ? 0.85 : 0.61) * bright, 0.075)
      ;[2326, 3197, 4427, 5913, 7480].forEach((f, i) =>
        tone(
          f * size * (1 + 0.02 * random()),
          (electronic ? 0.071 : 0.038) * bright,
          length * (0.8 - i * 0.071),
          1.003,
          0.065,
        ),
      )
      if (ride || bell) {
        tone(842, bell ? 0.33 : 0.09, 1.38)
        tone(1448, bell ? 0.23 : 0.12, 0.89)
        tone(2630, 0.12, 0.42)
      }
    } else if (group === 'CLAP' || /SNAP|CLAP/.test(name)) {
      const count = /SNAP|SINGLE/.test(name) ? 1 : 4
      for (let i = 0; i < count; ++i) hiss(1380 + 170 * i, 0.76, 1.18, 0.058, 0.0007, 0.009 * i)
      hiss(2050, 0.66, 0.83, 0.51, 0.006, 0.009 * (count - 1))
      hiss(5200, 0.85, 0.5 * bright, 0.14)
    } else if (/SHAK|MARAC|TAMBOUR|JINGLE|GUIRO|GANZA|RAIN|RATCHET|BEADS/.test(name)) {
      hiss(6400, 0.76, 0.83, 0.23, 0.008)
      hiss(8500, 0.98, 0.51, 0.29, 0.01, 0.019)
      if (/TAMBOUR|JINGLE/.test(name)) [3600, 5620, 7322].forEach((f) => tone(f, 0.09, 0.44))
    } else if (/BELL|GONG|AGOGO|CROTALE|TRIANGLE(?! WAVE)|METAL|TAM TAM/.test(name + group)) {
      const gong = /GONG|TAM TAM/.test(name)
      const f = gong ? 120 : /COWBELL|AGOGO/.test(name) ? 562 : 1540
      const len = gong ? 3.4 : /COWBELL|AGOGO/.test(name) ? 0.49 : 1.92
      ;[1, 1.477, 2.23, 3.68, 5.09].forEach((ratio, i) =>
        tone(f * ratio, 0.4 / (1 + 0.48 * i), len / (1 + i * 0.36), gong ? 0.91 : 1, 0.26),
      )
      hiss(2860, 1.14, 0.49, 0.06)
    } else if (group === 'SOUND FX' || (group === 'ELEMENTS' && !name.includes('TOM'))) {
      const pitched = /WAVE|BASS|BEEP|HORN|SYNTH|PULSE/.test(name)
      if (!/NOISE|ATTACK/.test(name)) {
        const f = /1KHZ/.test(name) ? 1000 : /BASS/.test(name) ? 66 : /BEEP/.test(name) ? 753 : 262
        const wave = /SAW/.test(name)
          ? 'sawtooth'
          : /SQUARE/.test(name)
            ? 'square'
            : /TRIANGLE/.test(name)
              ? 'triangle'
              : 'sine'
        tone(f / variation, 0.48, 0.99, pitched ? 1 : 2.87, 0.23, wave)
      }
      if (!pitched) hiss(760 + color * 6500, 0.61, 0.94, /ATTACK/.test(name) ? 0.08 : 0.67)
    } else {
      const tom = group.startsWith('TOM')
      const diameter = +(name.match(/(\d{1,2})[”"]/i)?.[1] || 0)
      const index = +(name.match(/T([1-4])$/)?.[1] || pad - 1)
      const f = tom
        ? diameter
          ? 1570 / diameter
          : [0, 161, 130, 102, 83][index] || 125
        : /TAIKO|TIMPANI|BASS|BOMBO/.test(name)
          ? 99
          : /HI|SLAP/.test(name)
            ? 294
            : 206
      const rim = edge || / R$|RIM|SLAP/.test(name)
      const tail = brush ? 0.53 : tom ? 0.87 : 0.43
      tone(f, 0.73, tail, electronic ? 1.78 : 1.14 + 0.08 * v, electronic ? 0.09 : 0.043)
      tone(f * 1.58, 0.28, tail * 0.74, 1.09)
      tone(f * 2.34, 0.14, tail * 0.36)
      if (rim) tone(f * 5.69, 0.23, 0.11, 1.06)
      hiss(1260, 0.91, rim ? 0.81 : 0.45, brush ? 0.41 : 0.09, brush ? 0.012 : 0.001)
      hiss(4300, 0.86, (rim ? 0.67 : 0.42) * bright, 0.052)
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {})
  }
  window.playKitTake = (p) => {
    if (!engine || engine.ctx.state === 'closed') engine = makeEngine()
    return window.usbStudio.play(engine.ctx, engine.master, p)
  }
  window.demoHit = voice
})()
