'use strict'
const count = (n, f) => Array.from({ length: n }, (_, i) => f(i)),
  clamp = (n, a, b) => Math.max(a, Math.min(n, b)),
  delay = (n) => globalThis.usbStudio?.state.running && globalThis.document?.hidden
    ? globalThis.usbStudio.rpc('wait', { ms: Math.round(n) })
    : new Promise((r) => setTimeout(r, n)),
  padNum = (n, w = 3) => String(n).padStart(w, '0')
const pads = [
    'Kick',
    'Snare',
    'Tom 1',
    'Tom 2',
    'Tom 3',
    'Hi-Hat',
    'Crash 1',
    'Crash 2',
    'Ride',
    'Aux 1',
    'Aux 2',
    'Aux 3',
  ],
  starts = [0, 1, 3, 5, 7, 9, 11, 13, 15, 18, 20, 22, 24],
  phys = (z) => starts.findLastIndex((i) => z >= i),
  zoneName = (z) =>
    (phys(z) >= 5 && phys(z) <= 8 ? ['Bow', 'Edge', 'Bell'] : ['Head', 'Rim'])[z - starts[phys(z)]],
  zoneText = (z) => pads[phys(z)] + ' · ' + zoneName(z)
const noteAt = [
    0, 4, 8, 20, 24, 28, 32, 36, 40, 44, 48, 64, 68, 72, 76, 80, 84, 88, 92, 96, 100, 104, 108, 112,
  ],
  defaultNotes = [
    36, 38, 40, 48, 50, 45, 47, 43, 58, 46, 26, 49, 55, 57, 52, 51, 59, 53, 27, 28, 29, 30, 31, 32,
  ]
const join7 = (a) => a.reduce((v, i) => v * 128 + i, 0),
  split7 = (x) => [(x >> 21) & 127, (x >> 14) & 127, (x >> 7) & 127, x & 127],
  checksum = (a) => -a.reduce((s, n) => s + n, 0) & 127,
  eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]),
  okBytes = (a) => Array.isArray(a) && a.every((x) => Number.isInteger(x) && x >= 0 && x < 128)
const hex = (a) => a.map((v) => v.toString(16).padStart(2, '0').toUpperCase()).join(' ')
function pack(n, x) {
  if (n == 1) return [x & 127]
  return count(n, (i) => (x >> (4 * (n - 1 - i))) & 15)
}
function unpack(bytes, signed = false) {
  if (bytes.length === 1) return bytes[0]
  let x = bytes.reduce((a, b) => a * 16 + b, 0),
    size = 16 ** bytes.length
  return signed && x >= size / 2 ? x - size : x
}
function encodeName(name, len, n = 1) {
  return [
    ...name
      .replace(/[^\x20-\x7e]/g, '_')
      .padEnd(len, ' ')
      .slice(0, len),
  ].flatMap((ch) => pack(n, ch.charCodeAt(0)))
}
function textAt(b, len = 12, n = 1, o = 0) {
  return b
    ? count(len, (i) => String.fromCharCode(unpack(b.slice(o + i * n, o + i * n + n))))
        .join('')
        .replace(/[\x00-\x1f]/g, ' ')
        .trim()
    : ''
}
const kitBase = (i) => (4 << 21) + i * 32768,
  setBase = (i) => (3 << 21) + i * 2048,
  triggerBase = (i) => (2 << 21) + i * 16384,
  setupBase = 1 << 21
const blocks = [],
  byAddr = new Map(),
  addBlock = (addr, type, ix = -1) => {
    const x = { addr, type, ix, len: BLOCK_SIZES[type] }
    if (!x.len) throw Error(type)
    byAddr.set(addr, x)
    blocks.push(x)
    return addr
  }
