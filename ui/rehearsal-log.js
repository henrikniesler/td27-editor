'use strict'
// A local, opt-in session. Only explicit numeric/enum observations are accepted
// from the native bridge. Never retain MIDI packets, host messages or file names.
window.rehearsalLog = (() => {
  const key = 'rehearsal.v1',
    cap = 250,
    now = () => new Date().toISOString()
  const blank = () => ({
    version: 1,
    started: now(),
    page: 1,
    tasks: {},
    probes: {},
    pads: {},
    events: [],
    stats: {},
    discarded: 0,
  })
  let data,
    active = false,
    saved = true,
    timer,
    runtime = {},
    signature = '',
    scanSignature = ''
  const object = (x) => x && typeof x === 'object' && !Array.isArray(x)
  function restore() {
    const d = pref(key, null)
    if (
      !d ||
      d.version !== 1 ||
      ![d.tasks, d.probes, d.pads, d.stats].every(object) ||
      !Object.values(d.tasks).every((x) => typeof x.note === 'string') ||
      (d.wav && (!object(d.wav) || !object(d.wav.facts))) ||
      !Array.isArray(d.events) ||
      !d.events.every((x) => object(x) && typeof x.key === 'string') ||
      !Number.isInteger(d.page) ||
      d.page < 1 ||
      d.page > 7 ||
      ![...Object.values(d.tasks), ...Object.values(d.probes), ...Object.values(d.pads)].every(
        (x) => object(x) && ['pass', 'warn', 'fail', 'skip', 'open'].includes(x.status),
      )
    )
      return blank()
    return d
  }
  function flush() {
    clearTimeout(timer)
    timer = null
    if (data) saved = savePref(key, data)
  }
  function schedule() {
    if (!timer) timer = setTimeout(flush, 1500)
  }
  const safe =
    (fn) =>
    (...args) => {
      try {
        return fn(...args)
      } catch {
        /* Diagnostics must not disrupt audio or MIDI. */
      }
    }
  function environment() {
    const online = !!(S.live && link.opened && link.verified)
    return {
      kit: S.kit + 1,
      online,
      hardwareKit: online ? liveKit + 1 : null,
      armed: !!link.arm,
      ...(online ? { channel: link.ch + 1, deviceId: link.dev + 1, revision: link.revision } : {}),
      monitor: !!window.usbStudio?.state.online,
      vst: typeof vi !== 'undefined' && vi.state === 'ready',
    }
  }
  function routing() {
    if (!validLayout(layout)) return []
    return learnOrder(layout).map((z) => {
      const k = kits[S.kit],
        input = pads[phys(z)],
        cable = cableMode(layout, starts[phys(z)]) || 'unknown'
      const mapped = k && db[k.m] && full(k.m, db[k.m])
      return {
        z,
        input,
        zone: zoneName(z),
        cable,
        ...(mapped ? { note: midiNote(db, k, z), channel: midiCh(db, k, z) + 1 } : {}),
      }
    })
  }
  // Compare the raw map in memory only. The report can omit user labels.
  function context() {
    const e = environment()
    return JSON.stringify([
      guard,
      e.kit,
      e.hardwareKit,
      e.channel,
      e.deviceId,
      routing(),
      layout.rows?.map((r) => r.name),
      db[kits[S.kit]?.m],
    ])
  }
  function scanContext() {
    return JSON.stringify([context(), environment(), data.stats.dt1Writes, data.stats.receivedEdits])
  }
  const event = safe((key, facts = {}, status = 'info', step = '') => {
    if (!active) return
    const e = { at: now(), key, status, step, kit: S.kit + 1, live: !!S.live, facts }
    if (key === 'midi.connected' || (key === 'check.connection' && status === 'pass')) data.connected = e.at
    if (data.events.length >= cap) {
      data.events.shift()
      data.discarded++
    }
    data.events.push(e)
    schedule()
  })
  const count = safe((k) => {
    if (!active) return
    data.stats[k] = (data.stats[k] || 0) + 1
    schedule()
  })
  function begin(reset = false) {
    if (active && !reset) return
    if (reset || !data) data = reset ? blank() : restore()
    active = true
    if (reset) {
      signature = ''
      scanSignature = ''
    }
    event('run.start', { ...environment(), ...runtime, lang: S.lang, version: '0.35.0' })
    flush()
  }
  function end() {
    if (!active) return
    event('run.stop', environment())
    active = false
    flush()
  }
  function item(id, status, note, pad) {
    const old = data.tasks[id]
    const editingNote = note !== undefined && old?.status === status
    const zone = editingNote ? old.pad : pad
    const fromPad = Number.isInteger(zone) && zone >= 0 && zone < 24
    data.tasks[id] = {
      status,
      note: String(note ?? old?.note ?? '').slice(0, 800),
      at: editingNote ? old.at : now(),
      ...(fromPad ? { pad: zone } : {}),
    }
    if (!editingNote && (status !== old?.status || fromPad))
      event('manual', fromPad ? { id, pad: zone } : { id }, status, id)
    flush()
  }
  function probe(k, status, en, de, facts) {
    const x = { status, en, de, facts, at: now() }
    data.probes[k] = x
    event('check.' + k, facts, status)
  }
  function pad(x) {
    data.pads[x.z] = { ...x, at: now(), label: layout.rows.find((r) => r.z === x.z)?.name }
    event('pad.' + x.z, x.facts, x.status, 'pad-' + x.z)
    flush()
  }
  function wav(x) {
    data.wav = { ...x, at: now() }
    event('wav.check', x.facts, x.status, '3.8')
    flush()
  }
  function startScan() {
    data.probes = {}
    scanSignature = scanContext()
    event('check.start', environment())
  }
  function startPads(resume = false) {
    if (!resume || !padsCurrent()) data.pads = {}
    signature = context()
    event('pads.start', { ...environment(), routing: routing() })
    flush()
  }
  const padsCurrent = () => !!signature && signature === context()
  const scanCurrent = () => !!scanSignature && scanSignature === scanContext()

  function category(msg) {
    const s = String(msg)
    if (/timeout|no reply|no td-27|keine antwort|keine td-27|zeitüberschreitung/i.test(s)) return 'noReply'
    if (/access|permission|denied|zugriff|berechtigung/i.test(s)) return 'permission'
    if (/checksum|prüfsumme/i.test(s)) return 'checksum'
    if (/disk|space|speicherplatz/i.test(s)) return 'storage'
    if (/missing|not found|fehlt|nicht gefunden/i.test(s)) return 'missing'
    if (/cancel|interrupt|abgebrochen|unterbrochen/i.test(s)) return 'interrupted'
    if (/asio/i.test(s)) return 'ASIO'
    if (/midi/i.test(s)) return 'MIDI'
    return 'other'
  }
  const error = safe((s) => {
    if (active) event('editor.error', { category: category(s) }, 'fail')
  })
  const native = safe((m) => {
    if (m.type === 'runtimeInfo') {
      for (const k of ['os', 'runtime', 'webview', 'build'])
        if (typeof m[k] === 'string' && /^[a-z0-9. +_-]{1,96}$/i.test(m[k])) runtime[k] = m[k]
      return
    }
    if (!active) return
    const s = data.stats
    switch (m.type) {
      case 'usbMeter':
        if (!Number.isFinite(m.peak)) return
        s.usbPeak = Math.max(s.usbPeak || 0, m.peak)
        count('meterReadings')
        if (m.peak >= 0.999) count('nearFullScale')
        break
      case 'vstMetrics': {
        const host = m.host === 'native' ? 'native' : 'naudio'
        const stats = {}
        for (const k of ['rate', 'frames', 'pluginSamples', 'outputSamples', 'hits', 'meanMs', 'maxMs'])
          if (Number.isFinite(m[k])) stats[k] = m[k]
        if ((stats.hits || 0) > 0 || !s[host]) s[host] = stats
        if (m.ringing && !s.ringing) event('vst.tail', {}, 'info', '6.7')
        s.ringing = !!m.ringing
        schedule()
        break
      }
      case 'vst':
      case 'vstPreset': {
        const state = ['ready', 'loading', 'stopped', 'stopping', 'error', 'idle'].includes(m.state)
          ? m.state
          : 'unknown'
        event(
          m.type,
          {
            state,
            preloaded: !!m.preloaded,
            ringing: !!m.ringing,
            ...(m.error ? { category: category(m.error) } : {}),
          },
          state === 'error' ? 'fail' : 'info',
          m.type === 'vst' ? '6.1' : '6.5',
        )
        break
      }
      case 'learnVoice':
        if (m.status === 'missing' || m.status === 'error') event('speech.' + m.status, {}, 'warn', '2.2')
        break
      case 'usbReply':
      case 'studioReply':
        if (!m.error) break
        event(m.type, { category: category(m.error) }, 'fail')
        break
      case 'usbFault':
      case 'vstRecallError':
      case 'vstWarning':
      case 'vstForgetError':
        event(m.type, { category: category(m.error) }, m.type === 'vstWarning' ? 'warn' : 'fail')
    }
  })
  function result(id, current) {
    const human = data.tasks[id]?.status
    if (human && human !== 'open') return human
    if (id === '1.7' && data.connected) return 'pass'
    // Completion belongs to this run, even after unplugging the TD-27.
    // Never carry it over to a different pad on the same input.
    if (id.startsWith('pad-')) {
      const z = Number(id.slice(4)),
        x = data.pads[z]
      if (
        x &&
        (current ||
          (x.label === layout.rows.find((r) => r.z === z)?.name &&
            x.facts?.split === routingSplit(layout, z)))
      )
        return x.status
    }
    return 'open'
  }
  function totals(items, current) {
    const n = { pass: 0, warn: 0, fail: 0, skip: 0, open: 0 }
    for (const item of items) n[result(item.id, current)]++
    return n
  }
  function report(pages, notes) {
    const current = padsCurrent(),
      list = pages.flatMap((p) => p.steps)
    const lines = [
      'TD-27 Editor 0.35.0 / Rehearsal diagnostics v1',
      'UTC ' + data.started + ' — ' + now(),
      'Runtime ' + JSON.stringify(runtime),
      'Context ' + JSON.stringify(environment()),
      'Checklist ' + JSON.stringify(totals(list, current)),
      'Stats ' + JSON.stringify(data.stats),
      'Routing ' + JSON.stringify(routing()),
      'Kit, channel and device IDs are 1-based. Zone IDs are 0-based. Times are UTC.',
      'Checks are snapshots. A successful read or MIDI hit cannot confirm wiring or sound.',
      '',
      '== ' + t('Automatic checks', 'Automatische Prüfungen') + (scanCurrent() ? '' : ' (history)') + ' ==',
    ]
    const detail = (id, x) =>
      lines.push([x.at, id, x.status.toUpperCase(), t(x.en, x.de), JSON.stringify(x.facts)].join('  '))
    for (const [k, x] of Object.entries(data.probes)) detail(k, x)
    if (data.wav) detail('snare.wav', data.wav)
    lines.push('', '== ' + t('Measured pads', 'Gemessene Pads') + (current ? '' : ' (history)') + ' ==')
    for (const [z, x] of Object.entries(data.pads))
      detail('pad-' + z + (notes && x.label ? ' ' + x.label : ''), x)
    lines.push('', '== ' + t('Checklist', 'Checkliste') + ' ==')
    for (const p of pages) {
      lines.push('', p.title)
      for (const step of p.steps) {
        const x = data.tasks[step.id],
          status = result(step.id, current)
        const origin =
          x && x.status !== 'open'
            ? 'manual ' + (Number.isInteger(x.pad) ? 'via pad-' + x.pad + ' ' : '') + x.at
            : status === 'open'
              ? ''
              : step.id === '1.7'
                ? 'verified ' + data.connected
                : current
                  ? 'measured'
                  : 'measured (history)'
        const title = step.id.startsWith('pad-')
          ? (notes ? step.title + ' · ' : '') + zoneText(Number(step.id.slice(4)))
          : step.title
        lines.push('[' + status.toUpperCase() + '] ' + step.id + '  ' + title + '  ' + origin)
        if (notes && x?.note) lines.push('    > ' + x.note.replace(/\r?\n/g, '\n    > '))
      }
    }
    lines.push('', '== Events / JSONL · ' + data.discarded + ' earlier events discarded ==')
    for (const e of data.events) lines.push(JSON.stringify(e))
    return lines.join('\n')
  }
  window.addEventListener('pagehide', flush)
  return {
    begin,
    end,
    item,
    probe,
    pad,
    wav,
    startScan,
    startPads,
    scanCurrent,
    padsCurrent,
    event,
    count,
    native,
    error,
    report,
    flush,
    result,
    totals,
    get data() {
      return data
    },
    get saved() {
      return saved
    },
    get active() {
      return active
    },
  }
})()
