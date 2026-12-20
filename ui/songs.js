'use strict'
// A list carries kit numbers. The song cue belongs to an occurrence of that
// number, so moving either of two consecutive identical kits still matters.
window.songs = (() => {
  const format = 'TD27-SetList/1'
  const blank = () => ({ title: '', bpm: 0, notes: '' })
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const key = (slot) => 'songs.' + slot
  const numbers = (doc) => doc.steps.map((s) => s.kit)
  const matches = (a, b) => a.name === b.name && eq(numbers(a), numbers(b))
  const changed = () => t('The list changed. Reopen this window.', 'Liste geändert. Fenster erneut öffnen.')
  const invalid = () => t('Invalid list or song details.', 'Ungültige Setliste oder Songangaben.')
  const storage = () =>
    t('Could not save locally. Check free space.', 'Lokales Speichern fehlgeschlagen. Speicherplatz prüfen.')
  const details = (row) => row.title || row.bpm || row.notes
  const validRow = (s) =>
    s &&
    Object.keys(s).length === 4 &&
    Number.isInteger(s.kit) &&
    s.kit >= 0 &&
    s.kit < 100 &&
    Number.isInteger(s.bpm) &&
    (s.bpm === 0 || (s.bpm >= 20 && s.bpm <= 300)) &&
    typeof s.title === 'string' &&
    s.title.length <= 96 &&
    !/[\x00-\x1f\x7f-\x9f\ud800-\udfff]/u.test(s.title) &&
    typeof s.notes === 'string' &&
    s.notes.length <= 768 &&
    !/[\x00-\x08\x0b-\x1f\x7f-\x9f\ud800-\udfff]/u.test(s.notes)
  function valid(doc, local = false) {
    return (
      doc?.format === format &&
      Object.keys(doc).length === 3 &&
      typeof doc.name === 'string' &&
      doc.name.length <= 12 &&
      (local || (/^[\x20-\x7e]+$/.test(doc.name) && doc.name.trim() === doc.name)) &&
      Array.isArray(doc.steps) &&
      (local || doc.steps.length > 0) &&
      doc.steps.length <= 32 &&
      doc.steps.every(validRow)
    )
  }
  function base(b) {
    return { format, name: textAt(b, 12, 2), steps: stepsOf(b).map((kit) => ({ kit, ...blank() })) }
  }
  function stored(slot) {
    const docs = pref(key(slot), [])
    return Array.isArray(docs) ? docs.filter((d) => valid(d, true)) : []
  }
  function current(slot = S.set) {
    const raw = base(db[sets[slot]])
    return stored(slot).find((doc) => matches(doc, raw)) || raw
  }
  // The list renderer asks once per row. Avoid repeatedly parsing all notes
  // (and reading localStorage) in the same synchronous render.
  let visible
  function get(index) {
    const block = db[sets[S.set]]
    if (!visible || visible.slot !== S.set || !eq(visible.block, block || [])) {
      visible = { slot: S.set, block: block?.slice() || [], doc: current() }
      queueMicrotask(() => {
        visible = null
      })
    }
    const { title, bpm, notes } = visible.doc.steps[index] || blank()
    return { title, bpm, notes }
  }
  // Keep the alternate workspace when its list differs. A shared offline and
  // live order gets the same cues, including after a verified list transfer.
  function transaction(before, after) {
    if (!valid(after, true)) throw Error(invalid())
    if (same(before, after)) return
    const slot = S.set,
      old = stored(slot)
    const other = (S.live ? offline : hw)[sets[slot]]
    const keep = old.find(
      (d) => !matches(d, after) && (other ? matches(d, base(other)) : !matches(d, before)),
    )
    const next = keep ? [keep] : []
    if (after.steps.some(details)) next.unshift(after)
    return { slot, before, after, old, next }
  }
  function apply(edit, back) {
    visible = null
    const { slot, old, next, before, after } = edit
    if (!same(stored(slot), back ? next : old) || !same(current(slot), back ? after : before)) {
      toast(changed())
      return false
    }
    if (!savePref(key(slot), back ? old : next)) {
      toast(storage())
      return false
    }
    return true
  }
  function rollback({ slot, old, next }, back) {
    visible = null
    if (!savePref(key(slot), back ? next : old)) toast(storage())
  }
  function track(before, after, from = -1, to = -1) {
    const doc = current()
    if (!eq(numbers(doc), before)) throw Error(changed())
    const steps = doc.steps.slice()
    if (from < 0) steps.push({ kit: after.at(-1), ...blank() })
    else {
      const row = steps.splice(from, 1)[0]
      if (to >= 0) steps.splice(to, 0, row)
    }
    if (
      !eq(
        steps.map((s) => s.kit),
        after,
      )
    )
      throw Error(changed())
    return transaction(doc, { ...doc, steps })
  }
  function rename(name) {
    const doc = current()
    return transaction(doc, { ...doc, name })
  }

  function session() {
    const panel = $('#songs'),
      slot = S.set,
      live = S.live,
      active = db,
      id = guard
    const doc = current(),
      block = db[sets[slot]]?.slice()
    const label = padNum(slot + 1, 2) + ' · ' + (doc.name || '—')
    const events = new AbortController()
    const listen = (type, f) => panel.addEventListener(type, f, { signal: events.signal })
    listen('keydown', (e) => e.stopPropagation())
    listen('close', () => events.abort())
    function check() {
      if (
        !panel.open ||
        events.signal.aborted ||
        slot !== S.set ||
        live !== S.live ||
        active !== db ||
        id !== guard ||
        !block ||
        !db[sets[slot]] ||
        !eq(block, db[sets[slot]]) ||
        !same(current(), doc)
      )
        throw Error(changed())
    }
    return { panel, doc, block, live, label, check, listen, find: (q) => panel.querySelector(q) }
  }
  function edit(index) {
    if ($('#songs').open) return
    const { panel, doc, label, check, listen, find } = session()
    const row = doc.steps[index]
    if (!row) return toast(changed())
    const kit = padNum(row.kit + 1) + ' · ' + titleOf(row.kit)
    panel.className = 'songEdit'
    panel.innerHTML = `<form novalidate>
      <div class="dhead"><h2 id="songsTitle">${t('Song details', 'Songangaben')}</h2>
      <button type="button" class="square" title="${t('Close', 'Schließen')}" data-dismiss>${ico('close')}</button></div>
      <section>
        <div class="songContext"><b>${esc(label)}</b><span>${t('Step', 'Schritt')} ${padNum(index + 1, 2)} · Kit ${esc(kit)}</span></div>
        <div class="songInputs">
          <label>${t('Song title', 'Songtitel')}
            <input id="songTitle" maxlength="96" autocomplete="off" placeholder="${esc(titleOf(row.kit))}" value="${esc(row.title)}"></label>
          <label>${t('Tempo', 'Tempo')} · BPM
            <input id="songBpm" type="number" min="20" max="300" step="1" placeholder="20–300" value="${row.bpm || ''}"></label>
          <button type="button" id="songTap" aria-describedby="songTapStatus">${ico('wave')}${t('Tap tempo', 'Tempo tippen')}</button>
          <div id="songTapStatus" role="status"></div>
        </div>
        <label>${t('Stage notes', 'Bühnennotizen')}
          <textarea id="songNotes" maxlength="768" rows="5" placeholder="${t('Count-in, breaks, ending…', 'Einzähler, Pausen, Schluss…')}"></textarea></label>
        <p>${t('Only this step changes. Save the list under Sync to use these details on another PC.', 'Ändert nur diesen Schritt. Unter „Abgleich“ die Liste speichern, um die Angaben auf einem anderen PC zu nutzen.')}</p>
        <div class="songAlert" role="alert"></div>
        <div class="studioButtons">
          <button type="button" data-dismiss>${t('Cancel', 'Abbrechen')}</button>
          <button type="submit" class="primary">${ico('check', 16)}${t('Apply', 'Übernehmen')}</button>
        </div>
      </section>
    </form>`
    find('#songNotes').value = row.notes
    // Average up to eight intervals. A pause longer than the slowest
    // supported beat starts a new count without erasing the previous BPM.
    const taps = [],
      bpm = find('#songBpm'),
      tip = find('#songTapStatus'),
      tap = find('#songTap')
    function resetTaps() {
      taps.length = 0
      tip.textContent = t('Tap at least twice to set the tempo.', 'Mindestens zweimal im Takt tippen.')
    }
    resetTaps()
    bpm.oninput = resetTaps
    tap.onkeydown = (e) => {
      if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault()
    }
    tap.onclick = () => {
      const now = performance.now(),
        gap = now - (taps.at(-1) ?? -Infinity)
      if (gap > 3100) taps.length = 0
      if (gap < 160) return // Ignore accidental double taps.
      taps.push(now)
      if (taps.length > 9) taps.shift()
      if (taps.length === 1) {
        tip.textContent = t('Tap again on the next beat.', 'Beim nächsten Schlag erneut tippen.')
        return
      }
      const tempo = Math.round((60000 * (taps.length - 1)) / (now - taps[0]))
      if (tempo < 20 || tempo > 300) {
        taps.splice(0, taps.length - 1)
        tip.textContent = t('Tap between 20 and 300 BPM.', 'Zwischen 20 und 300 BPM tippen.')
        return
      }
      bpm.value = String(tempo)
      tip.textContent = tempo + ' BPM · ' + taps.length + t(' taps', ' Schläge')
    }
    listen('click', (e) => {
      if (e.target.closest('[data-dismiss]')) panel.close()
    })
    listen('submit', (e) => {
      e.preventDefault()
      const field = find('#songBpm')
      try {
        check()
        if (!field.validity.valid)
          throw Error(
            t(
              'Use a whole BPM value from 20 to 300 or leave it blank.',
              'Ganze BPM-Zahl von 20 bis 300 eintragen oder Feld leer lassen.',
            ),
          )
        const steps = doc.steps.slice()
        steps[index] = {
          kit: row.kit,
          title: find('#songTitle').value.trim(),
          bpm: Number(field.value),
          notes: find('#songNotes').value,
        }
        const update = transaction(doc, { ...doc, steps })
        if (update && !commit([], update)) throw Error(storage())
        panel.close()
      } catch (err) {
        find('.songAlert').textContent = err.message
      }
    })
    panel.showModal()
    find('#songTitle').focus()
    find('#songTitle').select()
  }
  function open() {
    if ($('#songs').open) return
    const { panel, doc, block, live, label, check, listen, find } = session()
    const files = studioFiles
    const canShare = valid(doc) && block && eq(block, setData(doc.name, numbers(doc)))
    const date = new Intl.DateTimeFormat(S.lang === 'de' ? 'de-DE' : 'en-GB', {
      dateStyle: 'short',
      timeStyle: 'short',
    })
    let view = { entries: [] },
      selected,
      choice,
      comparing = false,
      busy = false
    const action = (id, text, cls = '') =>
      `<button type="button" class="${cls}" data-song="${id}">${text}</button>`
    const status = (text = '', fail = false) => {
      const area = find('#songStatus')
      area.textContent = text
      area.classList.toggle('songAlert', fail)
    }
    const available = () => !!view.folder && !view.folderError
    const name = () => find('#songFileName').value.trim()
    function controls() {
      const enable = (id, yes) => (find('[data-song="' + id + '"]').disabled = busy || !yes)
      enable('new', available() && canShare && !!name())
      enable('overwrite', available() && canShare && selected)
      enable('open', available() && selected && block)
      enable('compare', available() && selected && block)
      enable('apply', comparing && selected && block)
      enable('back', comparing)
      enable('default', !view.isDefault && !choice)
      for (const id of ['refresh', 'choose']) enable(id, !choice && !comparing)
      for (const id of ['use', 'cancel', 'close']) enable(id, true)
      find('#songCopy').disabled = busy || !available()
      find('.studioChange').hidden = !choice
      find('.studioContent').hidden = !!choice || comparing
      find('.studioDirectory').hidden = comparing
      find('#songPreview').hidden = !comparing
      find('#songFiles').disabled = find('#songFileName').disabled = busy
    }
    function display(data, selectedName) {
      comparing = false
      view = data
      const entries = view.entries.filter((e) => e.kind === 'setlist')
      const list = find('#songFiles')
      list.replaceChildren(
        ...entries.map((e, i) => new Option(e.name + '   ·   ' + date.format(e.updated), i)),
      )
      list.selectedIndex = entries.findIndex((e) => e.name === selectedName)
      selected = entries[list.selectedIndex]
      list.onchange = () => {
        selected = entries[list.selectedIndex]
        controls()
      }
      find('#songCount').textContent = entries.length
      find('#songFolder').textContent = data.folder || '—'
      find('#songEmpty').hidden = !!entries.length
      find('#songWarning').textContent =
        data.folderError ||
        (data.skipped
          ? t(
              'Invalid or online-only files skipped',
              'Ungültige oder nur online verfügbare Dateien übersprungen',
            ) +
            ' · ' +
            data.skipped
          : '')
    }
    async function refresh(selectedName) {
      try {
        display(await files.setLists(), selectedName)
      } catch (e) {
        display({ entries: [], folderError: e.message })
      }
    }
    async function choose(reset) {
      const next = await files.pick(reset)
      if (!next) return
      if (next.same) return refresh()
      choice = next
      find('#songCopy').checked = false
      find('#songTarget').textContent = choice.folder
    }
    async function change() {
      const copy = available() && find('#songCopy').checked
      const { token } = choice
      choice = null
      const data = await files.change(token, copy)
      await refresh()
      return copy
        ? t('Files copied', 'Dateien kopiert') + ' · ' + data.copied
        : t('Folder changed.', 'Ordner gewechselt.')
    }
    async function save(overwrite) {
      check()
      if (!canShare || !available() || (overwrite && !selected)) return
      const filename = overwrite ? selected.name : name()
      if (
        !filename ||
        (overwrite &&
          !confirm(
            t(
              'Replace this saved list and its song details?',
              'Gespeicherte Liste und Songangaben ersetzen?',
            ) +
              '\n' +
              filename,
          ))
      )
        return
      check()
      const saved = await files.saveSetList(filename, overwrite ? selected.revision : '', doc)
      await refresh(saved.name)
      return t('List saved', 'Liste gespeichert') + ' · ' + saved.name
    }
    async function readSelected() {
      check()
      if (!selected || !available()) throw Error(changed())
      if (link.busy)
        throw Error(t('Editor busy. Try again shortly.', 'Editor beschäftigt. Gleich erneut versuchen.'))
      const raw = JSON.parse(await files.readSetList(selected))
      if (!valid(raw)) throw Error(invalid())
      const loaded = {
        format,
        name: raw.name,
        steps: raw.steps.map(({ kit, title, bpm, notes }) => ({ kit, title, bpm, notes })),
      }
      check()
      return loaded
    }
    async function compare() {
      const loaded = await readSelected()
      const summary = (s) =>
        s
          ? `<strong>${esc(s.title || '—')}</strong>
             <small>Kit ${padNum(s.kit + 1)} · ${s.bpm || '—'} BPM</small>
             ${s.notes ? `<div>${esc(s.notes)}</div>` : ''}`
          : '—'
      const rows = []
      for (let i = 0; i < Math.max(doc.steps.length, loaded.steps.length); i++) {
        const a = doc.steps[i],
          b = loaded.steps[i],
          differs = !same(a, b)
        rows.push(`<tr${differs ? ' class="songDiff"' : ''}>
          <th scope="row">${padNum(i + 1, 2)}${differs ? ' ≠' : ''}</th>
          <td>${summary(a)}</td><td>${summary(b)}</td></tr>`)
      }
      find('#songPreviewTable').innerHTML = `<table>
        <thead><tr><th>#</th>
        <th>${t('Current', 'Aktuell')} · ${esc(label)}</th>
        <th>${t('Saved', 'Gespeichert')} · ${esc(loaded.name)}</th></tr></thead>
        <tbody>${rows.join('')}</tbody></table>`
      find('#songPreviewTable').scrollTop = 0
      find('#songPreviewName').textContent = selected.name
      comparing = true
    }
    async function load() {
      // Re-read the exact revision even after a preview. The synced file
      // may have changed on another computer while the user was comparing.
      const loaded = await readSelected()
      const target = setData(loaded.name, numbers(loaded))
      if (live && !eq(block, target))
        throw Error(
          t(
            'List name or kit order differs. Disconnect to open this file offline.',
            'Listenname oder Kit-Reihenfolge weicht ab. Zum Offline-Öffnen die Verbindung trennen.',
          ),
        )
      const question = live
        ? t('Replace only the song details on this PC?', 'Nur die Songangaben auf diesem PC ersetzen?')
        : t('Replace the offline list and its song details?', 'Lokale Setliste und Songangaben ersetzen?')
      if (!confirm(question + '\n' + label + ' ← ' + selected.name + ' · ' + loaded.steps.length + ' / 32'))
        return
      check()
      if (link.busy || (!live && link.opened)) throw Error(changed())
      const update = transaction(doc, loaded)
      if ((!live || update) && !commit(live ? [] : [[sets[S.set], 0, target]], update)) throw Error(storage())
      panel.close()
      toast(t('List opened', 'Liste geöffnet') + ' · ' + selected.name)
    }
    async function run(id) {
      if (busy) return
      if (id === 'close') return panel.close()
      busy = true
      panel.setAttribute('aria-busy', 'true')
      controls()
      status(t('Please wait…', 'Bitte warten…'))
      try {
        const msg = await {
          refresh: () => refresh(),
          choose: () => choose(false),
          default: () => choose(true),
          use: change,
          cancel: () => {
            choice = null
          },
          new: () => save(false),
          overwrite: () => save(true),
          compare,
          back: () => {
            comparing = false
          },
          apply: load,
          open: load,
        }[id]()
        status(msg)
      } catch (e) {
        if (e.code === 'conflict') await refresh()
        status(e.message, true)
      } finally {
        busy = false
        panel.removeAttribute('aria-busy')
        controls()
        if (comparing && id === 'compare') find('#songPreviewTable').focus()
        if (id === 'back') find('[data-song="compare"]').focus()
      }
    }
    const openLabel = live ? t('Load song details', 'Songangaben laden') : t('Open offline', 'Offline öffnen')
    panel.className = 'songLibrary'
    panel.innerHTML = `<div class="dhead">
        <h2 id="songsTitle">${t('Set list sync', 'Setlisten abgleichen')}</h2>
        <div class="row">${action('refresh', ico('reload', 15) + t('Refresh', 'Aktualisieren'))}${action('close', ico('close'), 'square')}</div>
      </div>
      <div class="studioDirectory">
        <div class="studioPath"><b>${ico('folder', 16)}${t('Folder', 'Ordner')}</b><span id="songFolder" tabindex="0">—</span></div>
        <div class="row">${action('choose', t('Choose folder…', 'Ordner wählen…'))}
        ${action('default', t('Use default', 'Standard verwenden'), 'plain')}</div>
      </div>
      <section class="studioChange" hidden>
        <h3>${t('Use this folder for kits, layouts, set lists and VSTi presets?', 'Diesen Ordner für Kits, Aufbauten, Setlisten und VSTi-Presets verwenden?')}</h3>
        <div class="studioPath"><span id="songTarget" tabindex="0"></span></div>
        <label><input id="songCopy" type="checkbox">
          ${t('Copy missing Studio files. Reactivate history sync separately in Kit versions.', 'Fehlende Studio-Dateien kopieren. Verlaufsabgleich unter Kit-Versionen neu aktivieren.')}</label>
        <div class="row">${action('use', t('Use folder', 'Ordner verwenden'), 'primary')}${action('cancel', t('Cancel', 'Abbrechen'))}</div>
      </section>
      <div class="studioContent">
        <section class="studioSource">
          <h3>${live ? 'TD-27' : t('Offline list', 'Lokale Setliste')}</h3>
          <div class="studioOrigin">${ico('list')}<b>${esc(label)}</b><small>${doc.steps.length} / 32</small></div>
          <p>${
            canShare
              ? t(
                  'Saves kit numbers, song titles, BPM and notes. Save kits and VSTi presets separately.',
                  'Speichert Kitnummern, Songtitel, BPM und Notizen. Kits und VSTi-Presets separat sichern.',
                )
              : t(
                  'To save, read or create a named list with at least one step.',
                  'Zum Speichern eine benannte Liste mit mindestens einem Schritt einlesen oder anlegen.',
                )
          }</p>
          <label for="songFileName">${t('New file name', 'Neuer Dateiname')}</label>
          <input id="songFileName" maxlength="80" autocomplete="off" spellcheck="false">
          ${action('new', ico('save', 16) + t('Save as new', 'Als neue Datei speichern'), 'primary')}
        </section>
        <section class="studioSaved">
          <h3><label for="songFiles">${t('Saved set lists', 'Gespeicherte Setlisten')}</label><small id="songCount"></small></h3>
          <div class="songFileArea">
            <select id="songFiles" size="6"></select>
            <p id="songEmpty">${t('No lists here yet.', 'Hier sind noch keine Listen gespeichert.')}</p>
          </div>
          <p>${
            live
              ? t(
                  'Matching list on the TD-27? Load just the song details on this PC.',
                  'Bei gleicher Liste auf dem TD-27 nur die Songangaben auf diesem PC laden.',
                )
              : t(
                  'Opening a list replaces this offline slot. Keep kit numbers the same on both PCs.',
                  'Öffnen ersetzt diesen lokalen Listenplatz. Auf beiden PCs dieselben Kitnummern verwenden.',
                )
          }</p>
          <div class="studioButtons">
            ${action('compare', t('Compare', 'Vergleichen'))}
            ${action('overwrite', t('Overwrite', 'Überschreiben'))}
            ${action('open', openLabel, 'primary')}
          </div>
        </section>
      </div>
      <section id="songPreview" hidden>
        <div class="studioButtons">
          ${action('back', ico('left') + t('Back', 'Zurück'))}
          <strong id="songPreviewName"></strong>
          ${action('apply', openLabel, 'primary')}
        </div>
        <div id="songPreviewTable" role="region" aria-labelledby="songPreviewName" tabindex="0"></div>
      </section>
      <div class="studioFoot">
        <div role="alert" id="songWarning" class="songAlert"></div>
        <div role="status" id="songStatus"></div>
        <small>${t('Use the same OneDrive folder on both PCs. Keep files on this device and refresh after sync.', 'Auf beiden PCs denselben OneDrive-Ordner wählen. Dateien auf dem Gerät behalten und nach der Synchronisierung aktualisieren.')}</small>
      </div>`
    find('[data-song="close"]').title = t('Close', 'Schließen')
    find('#songFileName').value = doc.name.replace(/[<>:"/\\|?*]/g, '_').replace(/[. ]+$/, '')
    listen('input', controls)
    listen('click', (e) => {
      const a = e.target.closest('[data-song]')
      if (a) run(a.dataset.song)
    })
    listen('cancel', (e) => {
      if (busy || comparing) e.preventDefault()
      if (!busy && comparing) run('back')
    })
    listen('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing && e.target === find('#songFileName')) {
        e.preventDefault()
        find('[data-song="new"]').click()
      }
    })
    panel.showModal()
    return run('refresh')
  }
  return { open, edit, get, track, rename, apply, rollback }
})()