addBlock(0, 'Current')
const setup = ['SetupOutput', 'SetupControl', 'Click', 'SetupMisc'].map((ty, i) =>
  addBlock(setupBase + 128 * i, ty),
)
const trigger = count(8, (i) =>
  count(25, (j) =>
    addBlock(triggerBase(i) + j * 128, j === 0 ? 'TrigMisc' : j <= 12 ? 'TrigAnalog' : 'TrigDigital', j),
  ),
)
const sets = count(32, (i) => addBlock(setBase(i), 'SetListParams', i))
const kits = count(100, (i) => {
  const all = [],
    mk = (p, type, j) => {
      const a = addBlock(kitBase(i) + 128 * p, type, j)
      all.push(a)
      return a
    }
  const c = mk(0, 'KitCommon'),
    m = mk(1, 'KitMidi'),
    comp = mk(3, 'KitMasterComp'),
    eq = mk(4, 'KitMasterEQ'),
    fx = count(3, (j) => mk(16 + j * 2, 'KitMfx', j)),
    room = mk(224, 'KitRoom'),
    oh = mk(240, 'KitOverhead')
  const common = count(24, (j) => mk(32 + j, 'KitPadCommon', j)),
    inst = count(2, (l) => count(24, (j) => mk(64 + l * 32 + j, 'KitPadInst', j))),
    v = count(2, (l) => count(24, (j) => mk(128 + l * 32 + j, 'KitPadVEdit', j))),
    pad = count(12, (j) => mk(192 + j, 'KitPad', j))
  return { i, all, c, m, comp, eq, fx, room, oh, common, inst, v, pad }
})
blocks.sort((a, b) => a.addr - b.addr)
function lookup(addr) {
  let l = 0,
    r = blocks.length
  while (l < r) {
    let m = (l + r) >> 1
    if (blocks[m].addr <= addr) l = m + 1
    else r = m
  }
  const b = blocks[l - 1]
  return b && addr < b.addr + b.len ? b : null
}
function val(b, o, n = 1, signed = false) {
  return b ? unpack(b.slice(o, o + n), signed) : 0
}
const readField = (b, f) => val(b, f.o, f.n, f.min < 0),
  put = (b, o, data) => b.splice(o, data.length, ...data)
