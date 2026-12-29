'use strict'
const $ = (q) => document.querySelector(q),
  $$ = (q) => [...document.querySelectorAll(q)]
const esc = (s) =>
  String(s ?? '').replace(
    /[<>"'&]/g,
    (x) => ({ '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '&': '&amp;' })[x],
  )
const pref = (key, d) => {
  try {
    return JSON.parse(localStorage.getItem('studio.' + key)) ?? d
  } catch {
    return d
  }
}
const savePref = (key, v) => {
  try {
    localStorage.setItem('studio.' + key, JSON.stringify(v))
    return true
  } catch {
    return false
  }
}
const S = {
  lang: pref('lang', 'en'),
  tab: 'kit',
  kit: clamp(+pref('slot', 0) || 0, 0, 99),
  pad: 1,
  z: 1,
  l: 0,
  sel: 'sound',
  fx: 0,
  sys: 0,
  bank: 0,
  dig: 0,
  model: '',
  set: 0,
  step: 0,
  mix: 0,
  mixZone: 0,
  auto: true,
  velocity: 100,
  vel: 0,
  favs: pref('stars', []),
  favOnly: false,
  q: '',
  live: false,
  source: pref('source', 'demo'),
  ins: [],
  outs: [],
  busy: '',
  mute: new Set(),
  solo: new Set(),
}
window.t = (en, de) => (S.lang === 'de' ? de : en)
let toastTime
window.toast = (msg) => {
  let e = $('#toast')
  e.textContent = msg
  e.classList.add('show')
  clearTimeout(toastTime)
  toastTime = setTimeout(() => e.classList.remove('show'), 4000)
}
let offline = pref('offline', {}),
  learnSession = null,
  db = offline,
  hw = {},
  undo = [],
  redo = [],
  compare = null,
  tickTimer,
  liveKit = -1,
  frame,
  queuedKit,
  guard = 0
const K = () => kits[S.kit],
  Ka = (l = S.l, z = S.z) => K().inst[l][z],
  Va = () => K().v[S.l][S.z],
  Ca = () => K().common[S.z],
  Pa = () => K().pad[S.pad]
const titleOf = (i) => textAt(db[kits[i].c]) || (S.live ? '—' : TITLES[i][0])
function instName(b) {
  if (!b) return '—'
  let x = val(b, 0, 4)
  return b[8] === 1
    ? 'U' + padNum(x + 1) + ' · ' + (window.td27SampleNames?.()[x + 1] || 'User Sample')
    : INST[x]?.[0] || '#' + x
}
function currentKeys() {
  if (S.tab === 'set') return [sets[S.set]]
  if (S.tab === 'sys' && S.sys !== 3)
    return S.sys === 0
      ? [trigger[S.bank][1 + S.pad]]
      : S.sys === 1
        ? [trigger[S.bank][0]]
        : S.sys === 2
          ? [trigger[S.bank][13 + S.dig]]
          : setup
  if (S.tab === 'samples') return []
  return K().all
}
function prep() {
  if (S.live) return
  if (K().all.some((a) => !db[a])) {
    let defaults = makeKit(S.kit)
    for (let a of K().all) db[a] ??= defaults[a]
  }
  for (let a of currentKeys())
    if (!db[a])
      db[a] =
        a === sets[S.set] ? setData('Set ' + padNum(S.set + 1, 2), S.set ? [] : [0, 2, 7, 9]) : emptyBlock(a)
}
function autosave() {
  if (S.live) return
  const saved = savePref('offline', db)
  if (!saved) toast(t('Storage full. Export a project file.', 'Speicher voll. Projekt als Datei sichern.'))
  savePref('slot', S.kit)
  savePref('source', S.source)
  return saved
}
const resetHistory = () => {
  undo = []
  redo = []
  compare = null
  S.mute.clear()
  S.solo.clear()
}
function changeContext(k, tab) {
  if (k !== S.kit) window.rehearsalPads?.cancel()
  if (k !== S.kit) window.padCalibration?.close()
  if (k !== S.kit) window.sensitivity?.close()
  if (k !== S.kit || S.live) window.kitHistory?.close?.()
  if (k !== S.kit) {
    resetHistory()
    S.kit = k
    compare = null
    S.mute.clear()
    S.solo.clear()
    if (!S.live) savePref('slot', k)
  }
  S.tab = tab
  prep()
  render()
}
function choosePad(p, z = starts[p]) {
  S.pad = p
  S.z = z
  S.l = 0
  S.sel = 'sound'
}
function download(name, obj) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(obj)], { type: 'application/json' })),
    a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 20000)
}
function fileName(i) {
  return (
    padNum(i + 1) +
    '-' +
    titleOf(i)
      .replace(/[^a-zA-Z0-9 _.-]/g, '_')
      .trim()
  )
}
function archive(data, slot, source = S.live ? 'module' : S.source) {
  return { format: 'TD27-Studio/1', slot, source, blocks: data }
}
function subset(data, addrs) {
  return Object.fromEntries(addrs.filter((a) => data[a]).map((a) => [a, data[a].slice()]))
}
function exportedKit() {
  if (!K().all.every((a) => db[a])) return toast(t('Read the kit first.', 'Zuerst Kit einlesen.'))
  download(fileName(S.kit) + '.td27kit', archive(subset(db, K().all), S.kit))
}
function checkProject(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.keys(data).length)
    throw Error('Invalid project')
  for (const [k, b] of Object.entries(data))
    if (String(+k) !== k || !full(+k, b)) throw Error('Invalid block ' + k)
  return data
}
function relocate(data, from, to) {
  let out = {}
  kits[from].all.forEach((a, i) => {
    if (!full(a, data[a])) throw Error('Incomplete kit')
    out[kits[to].all[i]] = data[a].slice()
  })
  return out
}
async function importFile(file) {
  if (!file || link.busy) return
  if (S.live)
    return toast(
      t('Disconnect to import into your workspace.', 'Für den Import zuerst die Verbindung trennen.'),
    )
  if (file.size > 5000000) throw Error('Max 5 MB')
  let data,
    slot,
    kit,
    fade = false,
    source = 'file'
  if (/\.v(kit|drum)$/i.test(file.name)) {
    if (file.size > 1048576) throw Error('Max 1 MiB')
    let read = readVdrum(await file.arrayBuffer())
    data = Object.fromEntries(read.blocks.map(({ address, data }) => [join7(address), data]))
    slot = 0
    kit = read.kind === 'kit'
    fade = read.fadeFallback
  } else {
    let d = JSON.parse(await file.text())
    if (d.format !== 'TD27-Studio/1') throw Error('TD27-Studio/1 expected')
    data = d.blocks
    slot = d.slot
    kit = /\.td27kit$/i.test(file.name)
    if (d.source === 'demo') source = 'demo'
  }
  checkProject(data)
  if (!Number.isInteger(slot) || !kits[slot]) throw Error('Bad slot')
  const warn = fade
    ? t('Missing Fade End values will be set to 159. ', 'Fehlende Fade-End-Werte werden auf 159 gesetzt. ')
    : ''
  if (kit) {
    let map = relocate(data, slot, S.kit)
    if (!confirm(warn + t('Replace this local kit? ', 'Dieses lokale Kit ersetzen? ') + fileName(S.kit)))
      return
    const target = S.kit
    if (!(await kitHistory.checkpoint(target, 'load')) || S.live || S.kit !== target || link.busy) return
    compare = null
    if (!commit(Object.entries(map).map(([a, b]) => [Number(a), 0, b]))) return
    S.source = source
  } else {
    if (
      !confirm(
        warn +
          t(
            'Replace the offline workspace? Save a copy first if needed.',
            'Offline-Projekt ersetzen? Bei Bedarf zunächst eine Kopie sichern.',
          ),
      )
    )
      return
    if (!(await kitHistory.beforeProject()) || S.live || link.busy) return
    if (!savePref('offline', data)) return toast(t('Storage full', 'Speicher voll'))
    offline = db = data
    S.source = source
    resetHistory()
    changeContext(slot, 'kit')
  }
  if (autosave()) toast(t('Imported offline', 'Offline importiert'))
}
function protectedEdit() {
  if (link.busy) return true
  if (S.live && !link.arm) {
    toast(t('Read only. Enable live editing in MIDI.', 'Nur Lesen. Live-Bearbeitung in MIDI freigeben.'))
    return true
  }
  return false
}
function applyChanges(changes, track = true, songEdit, back = false) {
  // Song-only edits have no module address, even for a live, read-only list.
  if ((changes.length || !songEdit) && protectedEdit()) return false
  for (let [a, o, data] of changes)
    if (
      !db[a] ||
      !Number.isInteger(o) ||
      o < 0 ||
      o + data.length > db[a].length ||
      !okBytes(data) ||
      a === 0
    )
      throw Error('Invalid edit')
  let history = [],
    captured = false
  if (songEdit && !window.songs.apply(songEdit, back)) return false
  try {
    for (const [a, o, data] of changes) {
      let b = db[a],
        old = b.slice(o, o + data.length)
      if (eq(old, data)) continue
      if (S.live) link.write(a, o, data)
      else if (!captured && K().all.includes(a)) {
        window.kitHistory?.beforeEdit()
        captured = true
      }
      put(b, o, data)
      history.push({ a, o, old, next: data.slice() })
    }
    if (!S.live && changes.length && !autosave()) {
      for (const { a, o, old } of history.reverse()) put(db[a], o, old)
      if (songEdit) window.songs.rollback(songEdit, back)
      return false
    }
  } catch (e) {
    if (songEdit) window.songs.rollback(songEdit, back)
    throw e
  }
  if ((history.length || songEdit) && track) {
    undo.push({ history, kit: S.kit, tab: S.tab, songEdit })
    if (undo.length > 80) undo.shift()
    redo = []
  }
  return true
}
function commit(changes, songEdit) {
  if (
    !songEdit &&
    changes.length === 1 &&
    changes[0][0] === sets[S.set] &&
    changes[0][1] === 0 &&
    changes[0][2].length === 24
  )
    songEdit = window.songs?.rename(textAt(changes[0][2], 12, 2))
  const applied = applyChanges(changes, true, songEdit)
  render()
  return applied
}
function historyStep(back) {
  let src = back ? undo : redo,
    dst = back ? redo : undo,
    item = src.at(-1)
  if (!item || (item.history.length && protectedEdit())) return
  if (
    item.history.some((h) => !db[h.a] || !eq(db[h.a].slice(h.o, h.o + h.next.length), back ? h.next : h.old))
  )
    return toast(
      t('Value changed externally. Reload before undo.', 'Wert extern geändert. Bitte neu einlesen.'),
    )
  if (
    applyChanges(
      item.history.map((h) => [h.a, h.o, back ? h.old : h.next]),
      false,
      item.songEdit,
      back,
    )
  ) {
    src.pop()
    dst.push(item)
    render()
  }
}
function changeField(a, o, raw) {
  let f = fields(a, db, S.model).find((f) => f.o === o)
  if (!f || !Number.isInteger(raw) || raw < f.min || raw > f.max) throw Error('Invalid value')
  const type = byAddr.get(a).type
  if (type === 'KitPadCommon') {
    if (o === 9) raw = Math.min(raw, val(db[a], 42, 4))
    if (o === 42) raw = Math.max(raw, val(db[a], 9, 4))
  }
  if (type === 'KitPadInst' && (o === 0 || o === 8)) return
  if (!S.live && ((type === 'KitMfx' && o === 0) || (type === 'KitRoom' && o === 1))) {
    let b = db[a].slice()
    b[o] = raw
    b.fill(0, 6)
    for (let p of fields(a, { [a]: b })) if (p.o >= 6) put(b, p.o, pack(p.n, clamp(0, p.min, p.max)))
    return commit([[a, 0, b]])
  }
  let changed = applyChanges([[a, o, pack(f.n, raw)]])
  if (
    changed &&
    S.live &&
    ((type === 'KitMfx' && o === 0) ||
      (type === 'KitRoom' && o === 1) ||
      (type === 'KitPad' && o === 2) ||
      (type === 'TrigAnalog' && o === 0))
  )
    return refresh([a], false)
  render()
}
function setInst(id, bank) {
  let a = Ka(),
    b = db[a]
  if (!Number.isInteger(id) || id < 0 || id > (bank ? 499 : 728)) throw Error('Instrument')
  let bytes = [...pack(4, id), ...b.slice(4, 8), bank]
  let changes = [[a, 0, bytes]]
  if (!S.live) {
    let v = emptyBlock(Va())
    for (let f of vedit(bank ? 'USER SAMPLE' : INST[id][1]))
      put(v, f.o, pack(f.n, Math.round((f.min + f.max) / 2)))
    changes.push([Va(), 0, v])
  }
  if (applyChanges(changes) && S.live) refresh([a, Va()], false)
  else render()
}
function compareAB() {
  if (S.live) return
  if (!compare) {
    compare = { blocks: subset(db, K().all), side: 'B' }
    toast(
      t('A saved. Edit B, then switch to compare.', 'A gesichert. B bearbeiten und zum Vergleich wechseln.'),
    )
  } else {
    let b = subset(db, K().all)
    window.kitHistory?.beforeEdit()
    Object.assign(db, compare.blocks)
    compare = { blocks: b, side: compare.side === 'A' ? 'B' : 'A' }
    undo = []
    redo = []
    autosave()
  }
  render()
}
function err(e) {
  let s = e?.message || String(e)
  window.rehearsalLog?.error(s)
  link.record(s)
  toast(s)
  console.warn(s)
}
function progress(i, n) {
  const p = $('#progress')
  if (p) p.textContent = S.busy + '   ' + i + ' / ' + n
  const r = $('#progressbar')
  if (r) r.style.width = (100 * i) / n + '%'
}
async function busy(label, action) {
  if (link.busy) return
  link.busy = true
  link.cancel = false
  S.busy = label
  renderStatus()
  try {
    await action()
  } catch (e) {
    link.arm = false
    err(e)
  } finally {
    link.busy = false
    S.busy = ''
    render()
    if (queuedKit !== undefined && S.live) {
      let i = queuedKit
      queuedKit = undefined
      if (i !== S.kit) loadKit(i, false)
    }
  }
}
async function refresh(addrs, reset = true) {
  if (!S.live || link.busy) return
  await busy(t('Reading', 'Lesen'), async () => {
    if (!reset) await delay(60)
    let result = await link.fetch(addrs, progress)
    Object.assign(db, result)
    if (reset) resetHistory()
  })
}
async function loadKit(i, program = false, step = -1) {
  if (!kits[i] || link.busy) return
  const player = window.setPlayer
  const position = player?.position(i, step) ?? -1
  const setPlayback =
    position >= 0 && (player.enabled || window.stage?.active) && window.kitInstruments?.enabled
  const switching = i !== S.kit || (setPlayback && !player.started)
  if (switching) window.kitInstruments?.cancel()
  let tab =
    window.stage?.active || (S.tab === 'set' && position >= 0)
      ? 'set'
      : ['samples', 'set'].includes(S.tab)
        ? 'kit'
        : S.tab
  function selected() {
    player?.select(position, i)
    changeContext(i, tab)
  }
  // Two songs can share a kit. Advancing just the cue should not retrigger
  // the active module kit or start another full SysEx read during a song.
  if (S.live && step >= 0 && position >= 0 && player.started && !switching && liveKit === i) {
    selected()
    return
  }
  if (!S.live) {
    selected()
    if (switching) window.kitInstruments?.follow()
    return
  }
  const session = guard
  let loaded = false,
    followed = false
  await busy(t('Reading kit', 'Lese Kit'), async () => {
    if (program && link.arm) {
      link.send([192 + link.ch, i])
      await delay(90)
      let b = await link.request(0, 1)
      liveKit = b[0]
      if (liveKit !== i)
        throw Error(
          t('Kit unchanged. Check Program Change RX.', 'Kit unverändert. Program Change RX prüfen.'),
        )
    }
    // A confirmed Program Change or an explicit PC-only set step can play
    // while the much larger TD-27 parameter dump is still arriving.
    if (
      setPlayback &&
      switching &&
      tab === 'set' &&
      (liveKit === i || (program && !link.arm && step >= 0)) &&
      player.expected(i) &&
      (queuedKit === undefined || queuedKit === i) &&
      session === guard &&
      !link.cancel
    ) {
      selected()
      window.kitInstruments.follow(true)
      followed = true
    }
    let d = await link.fetch(kits[i].all, progress)
    Object.assign(db, d)
    resetHistory()
    if (!followed) selected()
    loaded = true
  })
  // A later Program Change may already be reading the next kit. Follow
  // only completed selections, never batch recorder or transfer reads.
  if (!followed && switching && loaded && session === guard && S.live && S.kit === i && !link.busy)
    window.kitInstruments?.follow()
}
function closeLink() {
  window.checklistGuide?.reset()
  window.rehearsalPads?.cancel()
  if (S.live) window.rehearsalLog?.event('midi.disconnect')
  window.padCalibration?.close()
  window.sensitivity?.close()
  window.kitHistory?.close?.()
  window.groove?.stop()
  window.stage?.close()
  window.kitInstruments?.cancel()
  if (learnSession) endPadLearn()
  guard++
  link.close()
  queuedKit = undefined
  S.live = false
  liveKit = -1
  db = offline
  S.kit = pref('slot', 0)
  hw = {}
  resetHistory()
  changeContext(S.kit, 'kit')
}
async function connected() {
  window.checklistGuide?.reset()
  window.rehearsalPads?.cancel()
  window.padCalibration?.close()
  window.sensitivity?.close()
  window.groove?.stop()
  window.stage?.close()
  window.kitInstruments?.cancel()
  await busy(t('Checking TD-27', 'Prüfe TD-27'), async () => {
    try {
      let i = await link.identify()
      let data = await link.fetch(kits[i].all, progress)
      if (!link.verified) return
      liveKit = i
      S.live = true
      db = hw = data
      window.rehearsalLog?.event('midi.connected', { kit: i + 1, revision: link.revision, channel: link.ch + 1, deviceId: link.dev + 1 }, 'pass', '1.7')
      resetHistory()
      changeContext(i, 'kit')
      toast(t('Connected in read-only mode.', 'Verbunden im Lesemodus.'))
    } catch (e) {
      closeLink()
      throw e
    }
  })
}
function toggleArm() {
  if (!link.verified) return
  if (link.arm) link.arm = false
  else if (liveKit !== S.kit)
    return toast(t('Select the active kit first.', 'Zuerst das aktive Kit auswählen.'))
  else if (
    confirm(
      t(
        'Live edits write directly to TD-27 memory. Make an SD backup with samples first. Use a spare kit. Enable editing until disconnect?',
        'Live-Änderungen schreiben direkt in den TD-27-Speicher. Zuerst SD-Backup mit Samples anlegen und ein entbehrliches Kit verwenden. Bis zum Trennen freigeben?',
      ),
    )
  ) {
    if (
      link.revision !== 2 &&
      !confirm(
        t(
          'Unrecognized firmware revision. Only continue with TD-27 firmware 2.x.',
          'Unbekannte Firmware-Kennung. Nur mit TD-27 Firmware 2.x fortfahren.',
        ),
      )
    )
      return
    link.arm = true
  }
  window.rehearsalLog?.event('midi.writeAccess', { enabled: link.arm }, 'info', link.arm ? '4.2' : '4.3')
  render()
}
function packetIncoming(m) {
  window.rehearsalLog?.native(m)
  if (m.type === 'planPdf') return window.wiringPlan?.saved(m.status)
  if (m.type === 'learnVoice') return padVoice.reply(m)
  if (m.type?.startsWith('vst')) return instrumentEvent(m)
  if (m.type === 'ports') {
    S.ins = m.inputs
    S.outs = m.outputs
    if ($('#mIn')) renderPorts()
  } else if (m.type === 'open') connected()
  else if (m.type === 'error') {
    closeLink()
    err(m.error)
  } else if (m.type === 'midi') link.msg(m.bytes)
}
window.chrome?.webview?.addEventListener('message', (e) => packetIncoming(e.data))
link.onEdit = (a, v) => {
  if (a === 0) {
    if (v[0] < 100 && liveKit !== v[0]) followKit(v[0])
    return
  }
  let b = lookup(a)
  if (!b || !db[b.addr] || a + v.length > b.addr + b.len) return
  let o = a - b.addr
  if (eq(db[b.addr].slice(o, o + v.length), v)) return
  put(db[b.addr], o, v)
  window.rehearsalLog?.count('receivedEdits')
  window.moduleDisplay?.refresh()
  if (learnSession && b.addr === K().m) resetLearnHit()
  if (S.tab !== 'samples') queueRender()
}
function followKit(i) {
  if (i !== liveKit) {
    window.checklistGuide?.reset()
    window.rehearsalPads?.cancel()
    window.rehearsalLog?.event('midi.followKit', { from: liveKit + 1, to: i + 1 }, 'info', '1.9')
  }
  if (i !== liveKit) window.padCalibration?.close()
  if (i !== liveKit) window.sensitivity?.close()
  if (learnSession && i !== liveKit) endPadLearn()
  liveKit = i
  if (link.busy) {
    queuedKit = i
    // A newer hardware step supersedes even an early standby switch that
    // is still waiting for the foreground slot or the plug-in.
    if (i !== S.kit && window.setPlayer?.started) window.kitInstruments?.cancel()
  } else if (i !== S.kit) loadKit(i, false)
  else renderStatus()
}
link.onVoice = (b) => {
  if (window.stage?.midi(b)) return
  window.groove?.midi(b)
  if ((b[0] & 240) === 192 && (b[0] & 15) === link.ch && b[1] < 100) {
    followKit(b[1])
    return
  }
  if ((b[0] & 240) !== 144 || b.length !== 3 || !b[2] || !okBytes(b.slice(1))) return
  window.padCalibration?.midi(b[1], b[0] & 15, b[2])
  if (S.live && link.opened && link.verified) {
    window.checklistGuide?.midi(b[1], b[0] & 15, b[2])
    window.rehearsalPads?.midi(b[1], b[0] & 15, b[2])
    window.rehearsalLog?.count('noteOn')
    window.moduleDisplay?.midi(b[1], b[0] & 15, b[2])
    window.rearPanel?.midi(b[1], b[0] & 15)
    window.wiringPlan?.midi(b[1], b[0] & 15)
  }
  if (learnSession) {
    captureLearnHit(b[1], b[0] & 15, b[2])
    return
  }
  let z = matchHit(db, K(), b[1], b[0] & 15)
  link.record(
    'CH ' + ((b[0] & 15) + 1) + '   Note ' + b[1] + '   v' + b[2] + '   ' + (z >= 0 ? zoneText(z) : '—'),
  )
  if (z < 0) return
  if (
    S.auto &&
    S.z !== z &&
    ['kit', 'mix', 'fx', 'sys'].includes(S.tab) &&
    !document.querySelector('dialog[open]') &&
    !$('#usbPanel')?.open &&
    !$('#layoutLibrary')?.open &&
    !document.activeElement?.matches('input,select')
  ) {
    choosePad(phys(z), z)
    queueRender()
  }
  flash(phys(z), b[2], z)
}
function queueRender() {
  if (!frame)
    frame = requestAnimationFrame(() => {
      frame = null
      if (document.activeElement?.matches('input,select') || document.querySelector('.rack .moving')) {
        setTimeout(queueRender, 120)
        return
      }
      render()
    })
}
function flash(p, v, z = S.z) {
  S.vel = v
  for (let e of $$('[data-hit="' + p + '"]')) {
    if (e.hasAttribute('data-zone') && +e.dataset.zone !== selectedBase(z)) continue
    e.classList.remove('pulse')
    void e.offsetWidth
    e.classList.add('pulse')
  }
  let node = $('#vel')
  if (node) node.textContent = nameZ(z) + '  ' + v
  let meter = $('#level')
  if (meter) {
    meter.style.transition = 'none'
    meter.style.width = v / 1.27 + '%'
    clearTimeout(tickTimer)
    tickTimer = setTimeout(() => {
      if (meter) {
        meter.style.transition = 'width .5s'
        meter.style.width = '0%'
      }
    }, 140)
  }
}
function layerGain(c, velocity, l) {
  if (c[7] !== 1) return l ? 0 : 1
  const a = val(c, 9, 4),
    end = val(c, 42, 4),
    hit = velocity >= a,
    frac = end <= a ? +hit : clamp((velocity - a) / (end - a), 0, 1)
  return (
    [
      [1, 1],
      [1, +hit],
      [1, frac],
      [1 - frac, frac],
      [+!hit, +hit],
    ][c[8]]?.[l] ?? 1
  )
}
function audition(z = S.z, velocity = S.velocity) {
  window.groove?.hit(z, velocity)
  const k = K(),
    p = phys(z)
  flash(p, velocity, z)
  if (vi.state === 'ready') {
    const note = midiNote(db, k, z)
    if (note > 127) return toast('Note OFF')
    return sendHost('vstHit', { note, channel: midiCh(db, k, z), velocity })
  }
  if (vi.state === 'loading' || vi.state === 'stopping') return
  if (S.live) {
    if ((!link.arm && !window.usbStudio?.state.online) || liveKit !== S.kit || link.busy || !link.verified)
      return toast(
        t(
          'Enable live mode and select the active module kit.',
          'Live-Modus freigeben und aktives Modul-Kit wählen.',
        ),
      )
    let n = midiNote(db, k, z),
      ch = midiCh(db, k, z)
    if (n > 127) return toast('Note OFF')
    let g = guard
    link.send([144 + ch, n, velocity])
    setTimeout(() => {
      if (g === guard && link.opened) link.send([128 + ch, n, 64])
    }, 130)
    return
  }
  if (S.mute.has(selectedBase(z)) || (S.solo.size && !S.solo.has(selectedBase(z)))) return
  const recorded = window.usbStudio?.previewKit()
  if (recorded?.masks[z]) {
    if (!captureZoneAudible(db, k, z, velocity)) return
    // Both layers, pan and effects are already in the module's stereo mix.
    return window
      .playKitTake({ kit: recorded, zone: z, velocity })
      .catch(() =>
        toast(t('Recording unavailable. Refresh USB Audio.', 'Aufnahme fehlt. USB Audio aktualisieren.')),
      )
  }
  let c = db[k.common[z]]
  for (let l = 0; l <= Number(c[7] === 1); l++) {
    const b = db[k.inst[l][z]],
      id = val(b, 0, 4),
      group = groupOf(b),
      v = db[k.v[l][z]],
      f = vedit(group)
    let get = (key, def = 0) => {
      let item = f.find((x) => x.name === key)
      return item ? readField(v, item) : def
    }
    let level = (val(b, 4, 4, true) + val(db[k.c], 28, 4, true)) / 10,
      pan = val(c, 0, 2, true),
      tune = get('Tuning', get('Pitch')) / 10 + val(b, 19, 4, true) / 100
    let gain = layerGain(c, velocity, l)
    if (gain <= 0) continue
    level += 20 * Math.log10(gain)
    if (b[8] === 1) {
      // Imported WAVs keep their own dynamics. Scale quieter pad strikes too.
      window.playTd27Sample(id + 1, level + 20 * Math.log10(clamp(velocity, 1, 127) / 127), pan, tune)
      continue
    }
    window.demoHit({
      pad: p,
      zone: z - starts[p],
      velocity,
      id,
      group,
      name: INST[id]?.[0] || '',
      pan,
      level,
      tune,
      decay: get('Decay', b[18]) / 90,
      muffle: get('Muffling') / 9,
      room: db[k.room][0] ? clamp(1 + val(c, 33, 4, true) / 260, 0, 1) : 0,
      attack: b[9] ? val(b, 11, 2, true) / 100 : 0,
    })
  }
}
