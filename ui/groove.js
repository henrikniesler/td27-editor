'use strict'
// A groove keeps the incoming MIDI for a VSTi, and the original TD-27 zone
// for offline playback. Ambiguous assignments must never guess a zone.
const grooveData = (() => {
  const format = 'TD27-Groove/1',
    maxEvents = 100000,
    maxTime = 600000
  const integer = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi
  const strike = ([status, , v]) => (status & 240) === 144 && v > 0
  function valid(bytes) {
    if (!Array.isArray(bytes) || !integer(bytes[0], 128, 223)) return false
    const type = bytes[0] & 240
    if (![128, 144, 160, 176, 208].includes(type)) return false
    if (type === 176 && ![4, 16, 17].includes(bytes[1])) return false
    return bytes.length === (type === 208 ? 2 : 3) && okBytes(bytes.slice(1))
  }
  // [offset in ms, zone (-1 unknown, -2 ambiguous), ...channel message].
  // Imported grooves go through the same message allowlist as live input.
  function read(value) {
    const { name, events, lengthMs } = value
    if (
      value.format !== format ||
      typeof name !== 'string' ||
      name.length > 64 ||
      !integer(lengthMs, 250, maxTime) ||
      !Array.isArray(events) ||
      events.length > maxEvents
    )
      throw Error()
    let last = 0,
      hits = 0,
      burst = 0
    for (const e of events) {
      if (!Array.isArray(e) || !integer(e[0], last, lengthMs) || !integer(e[1], -2, 23) || !valid(e.slice(2)))
        throw Error()
      if (strike(e.slice(2))) hits++
      // Bound the work done in a single playback callback on malformed input.
      burst = last === e[0] ? burst + 1 : 1
      if (burst > 512) throw Error()
      last = e[0]
    }
    if (!hits) throw Error()
    return { format, name, events, lengthMs }
  }
  function recorder() {
    const events = [],
      screenOff = [],
      controls = new Map()
    let start,
      hits = 0,
      burst = 0
    const elapsed = (now) => (start == null ? 0 : Math.max(0, Math.round(now - start)))
    function push(bytes, z, now, screen = false) {
      if (!valid(bytes)) return true
      const hit = strike(bytes)
      if (start == null) {
        if (!hit) {
          if ((bytes[0] & 240) === 176) controls.set(bytes[0] * 128 + bytes[1], bytes)
          return true
        }
        start = now
        for (const b of controls.values()) events.push([0, -1, ...b])
      }
      const offset = elapsed(now)
      if (offset >= maxTime || events.length + screenOff.length + 1 + Number(screen) > maxEvents) return false
      burst = events.at(-1)?.[0] === offset ? burst + 1 : 1
      if (burst > 256) return false
      events.push([offset, z, ...bytes])
      if (hit) {
        hits++
        if (screen) screenOff.push([offset + 130, z, 128 + (bytes[0] & 15), bytes[1], 64])
      }
      return true
    }
    function finish(now, name) {
      if (!hits) return null
      const lengthMs = clamp(Math.max(elapsed(now), events.at(-1)[0] + 1), 250, maxTime)
      for (const e of screenOff) events.push([Math.min(lengthMs, e[0]), ...e.slice(1)])
      return { format, name, lengthMs, events: events.sort((a, b) => a[0] - b[0]) }
    }
    return {
      events,
      elapsed,
      push,
      finish,
      get hits() {
        return hits
      },
    }
  }

  // End only the notes belonging to this take, including when playback
  // is stopped mid-bar. Avoid All Notes Off while someone is playing live.
  function voices(audible) {
    const active = new Map()
    // Keep a FIFO per channel and note, including silent strikes. A late
    // note-off from a muted hit must not stop a subsequent audible one.
    function release(send, mutedOnly = false) {
      for (const [key, q] of active) {
        for (let i = q.first; i < q.groups.length; i++) {
          const group = q.groups[i]
          if (group < 0 || (mutedOnly && audible(group))) continue
          send([128 + (key >> 7), key & 127, 64])
          q.groups[i] = -1
        }
      }
      if (!mutedOnly) active.clear()
    }
    return {
      track(bytes, group = 0) {
        const [status, note] = bytes,
          type = status & 240,
          key = (status & 15) * 128 + note,
          q = active.get(key)
        if (strike(bytes)) {
          const queue = q || { first: 0, groups: [] }
          if (!q) active.set(key, queue)
          const play = !audible || audible(group)
          queue.groups.push(play ? group : -1)
          return play
        }
        if (type === 128 || type === 144) return !!q && q.first < q.groups.length && q.groups[q.first++] >= 0
        // Poly pressure follows its note (including cymbal chokes after
        // release). CC and channel pressure serve the whole channel.
        if (type === 160 && audible) {
          const last = q?.groups.at(-1) ?? 5
          return last >= 0 && audible(last)
        }
        return true
      },
      release,
    }
  }
  function midiFile(clip) {
    // Type 0. 500 ticks per quarter at 120 BPM gives one tick per ms.
    const data = [0, 255, 81, 3, 7, 161, 32],
      playing = voices()
    let last = 0
    function send(time, bytes) {
      let delta = time - last
      const ticks = [delta & 127]
      while ((delta >>= 7) > 0) ticks.unshift(128 + (delta & 127))
      data.push(...ticks, ...bytes)
      last = time
    }
    for (const [ms, , ...bytes] of clip.events) if (playing.track(bytes)) send(ms, bytes)
    playing.release((b) => send(clip.lengthMs, b))
    send(clip.lengthMs, [255, 47, 0])
    const result = new Uint8Array(22 + data.length)
    result.set([77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, 1, 244, 77, 84, 114, 107])
    new DataView(result.buffer).setUint32(18, data.length)
    result.set(data, 22)
    return result
  }

  function thresholds(input) {
    return {
      doubleMs: integer(input?.doubleMs, 1, 100) ? input.doubleMs : 25,
      crossMs: integer(input?.crossMs, 1, 60) ? input.crossMs : 12,
      percent: integer(input?.percent, 1, 100) ? input.percent : 40,
    }
  }
  function analysis(options) {
    const { doubleMs, crossMs, percent } = thresholds(options)
    const rows = new Map(),
      recent = []
    function group() {
      return { count: 0, sum: 0, min: 127, max: 0, last: 0, bins: Array(8).fill(0), doubles: 0, cross: 0 }
    }
    const all = group()
    function add(ms, z, ch, note, v) {
      const key = [z, ch, note].join('-')
      let row = rows.get(key)
      if (!row) {
        row = { ...group(), key, z, ch, note, pairs: new Map() }
        rows.set(key, row)
      }
      const repeat = row.count && ms - row.last <= doubleMs
      while (recent.length && ms - recent.at(-1).ms > crossMs) recent.pop()
      const other = recent.find(
        (h) =>
          z >= 0 &&
          h.z !== z &&
          v * 100 <= h.v * percent &&
          (phys(z) !== phys(h.z) || routingSplit(layout, z)),
      )
      const detail = (time, velocity) => ({ lag: ms - time, from: velocity, to: v })
      if (repeat) row.repeat = detail(row.last, row.velocity)
      row.velocity = v
      if (other) {
        const previous = row.pairs.get(other.z)
        row.pairs.set(other.z, { ...detail(other.ms, other.v), count: (previous?.count || 0) + 1 })
      }
      for (const r of [row, all]) {
        r.count++
        r.last = ms
        r.sum += v
        r.min = Math.min(v, r.min)
        r.max = Math.max(v, r.max)
        r.bins[v >> 4]++
        if (repeat) r.doubles++
        if (other) {
          r.cross++
          r.source = other.z
        }
      }
      if (z >= 0 && v >= 50) recent.unshift({ ms, z, v })
      if (recent.length > 128) recent.pop()
    }
    return { rows, all, add }
  }
  return { maxTime, maxEvents, valid, strike, read, recorder, voices, midiFile, thresholds, analysis }
})()

