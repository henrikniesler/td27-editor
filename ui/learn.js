'use strict'
// A Note On identifies a TD-27 zone only through the active kit's note map.
// Keep the detected zone distinct from the pad assignment we propose.
function learnPlan(d, from, hit, usePair = true) {
  const head = starts[phys(hit)]
  const index = d.rows.findIndex((r) => r.z === from)
  const split = routingSplit(d, hit)
  const secondary = routingPairs.includes(head) && hit === head + 1
  const legacy = d.rows.some((r) => r.z === hit && (hit === 16 || hit === 17))
  const target = split || legacy || (secondary && usePair) ? hit : head
  if (index < 0 || !routingHeads.includes(head)) return { kind: from === head ? 'same' : 'fixed', target }
  const choice = secondary && !split
  if (from === target) return { kind: 'same', target, choice }
  let source = d
  if (choice && usePair) {
    const mode = routingMode(d, head, true)
    if (!mode.ok) return { kind: 'locked', target }
    source = mode.layout
  }
  const other = d.rows.findIndex((r) => r.z === target)
  const move = routingMove(source, index, target, true)
  if (!move.ok) return { kind: 'locked', target }
  return { kind: other < 0 ? 'move' : 'swap', target, choice, other, next: move.layout }
}
function learnReady(q) {
  return (
    S.live &&
    link.opened &&
    link.verified &&
    S.kit === liveKit &&
    q.kit === S.kit &&
    q.session === guard &&
    q.ch === link.ch
  )
}
// Record only verified live actions. A pad name can be user-supplied, so
// refer to zones by number and never include a dialog, issue or layout.
function learnLog(q, key, facts, status = 'info', step = '2.2') {
  if (!window.rehearsalLog || q !== learnSession || !learnReady(q)) return
  try {
    window.rehearsalLog.event('learn.' + key, { kit: q.kit + 1, guided: !!q.all, ...facts }, status, step)
  } catch {}
}
function learnLabel(d, z) {
  const row = d.rows.find((r) => r.z === z)
  return row ? padLabel(row.name) : pads[phys(z)]
}
function learnOrder(d) {
  return [0, 1, ...d.rows.slice(0, d.nt).map((r) => r.z), 9, ...d.rows.slice(d.nt).map((r) => r.z)]
}
function openPadLearn(row) {
  const nested = Number.isInteger(row)
  if (nested && !validLayout(draft))
    return alert(t('Please name each pad first.', 'Bitte zuerst jedes Pad benennen.'))
  const d = nested ? draft : layout
  const initial = nested ? d.rows[row].z : selectedBase()
  const z = d.rows.some((r) => r.z === initial) || [0, 1, 9].includes(initial) ? initial : (d.rows[0]?.z ?? 1)
  learnSession = { nested, d, z, kit: S.kit, session: guard, ch: link.ch }
  modal(
    t('MIDI Learn', 'Pad anlernen'),
    '<div class="learnGrid"><div class="canvas" id="learnKit"></div><div id="learnReview" hidden></div>' +
      '<aside class="learnPanel"><div id="learnSingle">' +
      btn(
        'learnAll',
        ico('play') + t('Learn all pads', 'Alle Pads anlernen'),
        '',
        'runStart',
        '',
        !learnReady(learnSession),
      ) +
      '<label for="learnTarget">' +
      t('Selected pad', 'Ausgewähltes Pad') +
      '</label><select id="learnTarget"></select></div><div id="learnState" role="status" aria-live="polite"></div></aside></div>' +
      '<div class="row learnFooter">' +
      '<span id="learnPrivacy">' +
      ico('lock', 15) +
      t(
        'Input mapping only. No changes to the TD-27.',
        'Nur die Zuordnung im Editor ändert sich. Das TD-27 bleibt unverändert.',
      ) +
      '</span><span id="learnVoiceStatus" role="status" hidden></span><span class="space"></span>' +
      btn('learnDone', nested ? t('Back to pads', 'Zurück zu Pads') : t('Done', 'Fertig')) +
      '</div>',
    'learnBox',
  )
  padVoice.mount(learnSession)
  paintLearnKit()
}
function endPadLearn(back = false) {
  const q = learnSession
  learnSession = null
  if (!q) return
  padVoice.stop(q)
  if (dlg.open) dlg.close()
  if (back && q.nested) {
    modal(t('Kit layout', 'Kit-Aufbau'), '<div id="layoutPanel"></div>', 'layoutBox')
    layoutRows()
  }
}
function resetLearnHit() {
  const q = learnSession
  if (!q) return
  q.hit = q.issue = q.done = q.reading = null
  paintLearnState()
}
function paintLearnKit() {
  const { d, z } = learnSession
  $('#learnKit').innerHTML = drums(d)
  $('#learnTarget').innerHTML = learnOrder(d)
    .map((x) => opt(x, learnLabel(d, x) + '   ·   ' + zoneText(x), z === x))
    .join('')
  paintLearnState()
}
function paintLearnState() {
  const q = learnSession
  if (!q) return
  const { d, z, hit, done, issue, reading } = q
  padVoice.sync(q)
  const ready = learnReady(q)
  const area = $('#learnState')
  const target = learnLabel(d, z)
  $('#learnSingle').hidden = !!q.all
  $('#learnKit').classList.toggle('guided', !!q.all)
  $('#learnKit').hidden = !!q.all?.review
  $('#learnReview').hidden = !q.all?.review
  if (!q.all?.review) $('#learnReview').replaceChildren()
  $('.learnFooter [data-do="learnDone"]').hidden = !!q.all
  $('#learnTarget').value = z
  $('#learnTarget').disabled = !!reading || !!q.all
  for (const pad of $$('#learnKit [data-zone]')) {
    const active = +pad.dataset.zone === z
    pad.classList.toggle('picked', active)
    pad.classList.toggle('learned', !!q.all?.hits.get(+pad.dataset.zone))
    pad.tabIndex = q.all ? -1 : 0
    pad.classList.toggle('waiting', active && ready && !hit && !done)
    pad.setAttribute('aria-pressed', String(active))
  }
  if (q.all) return paintSequence(q, area)
  function card(title, info, body = '', style = '') {
    area.innerHTML =
      '<div class="learnCard ' + style + '"><h3>' + esc(title) + '</h3><p>' + esc(info) + '</p></div>' + body
  }
  if (!ready) {
    if (!S.live || !link.verified || !link.opened)
      return card(
        t('Connect the TD-27', 'TD-27 verbinden'),
        t(
          'Connect MIDI and read the module. A VSTi input alone does not provide the active note map.',
          'Verbinde MIDI und lies das Modul ein. Ein VSTi-Eingang allein liefert keine aktuelle Notentabelle.',
        ),
        btn('learnConnect', ico('usb') + t('Connect MIDI', 'MIDI verbinden'), '', 'primary'),
      )
    return card(
      t('Select the active kit', 'Aktives Kit auswählen'),
      t(
        'Open the same kit as on the TD-27, then start MIDI Learn again.',
        'Wähle das gleiche Kit wie am TD-27 und öffne „Pad anlernen“ erneut.',
      ),
    )
  }
  const hint =
    '<p class="learnHint">' +
    t(
      'Select a pad in the picture and hit it once on the drum kit.',
      'Wähle ein Pad in der Grafik und schlage es einmal am Schlagzeug an.',
    ) +
    '</p>'
  const retry = btn('learnRetry', ico('reload', 15) + t('Try again', 'Erneut lernen'))
  if (reading) return card(t('Reading MIDI notes…', 'Lese MIDI-Noten…'), 'TD-27  ·  Kit ' + padNum(q.kit + 1))
  if (typeof done === 'number')
    return card(
      t('Inputs applied', 'Eingänge übernommen'),
      done + ' / ' + learnOrder(d).length + t(' pads identified.', ' Pads erkannt.'),
      '<p class="learnHint">' +
        (q.nested
          ? t(
              'Return to the pad list and apply the layout.',
              'Zurück zur Padliste und den Aufbau übernehmen.',
            )
          : t(
              'Save your named layout again to keep these inputs.',
              'Speichere deinen benannten Aufbau erneut, um die Eingänge zu behalten.',
            )) +
        '</p>',
      'ok',
    )
  if (done)
    return card(t('Input assigned', 'Eingang zugeordnet'), target + ' → ' + zoneText(z), hint + retry, 'ok')
  if (issue) return card(issue.title, issue.info, issue.retry ? retry : hint, 'warn')
  if (!hit)
    return card(
      t('Hit ' + target, 'Jetzt ' + target + ' anschlagen'),
      t('Listening on the TD-27', 'Warte auf Anschlag am TD-27') + '  ·  Kit ' + padNum(q.kit + 1),
      hint +
        '<p class="learnHint">' +
        t(
          'For a split input, hit just one of the two pads. If nothing happens, check MIDI transmit and the pad’s note setting on the module.',
          'Bei einem Split nur eines der beiden Pads anschlagen. Keine Reaktion? Prüfe am Modul den MIDI-Versand und die Note des Pads.',
        ) +
        '</p>',
      'armed',
    )
  const { zone, note, ch, vel } = hit
  const p = learnPlan(d, z, zone, hit.pair)
  let description,
    buttons = ''
  if (p.kind === 'same')
    description = t('This pad is already assigned correctly.', 'Dieses Pad ist bereits richtig zugeordnet.')
  else if (p.kind === 'fixed')
    description = t(
      'Kick, snare and hi-hat have fixed inputs. Choose another pad or try again.',
      'Kick, Snare und Hi-Hat sind fest zugeordnet. Wähle ein anderes Pad oder versuche es erneut.',
    )
  else if (p.kind === 'locked')
    description = t('Check the three-zone ride in Kit layout.', 'Prüfe die drei Ride-Zonen im Kit-Aufbau.')
  else {
    description = target + ' → ' + zoneText(p.target)
    if (p.kind === 'swap')
      description +=
        '\n' + t('Swap with ', 'Tausch mit ') + learnLabel(d, d.rows[p.other].z) + ' → ' + zoneText(z)
    buttons = btn('learnUse', ico('check') + t('Use input', 'Eingang übernehmen'), '', 'primary')
  }
  const side =
    routingSplit(d, zone) || (p.choice && hit.pair) ? (routingPairs.includes(zone) ? 'A' : 'B') : ''
  const detail = 'CH ' + (ch + 1) + '   ·   Note ' + note + '   ·   ' + t('Velocity ', 'Anschlag ') + vel
  const choice = p.choice
    ? '<label for="learnPair">' +
      t('Rim hit or second pad?', 'Rand oder zweites Pad?') +
      '</label><select id="learnPair">' +
      opt('split', '2× Mono  ·  B', hit.pair) +
      opt('single', t('One dual-zone pad', 'Ein Pad mit zwei Zonen'), !hit.pair) +
      '</select>'
    : ''
  card(
    zoneText(zone) + (side ? '   ·   ' + side + '  /  2× Mono' : ''),
    detail,
    choice +
      '<p class="learnProposal">' +
      esc(description) +
      '</p><div class="learnActions">' +
      buttons +
      retry +
      '</div>',
    p.kind === 'fixed' || p.kind === 'locked' ? 'warn' : 'ok',
  )
}
function selectLearnTarget(z) {
  if (!learnSession || learnSession.all || link.busy) return
  learnSession.z = z
  resetLearnHit()
}
// Serialize reads with the existing MIDI transport. Re-check the active kit
// around the map and again at confirmation, including when PC transmit is off.
async function withLearnMap(q, action) {
  if (link.busy || !learnReady(q) || q !== learnSession) return
  const token = {}
  q.reading = token
  paintLearnState()
  await busy(t('Reading kit MIDI', 'Lese Kit-MIDI'), async () => {
    const valid = () => q === learnSession && q.reading === token && learnReady(q) && !link.cancel
    const active = async () => {
      const [slot] = await link.request(0, 1)
      if (!valid()) return false
      if (slot === q.kit) return true
      learnLog(q, 'kitChanged', { activeKit: slot + 1 }, 'warn')
      endPadLearn()
      if (kits[slot]) followKit(slot)
      toast(t('Kit changed. Start MIDI Learn again.', 'Kit gewechselt. „Pad anlernen“ erneut öffnen.'))
      return false
    }
    try {
      if (!(await active())) return
      const k = kits[q.kit]
      const b = await link.request(k.m, byAddr.get(k.m).len)
      if (!valid() || !(await active())) return
      if (!full(k.m, b)) throw Error('Kit MIDI')
      action({ [k.m]: b }, k)
    } catch (e) {
      if (valid()) {
        if (!q.issue?.retry) learnLog(q, 'readFailed', { z: q.z }, 'fail')
        link.record(String(e))
        q.hit = null
        q.issue = {
          title: t('MIDI read failed', 'MIDI-Lesefehler'),
          info: t(
            'Check the MIDI connection and Receive Exclusive.',
            'Prüfe die MIDI-Verbindung und Receive Exclusive.',
          ),
          retry: true,
        }
      }
    } finally {
      if (learnSession === q && q.reading === token) {
        q.reading = null
        paintLearnState()
      }
    }
  })
}
function captureLearnHit(note, ch, vel) {
  const q = learnSession
  if (!q || q.hit || q.done || q.reading || (!q.all && q.issue?.retry) || !learnReady(q)) return
  const at = Date.now()
  if (q.all && (q.all.review || at < q.all.readyAt)) return
  link.record('MIDI Learn  ·  CH ' + (ch + 1) + '  ·  Note ' + note + '  ·  v' + vel)
  return withLearnMap(q, (map, k) => {
    const zones = matchHits(map, k, note, ch)
    if (zones.length !== 1) {
      if (!q.issue)
        learnLog(
          q,
          zones.length ? 'ambiguous' : 'unmatched',
          { z: q.z, note, channel: ch + 1, zones },
          'warn',
        )
      if (q.all) q.all.kicks = []
      q.issue = {
        ambiguous: zones.length > 1,
        title: 'CH ' + (ch + 1) + '  ·  Note ' + note,
        info: zones.length
          ? t(
              'Ambiguous. Give each zone a different MIDI note.',
              'Mehrdeutig. Weise jeder Zone eine eigene MIDI-Note zu.',
            ) +
            '\n' +
            zones.map(zoneText).join(' / ')
          : t(
              'No match. Check the kit notes and global MIDI channel.',
              'Keine Zuordnung. Prüfe die Kit-Noten und den globalen MIDI-Kanal.',
            ),
      }
      return
    }
    q.issue = null
    const zone = zones[0]
    if (q.all) return sequenceStrike(q, { zone, note, ch, vel }, at)
    learnLog(q, 'hit', { z: q.z, received: zone, note, channel: ch + 1, velocity: vel })
    q.hit = { zone, note, ch, vel, pair: starts[phys(zone)] !== q.z || routingSplit(q.d, zone) }
  })
}
function commitLearnLayout(q, next, target) {
  if (q.nested) draft = next
  else {
    if (!saveLayout(positionedLayout(next), true)) {
      learnLog(q, 'saveFailed', { z: q.z }, 'fail', '2.4')
      return false
    }
    lastMove = null
    S.mute.clear()
    S.solo.clear()
    choosePad(phys(target), target)
  }
  q.d = q.nested ? draft : layout
  if (!q.all) learnLog(q, 'applied', { z: q.z, target, draft: !!q.nested }, 'pass', '2.4')
  q.z = target
  q.hit = q.issue = null
  q.done = true
  return true
}
function learnAction(a, j) {
  const q = learnSession
  if (a === 'close' || a === 'learnDone') return endPadLearn(true)
  if (q.all || a === 'learnAll') return sequenceAction(q, a, j)
  if (a === 'zonepad' || a === 'pad') return selectLearnTarget(j)
  if (a === 'learnConnect') {
    endPadLearn()
    return ports()
  }
  if (a === 'learnRetry') return resetLearnHit()
  if (a !== 'learnUse' || !q.hit) return
  const hit = q.hit
  return withLearnMap(q, (map, k) => {
    const zones = matchHits(map, k, hit.note, hit.ch)
    if (zones.length !== 1 || zones[0] !== hit.zone || q.d !== (q.nested ? draft : layout)) {
      learnLog(q, 'mappingChanged', { z: q.z, zones }, 'warn', '2.4')
      q.hit = null
      q.issue = {
        title: t('Mapping changed', 'Zuordnung geändert'),
        info: t('Hit the pad again.', 'Schlage das Pad erneut an.'),
      }
      return
    }
    const p = learnPlan(q.d, q.z, hit.zone, hit.pair)
    if (p.next && commitLearnLayout(q, p.next, p.target)) paintLearnKit()
  })
}
document.addEventListener('change', (e) => {
  if (!learnSession || link.busy) return
  if (e.target.id === 'learnTarget') selectLearnTarget(+e.target.value)
  if (e.target.id === 'learnPair' && learnSession.hit) {
    learnSession.hit.pair = e.target.value === 'split'
    paintLearnState()
  }
})
document.addEventListener(
  'cancel',
  (e) => {
    if (learnSession && e.target === dlg) {
      e.preventDefault()
      endPadLearn(true)
    }
  },
  true,
)
