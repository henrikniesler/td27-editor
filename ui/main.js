'use strict'
const dlg = $('#dialog')
let tmpGroup = '*',
  dragStep = -1,
  pickSub = false
function modal(name, body, cls = '') {
  if (dlg.open) dlg.close()
  dlg.className = cls
  dlg.innerHTML =
    '<div class="dhead"><h2>' +
    esc(name) +
    '</h2>' +
    ib('close', 'close', t('Close', 'Schließen')) +
    '</div><div class="content">' +
    body +
    '</div>'
  dlg.showModal()
}
function ports() {
  modal(
    t('MIDI connection', 'MIDI-Verbindung'),
    S.live
      ? '<p class="confirm">TD-27  ·  ID ' +
          (link.dev + 1) +
          '  ·  ' +
          t('Active kit', 'Aktives Kit') +
          ' ' +
          padNum(liveKit + 1) +
          '</p><div class="row">' +
          btn(
            'arm',
            link.arm
              ? t('Lock editing', 'Schreibschutz aktivieren')
              : t('Enable live editing', 'Live-Bearbeitung freigeben'),
            '',
            'primary',
          ) +
          btn('disconnect', t('Disconnect', 'Trennen')) +
          '</div>'
      : '<label>' +
          t('MIDI input · from module', 'MIDI-Eingang · vom Modul') +
          '<select id="mIn"></select></label><label>' +
          t('MIDI output · to module', 'MIDI-Ausgang · zum Modul') +
          '<select id="mOut"></select></label><label>' +
          t('Global channel', 'Globaler Kanal') +
          selector(
            'channel',
            count(16, (i) => String(i + 1)),
            link.ch,
          ) +
          '</label><div class="row">' +
          btn('doConnect', ico('usb') + t('Connect and read', 'Verbinden und lesen'), '', 'primary') +
          ib('ports', 'reload', t('Refresh ports', 'Ports aktualisieren')) +
          '</div>',
  )
  $('.content').insertAdjacentHTML(
    'beforeend',
    '<hr><b>TD-27  ·  SYSTEM → MIDI → BASIC</b><p>' +
      t(
        'Set MIDI Tx/Rx and Receive Exclusive to ON. Enable Transmit Edit Data and Program Change Tx/Rx for two-way updates.',
        'MIDI Tx/Rx und Receive Exclusive auf ON stellen. Für den Abgleich Transmit Edit Data und Program Change Tx/Rx aktivieren.',
      ) +
      '</p><p>' +
      t(
        'Use USB COMPUTER or connect both MIDI cables via an interface. Select the corresponding ports. The editor checks the TD-27 identity and reads the active kit before allowing changes.',
        'USB COMPUTER verwenden oder beide MIDI-Kabel über ein Interface anschließen. Passende Ports wählen. Vor Änderungen prüft der Editor die Kennung und liest das aktive Kit.',
      ) +
      '</p>' +
      btn('monitor', 'MIDI Monitor') +
      ' ' +
      btn('usb', ico('wave') + 'USB Audio'),
  )
  if (!S.live) {
    renderPorts()
    sendHost('ports')
  }
}
function renderPorts() {
  for (let [selector, arr] of [
    ['#mIn', S.ins],
    ['#mOut', S.outs],
  ]) {
    let j = arr.findIndex((name) => /td[- ]?27/i.test(name))
    $(selector).innerHTML =
      opt(-1, arr.length ? t('Select a port', 'Port auswählen') : t('No ports', 'Keine Ports'), j === -1) +
      arr.map((v, i) => opt(i, v, i === j)).join('')
  }
}
function library() {
  let act = (action, title, subtitle, ic = 'folder', off = false) =>
    btn(
      action,
      ico(ic, 20) + '<span><b>' + title + '</b><small>' + subtitle + '</small></span>' + ico('right', 15),
      '',
      'libaction',
      '',
      off,
    )
  modal(
    t('Library', 'Bibliothek'),
    act(
      'studio',
      t('Kits & layouts', 'Kits & Aufbauten'),
      t(
        'Open, save or transfer from a folder on this PC or OneDrive',
        'Ordner auf diesem PC oder OneDrive wählen, öffnen und übertragen',
      ),
    ) +
      act(
        'save',
        t('Save current kit', 'Aktuelles Kit sichern'),
        '.td27kit · ' + fileName(S.kit),
        'save',
        !K().all.every((a) => db[a]),
      ) +
      act(
        'project',
        t('Save workspace', 'Projekt sichern'),
        t('All loaded blocks, without audio files', 'Alle geladenen Datenblöcke ohne Audiodateien'),
        'save',
      ) +
      (S.live
        ? act(
            'backup',
            t('Read complete module', 'Ganzes Modul einlesen'),
            t(
              '100 kits, set lists, triggers and setup. Can take several minutes.',
              '100 Kits, Setlisten, Trigger und Setup. Dauert mehrere Minuten.',
            ),
            'dl',
          ) +
          act(
            'upload',
            t('Transfer kit to this slot', 'Kit auf diesen Platz übertragen'),
            t(
              'Requires live write. Backs up the target before replacing it.',
              'Benötigt Schreibfreigabe. Sichert das Ziel vor dem Überschreiben.',
            ),
            'usb',
            !link.arm || liveKit !== S.kit,
          )
        : act(
            'open',
            t('Import into offline workspace', 'In Offline-Projekt importieren'),
            '.td27kit · .td27 · .vdrum · .vkit',
          ) +
          act(
            'resetKit',
            t('Restore demo kit', 'Demokit wiederherstellen'),
            t('Reset this slot only', 'Nur diesen Platz zurücksetzen'),
            'reload',
          )) +
      (pref('rescue', null)
        ? act(
            'rescue',
            t('Save last recovery copy', 'Letzte Notfallkopie sichern'),
            t('Previous module kit from the last transfer', 'Vorheriges Modul-Kit der letzten Übertragung'),
            'save',
          )
        : '') +
      '<p class="note">' +
      t(
        'Studio files are for this editor. They are separate from Roland SD backups. Local edits save automatically. Use the module for a complete SD backup with samples.',
        'Studio-Dateien sind für diesen Editor. Lokale Änderungen werden automatisch gespeichert. Für ein vollständiges SD-Backup mit Samples die Sicherungsfunktion am Modul verwenden.',
      ) +
      '</p>',
  )
}
function help() {
  modal(
    t('Getting started', 'Erste Schritte'),
    '<h3>01  ·  Offline</h3><p>' +
      t(
        'Click a drum or press Space. Offline pads play your local TD-27 recordings if available. Other internal sounds use synthesis. Open USB Audio below to monitor the module or record previews.',
        'Trommel anklicken oder Leertaste drücken. Offline hörst du deine lokalen TD-27-Aufnahmen, für fehlende interne Sounds den Synthesizer. Unten unter USB Audio kannst du das Modul abhören und Vorschauen aufnehmen.',
      ) +
      '</p><h3>02  ·  MIDI</h3><p>' +
      t(
        'Use firmware 2.x. Back up the TD-27 to SD including user samples. Connect and test in read-only mode first. Live editing writes individual changes directly when you release a control. Use a spare kit.',
        'Firmware 2.x verwenden. Vorher SD-Backup inkl. User Samples anlegen. Im Lesemodus starten. Bei Live-Freigabe werden Änderungen beim Loslassen direkt übertragen. Einen freien Kit-Platz verwenden.',
      ) +
      '</p><h3>03  ·  Samples</h3><p>' +
      t(
        'Export WAV files to the IMPORT folder of an SD card. Import the files on the module. Enter the matching U numbers in Samples and choose User Sample in the sound browser.',
        'WAV-Dateien nach IMPORT auf die SD-Karte exportieren. Am Modul importieren, die passenden U-Nummern in Samples eintragen und User Sample in der Klangliste wählen.',
      ) +
      '</p><hr><p>Ctrl+S · ' +
      t('Save kit', 'Kit sichern') +
      ' &nbsp; Ctrl+Z / Y · ' +
      t('Undo / Redo', 'Rückgängig / Wiederholen') +
      '</p><small>' +
      t(
        'Independent pre-release. Hardware validation pending.',
        'Unabhängige Vorabversion. Hardwaretest steht aus.',
      ) +
      '</small>',
  )
}
function soundBrowser(sub) {
  pickSub = sub
  let b = db[sub ? Ka(1) : Ka()]
  tmpGroup = groupOf(b)
  const groups = ['*', 'USER SAMPLE', ...new Set(INST.map((i) => i[1]))]
  modal(
    (sub || S.l ? 'Sub' : 'Main') + ' · ' + zoneText(S.z),
    '<div class="row"><input type="search" id="soundQ" placeholder="' +
      t('Search all sounds…', 'Alle Sounds suchen…') +
      '"><select id="group">' +
      groups.map((g) => opt(g, g === '*' ? t('All groups', 'Alle Gruppen') : g, tmpGroup === g)).join('') +
      '</select></div><div id="sounds"></div>',
    'browser',
  )
  fillSounds()
  $('#soundQ').focus()
}
function fillSounds() {
  let selected = db[pickSub ? Ka(1) : Ka()],
    q = $('#soundQ').value.toLowerCase(),
    slots = window.td27SampleNames?.() || {}
  let items = INST.concat(count(500, (i) => [slots[i + 1] || t('User sample', 'User-Sample'), 'USER SAMPLE']))
  $('#sounds').innerHTML =
    items
      .map(([name, group], i) => {
        let bank = Number(i >= INST.length),
          n = bank ? i - INST.length : i,
          number = (bank ? 'U' : '') + padNum(n + bank)
        if (
          (tmpGroup !== '*' && group !== tmpGroup) ||
          !(number + ' ' + name + ' ' + group).toLowerCase().includes(q)
        )
          return ''
        let active = selected[8] === bank && val(selected, 0, 4) === n
        return btn(
          'choose',
          '<small>' +
            number +
            '</small><b>' +
            esc(name) +
            '</b><span>' +
            esc(group) +
            '</span>' +
            (active ? ico('check') : ''),
          i,
          active ? 'chosen' : '',
        )
      })
      .join('') || '<p class="note">' + t('No sounds found', 'Keine Treffer') + '</p>'
}
function copyBox() {
  let source = S.live ? db : offline
  if (!K().all.every((a) => source[a])) return toast(t('Read kit first', 'Zuerst Kit einlesen'))
  modal(
    t('Copy kit', 'Kit kopieren'),
    '<p>' +
      esc(fileName(S.kit)) +
      ' → ' +
      t('Offline workspace', 'Offline-Projekt') +
      '</p><label>' +
      t('Local destination', 'Lokales Ziel') +
      '<select id="dest">' +
      kits
        .map((k) => opt(k.i, padNum(k.i + 1) + '  ' + (textAt(offline[k.c]) || TITLES[k.i][0]), k.i === 99))
        .join('') +
      '</select></label>' +
      btn('copyDo', t('Copy to local slot', 'Lokal kopieren'), '', 'primary'),
  )
}
function renameBox(list = false) {
  let a = list ? sets[S.set] : K().c,
    b = db[a]
  modal(
    list ? t('Set list name', 'Setlistenname') : t('Kit name', 'Kitname'),
    '<label>' +
      t('Name', 'Name') +
      '<input id="newName" maxlength="12" value="' +
      esc(textAt(b, 12, list ? 2 : 1)) +
      '"></label>' +
      (list
        ? ''
        : '<label>' +
          t('Subtitle', 'Untertitel') +
          '<input id="newSub" maxlength="16" value="' +
          esc(textAt(b, 16, 1, 12)) +
          '"></label>') +
      '<p class="note">ASCII · 12 ' +
      t('characters', 'Zeichen') +
      '</p>' +
      btn('nameDo', t('Apply', 'Übernehmen'), Number(list), 'primary'),
  )
  $('#newName').select()
}
async function syncSet(toModule) {
  const a = sets[S.set],
    num = padNum(S.set + 1, 2),
    slot = guard
  if (!S.live || !db[a] || link.busy) return
  if (!toModule) {
    if (offline[a] && !confirm(t('Replace the local list ', 'Lokale Liste ersetzen ') + num + '?')) return
    offline[a] = db[a].slice()
    toast(
      savePref('offline', offline)
        ? t('Saved to local list ', 'Lokal gesichert ') + num
        : t('Storage full', 'Speicher voll'),
    )
    render()
    return
  }
  const b = offline[a]
  if (protectedEdit() || !full(a, b)) return
  if (b.some((x) => x > 15) || !eq(b.slice(0, 24), encodeName(textAt(b, 12, 2), 12, 2)))
    throw Error('Invalid list name')
  const name = textAt(b, 12, 2),
    steps = stepsOf(b)
  if (!steps.length || !name || !eq(b, setData(name, steps)))
    throw Error(t('Check the offline list and its kit numbers.', 'Lokale Liste und Kitnummern prüfen.'))
  if (
    !confirm(
      t('Overwrite module set list ', 'Setliste im Modul überschreiben ') +
        num +
        ' · ' +
        textAt(db[a], 12, 2) +
        '  →  ' +
        name +
        '?\n' +
        t(
          'Only kit numbers transfer. Back up your module first.',
          'Nur Kitnummern werden übernommen. Zuerst das Modul sichern.',
        ),
    )
  )
    return
  await busy(t('Checking set list', 'Prüfe Setliste'), async () => {
    const before = await link.request(a, 88)
    if (slot !== guard || !link.arm || link.cancel) return
    if (!eq(before, db[a])) {
      db[a] = before
      throw Error(
        t(
          'List changed. Reloaded without writing.',
          'Liste hat sich geändert. Neu eingelesen, nichts geschrieben.',
        ),
      )
    }
    if (eq(before, b)) return toast(t('List already matches', 'Liste ist bereits identisch'))
    link.write(a, 0, b)
    delete db[a]
    await delay(110)
    if (slot !== guard || link.cancel) {
      link.arm = false
      return
    }
    const after = await link.request(a, 88)
    db[a] = after
    if (!eq(after, b)) throw Error(t('Check the list on the module.', 'Liste am Modul kontrollieren.'))
    undo.push({ history: [{ a, o: 0, old: before, next: after.slice() }], kit: S.kit, tab: S.tab })
    redo = []
    toast(t('Set list verified', 'Setliste geprüft'))
  })
}
function listEdit(fn, from = -1, to = -1) {
  let a = sets[S.set],
    b = db[a],
    steps = stepsOf(b)
  if (!b || protectedEdit()) return
  const before = steps.slice()
  fn(steps)
  if (steps.length > 32 || steps.some((i) => !Number.isInteger(i) || i < 0 || i > 99)) return
  commit([[a, 24, setData('', steps).slice(24)]], window.songs?.track(before, steps, from, to))
}
function monitor() {
  modal(
    'MIDI Monitor',
    '<pre>' +
      esc(link.log.join('\n') || t('No recent events.', 'Keine Ereignisse.')) +
      '</pre>' +
      btn('monitor', ico('reload') + t('Refresh', 'Aktualisieren')),
  )
}
async function act(a, x, e) {
  let j = Number(x)
  if (a === 'stop') {
    link.cancel = true
    return
  }
  if (link.busy) return
  if (learnSession) return learnAction(a, j)
  if (a === 'tools') return editorTools.open()
  if (a === 'rehearsal') return window.rehearsal.open()
  if (a === 'display') return window.moduleDisplay.toggle()
  if (a === 'tool') return editorTools.run(x)
  if (a === 'songEdit') return songs.edit(j)
  if (a === 'usb') {
    if (dlg.open) dlg.close()
    return openUsbAudio()
  }
  if (a === 'padLearn') return openPadLearn()
  if (a.startsWith('vst')) return instrumentAction(a)
  if (a === 'showPlan') return showLayout('plan')
  if (a === 'layouts') return openPresets()
  if (a === 'studio') {
    if (dlg.open) dlg.close()
    return openStudioFiles()
  }
  if (a === 'arrange' || (dlg.open && dlg.classList.contains('arrangeBox'))) return handleArrange(a, j)
  if (a === 'close') {
    dlg.close()
    return
  }
  if (a === 'arm') {
    dlg.close()
    toggleArm()
    return
  }
  if (
    [
      'save',
      'project',
      'backup',
      'open',
      'upload',
      'rescue',
      'resetKit',
      'choose',
      'copyDo',
      'nameDo',
      'disconnect',
    ].includes(a)
  )
    dlg.close()
  switch (a) {
    case 'tab':
      changeContext(S.kit, x)
      break
    case 'lang':
      S.lang = S.lang === 'de' ? 'en' : 'de'
      savePref('lang', S.lang)
      render()
      break
    case 'help':
      help()
      break
    case 'prev':
    case 'next':
    case 'kit':
      return loadKit(a === 'prev' ? S.kit - 1 : a === 'next' ? S.kit + 1 : j, true)
    case 'star':
      S.favs = S.favs.includes(j) ? S.favs.filter((i) => i !== j) : S.favs.concat(j)
      savePref('stars', S.favs)
      fillKitList()
      break
    case 'filter':
      S.favOnly = !S.favOnly
      render()
      break
    case 'kitSettings':
    case 'tempo':
      modal(t('Kit settings', 'Kit-Parameter'), panel(K().c), 'parameterBox')
      break
    case 'rename':
      renameBox()
      break
    case 'listName':
      renameBox(true)
      break
    case 'nameDo': {
      let name = $('#newName').value.trim(),
        sub = $('#newSub')?.value.trim() || ''
      if (!name || /[^\x20-\x7e]/.test(name + sub))
        return toast(t('Enter an ASCII name', 'ASCII-Namen eingeben'))
      commit(
        j
          ? [[sets[S.set], 0, encodeName(name, 12, 2)]]
          : [[K().c, 0, [...encodeName(name, 12), ...encodeName(sub, 16)]]],
      )
      break
    }
    case 'layout':
    case 'plan':
    case 'rear':
    case 'wiring':
    case 'padmap':
    case 'layoutSave':
    case 'learn':
    case 'stock':
    case 'large':
      return editLayout(a, j)
    case 'zonepad':
    case 'pad':
    case 'mixHit': {
      let z =
        a === 'pad' ? (j === S.pad ? S.z : starts[j]) : a === 'zonepad' && j === selectedBase() ? S.z : j
      if (z !== S.z) {
        choosePad(phys(z), z)
        render()
      }
      audition(z)
      break
    }
    case 'auto':
      S.auto = !S.auto
      render()
      break
    case 'play':
      audition()
      break
    case 'layer':
      S.l = j
      render()
      break
    case 'rim':
      S.z = starts[S.pad] + j
      render()
      break
    case 'section':
      S.sel = x
      render()
      break
    case 'instrument':
    case 'subPick':
      soundBrowser(a === 'subPick')
      break
    case 'choose':
      if (pickSub) S.l = 1
      return setInst(j >= INST.length ? j - INST.length : j, Number(j >= INST.length))
    case 'eq':
    case 'stripFx':
      if (a === 'stripFx' && j !== 99) choosePad(phys(j), j)
      S.fx = j === 99 ? 7 : 0
      S.tab = 'fx'
      render()
      break
    case 'midiNote':
      S.sys = 3
      S.tab = 'sys'
      render()
      break
    case 'fx':
    case 'sys':
      S[a] = j
      render()
      break
    case 'mixMode':
      S.mix = j
      render()
      break
    case 'mixZone':
      S.mixZone = j
      render()
      break
    case 'mute':
    case 'solo':
      if (!S.live) {
        S[a].has(j) ? S[a].delete(j) : S[a].add(j)
        render()
      }
      break
    case 'list':
      S.set = j
      render()
      break
    case 'goStep':
      return setPlayer.play(j)
    case 'setPreload':
      return setPlayer.toggle()
    case 'setAdvance':
      return setPlayer.advance()
    case 'setRetry':
      return setPlayer.retry()
    case 'addStep':
      listEdit((arr) => arr.push(Number($('#stepKit').value)))
      break
    case 'moveUp':
    case 'moveDown':
      {
        const to = j + (a === 'moveUp' ? -1 : 1)
        listEdit((arr) => arr.splice(to, 0, arr.splice(j, 1)[0]), j, to)
      }
      break
    case 'removeStep':
      listEdit((arr) => arr.splice(j, 1), j)
      break
    case 'compare':
      compareAB()
      break
    case 'undo':
    case 'redo':
      historyStep(a === 'undo')
      break
    case 'copy':
      copyBox()
      break
    case 'copyDo': {
      let to = Number($('#dest').value)
      if (!confirm(t('Replace local slot ', 'Lokalen Platz ersetzen ') + padNum(to + 1) + '?')) return
      let data = relocate(db, S.kit, to)
      if (!(await kitHistory.checkpoint(to, 'copy'))) return
      if (!savePref('offline', { ...offline, ...data })) return toast(t('Storage full', 'Speicher voll'))
      Object.assign(offline, data)
      if (!S.live) {
        resetHistory()
        changeContext(to, 'kit')
      }
      toast(t('Local copy saved', 'Lokale Kopie gesichert'))
      break
    }
    case 'files':
      library()
      break
    case 'save':
      exportedKit()
      break
    case 'project':
      download('TD-27-project.td27', archive(db, S.kit))
      break
    case 'rescue':
      download('TD-27-recovery.td27kit', pref('rescue', null))
      break
    case 'resetKit':
      if (
        !S.live &&
        confirm(t('Restore demo settings for this kit?', 'Demowerte für dieses Kit wiederherstellen?'))
      ) {
        const target = S.kit
        if (!(await kitHistory.checkpoint(target, 'reset')) || S.live || S.kit !== target || link.busy) return
        compare = null
        commit(Object.entries(makeKit(S.kit)).map(([a, b]) => [Number(a), 0, b]))
      }
      break
    case 'open':
    case 'upload': {
      if (a === 'open' && S.live) return
      let f = $('#file')
      f.value = ''
      f.dataset.mode = a
      f.accept = a === 'upload' ? '.td27kit' : '.td27,.td27kit,.vdrum,.vkit,.json'
      f.click()
      break
    }
    case 'connect':
      ports()
      break
    case 'ports':
      sendHost('ports')
      break
    case 'doConnect': {
      let input = Number($('#mIn').value),
        output = Number($('#mOut').value)
      if (input < 0 || output < 0) {
        alert(t('Choose input and output', 'Eingang und Ausgang wählen'))
        break
      }
      dlg.close()
      link.capturePorts = [S.ins[input], S.outs[output]]
      sendHost('open', { input, output })
      break
    }
    case 'disconnect':
      closeLink()
      break
    case 'read':
      return refresh(currentKeys())
    case 'getList':
    case 'sendList':
      return syncSet(a === 'sendList')
    case 'readLists':
      return refresh([...sets, ...kits.map((k) => k.c)])
    case 'names':
      return refresh(kits.map((k) => k.c))
    case 'monitor':
      monitor()
      break
    case 'backup':
      return busy(t('Reading module', 'Modul lesen'), async () => {
        let data = await link.fetch(
          blocks.map((x) => x.addr),
          progress,
        )
        Object.assign(hw, data)
        download('TD-27-module.td27', archive(data, S.kit))
        resetHistory()
      })
  }
}
document.addEventListener('click', (e) => {
  const readout = e.target.closest('.field output')
  if (readout) {
    e.preventDefault()
    const u = readout.closest('.field').querySelector('input.param')
    if (!u || u.disabled) return
    const f = fld(+u.dataset.addr, +u.dataset.off),
      scale = f.scale ?? 1,
      shift = f.shift ?? 0
    let answer = prompt(
      f.name + '  ·  ' + format(f, f.min) + ' … ' + format(f, f.max),
      String(Number((+u.value * scale + shift).toFixed(4))),
    )
    if (answer !== null && answer.trim()) {
      let raw = Math.round((Number(answer.trim().replace(',', '.')) - shift) / scale)
      if (Number.isFinite(raw) && raw >= f.min && raw <= f.max) handleControl(u, raw)
      else toast(t('Value out of range', 'Wert außerhalb des Bereichs'))
    }
    return
  }
  const hit = e.target.closest('button.param')
  if (hit) {
    handleControl(hit, Number(hit.dataset.v))
    return
  }
  let b = e.target.closest('button[data-do]')
  if (b && !b.disabled) act(b.dataset.do, b.dataset.x, e).catch(err)
})
function handleControl(el, value) {
  try {
    let a = +el.dataset.addr,
      o = +el.dataset.off
    let result = changeField(a, o, value)
    if (result?.catch) result.catch(err)
    if (dlg.open && dlg.classList.contains('parameterBox'))
      $('.parameterBox .content').innerHTML = panel(K().c)
  } catch (e) {
    err(e)
  }
}
document.addEventListener('input', (e) => {
  let u = e.target
  if (u.id === 'kitSearch') {
    S.q = u.value
    fillKitList()
  }
  if (u.id === 'soundQ') {
    if (u.value) {
      $('#group').value = tmpGroup = '*'
    }
    fillSounds()
  }
  if (u.id === 'velocity') $('#vv').textContent = S.velocity = +u.value
  if (u.matches('input.param')) {
    let f = fld(+u.dataset.addr, +u.dataset.off),
      r = (u.value - f.min) / (f.max - f.min || 1),
      box = u.closest('.field')
    u.style.setProperty('--pct', r * 100 + '%')
    box.querySelector('output').textContent = format(f, +u.value)
    if (u.closest('.dial')) box.querySelector('svg').outerHTML = knobSvg(r)
  }
})
document.addEventListener('change', (e) => {
  let el = e.target,
    j = Number(el.value),
    key = el.dataset.pick
  if (el.id === 'file') {
    let f = el.files[0]
    if (f) (el.dataset.mode === 'upload' ? transferKit(f) : importFile(f)).catch(err)
    return
  }
  if (el.id === 'group') {
    tmpGroup = el.value
    fillSounds()
    return
  }
  if (el.classList.contains('param')) {
    handleControl(el, j)
    return
  }
  if (!key) return
  if (key === 'channel') {
    link.ch = j
    return
  }
  if (key === 'zone') choosePad(phys(j), j)
  else if (key === 'pad') choosePad(j)
  else if (key === 'model') S.model = Object.keys(DIGITAL_PARAMS)[j - 1] || ''
  else {
    S[key] = j
    S.model = ''
  }
  render()
})
document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]:not(#dialog)')) return
  if (e.key !== 'Escape' && e.target.closest('#grooveTransport,[aria-controls="moduleDisplay"],[data-do="rehearsal"]')) return
  if (dlg.open) {
    if (e.key === 'Enter' && e.target.id === 'newName') dlg.querySelector('[data-do="nameDo"]').click()
    return
  }
  if (e.key === 'Escape') {
    window.groove?.stop()
    window.stopTd27Samples?.()
    window.usbStudio?.stop()
    if (vi.state === 'ready') sendHost('vstPanic')
  }
  if (link.busy || e.target.matches('input,textarea,select,[contenteditable]') || S.tab === 'samples') return
  if (e.ctrlKey && !e.altKey && ['z', 'y', 's'].includes(e.key.toLowerCase())) {
    e.preventDefault()
    act({ z: 'undo', y: 'redo', s: 'save' }[e.key.toLowerCase()], '').catch(err)
  } else if (e.code === 'Space' && S.tab === 'set' && setPlayer.enabled && !e.target.closest('button')) {
    e.preventDefault()
    if (!e.repeat) setPlayer.advance().catch(err)
  } else if (e.code === 'Space' && !e.repeat && S.tab === 'kit') {
    e.preventDefault()
    audition()
  }
})
document.addEventListener('dragstart', (e) => {
  let b = e.target.closest('[data-step]')
  if (!b) return
  dragStep = +b.dataset.step
  e.dataTransfer.setData('text/plain', dragStep)
})
document.addEventListener('dragover', (e) => {
  if (dragStep >= 0 && e.target.closest('[data-step]')) e.preventDefault()
})
document.addEventListener('drop', (e) => {
  let b = e.target.closest('[data-step]')
  if (!b || dragStep < 0) return
  e.preventDefault()
  const to = +b.dataset.step
  listEdit((arr) => arr.splice(to, 0, arr.splice(dragStep, 1)[0]), dragStep, to)
  dragStep = -1
})
document.addEventListener('dragend', () => (dragStep = -1))
window.addEventListener('td27samplenames', () => {
  if (S.tab === 'kit') render()
})
try {
  checkProject(offline)
} catch {
  db = offline = {}
}
render()
window.kitInstruments?.refresh()
window.kitHistory?.start()