function groupOf(b) {
  return b?.[8] === 1 ? 'USER SAMPLE' : INST[val(b, 0, 4)]?.[1] || 'OFF'
}
function vedit(g) {
  return g === 'USER SAMPLE' || g === 'OFF' ? [] : VEDIT_PARAMS[g] || VEDIT_PARAMS.OTHERS
}
function fields(addr, db, digital = '') {
  let meta = byAddr.get(addr),
    type = meta.type,
    b = db[addr],
    fs = PARAMS[type] || []
  if (type === 'KitPadVEdit') return vedit(groupOf(db[addr - 64 * 128]))
  if (type === 'KitMfx') return fs.concat(MFX_PARAMS[b?.[0]] || [])
  if (type === 'KitRoom') return fs.concat(ROOM_PARAMS[b?.[1]] || [])
  if (type === 'TrigDigital') return fs.concat(DIGITAL_PARAMS[digital] || [])
  return fs
}
function full(addr, b) {
  return !!b && byAddr.get(addr)?.len === b.length && okBytes(b)
}
function emptyBlock(a) {
  let { type, len } = byAddr.get(a),
    b = Array(len).fill(0)
  for (let f of PARAMS[type] || []) put(b, f.o, pack(f.n, clamp(0, f.min, f.max)))
  return b
}
function makeKit(i) {
  const k = kits[i],
    d = {}
  for (const a of k.all) d[a] = emptyBlock(a)
  const [title, sub] = TITLES[i],
    cb = d[k.c]
  put(cb, 0, encodeName(title, 12).concat(encodeName(sub, 16)))
  put(cb, 46, pack(4, [100, 116, 124, 145, 86][i % 5]))
  const ids = [
    1 + (i % 24),
    100 + (i % 14) * 2,
    101 + (i % 14) * 2,
    210,
    211,
    212,
    213,
    214,
    215,
    319,
    320,
    367,
    368,
    369,
    370,
    346,
    347,
    348,
    216,
    217,
    245,
    399,
    371,
    372,
  ]
  for (let z = 0; z < 24; z++) {
    put(d[k.m], noteAt[z], pack(4, defaultNotes[z]))
    d[k.m][116 + z] = 10
    d[k.m][140 + z] = 16
    const p = phys(z),
      s = d[k.common[z]]
    put(s, 0, pack(2, [0, -3, -12, 6, 16, -18, -21, 23, 19, -8, 0, 8][p]))
    s[14] = 8
    s[17] = 14
    s[21] = 7
    put(s, 9, pack(4, 90))
    put(s, 42, pack(4, 120))
    put(s, 24, pack(4, -601))
    put(s, 33, pack(4, -150))
    put(s, 37, pack(4, -100))
    for (let l = 0; l < 2; l++) {
      let b = d[k.inst[l][z]],
        id = l ? 0 : ids[z]
      put(b, 0, pack(4, id))
      put(b, 4, pack(4, l ? -80 : (-(p + i) % 8) * 10))
      b[18] = 85
      b[10] = 5
      let v = d[k.v[l][z]]
      for (let f of vedit(groupOf(b))) {
        let x =
          f.name === 'Muffling'
            ? 1
            : f.name === 'Tuning'
              ? ((i % 9) - 3) * 3
              : f.name === 'Decay'
                ? 85
                : f.name === 'Shell Depth'
                  ? p === 1
                    ? 10
                    : 25
                  : Math.round((f.min + f.max) / 2)
        put(v, f.o, pack(f.n, clamp(x, f.min, f.max)))
      }
    }
  }
  ;[37, 39, 42, 22, 44].forEach((n, j) => put(d[k.m], [16, 12, 52, 56, 60][j], pack(4, n)))
  for (let j = 0; j < 3; j++) {
    d[k.fx[j]][0] = [0, 6, 14][j]
    put(d[k.fx[j]], 2, pack(4, -80))
  }
  d[k.room][0] = 1
  put(d[k.room], 2, pack(4, -120))
  d[k.oh][0] = 1
  put(d[k.oh], 3, pack(4, -60))
  for (const a of [k.room, ...k.fx])
    for (const f of fields(a, d)) if (f.o >= 6) put(d[a], f.o, pack(f.n, clamp(0, f.min, f.max)))
  return d
}
function setData(name, steps) {
  return [...encodeName(name, 12, 2), ...count(32, (i) => pack(2, steps[i] ?? -1)).flat()]
}
function stepsOf(b) {
  let arr = []
  if (!b) return arr
  for (let j = 0; j < 32; j++) {
    let x = val(b, 24 + j * 2, 2, true)
    if (x < 0 || x >= 100) break
    arr.push(x)
  }
  return arr
}
function midiNote(db, k, z) {
  let b = db[k.m]
  return b ? val(b, noteAt[z], 4) : defaultNotes[z]
}
function midiCh(db, k, z) {
  let ch = db[k.m]?.[140 + z]
  return ch != null && ch < 16 ? ch : link.ch
}
// TD-27 KitMidi. Keep the primary notes first so normal pad highlighting
// retains its priority. Learn must consider every possible source of a hit.
const hitAssignments = [
  ...noteAt.map((o, z) => [o, z]),
  [12, 1], // snare brush uses the head channel
  [16, 2], // cross-stick uses the rim channel
  [52, 9], // closed hi-hat bow
  [56, 10], // closed hi-hat edge
  [60, 9], // pedal shares the bow channel
]
function matchHits(db, k, n, ch, globalCh = link.ch) {
  const b = db?.[k?.m]
  if (
    !Number.isInteger(n) ||
    n < 0 ||
    n > 127 ||
    !Number.isInteger(ch) ||
    ch < 0 ||
    ch > 15 ||
    !Number.isInteger(globalCh) ||
    globalCh < 0 ||
    globalCh > 15 ||
    byAddr.get(k?.m)?.type !== 'KitMidi' ||
    !full(k.m, b) ||
    b.includes(undefined)
  )
    return []
  // An incomplete or corrupt block could conceal an otherwise ambiguous hit.
  for (let z = 0; z < 24; z++) {
    const gate = b[116 + z]
    if (gate < 1 || gate > 80 || b[140 + z] > 16) return []
  }
  const hits = []
  for (const [o, z] of hitAssignments) {
    // Each note is four nibbles, 00 00 08 00 means OFF.
    if (b[o] || b[o + 1] || b[o + 3] > 15) return []
    const note = 16 * b[o + 2] + b[o + 3]
    if (note > 128) return []
    if (note !== n) continue
    const assigned = b[140 + z]
    if ((assigned === 16 ? globalCh : assigned) === ch && !hits.includes(z)) hits.push(z)
  }
  return hits
}
function matchHit(db, k, n, ch) {
  // Retain the old preview map before a kit is loaded. Learn never uses it.
  if (db && k && db[k.m] === undefined && ch === link.ch) return defaultNotes.indexOf(n)
  return matchHits(db, k, n, ch)[0] ?? -1
}
function packet(dev, cmd, addr, data) {
  const body = [...split7(addr), ...data]
  if (!Number.isInteger(addr) || addr < 0 || addr >= 2 ** 28 || !okBytes(body) || dev < 16 || dev > 31)
    throw Error('MIDI range')
  return [240, 65, dev, 0, 0, 0, 99, cmd, ...body, checksum(body), 247]
}
const sendHost = (cmd, data = {}) => window.chrome?.webview?.postMessage({ cmd, ...data })
const link = {
  dev: 16,
  ch: 9,
  opened: false,
  verified: false,
  arm: false,
  busy: false,
  cancel: false,
  pending: null,
  log: [],
  inCount: 0,
  outCount: 0,
  record(s) {
    this.log.unshift(new Date().toLocaleTimeString() + '   ' + s)
    if (this.log.length > 120) this.log.pop()
  },
  send(bytes) {
    this.outCount++
    sendHost('send', { bytes })
  },
  close() {
    this.reset()
    sendHost('close')
  },
  reset() {
    this.arm = this.opened = this.verified = false
    this.cancel = true
    this.pending?.fail(Error(t('Connection closed', 'Verbindung getrennt')))
  },
  async request(addr, n) {
    if (this.pending || !this.opened || this.cancel)
      throw Error(t('Request interrupted', 'Anfrage unterbrochen'))
    return new Promise((ok, fail) => {
      const end = (fn) => (v) => {
        clearTimeout(timer)
        this.pending = null
        if (fn === fail) globalThis.rehearsalLog?.event('midi.readFailed', { address: addr < 0 ? 'identity' : hex(split7(addr)), bytes: n }, 'fail')
        else globalThis.rehearsalLog?.count('replies')
        fn(v)
      }
      let timer = setTimeout(
        () =>
          end(fail)(
            Error(
              addr === -1
                ? t(
                    'No TD-27 identity reply. Check both MIDI ports and Receive Exclusive.',
                    'Keine TD-27-Kennung. Beide MIDI-Ports und Receive Exclusive prüfen.',
                  )
                : t('No reply at ', 'Keine Antwort bei ') + hex(split7(addr)),
            ),
          ),
        1800,
      )
      this.pending = { addr, n, buf: Array(n).fill(null), ok: end(ok), fail: end(fail) }
      this.send(addr === -1 ? [240, 126, 127, 6, 1, 247] : packet(this.dev, 17, addr, split7(n)))
    })
  },
  async identify() {
    this.opened = true
    this.arm = false
    this.cancel = false
    this.verified = false
    this.dev = await this.request(-1, 0)
    let [i] = await this.request(0, 1)
    if (i > 99) throw Error('TD-27 kit ID')
    this.verified = true
    this.record('TD-27  ·  ID ' + (this.dev + 1))
    return i
  },
  async fetch(addrs, progress = () => {}) {
    if (!this.verified) throw Error('Not connected')
    this.cancel = false
    let newData = {}
    for (let [i, a] of addrs.entries()) {
      if (this.cancel) throw Error(t('Stopped', 'Gestoppt'))
      progress(i, addrs.length)
      let b = await this.request(a, byAddr.get(a).len)
      if (!full(a, b)) throw Error('Invalid data')
      newData[a] = b
      if (i + 1 < addrs.length) await delay(7)
    }
    progress(addrs.length, addrs.length)
    return newData
  },
  write(addr, o, bytes) {
    if (
      !this.arm ||
      !this.verified ||
      !this.opened ||
      !addr ||
      !byAddr.has(addr) ||
      !Number.isInteger(o) ||
      o < 0 ||
      !bytes.length ||
      o + bytes.length > byAddr.get(addr).len ||
      !okBytes(bytes)
    )
      throw Error('Write protected')
    this.send(packet(this.dev, 18, addr + o, bytes))
    globalThis.rehearsalLog?.count('dt1Writes')
    this.record('DT1  →  ' + hex(split7(addr + o)) + '  ·  ' + bytes.length + ' B')
  },
  msg(b) {
    if (!this.opened || !b.length) return
    this.inCount++
    let p = this.pending
    if (b[0] !== 240) {
      if (this.verified) this.onVoice?.(b)
      return
    }
    if (b.at(-1) !== 247) return
    if (
      p?.addr === -1 &&
      b.length === 15 &&
      okBytes(b.slice(1, -1)) &&
      b[1] === 126 &&
      b[2] >= 16 &&
      b[2] <= 31 &&
      eq(b.slice(3, 10), [6, 2, 65, 99, 3, 0, 0])
    ) {
      this.revision = b[13]
      p.ok(b[2])
      return
    }
    if (b.length < 15 || !eq(b.slice(1, 8), [65, this.dev, 0, 0, 0, 99, 18])) return
    if (checksum(b.slice(8, -1)) !== 0 || !okBytes(b.slice(1, -1))) {
      this.record('Checksum error')
      globalThis.rehearsalLog?.event('midi.checksum', {}, 'fail')
      return
    }
    let a = join7(b.slice(8, 12)),
      v = b.slice(12, -2)
    if (p && p.addr >= 0 && a >= p.addr && a < p.addr + p.n) {
      let i = a - p.addr
      put(p.buf, i, v.slice(0, p.n - i))
      if (!p.buf.includes(null)) p.ok(p.buf)
    } else if (this.verified) {
      this.record('DT1  ←  ' + hex(split7(a)) + '  ·  ' + v.length + ' B')
      this.onEdit?.(a, v)
    }
  },
}