window.groove = (() => {
  const { maxTime, maxEvents, valid, strike, recorder, voices, analysis, thresholds } = grooveData
  const muted = new Set(),
    solos = new Set(),
    audible = (group) => !muted.has(group) && (!solos.size || solos.has(group))
  let panel,
    compact,
    page = 'record',
    mode = '',
    message = '',
    clip = null,
    name = '',
    take,
    limits = thresholds(pref('grooveThresholds', null)),
    stats = analysis(limits),
    measured = [],
    selected = '',
    fromClip = false,
    started,
    timer,
    redraw,
    speed = 100,
    loop = true,
    target,
    playing,
    index,
    loading = false
  const destination = () =>
    window.usbStudio?.state.running || vi.switching
      ? ''
      : vi.state === 'ready'
        ? 'VSTi'
        : S.live || viActive()
          ? ''
          : 'Offline'
  const output = (bytes) => sendHost('vstGroove', { bytes })
  const clock = (ms) =>
    padNum(Math.floor(ms / 60000), 2) +
    ':' +
    padNum(Math.floor(ms / 1000) % 60, 2) +
    '.' +
    (Math.floor(ms / 100) % 10)
  const hits = (n) => n + ' ' + (n === 1 ? t('hit', 'Schlag') : t('hits', 'Schläge'))
  const status = () =>
    mode === 'record'
      ? take.hits
        ? t('Recording', 'Aufnahme')
        : t('Waiting for first hit', 'Warte auf ersten Schlag')
      : mode === 'listen'
        ? t('Listening', 'MIDI aktiv')
        : mode === 'play'
          ? target + ' · ' + speed + '%'
          : t('Stopped', 'Gestoppt')
  const clipName = () => name.trim() || t('My groove', 'Mein Groove')
  function resetMix() {
    muted.clear()
    solos.clear()
  }
  function newClip(value) {
    clip = value
    resetMix()
    if (fromClip) clearAnalysis()
  }
  const stem = () =>
    clipName()
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
      .replace(/[. ]+$/, '') || 'Groove'
  function stop(reason = '') {
    if (!mode) return
    clearTimeout(timer)
    clearInterval(redraw)
    if (mode === 'listen' && window.rehearsalLog?.active) {
      const { count, doubles, cross } = stats.all
      const rows = [...stats.rows.values()].slice(0, 64).map(({ z, count, min, max, sum, doubles, cross }) =>
        ({ z, count, min, max, mean: Math.round(sum / count), doubles, cross }))
      window.rehearsalLog.event('trigger.analysis', { count, doubles, cross, rows, limits: { ...limits } },
        !count || doubles || cross ? 'warn' : 'info', '3.1')
    }
    if (mode === 'record') {
      const result = take.finish(performance.now(), clipName())
      window.rehearsalLog?.event('groove.record', { hits: take.hits, ms: result?.lengthMs || 0 }, result ? 'info' : 'warn', '6.3')
      if (result) newClip(result)
      else reason ||= t('No hits received.', 'Keine Schläge empfangen.')
    }
    if (mode === 'play' && target === 'VSTi') playing.release(output)
    mode = ''
    message = reason
    render()
    if (!panel.open && reason) toast(reason)
  }
  function capture(bytes, screenZone) {
    if (!valid(bytes)) return
    const now = performance.now(),
      [status, note, v] = bytes,
      ch = status & 15
    const hit = strike(bytes)
    let z = -1
    if (hit) {
      if (screenZone != null) z = screenZone
      else {
        const k = K()
        const matches = matchHits(db, k, note, ch)
        z = matches.length > 1 ? -2 : (matches[0] ?? (db[k.m] === undefined ? matchHit(db, k, note, ch) : -1))
        // A default preview mapping cannot identify the physical pad to adjust.
        if (matches.length === 1 && window.sensitivity?.active) window.sensitivity.hit(z, v)
      }
    }
    if (mode === 'listen') {
      if (hit && screenZone == null) {
        const event = [now - started, z, ch, note, v]
        measured.push(event)
        stats.add(...event)
        if (measured.length >= maxEvents) stop(t('Hit limit reached.', 'Schlaglimit erreicht.'))
      }
    } else if (mode === 'record' && !take.push(bytes, z, now, screenZone != null))
      stop(t('Take limit reached.', 'Aufnahmelimit erreicht.'))
  }
  function hit(z, v) {
    if (mode !== 'record' || !Number.isInteger(z) || z < 0 || z >= 24) return
    const k = K(),
      n = midiNote(db, k, z)
    if (n > 127) return toast(t('Note OFF. Hit skipped.', 'Note OFF. Schlag übersprungen.'))
    capture([144 + midiCh(db, k, z), n, v], z)
  }

  // Keep the playhead anchored to the loop start, not to the previous timer.
  // Never send MIDI to a TD-27. Offline audition is safe only while detached.
  function tick() {
    if (mode !== 'play') return
    if (destination() !== target) return stop(t('Playback destination changed.', 'Wiedergabeziel geändert.'))
    const now = performance.now()
    const playhead = ((now - started) * speed) / 100
    const { events, lengthMs } = clip
    const due = events[index]?.[0] ?? lengthMs
    if (playhead - due > 500)
      return stop(
        t('Playback interrupted. Press Play to restart.', 'Wiedergabe unterbrochen. Mit Play neu starten.'),
      )
    while (index < events.length && events[index][0] <= playhead) {
      const [, z, ...bytes] = events[index++]
      if (target === 'VSTi') {
        if (!playing.track(bytes, lane(z))) continue
        output(bytes)
        if (strike(bytes) && z >= 0) flash(phys(z), bytes[2], z)
      } else if (strike(bytes) && z >= 0 && !S.live && audible(lane(z))) audition(z, bytes[2])
    }
    if (playhead >= lengthMs) {
      if (!loop) return stop()
      playing.release(output)
      started += (lengthMs * 100) / speed
      index = 0
    }
    const next = events[index]?.[0] ?? lengthMs
    timer = setTimeout(tick, clamp(started + (next * 100) / speed - performance.now(), 0, 80))
  }
  function start(next) {
    if (mode || loading || window.usbStudio?.state.running) return
    if (next === 'record') {
      if (
        clip &&
        !confirm(
          t(
            'Replace this take after the first hit? Save it first if you need it later.',
            'Diese Aufnahme ab dem ersten Schlag ersetzen? Bei Bedarf vorher speichern.',
          ),
        )
      )
        return
      take = recorder()
    } else if (next === 'listen') {
      clearAnalysis()
    } else {
      target = destination()
      if (!target || !clip) return render()
      playing = voices(audible)
      index = 0
    }
    message = ''
    mode = next
    if (mode === 'play') window.rehearsalLog?.event('groove.play', { vst: target === 'VSTi' }, 'info', '6.3')
    // Build the view before anchoring the playback clock.
    started = null
    render()
    started = performance.now()
    redraw = setInterval(() => {
      if (mode === 'record' && take.elapsed(performance.now()) >= maxTime)
        return stop(t('10 min limit reached.', '10 Minuten erreicht.'))
      if (window.usbStudio?.state.running) return stop()
      refresh()
    }, 100)
    if (mode === 'play') tick()
  }
  function clearAnalysis() {
    stats = analysis(limits)
    measured = []
    selected = ''
    fromClip = false
  }
  function recheck() {
    stats = analysis(limits)
    if (fromClip) {
      for (const [ms, z, ...bytes] of clip.events) {
        if (strike(bytes)) stats.add(ms, z, bytes[0] & 15, bytes[1], bytes[2])
      }
    } else {
      for (const event of measured) stats.add(...event)
    }
  }
  function setLimits(options) {
    limits = thresholds(options)
    $('#gDoubleMs').value = limits.doubleMs
    $('#gCrossMs').value = limits.crossMs
    $('#gPercent').value = limits.percent
    if (!savePref('grooveThresholds', limits))
      toast(t('Settings only applied for this session.', 'Einstellungen gelten nur für diese Sitzung.'))
    recheck()
    showStats()
  }
  async function load(file) {
    if (!file || mode || loading) return
    loading = true
    try {
      if (file.size > 4000000) throw Error()
      const next = grooveData.read(JSON.parse(await file.text()))
      if (clip && !confirm(t('Replace current take?', 'Aktuelle Aufnahme ersetzen?'))) return
      newClip(next)
      name = next.name
      message = ''
    } catch {
      message = t(
        'Invalid groove. Select a .td27groove file up to 4 MB.',
        'Ungültiger Groove. Eine .td27groove-Datei bis 4 MB wählen.',
      )
    } finally {
      loading = false
      render()
    }
  }
  function exportMidi() {
    const url = URL.createObjectURL(new Blob([grooveData.midiFile(clip)], { type: 'audio/midi' }))
    const a = document.createElement('a')
    a.href = url
    a.download = stem() + '.mid'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 20000)
  }

  const button = (cmd, label, icon = '', cls = '', enabled = true) =>
    `<button type="button" class="${cls}" data-g="${cmd}" ${enabled ? '' : 'disabled'}>${icon ? ico(icon, 16) : ''}${label}</button>`
  const stopButton = () => button('stop', `<i class="gStop"></i>` + t('Stop', 'Stopp'), '', 'primary')
  const labels = () => ['Kick', 'Snare', 'Hi-Hat', 'Toms', t('Cymbals', 'Becken'), t('Other', 'Sonstige')]
  function lane(z) {
    if (z < 0) return 5
    const p = phys(z)
    if (p <= 1) return p
    if (p === 5) return 2
    const row = layout.rows.findIndex((r) => r.z === selectedBase(z))
    if (row !== -1) return row < layout.nt ? 3 : 4
    return p <= 4 ? 3 : p <= 8 ? 4 : 5
  }
  function changeMix(cmd, group) {
    if (!clip || mode === 'record') return
    if (cmd === 'resetMix') resetMix()
    else {
      const state = cmd === 'solo' ? solos : muted
      if (!state.delete(group)) {
        const other = state === solos ? muted : solos
        other.delete(group)
        state.add(group)
      }
    }
    if (mode === 'play' && target === 'VSTi') playing.release(output, true)
    paintMix()
  }
  function paintMix() {
    $('#gResetMix').disabled = !muted.size && !solos.size
    for (let i = 0; i < 6; i++) {
      $('#gMute' + i).setAttribute('aria-pressed', muted.has(i))
      $('#gSolo' + i).setAttribute('aria-pressed', solos.has(i))
      $('#gShade' + i).hidden = audible(i)
      $('#gLabel' + i).style.opacity = audible(i) ? '1' : '.55'
    }
  }
  function trackControls(name, i, enabled) {
    const control = (label, cmd, id) => {
      const title = esc(label + ' · ' + name)
      return `<button type="button" id="g${id}${i}" data-g="${cmd}" data-lane="${i}"
        aria-label="${title}" title="${title}" ${enabled ? '' : 'disabled'}>${id[0]}</button>`
    }
    return `<div class="gLane"><small id="gLabel${i}">${name}</small>
      ${control(t('Mute', 'Stumm'), 'mute', 'Mute')}${control('Solo', 'solo', 'Solo')}</div>`
  }
  function drawTake(events, length) {
    const canvas = $('#gScope')
    const ctx = canvas.getContext('2d')
    const { width, height } = canvas
    const rows = count(24, lane)
    ctx.clearRect(0, 0, width, height)
    // Keep repeated redraws cheap on long recordings.
    for (let i = mode === 'record' ? Math.max(0, events.length - 3000) : 0; i < events.length; i++) {
      const [ms, z, status, , v] = events[i]
      if ((status & 240) !== 144 || !v) continue
      const r = z < 0 ? 5 : rows[z]
      const h = 7 + (v / 127) * 30
      ctx.fillStyle = r === 5 ? '#b4bdcb' : r % 2 ? '#ff965c' : '#70d6c3'
      ctx.fillRect(
        Math.min(width - 4, Math.round((ms * width) / length)),
        ((r + 1) * height) / 6 - h - 4,
        5,
        h,
      )
    }
  }
  const minLength = () => Math.max(250, clip.events.at(-1)[0])
  function recorderPanel() {
    const canPlay = destination()
    const mixing = clip && mode !== 'record',
      used = new Set(),
      groups = count(24, lane)
    let countHits = 0,
      skipped = 0
    if (clip)
      for (const [ms, z, ...bytes] of clip.events) {
        if (strike(bytes)) {
          countHits++
          used.add(z < 0 ? 5 : groups[z])
          if (z < 0) skipped++
        }
      }
    const blocked = window.usbStudio?.state.running
    const help = blocked
      ? t('Wait for USB recording to finish.', 'Warte bis die USB-Aufnahme beendet ist.')
      : mode === 'record'
        ? t(
            'Play the kit, or minimize and click the pads. Stop on the next downbeat to set the loop length.',
            'Spiele am Set oder minimiere das Fenster und klicke auf die Pads. Stoppe auf der nächsten Eins für die Loop-Länge.',
          )
        : !canPlay
          ? t(
              'For playback, switch to an offline kit or start a VSTi. No notes are sent to the module.',
              'Zur Wiedergabe ins Offline-Kit wechseln oder ein VSTi starten. Keine Noten ans Modul.',
            )
          : canPlay === 'VSTi'
            ? t(
                'VSTi plays original MIDI notes, velocity, pressure and CC 4, 16, 17.',
                'VSTi spielt die Originalnoten mit Anschlagstärke, Aftertouch und CC 4, 16, 17.',
              )
            : t(
                'Offline plays the recorded zones on your current kit. Minimize to edit while it loops.',
                'Offline spielt die aufgenommenen Zonen im aktuellen Kit. Zum Bearbeiten während der Schleife minimieren.',
              )
    return `<div class="row gFiles">
      <input id="gName" aria-label="${t('Groove name', 'Groove-Name')}" maxlength="64" placeholder="${t('My groove', 'Mein Groove')}" value="${esc(name)}">
      <input hidden type="file" id="gFile" accept=".td27groove,.json">
      ${button('load', t('Open', 'Öffnen'), 'folder', '', !mode)}
      ${button('save', t('Save groove', 'Groove speichern'), 'save', '', !mode && clip)}
      ${button('midi', t('Export MIDI', 'MIDI exportieren'), 'dl', '', !mode && clip)}</div>
      <section class="gScreen">
        <div class="row gTop"><b id="gStatus">${status()}</b><span id="gHits">${hits(countHits)}</span>
        <span class="space"></span>${mode !== 'record' && skipped ? `<span class="gFlag">${skipped} ${t('without a unique zone', 'ohne eindeutige Zone')}</span>` : ''}
        ${mixing ? `<button type="button" id="gResetMix" data-g="resetMix">${t('Reset mix', 'Mix zurücksetzen')}</button>` : ''}
        <strong id="gTime"></strong></div>
        <div class="gScore ${mixing ? 'gMix' : ''}"><div>${labels()
          .map((x, i) =>
            mixing ? trackControls(x, i, used.has(i) || muted.has(i) || solos.has(i)) : `<small>${x}</small>`,
          )
          .join('')}</div>
        <div class="gPlot"><canvas id="gScope" width="1600" height="264"></canvas>
        ${mixing ? `<div class="gShades">${count(6, (i) => `<i id="gShade${i}" style="grid-row:${i + 1}"></i>`).join('')}</div>` : ''}
        <i id="gPlayhead"></i>
        ${!mode && !clip ? `<span>${t('Record up to 10 min of MIDI or open a groove.', 'Bis zu 10 Min. MIDI aufnehmen oder einen Groove öffnen.')}</span>` : ''}
        </div></div>
      </section>
      <div class="row gControls">
        ${
          mode
            ? stopButton()
            : button('record', `<i class="gDot"></i>` + t('Record', 'Aufnehmen'), '', '', !blocked) +
              button(
                'play',
                t('Play', 'Start') + (canPlay ? ' · ' + canPlay : ''),
                'play',
                'primary',
                canPlay && countHits && (canPlay === 'VSTi' || skipped < countHits),
              )
        }
        <label><input id="gLoop" type="checkbox" ${loop ? 'checked' : ''}>Loop</label>
        ${clip && !mode ? `<label>${t('Length', 'Länge')} <input type="number" id="gLength" min="${minLength()}" max="${maxTime}" value="${clip.lengthMs}">ms</label>` : ''}
        <span class="space"></span>
        <label>${t('Speed', 'Tempo')} <input id="gSpeed" type="range" min="50" max="150" step="5" value="${speed}"><output id="gRate">${speed}%</output></label>
        ${button('resetSpeed', '100%', '', 'plain')}
      </div>
      <p class="note">${help} ${mixing ? t('Mute (M) and Solo (S) affect playback only. Files keep all hits.', 'Stumm (M) und Solo (S) gelten nur für die Wiedergabe. Dateien enthalten alle Schläge.') : ''}</p>`
  }
  const padName = (z) =>
    z === -2
      ? t('Ambiguous', 'Mehrdeutig')
      : z < 0
        ? t('Unknown', 'Unbekannt')
        : zoneLabel(z) + (routingSplit(layout, z) ? ' · 2× Mono' : '')
  function sensitivityButton(z) {
    if (z < 0 || !window.sensitivity) return ''
    const text = t('Adjust sensitivity', 'Empfindlichkeit einstellen')
    return z === undefined
      ? button('sensitivity', t('Sensitivity', 'Empfindlichkeit'))
      : `<button type="button" class="gSens" title="${text}" aria-label="${text} · ${esc(zoneLabel(z))}"
          data-g="sensitivity" data-sens-zone="${z}">${ico('mix', 14)}</button>`
  }
  function analysisPanel() {
    return `<div class="row gControls">
      ${mode ? stopButton() : button('listen', t('Start MIDI test', 'MIDI-Test starten'), 'wave', 'primary', !window.usbStudio?.state.running)}
      ${button('inspect', t('Analyze groove', 'Groove analysieren'), 'mix', '', !mode && clip)}
      ${sensitivityButton()}
      ${button('calibrate', t('Auto setup', 'Automatisch einmessen'), 'sound')}
      <span class="space"></span>
      <small>${fromClip ? 'Groove' : mode ? t('Listening for hits…', 'Warte auf Schläge…') : t('MIDI input', 'MIDI-Eingang')}</small>
      ${button('clear', t('Clear', 'Leeren'), 'trash', 'plain')}
    </div>
    <div class="gReadout">
      <div><small>${t('Velocity distribution', 'Verteilung der Anschlagstärke')}</small>
        <select id="gZone" aria-label="${t('Show velocity for', 'Anschlagstärke für')}"></select>
        <b id="gSummary"></b><small id="gRange"></small>
      </div>
      <div id="gBins"></div>
    </div>
    <div class="row gControls gLimits">
      <label>${t('Double hit', 'Doppelschlag')} ≤ <input type="number" id="gDoubleMs" min="1" max="100" value="${limits.doubleMs}"> ms</label>
      <label>${t('Crosstalk', 'Übersprechen')} ≤ <input type="number" id="gCrossMs" min="1" max="60" value="${limits.crossMs}"> ms</label>
      <label>${t('Velocity', 'Anschlag')} ≤ <input type="number" id="gPercent" min="1" max="100" value="${limits.percent}"> %</label>
      ${button('defaults', t('Defaults', 'Standardwerte'), '', 'plain')}
    </div>
    <div class="gTable"><table><thead><tr>${[
      t('Pad · Input', 'Pad · Eingang'),
      t('Ch / Note', 'K / Note'),
      t('Hits', 'Schläge'),
      t('Min · Avg · Max', 'Min · Ø · Max'),
      t('Doubles?', 'Doppelt?'),
      t('Crosstalk?', 'Übersprechen?'),
    ]
      .map((x) => `<th>${x}</th>`)
      .join('')}</tr></thead>
      <tbody id="gRows"></tbody></table></div>
    <p class="note">${t(
      'Test one pad at a time. Each flag shows the latest velocities and delay. Crosstalk compares a second pad to the preceding hit (velocity ≥50). Flams or chords can also trigger flags. These limits only change the analysis.',
      'Teste die Pads einzeln. Jeder Hinweis zeigt die letzten Anschlagstärken und den Zeitabstand. Beim Übersprechen zählt die Stärke im Verhältnis zum vorausgehenden Schlag (ab 50). Auch Flams oder Akkorde können auffallen. Die Grenzen gelten nur für die Analyse.',
    )}</p>`
  }
  const range = (r) => (r.count ? [r.min, Math.round(r.sum / r.count), r.max].join(' · ') : '—')
  const pairInfo = (p) => `<small>${p.from} → ${p.to} · ${Math.round(p.lag * 10) / 10} ms</small>`
  function pairs(row) {
    if (!row.cross) return '—'
    return [...row.pairs]
      .map(([z, p]) => `<div><b>${p.count}</b> ← ${esc(nameZ(z))}${pairInfo(p)}</div>`)
      .join('')
  }
  function showStats() {
    const list = $('#gZone')
    const rows = [...stats.rows.values()]
    if (list.length !== rows.length + 1) {
      list.innerHTML =
        `<option value="">${t('All pads', 'Alle Pads')}</option>` +
        rows
          .map((r) => `<option value="${r.key}">${esc(padName(r.z))} · ${r.ch + 1}/${r.note}</option>`)
          .join('')
      list.value = selected
    }
    const r = stats.rows.get(selected) || stats.all
    $('#gSummary').textContent = hits(r.count)
    $('#gRange').textContent = t('Velocity', 'Anschlag') + '   ' + range(r)
    const peak = Math.max(1, ...r.bins)
    $('#gBins').innerHTML = r.bins
      .map(
        (n, i) => `<div><b>${n}</b><i style="height:${Math.round((52 * n) / peak)}px"></i>
      <small>${i * 16 || 1}–${i * 16 + 15}</small></div>`,
      )
      .join('')
    $('#gRows').innerHTML = rows.length
      ? rows
          .map(
            (row) => `<tr class="${selected === row.key ? 'chosen' : ''}">
      <td>${sensitivityButton(row.z)}${esc(padName(row.z))}</td><td>${row.ch + 1} / ${row.note}</td>
      <td>${row.count}</td><td>${range(row)}</td>
      <td>${row.doubles ? `<b>${row.doubles}</b>${pairInfo(row.repeat)}` : '—'}</td>
      <td>${pairs(row)}</td>
      </tr>`,
          )
          .join('')
      : `<tr><td colspan="6">${t(
          'Start the test and strike a pad, or analyze a recorded groove.',
          'Test starten und Pad anschlagen oder einen aufgenommenen Groove analysieren.',
        )}</td></tr>`
  }

  let shown = -1
  function refresh() {
    const elapsed =
      started === null
        ? 0
        : mode === 'record'
          ? take.elapsed(performance.now())
          : mode === 'listen'
            ? performance.now() - started
            : mode === 'play'
              ? ((performance.now() - started) * speed) / 100
              : 0
    if (!panel.open) {
      if (mode) {
        $('#gMiniStatus').textContent = status()
        $('#gMiniTime').textContent = clock(elapsed)
      }
      return
    }
    if (page === 'analysis') {
      if (shown !== stats.all.count) showStats()
      shown = stats.all.count
      return
    }
    $('#gTime').textContent = clock(elapsed) + (clip && mode !== 'record' ? ' / ' + clock(clip.lengthMs) : '')
    $('#gStatus').textContent = status()
    if (mode === 'record') {
      $('#gHits').textContent = hits(take.hits)
      if (shown !== take.hits) drawTake(take.events, Math.max(500, elapsed))
      shown = take.hits
    }
    if (mode === 'play') $('#gPlayhead').style.left = clamp((elapsed / clip.lengthMs) * 100, 0, 100) + '%'
  }
  function render() {
    if (!panel.open) {
      panel.replaceChildren()
      compact.innerHTML = mode
        ? `<button type="button" class="plain" data-g="reopen">
        ${ico(mode === 'play' ? 'play' : 'wave')}<strong id="gMiniStatus"></strong>
        <span id="gMiniTime"></span>${ico('up', 15)}</button>${stopButton()}`
        : ''
      refresh()
      return
    }
    compact.innerHTML = ''
    const title =
      page === 'record' ? t('Groove recorder', 'Groove-Recorder') : t('Trigger analysis', 'Trigger-Analyse')
    panel.innerHTML = `<div class="dhead">
      <h2 id="grooveTitle" class="row">${ico('wave', 21)}${title}</h2><span class="space"></span>
      ${
        mode
          ? button('hide', t('Minimize', 'Minimieren'), 'down')
          : page === 'record'
            ? button('analysis', t('Trigger analysis', 'Trigger-Analyse'), 'mix', 'plain')
            : button('recorder', t('Groove recorder', 'Groove-Recorder'), 'play', 'plain')
      }
      ${button('close', mode ? t('Stop & close', 'Stoppen & schließen') : t('Close', 'Schließen'), 'close', 'plain')}
    </div><div class="gBody">${page === 'record' ? recorderPanel() : analysisPanel()}
      ${message ? `<p role="status" class="gFlag">${esc(message)}</p>` : ''}</div>`
    shown = -1
    if (page === 'record' && mode !== 'record' && clip) {
      drawTake(clip.events, clip.lengthMs)
      paintMix()
    }
    refresh()
  }
  function action(e) {
    const btn = e.target.closest('button[data-g]')
    if (!btn || btn.disabled || loading) return
    e.stopPropagation()
    switch (btn.dataset.g) {
      case 'mute':
      case 'solo':
      case 'resetMix':
        changeMix(btn.dataset.g, +btn.dataset.lane)
        break
      case 'close':
        stop()
        panel.close()
        break
      case 'hide':
        panel.close()
        render()
        break
      case 'reopen':
        open(page)
        break
      case 'record':
      case 'play':
      case 'listen':
        start(btn.dataset.g)
        break
      case 'stop':
        stop()
        if (!panel.open) open(page)
        break
      case 'analysis':
      case 'recorder':
        open(btn.dataset.g === 'analysis' ? 'analysis' : 'record')
        break
      case 'inspect':
        measured = []
        selected = ''
        fromClip = true
        recheck()
        render()
        break
      case 'sensitivity':
        window.sensitivity?.open(btn.dataset.sensZone === undefined ? S.z : +btn.dataset.sensZone)
        break
      case 'calibrate':
        window.padCalibration?.open()
        break
      case 'defaults':
        setLimits()
        break
      case 'clear':
        clearAnalysis()
        render()
        break
      case 'load':
        $('#gFile').click()
        break
      case 'save':
        download(stem() + '.td27groove', { ...clip, name: clipName() })
        break
      case 'midi':
        exportMidi()
        break
      case 'resetSpeed':
        $('#gSpeed').value = 100
        rate(100)
        break
    }
  }
  function rate(next) {
    if (mode === 'play') {
      const now = performance.now()
      started = now - ((now - started) * speed) / next
    }
    speed = next
    $('#gRate').textContent = speed + '%'
    if (mode === 'play') {
      clearTimeout(timer)
      tick()
    }
  }
  function open(which = 'record') {
    if (!panel) {
      panel = $('#groove')
      compact = $('#grooveTransport')
      panel.setAttribute('aria-labelledby', 'grooveTitle')
      panel.addEventListener('click', action)
      compact.addEventListener('click', action)
      panel.addEventListener('keydown', (e) => e.stopPropagation())
      panel.addEventListener('cancel', () => stop())
      panel.addEventListener('input', ({ target: el }) => {
        if (el.id === 'gName') name = el.value
        if (el.id === 'gSpeed') rate(Number(el.value))
        if (el.id === 'gLoop') loop = el.checked
      })
      panel.addEventListener('change', ({ target: el }) => {
        if (el.id === 'gFile') load(el.files[0])
        if (['gDoubleMs', 'gCrossMs', 'gPercent'].includes(el.id)) {
          const field = { gDoubleMs: 'doubleMs', gCrossMs: 'crossMs', gPercent: 'percent' }[el.id]
          const value = el.value === '' ? limits[field] : clamp(Math.round(+el.value), +el.min, +el.max)
          setLimits({ ...limits, [field]: value })
        }
        if (el.id === 'gZone') {
          selected = el.value
          showStats()
        }
        if (el.id === 'gLength' && clip && !mode) {
          clip.lengthMs = clamp(Math.round(Number(el.value) || clip.lengthMs), minLength(), maxTime)
          el.value = clip.lengthMs
          drawTake(clip.events, clip.lengthMs)
          refresh()
        }
      })
    }
    if (!mode) page = which
    if (!panel.open) panel.showModal()
    render()
  }
  return {
    open,
    stop,
    hit,
    midi(bytes) {
      if (mode === 'record' || mode === 'listen' || (window.sensitivity?.active && bytes && strike(bytes)))
        capture(Array.from(bytes))
    },
    get active() {
      return !!mode
    },
  }
})()
