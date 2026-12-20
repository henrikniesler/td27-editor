// Local, non-destructive WAV library. Slot notes do not send MIDI commands.
;(() => {
  'use strict'
  const RATE = 44100,
    MAX_FRAMES = 180 * RATE,
    MAX_MONO = 24 * 60 * RATE
  const rows = new Map(),
    ram = new Map()
  let db,
    decoder,
    storageWarning = false,
    activeId,
    cleanup,
    busy = ''
  const t = (en, de) => (window.t ? window.t(en, de) : en)
  const s = (n) => (n / RATE).toFixed(3).replace('.', t('.', ',')) + ' s'
  const ch = (row) => (row.mono ? 1 : row.channels)
  const frames = (row) => Math.max(RATE, row.end - row.start)
  const slot = (n) => 'U' + String(n).padStart(3, '0')
  const notify = (msg) => window.toast?.(msg)
  const signal = () => window.dispatchEvent(new Event('td27samplenames'))
  window.td27SampleNames = () =>
    Object.fromEntries([...rows.values()].filter((r) => r.slot).map((r) => [r.slot, r.name]))
  const ready = (async () => {
    try {
      db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('td27-sample-library', 1)
        request.onupgradeneeded = () => {
          request.result.createObjectStore('samples', { keyPath: 'id' })
          request.result.createObjectStore('wav')
        }
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const saved = await query('samples', (store) => store.getAll())
      for (const row of saved.sort((a, b) => (a.added || 0) - (b.added || 0))) rows.set(row.id, row)
      signal()
    } catch {
      db?.close()
      db = null
      storageWarning = true
    }
  })()

  window.td27SampleSlots = async () => {
    await ready
    const files = new Set(db ? await query('wav', store => store.getAllKeys()) : ram.keys())
    return new Set([...rows.values()].filter(r => files.has(r.id) && r.slot).map(r => r.slot))
  }
  function query(table, action) {
    return new Promise((resolve, reject) => {
      const req = action(db.transaction(table).objectStore(table))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  }
  // Only metadata is changed during editing. Store a separate copy of the original audio.
  function persist(row, file, remove = false) {
    if (!db) {
      if (remove) ram.delete(row.id)
      else if (file) ram.set(row.id, file)
      return Promise.resolve()
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['samples', 'wav'], 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
      try {
        if (remove) {
          tx.objectStore('samples').delete(row.id)
          tx.objectStore('wav').delete(row.id)
        } else {
          tx.objectStore('samples').put(row)
          if (file) tx.objectStore('wav').put(file, row.id)
        }
      } catch (e) {
        tx.abort()
        reject(e)
      }
    })
  }
  function stem(name) {
    let safe = name
      .replace(/\.wav$/i, '')
      .replace(/ß/g, 'ss')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .slice(0, 12)
    if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(safe)) safe = '_' + safe
    return safe || 'Sample'
  }
  function freeName(name, used) {
    const base = stem(name)
    let candidate = base
    for (let i = 2; used.has(candidate.toLowerCase() + '.wav'); i++) {
      const suffix = '_' + i
      candidate = base.slice(0, 12 - suffix.length) + suffix
    }
    used.add(candidate.toLowerCase() + '.wav')
    return candidate + '.wav'
  }

  async function decode(file, importing = false) {
    if (!file || !/\.wav$/i.test(file.name))
      throw Error(t('Choose a WAV file.', 'Bitte eine WAV-Datei wählen.'))
    const bytes = await file.arrayBuffer()
    const v = new DataView(bytes)
    if (v.byteLength < 44 || v.getUint32(0) !== 0x52494646 || v.getUint32(8) !== 0x57415645)
      throw Error(t('Invalid RIFF/WAV file.', 'Keine gültige RIFF/WAV-Datei.'))
    let hz, bits
    for (let i = 12; i + 8 <= bytes.byteLength;) {
      const n = v.getUint32(i + 4, true)
      if (v.getUint32(i) === 0x666d7420 && n >= 16 && i + 24 <= bytes.byteLength) {
        hz = v.getUint32(i + 12, true)
        bits = v.getUint16(i + 22, true)
        break
      }
      i += 8 + n + (n % 2)
    }
    if (!hz) throw Error(t('Unreadable WAV format.', 'WAV-Format nicht lesbar.'))
    // Keep an independent byte copy. The external source may move or change after import.
    const copy = importing ? new File([bytes], file.name, { type: 'audio/wav' }) : undefined
    decoder ||= new OfflineAudioContext(2, 1, RATE)
    const audio = await decoder.decodeAudioData(bytes).catch(() => {
      throw Error(t('Cannot decode WAV file.', 'WAV lässt sich nicht dekodieren.'))
    })
    if (audio.numberOfChannels > 2)
      throw Error(t('Choose a mono or stereo file.', 'Bitte eine Mono- oder Stereo-Datei wählen.'))
    return { audio, hz, bits, copy }
  }
  const load = async (id) =>
    (await decode(db ? await query('wav', (store) => store.get(id)) : ram.get(id))).audio
  function processAudio(audio, r) {
    const n = r.end - r.start
    if (n <= 0 || n > MAX_FRAMES || r.end > audio.length || r.start < 0)
      throw Error(
        t(
          'Trim the selection to 180 seconds or less.',
          'Bitte den Ausschnitt auf höchstens 180 Sekunden kürzen.',
        ),
      )
    const data = Array.from({ length: ch(r) }, (_, i) => audio.getChannelData(i).slice(r.start, r.end))
    if (r.mono && audio.numberOfChannels === 2) {
      const right = audio.getChannelData(1)
      for (let i = 0; i < n; i++) data[0][i] = (data[0][i] + right[r.start + i]) / 2
    }
    if (r.normal) {
      let peak = 0
      for (const samples of data) for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(samples[i]))
      if (peak) {
        const gain = Math.pow(10, -1 / 20) / peak
        for (const samples of data) for (let i = 0; i < n; i++) samples[i] *= gain
      }
    }
    return data
  }
  function auditionBuffer(context, audio, row) {
    const data = processAudio(audio, row)
    const b = context.createBuffer(data.length, data[0].length, RATE)
    data.forEach((v, i) => b.copyToChannel(v, i))
    return b
  }

  // The pad editor can audition a locally annotated slot without a MIDI device.
  // Share the decoded audio across hits. Keep at most 64 MiB of idle PCM buffers.
  const cached = new Map(),
    voices = new Set()
  let padContext,
    stopIndex = 0
  function padAudio(row) {
    const key = [row.id, row.start, row.end, row.normal, row.mono].join(':')
    let entry = cached.get(key)
    if (entry) cached.delete(key)
    else {
      const size = 4 * ch(row) * (row.end - row.start)
      const promise = load(row.id)
        .then((audio) => auditionBuffer(padContext, audio, row))
        .catch((err) => {
          cached.delete(key)
          throw err
        })
      entry = { size, promise }
    }
    cached.set(key, entry)
    let used = [...cached.values()].reduce((sum, e) => sum + e.size, 0)
    while (used > 64 * 1024 * 1024) {
      const oldest = cached.keys().next().value
      used -= cached.get(oldest).size
      cached.delete(oldest)
    }
    return entry.promise
  }
  window.stopTd27Samples = () => {
    stopIndex++
    for (const voice of voices) voice.stop()
    voices.clear()
  }
  window.playTd27Sample = async (slotNumber, levelDb = 0, pan = 0, tuneSemitones = 0) => {
    const index = stopIndex
    await ready
    const number = Number(slotNumber)
    const row = [...rows.values()].find((r) => r.slot === number)
    if (!row) {
      notify(
        t('No local sample for ', 'Kein lokales Sample für ') +
          slot(number) +
          t('. Add its slot number in Samples.', '. Trage die Slot-Nummer unter Samples ein.'),
      )
      return false
    }
    try {
      if (row.end - row.start > MAX_FRAMES)
        throw Error(
          t('Trim this sample to 180 seconds or less.', 'Dieses Sample auf höchstens 180 Sekunden kürzen.'),
        )
      padContext ||= new AudioContext({ latencyHint: 'interactive' })
      const [audio] = await Promise.all([padAudio({ ...row }), padContext.resume()])
      if (index !== stopIndex || !rows.has(row.id)) return false
      const voice = padContext.createBufferSource(),
        gain = padContext.createGain(),
        panner = padContext.createStereoPanner()
      voice.buffer = audio
      voice.playbackRate.value = Math.pow(2, (Number(tuneSemitones) || 0) / 12)
      gain.gain.value = Math.pow(10, Math.max(-60, Math.min(6, Number(levelDb) || 0)) / 20)
      panner.pan.value = Math.max(-1, Math.min(1, (Number(pan) || 0) / 30))
      voice.connect(gain).connect(panner).connect(padContext.destination)
      voice.onended = () => {
        voices.delete(voice)
        voice.disconnect()
        gain.disconnect()
        panner.disconnect()
      }
      voice.start()
      voices.add(voice)
      return true
    } catch (e) {
      notify(e.message)
      return false
    }
  }
  function wav(audio, r) {
    const data = processAudio(audio, r),
      channels = data.length
    // The TD-27 can reject files shorter than a second. Pad only the end with zeroes.
    const bytes = new Uint8Array(44 + frames(r) * channels * 2)
    const v = new DataView(bytes.buffer)
    v.setUint32(0, 0x52494646)
    v.setUint32(4, bytes.length - 8, true)
    v.setUint32(8, 0x57415645)
    v.setUint32(12, 0x666d7420)
    v.setUint32(16, 16, true)
    v.setUint16(20, 1, true)
    v.setUint16(22, channels, true)
    v.setUint32(24, RATE, true)
    v.setUint32(28, RATE * channels * 2, true)
    v.setUint16(32, channels * 2, true)
    v.setUint16(34, 16, true)
    v.setUint32(36, 0x64617461)
    v.setUint32(40, bytes.length - 44, true)
    let p = 44
    for (let i = 0; i < data[0].length; i++) {
      for (let c = 0; c < channels; c++) {
        const value = Math.max(-32768, Math.min(32767, Math.round(data[c][i] * 32768)))
        v.setInt16(p, value, true)
        p += 2
      }
    }
    return bytes
  }

  // A single uncompressed ZIP download works in hosts without File System Access.
  function zipArchive() {
    const pieces = [],
      directory = []
    let offset = 0,
      indexBytes = 0,
      count = 0
    const table = Uint32Array.from({ length: 256 }, (_, c) => {
      for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0)
      return c
    })
    const now = new Date()
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()
    return {
      add(path, bytes) {
        let crc = ~0
        for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ table[(crc ^ bytes[i]) & 255]
        const name = new TextEncoder().encode(path)
        const h = new DataView(new ArrayBuffer(30))
        h.setUint32(0, 0x04034b50, true)
        h.setUint16(4, 20, true)
        h.setUint16(10, time, true)
        h.setUint16(12, date, true)
        h.setUint32(14, ~crc, true)
        h.setUint32(18, bytes.length, true)
        h.setUint32(22, bytes.length, true)
        h.setUint16(26, name.length, true)
        pieces.push(h, name, new Blob([bytes]))
        const entry = new DataView(new ArrayBuffer(46))
        entry.setUint32(0, 0x02014b50, true)
        entry.setUint16(4, 20, true)
        new Uint8Array(entry.buffer).set(new Uint8Array(h.buffer, 4, 26), 6)
        entry.setUint32(42, offset, true)
        directory.push(entry, name)
        indexBytes += 46 + name.length
        offset += 30 + name.length + bytes.length
        count++
      },
      finish() {
        const end = new DataView(new ArrayBuffer(22))
        end.setUint32(0, 0x06054b50, true)
        end.setUint16(8, count, true)
        end.setUint16(10, count, true)
        end.setUint32(12, indexBytes, true)
        end.setUint32(16, offset, true)
        return new Blob([...pieces, ...directory, end], { type: 'application/zip' })
      },
    }
  }
  function download(name, blob) {
    const link = document.createElement('a')
    link.download = name
    link.href = URL.createObjectURL(blob)
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(link.href), 60000)
  }
  function envelope(audio) {
    const size = Math.min(3000, audio.length),
      hi = new Float32Array(size),
      lo = new Float32Array(size)
    for (let c = 0; c < audio.numberOfChannels; c++) {
      const a = audio.getChannelData(c)
      for (let i = 0; i < size; i++) {
        const end = Math.floor(((i + 1) * a.length) / size)
        for (let j = Math.floor((i * a.length) / size); j < end; j++) {
          hi[i] = Math.max(hi[i], a[j])
          lo[i] = Math.min(lo[i], a[j])
        }
      }
    }
    return { hi, lo }
  }

  const svg = (d, size = 17) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`
  const plus = svg('M5 12h14M12 5v14'),
    down = svg('M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4')
  const help = svg('M12 22a10 10 0 1 1 0-20 10 10 0 0 1 0 20M12 16v-5m0-4h.01')
  const search = svg('M10 17a7 7 0 1 1 0-14 7 7 0 0 1 0 14m5-2 6 6')
  const trash = svg('M4 6h16M9 6V3h6v3m-9 0 1 15h10l1-15M10 10v7m4-7v7')
  const reset = svg('M4 10a8 8 0 1 1 2 8M4 4v6h6')
  const sd = svg('M5 21V8l5-5h9v18zM12 6v4m4-4v4')
  const play = svg('M6 4v16l13-8z'),
    square = svg('M5 5h14v14H5z')
  const checked = new Set()
  let queryText = '',
    order = 'new'
  let refresh = () => {}
  const announce = (text) => {
    busy = text
    refresh()
  }

  function template() {
    const bars = Array.from({ length: 65 }, (_, i) => {
      const x = i / 65
      const strength = x < 0.09 ? 0.06 : Math.exp(-(x - 0.09) * 4) + 0.43 * Math.exp(-((x - 0.51) ** 2) * 390)
      const h = Math.round(2 + 66 * strength * (0.37 + 0.63 * Math.abs(Math.sin(i * 83))))
      return `<rect x="${i * 4}" y="${35 - h / 2}" width="2.2" height="${h}" rx="1.1"/>`
    }).join('')
    return `<div class="sm-toolbar">
      <div class="sm-title"><h2>${t('Sample library', 'Sample-Bibliothek')}</h2>
      <span data-sm="status" role="status"></span></div>
      <input type="file" hidden data-sm="files" accept=".wav,audio/wav" multiple>
      <button data-sm="guide">${help} ${t('SD card guide', 'SD-Anleitung')}</button>
      <button data-sm="batch" disabled></button>
      <button data-sm="add" class="sm-primary">${plus} ${t('Add WAV files', 'WAVs hinzufügen')}</button>
    </div>
    <div data-sm="warning" hidden class="sm-warning" role="alert"></div>
    <div class="sm-body">
      <div class="sm-library">
        <label class="sm-search">${search}<input data-sm="search" type="search" placeholder="${t('Search files or U numbers', 'Dateien oder U-Nummern suchen')}" aria-label="${t('Search samples', 'Samples suchen')}"></label>
        <div class="sm-sort">
          <label><input data-sm="all" type="checkbox" aria-label="${t('Select all visible samples', 'Alle sichtbaren Samples auswählen')}"><span data-sm="count"></span></label>
          <select data-sm="sort" aria-label="${t('Sort by', 'Sortierung')}"><option value="new">${t('Newest first', 'Neueste zuerst')}</option><option value="alpha">A – Z</option><option value="slot">U001 – U500</option></select>
        </div>
        <div class="sm-list" data-sm="list"></div>
        <button data-sm="clear" class="sm-clear" hidden>${t('Clear selection', 'Auswahl aufheben')}</button>
      </div>
      <div class="sm-main">
        <button class="sm-drop" data-sm="empty">
          <svg width="260" height="70" viewBox="0 0 260 70" fill="currentColor" aria-hidden="true">${bars}</svg>
          <strong data-sm="emptytitle">${t('Drop your WAV files here', 'WAV-Dateien hier ablegen')}</strong>
          <span data-sm="emptyhint">${t('Or click to choose files on this computer.', 'Oder hier klicken, um Dateien vom PC auszuwählen.')}</span>
        </button>
        <div class="sm-editor" data-sm="editor" hidden>
          <div class="sm-flex sm-naming">
            <label class="sm-stretch">${t('Sample name', 'Sample-Name')}<input data-sm="name" type="text" maxlength="64" spellcheck="false"></label>
            <label title="${t('Optional local note. Enter the slot after importing on your module.', 'Lokale Notiz. Nach dem Import am Modul die Nummer eintragen.')}">${t('Slot note', 'Slot-Notiz')}<input data-sm="slot" type="number" min="1" max="500" step="1" placeholder="U001 – 500"></label>
            <button data-sm="delete" title="${t('Remove local copy', 'Lokale Kopie entfernen')}" aria-label="${t('Remove local copy', 'Lokale Kopie entfernen')}">${trash}</button>
          </div>
          <div class="sm-source" data-sm="source"></div>
          <div class="sm-wave" data-sm="wave">
            <canvas data-sm="canvas" aria-label="${t('Waveform. Drag either edge to trim.', 'Wellenform. Zum Kürzen die Ränder verschieben.')}"></canvas>
            <div class="sm-cursor" hidden data-sm="cursor"></div>
          </div>
          <div class="sm-flex sm-trim">
            <button data-sm="play"></button>
            <label>Start <input data-sm="start" type="number" step="0.001" min="0" aria-label="${t('Start in seconds', 'Start in Sekunden')}"> s</label>
            <label>${t('End', 'Ende')} <input data-sm="end" type="number" step="0.001" min="0" aria-label="${t('End in seconds', 'Ende in Sekunden')}"> s</label>
            <button data-sm="reset" title="${t('Reset trim', 'Schnitt zurücksetzen')}" aria-label="${t('Reset trim', 'Schnitt zurücksetzen')}">${reset}</button>
            <span data-sm="length"></span>
          </div>
          <div class="sm-flex sm-options">
            <label><input data-sm="normal" type="checkbox">${t('Normalize to −1 dBFS', 'Auf −1 dBFS normalisieren')}</label>
            <label><input data-sm="mono" type="checkbox">${t('Mix to mono', 'In Mono mischen')}</label>
          </div>
          <div class="sm-flex sm-export">
            <div class="sm-stretch"><b data-sm="outname"></b><span data-sm="details"></span></div>
            <button data-sm="save" class="sm-primary">${down} ${t('Export WAV', 'WAV exportieren')}</button>
          </div>
        </div>
        <div class="sm-help">
          ${sd}<span>${t('Save the WAVs to IMPORT on your SD card. On the TD-27, open USER SAMPLE → IMPORT and choose an empty slot.', 'WAVs in den Ordner IMPORT der SD-Karte kopieren. Am TD-27 unter USER SAMPLE → IMPORT einen freien Platz wählen.')}</span>
        </div>
      </div>
    </div>
    <dialog data-sm="dialog" class="sm-dialog"></dialog>`
  }

  window.renderSamples = (root) => {
    cleanup?.()
    const host = document.createElement('div')
    host.className = 'sm-view'
    host.innerHTML = template()
    root.replaceChildren(host)
    const el = (key) => host.querySelector('[data-sm="' + key + '"]')
    const list = el('list'),
      dialog = el('dialog'),
      canvas = el('canvas')
    const warning = (msg) => {
      el('warning').hidden = !msg
      el('warning').textContent = msg
    }
    let current,
      buffer,
      peaks,
      generation = 0,
      visible = [],
      dragging,
      source,
      liveContext,
      raf
    let disposed = false
    const removal = new MutationObserver(() => {
      if (!host.isConnected) dispose()
    })
    removal.observe(document.body, { subtree: true, childList: true })
    const size = new ResizeObserver(() => paint())
    size.observe(el('wave'))
    function dispose() {
      if (disposed) return
      disposed = true
      generation++
      stop()
      liveContext?.close()
      size.disconnect()
      removal.disconnect()
      if (cleanup === dispose) {
        cleanup = null
        refresh = () => {}
      }
    }
    cleanup = dispose

    function modal(title, lines, actions = []) {
      if (disposed) return
      if (dialog.open) dialog.close()
      dialog.replaceChildren()
      const h = document.createElement('h3')
      h.textContent = title
      dialog.append(h)
      for (const str of lines) {
        const p = document.createElement('p')
        p.textContent = str
        dialog.append(p)
      }
      const buttons = document.createElement('div')
      buttons.className = 'sm-flex'
      const options = [[actions.length ? t('Cancel', 'Abbrechen') : t('Close', 'Schließen')], ...actions]
      options.forEach(([label, fn], i) => {
        const b = document.createElement('button')
        b.textContent = label
        if (i === options.length - 1) b.className = 'sm-primary'
        b.onclick = () => {
          dialog.close()
          fn?.()
        }
        buttons.append(b)
      })
      dialog.append(buttons)
      dialog.showModal()
    }
    function guide() {
      modal(t('Import on the TD-27', 'Import am TD-27'), [
        t(
          '1. Use an SD card already set up in the TD-27. Copy the WAV files into its IMPORT folder. For a ZIP, extract the contained IMPORT folder to the card first.',
          '1. Verwende eine am TD-27 eingerichtete SD-Karte. Kopiere die WAVs in den Ordner IMPORT. Bei einer ZIP-Datei zuerst den enthaltenen Ordner IMPORT auf die Karte entpacken.',
        ),
        t(
          '2. Safely eject the card and insert it into the module. Go to USER SAMPLE → IMPORT → ENTER. Choose a file, then press F1 (SELECT).',
          '2. Karte sicher auswerfen und ins Modul stecken. USER SAMPLE → IMPORT → ENTER öffnen. Datei wählen und F1 (SELECT) drücken.',
        ),
        t(
          '3. Choose an empty slot and press F5 (IMPORT) → OK → ENTER. Note its U number here if desired. Check your notes after renumbering samples or restoring a backup.',
          '3. Freien Platz wählen und F5 (IMPORT) → OK → ENTER drücken. Die U-Nummer kannst du hier notieren. Nach einer Neunummerierung oder Wiederherstellung die Notizen prüfen.',
        ),
        t(
          '4. On the module select KIT EDIT → INSTRUMENT → User Sample, then choose the number for your pad.',
          '4. Am Modul unter KIT EDIT → INSTRUMENT → User Sample die Nummer für dein Pad wählen.',
        ),
        t(
          'The module holds up to 500 samples including factory samples, totaling 24 min mono or 12 min stereo. Check the remaining space on the module.',
          'Maximal 500 Samples inklusive Werkssamples, insgesamt 24 Minuten Mono oder 12 Minuten Stereo. Freien Speicher am Modul prüfen.',
        ),
        t(
          'Export uses 44.1 kHz, 16-bit PCM, up to 180 seconds per file. Short hits get silence at the end up to one second for reliable import. Only exported copies are trimmed and converted.',
          'Export mit 44,1 kHz und 16 Bit PCM, maximal 180 Sekunden pro Datei. Kurze Schläge werden für den Import am Ende mit Stille auf eine Sekunde ergänzt. Schnitt und Konvertierung gelten nur für die exportierten Kopien.',
        ),
      ])
    }
    function group() {
      return [...rows.values()].filter((r) => checked.has(r.id))
    }
    function updateActions() {
      const n = checked.size,
        selected = visible.filter((r) => checked.has(r.id)).length
      el('count').textContent = visible.length + (visible.length === 1 ? ' Sample' : ' Samples')
      el('all').checked = visible.length > 0 && selected === visible.length
      el('all').indeterminate = selected > 0 && selected !== visible.length
      el('all').disabled = !!busy || !visible.length
      el('batch').innerHTML =
        down + ' ' + t('Export selection', 'Auswahl exportieren') + (n ? ' (' + n + ')' : '')
      el('batch').disabled = !!busy || !n
      el('clear').hidden = !n
      el('add').disabled = !!busy
      el('status').textContent =
        busy ||
        (storageWarning
          ? t('Session only', 'Nur für diese Sitzung')
          : t('Stored on this PC', 'Lokal auf diesem PC'))
      el('save').disabled = el('play').disabled =
        !!busy || !current || current.end - current.start > MAX_FRAMES
      el('editor').inert = !!busy
    }
    function listRows() {
      const q = queryText.trim().toLowerCase()
      visible = [...rows.values()]
        .reverse()
        .filter((r) =>
          (r.name + ' ' + r.origin + ' ' + (r.slot ? slot(r.slot) : '')).toLowerCase().includes(q),
        )
      if (order === 'alpha')
        visible.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      if (order === 'slot') visible.sort((a, b) => (a.slot || 501) - (b.slot || 501))
      const frag = document.createDocumentFragment()
      for (const r of visible) {
        const item = document.createElement('div')
        item.className = 'sm-row'
        if (activeId === r.id) item.classList.add('sm-current')
        const ck = document.createElement('input')
        ck.type = 'checkbox'
        ck.checked = checked.has(r.id)
        ck.setAttribute('aria-label', t('Select ', 'Auswählen – ') + r.name)
        ck.onchange = () => {
          ck.checked ? checked.add(r.id) : checked.delete(r.id)
          updateActions()
        }
        const button = document.createElement('button')
        const name = document.createElement('b'),
          desc = document.createElement('span')
        name.textContent = r.name
        button.title = r.origin
        desc.textContent = [r.slot ? slot(r.slot) : '', ch(r) === 2 ? 'Stereo' : 'Mono', s(r.end - r.start)]
          .filter(Boolean)
          .join('  ·  ')
        button.append(name, desc)
        button.onclick = () => select(r.id)
        item.append(ck, button)
        frag.append(item)
      }
      if (!visible.length) {
        const empty = document.createElement('p')
        empty.className = 'sm-none'
        empty.textContent = rows.size
          ? t('No matches', 'Keine Treffer')
          : t('No WAV files yet', 'Noch keine WAV-Dateien')
        frag.append(empty)
      }
      list.replaceChildren(frag)
      updateActions()
    }
    function saveEdit(refreshList = true, names = false) {
      if (!current) return
      persist(current).catch(() => {
        storageWarning = true
        updateActions()
        warning(
          t(
            'Could not save your edit. Export a copy before closing.',
            'Änderung nicht gespeichert. Vor dem Schließen eine Kopie exportieren.',
          ),
        )
      })
      if (names) signal()
      if (refreshList) listRows()
      fields()
    }
    function fields() {
      const r = current
      if (!r) return
      el('start').value = (r.start / RATE).toFixed(3)
      el('end').value = (r.end / RATE).toFixed(3)
      el('length').textContent = s(r.end - r.start)
      const long = r.end - r.start > MAX_FRAMES
      el('outname').textContent = stem(r.name) + '.wav'
      const details = el('details')
      details.classList.toggle('sm-alert', long)
      details.textContent = long
        ? t('Trim to 180 s or less', 'Auf höchstens 180 s kürzen')
        : t('44.1 kHz · 16-bit PCM', '44,1 kHz · 16 Bit PCM') +
          ' · ' +
          (ch(r) === 2 ? 'Stereo' : 'Mono') +
          (r.end - r.start < RATE ? t(' · padded to 1 s', ' · auf 1 s aufgefüllt') : '')
      paint()
      updateActions()
    }
    async function select(id, decoded) {
      const gen = ++generation
      activeId = id
      stop()
      current = buffer = peaks = null
      listRows()
      el('editor').hidden = true
      el('empty').hidden = false
      el('empty').disabled = !!id
      el('emptytitle').textContent = id
        ? t('Reading waveform…', 'Wellenform wird geladen…')
        : t('Drop your WAV files here', 'WAV-Dateien hier ablegen')
      el('emptyhint').textContent = id
        ? ''
        : t('Or click to choose files on this computer.', 'Oder hier klicken, um Dateien vom PC auszuwählen.')
      if (!id) return
      try {
        const audio = decoded || (await load(id))
        if (gen !== generation || disposed) return
        buffer = audio
        current = rows.get(id)
        peaks = envelope(audio)
        const r = current
        el('name').value = r.name
        el('slot').value = r.slot || ''
        el('normal').checked = r.normal
        el('mono').checked = r.mono
        el('mono').disabled = r.channels === 1
        el('source').textContent =
          r.origin +
          '   ·   ' +
          (r.hz / 1000).toString().replace('.', t('.', ',')) +
          ' kHz   ·   ' +
          r.bits +
          ' Bit   ·   ' +
          s(r.length)
        el('source').title = r.origin
        el('empty').hidden = true
        el('editor').hidden = false
        fields()
      } catch (e) {
        if (gen !== generation || disposed) return
        el('emptytitle').textContent = t('Unable to read this file', 'Datei nicht lesbar')
        el('emptyhint').textContent = t(
          'Click to import a new copy.',
          'Klicken, um die Datei erneut zu laden.',
        )
        el('empty').disabled = false
        warning(e.message)
      }
    }

    function paint() {
      if (!current || !peaks || !canvas.clientWidth) return
      const dpr = window.devicePixelRatio || 1,
        w = canvas.clientWidth,
        h = canvas.clientHeight
      canvas.width = w * dpr
      canvas.height = h * dpr
      const ctx = canvas.getContext('2d')
      ctx.scale(dpr, dpr)
      const left = (current.start / current.length) * w,
        right = (current.end / current.length) * w
      const ink = getComputedStyle(host).getPropertyValue('--accent').trim() || '#ff7547'
      ctx.fillStyle = '#ff75470f'
      ctx.fillRect(left, 0, right - left, h)
      ctx.fillStyle = '#ffffff10'
      for (let i = 1; i < 10; i++) ctx.fillRect((w * i) / 10, 0, 1, h)
      ctx.fillStyle = '#43515c'
      ctx.fillRect(0, h / 2, w, 1)
      const { hi, lo } = peaks
      for (let x = 0; x < w; x++) {
        const a = Math.floor((x * hi.length) / w),
          b = Math.ceil(((x + 1) * hi.length) / w)
        let top = 0,
          bottom = 0
        for (let i = a; i < b; i++) {
          top = Math.max(top, hi[i])
          bottom = Math.min(bottom, lo[i])
        }
        ctx.fillStyle = x >= left && x < right ? ink : '#4a5361'
        ctx.fillRect(x, h * (0.5 - top * 0.42), 1, Math.max(1, h * (top - bottom) * 0.42))
      }
      ctx.fillStyle = ink
      ctx.fillRect(left, 0, 2, h)
      ctx.fillRect(right - 2, 0, 2, h)
      ctx.fillRect(left, 0, 10, 14)
      ctx.fillRect(right - 10, h - 14, 10, 14)
      ctx.fillStyle = '#c1cbd2'
      ctx.font = '11px Segoe UI'
      ctx.fillText('0 s', 15, 14)
      ctx.textAlign = 'right'
      ctx.fillText(s(current.length), w - 14, 14)
    }
    function stop() {
      cancelAnimationFrame(raf)
      if (source) {
        source.onended = null
        source.stop()
        source.disconnect()
        source = null
      }
      el('cursor').hidden = true
      el('play').innerHTML = play + t('Preview', 'Vorhören')
    }
    async function preview() {
      if (source) return stop()
      try {
        liveContext ||= new AudioContext()
        const gen = generation
        await liveContext.resume()
        if (gen !== generation || source || !current) return
        const b = auditionBuffer(liveContext, buffer, current)
        source = liveContext.createBufferSource()
        source.buffer = b
        source.connect(liveContext.destination)
        source.onended = stop
        const clock = liveContext.currentTime
        source.start()
        el('play').innerHTML = square + t('Stop', 'Stopp')
        const cursor = el('cursor')
        cursor.hidden = false
        function tick() {
          const pos = current.start + (liveContext.currentTime - clock) * RATE
          cursor.style.left = (Math.min(current.end, pos) / current.length) * 100 + '%'
          raf = requestAnimationFrame(tick)
        }
        tick()
      } catch (e) {
        stop()
        notify(e.message)
      }
    }
    function trim(key, value) {
      stop()
      if (Number.isFinite(value)) {
        const min = Math.min(44, current.length)
        if (key === 'start') current.start = Math.max(0, Math.min(current.end - min, Math.round(value)))
        else current.end = Math.min(current.length, Math.max(current.start + min, Math.round(value)))
      }
      fields()
    }
    const position = (e) =>
      ((e.clientX - canvas.getBoundingClientRect().left) / canvas.clientWidth) * current.length
    canvas.onpointerdown = (e) => {
      if (e.button || !current) return
      canvas.setPointerCapture(e.pointerId)
      const x = position(e)
      dragging = Math.abs(x - current.start) < Math.abs(x - current.end) ? 'start' : 'end'
      trim(dragging, x)
    }
    canvas.onpointermove = (e) => {
      if (dragging) trim(dragging, position(e))
    }
    canvas.onlostpointercapture = () => {
      if (dragging) {
        dragging = null
        saveEdit()
      }
    }
    for (const key of ['start', 'end'])
      el(key).onchange = (e) => {
        trim(key, e.target.valueAsNumber * RATE)
        saveEdit()
      }
    el('reset').onclick = () => {
      stop()
      current.start = 0
      current.end = current.length
      saveEdit()
    }
    for (const key of ['normal', 'mono'])
      el(key).onchange = (e) => {
        stop()
        current[key] = e.target.checked
        saveEdit()
      }
    el('name').oninput = (e) => {
      current.name = e.target.value.trim() || stem(current.origin)
      saveEdit(true, !!current.slot)
    }
    el('name').onblur = (e) => {
      if (current) e.target.value = current.name
    }
    el('slot').onchange = (e) => {
      const n = e.target.valueAsNumber
      const taken = [...rows.values()].find((r) => r.slot === n && r.id !== current.id)
      if (taken || !e.target.validity.valid) {
        notify(
          taken
            ? slot(n) + ' · ' + taken.name
            : t('Choose a number from 1 to 500.', 'Bitte eine Nummer von 1 bis 500 wählen.'),
        )
        e.target.value = current.slot || ''
        return
      }
      current.slot = n || null
      saveEdit(true, true)
    }
    el('delete').onclick = () => {
      const row = current
      modal(
        t('Remove sample?', 'Sample entfernen?'),
        [
          row.name,
          t(
            'This removes the local library copy and its edits. Your source WAV and the module stay unchanged.',
            'Die lokale Kopie und alle Bearbeitungen werden entfernt. Originaldatei und Modul bleiben unverändert.',
          ),
        ],
        [
          [
            t('Remove', 'Entfernen'),
            async () => {
              try {
                stop()
                await persist(row, null, true)
                rows.delete(row.id)
                checked.delete(row.id)
                signal()
                if (!disposed) select([...rows.keys()].at(-1))
                else refresh(true)
              } catch (e) {
                warning(e.message)
              }
            },
          ],
        ],
      )
    }

    async function importFiles(files) {
      if (busy || !files.length) return
      const errors = []
      let added = 0,
        first,
        decoded
      await ready
      if (busy) return
      // Sample sets can declare their intended slot in a short SD filename.
      // Never replace an existing assignment or guess between duplicate names.
      const slots = files.map((file) => Number(/^U(\d{3})[_ -].*\.wav$/i.exec(file.name)?.[1]))
      const taken = new Set([...rows.values()].map(row => row.slot))
      const free = new Set()
      for (const n of slots) {
        if (!(n >= 1 && n <= 500) || taken.has(n)) continue
        if (free.delete(n)) taken.add(n)
        else free.add(n)
      }
      const assign = free.size && confirm(t(
        'Use the U numbers in the filenames for ' + free.size + ' free slots in the local library? Cancel imports without assigning slots. The TD-27 stays unchanged.',
        'U-Nummern aus den Dateinamen für ' + free.size + ' freie Plätze in der lokalen Bibliothek übernehmen? Abbrechen importiert ohne Zuordnung. Das TD-27 bleibt unverändert.'
      ))
      for (const [fileIndex, file] of files.entries()) {
        announce(t('Importing ', 'Import ') + (added + errors.length + 1) + ' / ' + files.length)
        try {
          const { audio, hz, bits, copy } = await decode(file, true)
          const row = {
            id: crypto.randomUUID(),
            added: Date.now(),
            origin: file.name,
            name:
              file.name
                .replace(/\.wav$/i, '')
                .trim()
                .slice(0, 64) || 'Sample',
            hz,
            bits,
            channels: audio.numberOfChannels,
            length: audio.length,
            start: 0,
            end: audio.length,
            normal: false,
            mono: false,
            slot: assign && free.has(slots[fileIndex]) ? slots[fileIndex] : null,
          }
          await persist(row, copy)
          rows.set(row.id, row)
          added++
          if (!first) {
            first = row.id
            decoded = audio
          }
        } catch (e) {
          errors.push(file.name + ' — ' + e.message)
        }
      }
      announce('')
      if (added && !disposed) {
        queryText = el('search').value = ''
        await select(first, decoded)
        list.querySelector('.sm-current')?.scrollIntoView({ block: 'nearest' })
      } else refresh(true)
      if (errors.length && !disposed)
        modal(t('Skipped files', 'Übersprungene Dateien') + ' (' + errors.length + ')', errors)
      if (added) notify(added + t(' added to the library.', ' zur Bibliothek hinzugefügt.'))
    }
    async function exportGroup(items, direct) {
      if (busy) return
      let done = 0
      try {
        announce(t('Preparing export…', 'Export vorbereiten…'))
        const archive = direct ? null : zipArchive()
        let base, dir
        if (direct) {
          const dest = await window.showDirectoryPicker({ mode: 'readwrite' })
          base =
            dest.name.toUpperCase() === 'IMPORT'
              ? dest
              : await dest.getDirectoryHandle('IMPORT', { create: true })
        }
        let used, part
        for (const row of items) {
          announce(t('Exporting ', 'Export ') + (done + 1) + ' / ' + items.length)
          if (done % 200 === 0) {
            part = items.length > 200 ? 'SET' + String(1 + done / 200).padStart(2, '0') : ''
            used = new Set()
            if (direct) {
              dir = part ? await base.getDirectoryHandle(part, { create: true }) : base
              for await (const name of dir.keys()) used.add(name.toLowerCase())
              if (used.size + Math.min(items.length - done, 200) > 200)
                throw Error(
                  t(
                    'Choose an empty export folder to stay within 200 entries per folder.',
                    'Bitte einen leeren Zielordner wählen. Maximal 200 Einträge pro Ordner.',
                  ),
                )
            }
          }
          const name = freeName(row.name, used)
          const bytes = wav(await load(row.id), row)
          if (direct) {
            const handle = await dir.getFileHandle(name, { create: true })
            const stream = await handle.createWritable()
            try {
              await stream.write(bytes)
              await stream.close()
            } catch (e) {
              await stream.abort().catch(() => {})
              throw e
            }
          } else archive.add('IMPORT/' + (part ? part + '/' : '') + name, bytes)
          done++
        }
        if (archive) download('TD27-Samples.zip', archive.finish())
        notify(
          archive
            ? t('Extract the IMPORT folder to your SD card.', 'Ordner IMPORT auf die SD-Karte entpacken.')
            : done + t(' WAVs saved to IMPORT.', ' WAVs in IMPORT gespeichert.'),
        )
      } catch (e) {
        if (e.name !== 'AbortError') {
          const info = direct
            ? [t('Files saved so far: ', 'Bereits gespeichert: ') + done, e.message]
            : [e.message]
          modal(
            t('Export interrupted', 'Export unterbrochen'),
            info,
            direct ? [[t('Save ZIP', 'ZIP speichern'), () => exportGroup(items, false)]] : [],
          )
        }
      } finally {
        announce('')
      }
    }
    function batch() {
      const items = group().map((r) => ({ ...r }))
      const bad = items.filter((r) => r.end - r.start > MAX_FRAMES)
      if (bad.length)
        return modal(
          t('Trim these samples to 180 seconds', 'Diese Samples auf 180 Sekunden kürzen'),
          bad.map((r) => r.name),
        )
      const total = items.reduce((sum, r) => sum + frames(r) * ch(r), 0)
      const details = [
        items.length +
          ' / 500 Samples   ·   ' +
          ((100 * total) / MAX_MONO).toFixed(1).replace('.', t('.', ',')) +
          t('% of total module memory', ' % des gesamten Sample-Speichers'),
      ]
      if (items.length > 500 || total > MAX_MONO)
        return modal(t('Selection exceeds TD-27 capacity', 'Auswahl übersteigt TD-27-Kapazität'), [
          ...details,
          t('Select fewer files for one transfer.', 'Wähle für eine Übertragung weniger Dateien aus.'),
        ])
      details.push(
        t(
          'Factory samples count towards the total. Check free space on the module before importing.',
          'Werkssamples zählen mit. Prüfe vor dem Import den freien Speicher am Modul.',
        ),
      )
      const actions = [[t('Save ZIP', 'ZIP speichern'), () => exportGroup(items, false)]]
      if (typeof window.showDirectoryPicker === 'function') {
        actions.push([t('Choose folder', 'Ordner wählen'), () => exportGroup(items, true)])
        details.push(
          t(
            'Select your SD card or its IMPORT folder. Existing names receive a suffix. Alternatively, extract the ZIP on your card.',
            'SD-Karte oder den Ordner IMPORT auswählen. Bei gleichen Namen wird eine Zahl angehängt. Alternativ die ZIP-Datei auf der Karte entpacken.',
          ),
        )
      } else details.push(t('Extract the ZIP to your SD card.', 'ZIP-Datei auf die SD-Karte entpacken.'))
      modal(t('Export selection', 'Auswahl exportieren'), details, actions)
    }
    el('save').onclick = () => {
      try {
        download(stem(current.name) + '.wav', new Blob([wav(buffer, current)], { type: 'audio/wav' }))
      } catch (e) {
        warning(e.message)
      }
    }
    el('batch').onclick = batch
    el('play').onclick = preview
    el('guide').onclick = guide
    el('add').onclick = el('empty').onclick = () => {
      if (!busy) el('files').click()
    }
    el('files').onchange = (e) => {
      const files = Array.from(e.target.files)
      e.target.value = ''
      importFiles(files)
    }
    host.ondragover = (e) => {
      e.preventDefault()
      if (!busy) host.classList.add('sm-drag')
    }
    host.ondragleave = (e) => {
      if (!host.contains(e.relatedTarget)) host.classList.remove('sm-drag')
    }
    host.ondrop = (e) => {
      e.preventDefault()
      host.classList.remove('sm-drag')
      importFiles(Array.from(e.dataTransfer.files))
    }
    el('sort').value = order
    el('search').value = queryText
    el('sort').onchange = (e) => {
      order = e.target.value
      listRows()
    }
    el('search').oninput = (e) => {
      queryText = e.target.value
      listRows()
    }
    el('all').onchange = (e) => {
      for (const r of visible) e.target.checked ? checked.add(r.id) : checked.delete(r.id)
      listRows()
    }
    el('clear').onclick = () => {
      checked.clear()
      listRows()
    }
    refresh = (reload) => {
      if (reload) select(rows.has(activeId) ? activeId : [...rows.keys()].at(-1))
      else updateActions()
    }
    ready.then(() => {
      if (disposed) return
      if (storageWarning)
        warning(
          t(
            'Local storage unavailable. Changes last only until you close the app.',
            'Lokaler Speicher nicht verfügbar. Änderungen gelten nur bis zum Schließen der App.',
          ),
        )
      refresh(true)
    })
  }
})()
