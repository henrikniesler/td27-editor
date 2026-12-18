/* Local importer for the published V-Drum Explorer 1 file format.
   https://github.com/jskeet/DemoCode/blob/main/Drums/VDrumExplorer.Proto/DrumFiles.proto
   Reads the closed subset for TD-27 2.x kits and modules only.
   No device access, file paths, scripts or object deserialization. */
;(() => {
  'use strict'
  function ensure(ok, text = 'Malformed or truncated V-Drum Explorer file.') {
    if (!ok) throw new Error(text)
  }
  // The format uses only positive integer fields and length-delimited fields.
  // Limit varints to 31 bits, reject duplicate scalars and unknown fields.
  function fields(bytes, layout, maxFields) {
    let pos = 0,
      count = 0
    const result = Object.create(null)
    function number() {
      let n = 0
      for (let shift = 0; shift <= 28; shift += 7) {
        ensure(pos < bytes.length)
        const b = bytes[pos++]
        n += (b & 127) * 2 ** shift
        if (b < 128) {
          ensure(n < 0x80000000 && (!shift || b))
          return n
        }
      }
      ensure(false)
    }
    while (pos < bytes.length) {
      ensure(++count <= maxFields)
      const tag = number(),
        id = tag >>> 3,
        type = tag & 7
      const expected = layout[id]
      ensure(type === (expected === 'list' ? 2 : expected))
      let value = number()
      if (type === 2) {
        const end = pos + value
        ensure(end <= bytes.length)
        value = bytes.subarray(pos, end)
        pos = end
      }
      if (expected === 'list') (result[id] ??= []).push(value)
      else {
        ensure(!(id in result))
        result[id] = value
      }
    }
    return result
  }

  function identify(a, b, c, d, kit) {
    ensure((a | b | c) < 128 && d === 0, 'Invalid block address.')
    if (kit) ensure(a === 4 && b < 2, 'Kit contains non-kit data.')
    if (a === 0 && b === 0 && c === 0) return 'Current'
    if (a === 1 && b === 0) return ['SetupOutput', 'SetupControl', 'Click', 'SetupMisc'][c]
    if (a === 2 && b < 8 && c <= 24) return c ? (c <= 12 ? 'TrigAnalog' : 'TrigDigital') : 'TrigMisc'
    if (a === 3 && b < 4 && c % 16 === 0) return 'SetListParams'
    if (!(a === 4 || (a === 5 && b < 72))) return
    if (b % 2 === 0) {
      if (c < 5) return ['KitCommon', 'KitMidi', null, 'KitMasterComp', 'KitMasterEQ'][c]
      if ([16, 18, 20].includes(c)) return 'KitMfx'
      if (c >= 32 && c < 56) return 'KitPadCommon'
      if ((c >= 64 && c < 88) || (c >= 96 && c < 120)) return 'KitPadInst'
    } else {
      if (c < 24 || (c >= 32 && c < 56)) return 'KitPadVEdit'
      if (c >= 64 && c < 76) return 'KitPad'
      if (c === 96) return 'KitRoom'
      if (c === 112) return 'KitOverhead'
    }
  }

  function value(data, o, n) {
    if (n === 1) return data[o]
    let x = 0
    for (let i = o; i < o + n; i++) {
      ensure(data[i] < 16, 'Invalid split MIDI value.')
      x = x * 16 + data[i]
    }
    return x
  }
  function validateFields(data, controls) {
    for (const f of controls) {
      let x = value(data, f.o, f.n)
      if (f.min < 0 && x >= 16 ** f.n / 2) x -= 16 ** f.n
      ensure(x >= f.min && x <= f.max, 'Out-of-range value for ' + f.name + '.')
    }
  }
  function validate(name, data) {
    ensure(
      data.every((x) => x < 128),
      'Invalid MIDI data.',
    )
    validateFields(data, window.PARAMS[name] ?? [])
    if (name === 'KitPadInst') ensure(!data[8] || value(data, 0, 4) < 500, 'Invalid sample number.')
    if (name === 'KitPadCommon') ensure(value(data, 9, 4) <= value(data, 42, 4), 'Invalid layer fade range.')
    if (name === 'KitMfx') validateFields(data, window.MFX_PARAMS[data[0]])
    if (name === 'KitRoom') validateFields(data, window.ROOM_PARAMS[data[1]])
    if (name === 'KitCommon') {
      ensure(
        data.slice(0, 28).every((x) => x >= 1 && x <= 126),
        'Invalid kit name.',
      )
    }
    if (name === 'TrigMisc' || name === 'SetListParams') {
      const n = name === 'TrigMisc' ? 32 : 24
      for (let i = 0; i < n; i += 2) {
        const x = value(data, i, 2)
        ensure(x >= 1 && x <= 126, 'Invalid trigger bank or set list name.')
      }
      if (name === 'SetListParams') {
        for (let i = 24; i < 88; i += 2) {
          const x = value(data, i, 2)
          ensure(x === 255 || x < 100, 'Invalid kit in set list.')
        }
      }
    }
    const start = { KitPadVEdit: 1, KitMfx: 2, KitRoom: 2, TrigDigital: 12 }[name]
    if (start !== undefined)
      ensure(
        data.slice(start).every((x) => x < 16),
        'Invalid split MIDI value.',
      )
  }

  window.readVdrum = function readVdrum(input) {
    ensure(input instanceof ArrayBuffer || input instanceof Uint8Array, 'Expected binary file data.')
    ensure(
      input.byteLength > 9 && input.byteLength <= 1048576,
      'Expected a V-Drum Explorer file of at most 1 MiB.',
    )
    const bytes = new Uint8Array(input)
    ensure(String.fromCharCode(...bytes.subarray(0, 9)) === 'JLSVDRUM1', 'Unsupported file format.')
    const file = fields(bytes.subarray(9), { 1: 2, 2: 2 }, 1)
    const kit = !!file[2]
    const expected = kit ? 141 : 14337
    const payload = fields(
      file[kit ? 2 : 1],
      kit ? { 1: 2, 2: 'list', 3: 0 } : { 1: 2, 2: 'list' },
      expected + 2,
    )
    ensure(payload[1] && payload[1].length <= 64 && (payload[3] ?? 0) <= 100)
    const id = fields(payload[1], { 1: 2, 2: 0, 3: 0, 4: 0, 5: 0 }, 5)
    ensure(
      id[1] &&
        String.fromCharCode(...id[1]) === 'TD-27' &&
        id[2] === 99 &&
        id[3] === 867 &&
        !id[4] &&
        id[5] === 2,
      'Only TD-27 files with an explicit version 2 identifier are supported.',
    )
    ensure(payload[2]?.length === expected, 'Unexpected number of data blocks.')
    const seen = new Map(),
      blocks = []
    let fadeFallback = false
    for (const chunk of payload[2]) {
      ensure(chunk.length <= 180)
      const part = fields(chunk, { 1: 0, 2: 2 }, 2)
      const raw = part[1] ?? 0
      ensure(!seen.has(raw), 'Duplicate block address.')
      const address = [raw >>> 24, (raw >>> 16) & 255, (raw >>> 8) & 255, raw & 255]
      const name = identify(...address, kit)
      ensure(name && part[2], 'Unknown or missing block.')
      const data = Array.from(part[2])
      if (name === 'KitPadCommon' && data.length === 42) {
        // V-Drum Explorer 1.x does not save the ending point for a velocity fade.
        data.push(0, 0, 9, 15)
        fadeFallback = true
      }
      ensure(data.length === window.BLOCK_SIZES[name], 'Unexpected length of ' + name + '.')
      validate(name, data)
      seen.set(raw, data)
      blocks.push({ address, data })
    }
    // A V-Edit block can only be interpreted with the corresponding instrument.
    for (const {
      address: [a, b, c],
      data,
    } of blocks) {
      if (a < 4 || b % 2 !== 1 || c >= 56) continue
      const inst = seen.get(a * 0x1000000 + (b - 1) * 0x10000 + (c + 64) * 0x100)
      const index = value(inst, 0, 4)
      if (!inst[8] && !index) continue
      const group = inst[8] ? 'OTHERS' : window.INST[index][1]
      validateFields(data, window.VEDIT_PARAMS[group] ?? window.VEDIT_PARAMS.OTHERS)
    }
    return { kind: kit ? 'kit' : 'module', blocks, fadeFallback }
  }
})()
