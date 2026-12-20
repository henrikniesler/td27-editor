'use strict'
// A run addresses each pad by its zone at the start. Only the preview may
// swap assignments, so a change to Tom 1 can never redirect a later prompt.
function newSequence(d, home) {
  return {
    base: structuredClone(d),
    home,
    order: learnOrder(d),
    hits: new Map(),
    review: false,
    fixing: false,
    readyAt: 0,
    kicks: [],
  }
}
function sequencePlan(run) {
  let next = run.base
  const byPad = new Map(),
    pending = []
  for (const z of run.order) {
    const hit = run.hits.get(z)
    const row = run.base.rows.findIndex((r) => r.z === z)
    byPad.set(z, row)
    if (!hit) continue
    if (hit.choice && hit.pair == null) pending.push(z)
    const from = row < 0 ? z : next.rows[row].z
    const plan = learnPlan(next, from, hit.zone, hit.pair !== false)
    if (plan.target !== hit.target || (!plan.next && plan.kind !== 'same')) return null
    if (plan.next) next = plan.next
  }
  const targets = new Map()
  for (const [z, row] of byPad) {
    const to = row < 0 ? z : next.rows[row].z
    if (run.hits.has(z) && run.hits.get(z).target !== to) return null
    targets.set(z, to)
  }
  return validLayout(next) ? { next, targets, pending } : null
}
function sequenceStep(q, z, skipped = false) {
  const run = q.all
  run.skipped = skipped
  run.review = z === undefined
  q.z = z ?? run.home
  q.issue = null
  run.kicks = []
}
function sequenceAdvance(q, hit, at) {
  const run = q.all
  const i = run.order.indexOf(q.z)
  if (hit) run.hits.set(q.z, hit)
  else run.hits.delete(q.z)
  if (hit)
    learnLog(q, 'hit', {
      z: q.z,
      received: hit.zone,
      note: hit.note,
      channel: hit.ch + 1,
      velocity: hit.vel,
      cableChoice: hit.choice,
    })
  else learnLog(q, 'skipped', { z: q.z }, 'warn')
  // Suppress a rebound or cross-trigger from the last pad.
  run.readyAt = at + 400
  sequenceStep(q, run.fixing ? undefined : run.order[i + 1], !hit)
  if (run.review) {
    const pending = [...run.hits.values()].filter((h) => h.choice && h.pair == null).length
    learnLog(
      q,
      'review',
      { identified: run.hits.size, total: run.order.length, pending },
      run.hits.size < run.order.length || pending ? 'warn' : 'info',
    )
  }
  run.fixing = false
}
function sequenceStrike(q, hit, at) {
  const run = q.all
  // Only a previously verified kick can act as a hands-free skip command.
  const kick = run.hits.get(0)
  if (q.z !== 0 && hit.zone === 0 && kick && kick.ch === hit.ch && kick.note === hit.note) {
    run.kicks = run.kicks.filter((x) => at - x <= 1900)
    run.kicks.push(at)
    run.readyAt = at + 115
    if (run.kicks.length === 3) sequenceAdvance(q, null, at)
    return
  }
  run.kicks = []
  const p = learnPlan(run.base, q.z, hit.zone)
  const warn = (info) => {
    q.issue = { title: zoneText(hit.zone), info }
  }
  if (p.kind === 'fixed' || p.kind === 'locked')
    return warn(t('Wrong input. Hit the highlighted pad.', 'Falscher Eingang. Spiele das markierte Pad.'))
  // Reserve the secondary zone until the player confirms its cable type
  // in the review. Do not interrupt a sequence for a new splitter.
  const used = [...run.hits].find(([z, other]) => z !== q.z && other.target === p.target)
  if (used) return warn(t('Already learned for ', 'Schon erkannt für ') + learnLabel(run.base, used[0]) + '.')
  sequenceAdvance(q, { ...hit, target: p.target, choice: !!p.choice, pair: p.choice ? null : true }, at)
}
function sequenceAction(q, a, j) {
  if (link.busy || q.reading) return
  const run = q.all
  if (a === 'learnAll' && !run && learnReady(q)) {
    q.all = newSequence(q.d, q.z)
    learnLog(q, 'start', { zones: q.all.order.slice() })
    q.z = q.all.order[0]
    return resetLearnHit()
  }
  if (!run) return
  if (a === 'learnStop') {
    learnLog(q, 'discarded', { identified: run.hits.size, total: run.order.length })
    q.z = run.home
    q.all = null
    return resetLearnHit()
  }
  if (run.review) {
    if (a === 'learnApplyAll') return applySequence(q)
    if (a !== 'learnRedo' || !run.order.includes(j)) return
    run.fixing = true
    sequenceStep(q, j)
  } else if (a === 'learnSkip') sequenceAdvance(q, null, 0)
  else if (a === 'learnBack') {
    const i = run.order.indexOf(q.z)
    if (run.fixing) {
      run.fixing = false
      sequenceStep(q)
    } else if (i > 0) {
      run.hits.delete(run.order[i - 1])
      sequenceStep(q, run.order[i - 1])
    }
  } else return
  run.readyAt = 0
  paintLearnState()
}
function applySequence(q) {
  const run = q.all,
    plan = sequencePlan(run)
  if (!run.review || !run.hits.size || !plan || plan.pending.length) return
  return withLearnMap(q, (map, kit) => {
    if (q.all !== run || !run.review || !sameLayout(run.base, q.nested ? draft : layout)) {
      learnLog(q, 'layoutChanged', {}, 'warn', '2.4')
      q.issue = {
        title: t('Layout changed', 'Aufbau geändert'),
        info: t('Restart MIDI Learn.', 'Starte „Pad anlernen“ erneut.'),
      }
      return
    }
    for (const [z, hit] of run.hits) {
      const zones = matchHits(map, kit, hit.note, hit.ch)
      if (zones.length !== 1 || zones[0] !== hit.zone) {
        learnLog(q, 'mappingChanged', { z, zones }, 'warn', '2.4')
        run.fixing = true
        sequenceStep(q, z)
        q.issue = {
          title: t('Mapping changed', 'Zuordnung geändert'),
          info: t('Hit this pad again.', 'Dieses Pad erneut anschlagen.'),
        }
        return
      }
    }
    if (!commitLearnLayout(q, plan.next, plan.targets.get(run.home))) return
    learnLog(
      q,
      'applied',
      {
        draft: !!q.nested,
        identified: run.hits.size,
        zones: run.order.slice(),
        targets: run.order.map((z) => plan.targets.get(z)),
      },
      'pass',
      '2.4',
    )
    q.all = null
    q.done = run.hits.size
    paintLearnKit()
  })
}
document.addEventListener('change', (e) => {
  const q = learnSession,
    run = q?.all,
    zone = e.target.dataset?.learnCable
  if (!run?.review || zone === undefined || q.reading || link.busy) return
  const hit = run.hits.get(+zone)
  if (!hit?.choice) return
  const pair = e.target.value === 'split' ? true : e.target.value === 'single' ? false : null
  hit.pair = pair
  hit.target = pair === false ? starts[phys(hit.zone)] : hit.zone
  paintLearnState()
})
function sequenceReview(q, area) {
  const run = q.all,
    plan = sequencePlan(run),
    n = run.hits.size
  const review = $('#learnReview')
  const rows = run.order.map((z) => {
    const hit = run.hits.get(z),
      to = plan?.targets.get(z) ?? hit?.target ?? z
    const name = learnLabel(run.base, z)
    const status = hit ? ico('check', 16) : '–'
    const cable = hit?.choice
      ? '<select aria-label="' +
        esc(name) +
        '" data-learn-cable="' +
        z +
        '"' +
        (q.reading ? ' disabled' : '') +
        '>' +
        opt('', t('Choose cable', 'Kabel wählen'), hit.pair == null) +
        opt('split', '2× Mono · B', hit.pair === true) +
        opt('single', t('One pad', 'Ein Pad'), hit.pair === false) +
        '</select>'
      : !hit
        ? t('Skipped', 'Übersprungen')
        : routingSplit(plan?.next ?? run.base, to)
          ? '2× Mono · ' + (routingPairs.includes(to) ? 'A' : 'B')
          : 'CH ' + (hit.ch + 1) + ' · ' + hit.note
    return (
      '<div class="runRow' +
      (hit ? ' heard' : '') +
      (z === to ? '' : ' changed') +
      '">' +
      '<b>' +
      status +
      esc(name) +
      '</b><span>' +
      zoneText(z) +
      '</span><strong>' +
      zoneText(to) +
      '</strong><span>' +
      cable +
      '</span>' +
      btn('learnRedo', ico('reload', 15), z, 'plain', t('Repeat ', 'Wiederholen · ') + name, !!q.reading) +
      '</div>'
    )
  })
  review.innerHTML =
    '<div class="runRow runHeader"><b>Pad</b><span>' +
    t('Current', 'Bisher') +
    '</span><span>' +
    t('Proposed', 'Vorschlag') +
    '</span><span>' +
    t('Detection', 'Erkennung') +
    '</span></div>' +
    rows.join('')
  const displaced = plan && run.order.some((z) => !run.hits.has(z) && z !== plan.targets.get(z))
  const message = q.reading
    ? t('Checking kit…', 'Prüfe Kit…')
    : q.issue
      ? q.issue.title + ' · ' + q.issue.info
      : !plan
        ? t(
            'Two pads cannot share a zone. Check cable choices and repeat affected pads.',
            'Zwei Pads belegen dieselbe Zone. Prüfe die Kabelwahl oder lerne die Pads erneut an.',
          )
        : plan.pending.length
          ? t(
              'Choose the cable type for each new rim or edge hit.',
              'Wähle für jeden neuen Randtreffer den Kabeltyp.',
            )
          : displaced
            ? t(
                'A swap also moves a skipped pad. Check the highlighted inputs.',
                'Ein Tausch verschiebt auch ein übersprungenes Pad. Prüfe die markierten Eingänge.',
              )
            : ''
  area.innerHTML =
    '<div class="runCaption">' +
    t('Review inputs', 'Eingänge prüfen') +
    '</div><h3 class="runCount">' +
    n +
    ' / ' +
    run.order.length +
    '</h3>' +
    '<p class="learnHint">' +
    t(
      'Pads identified. Use the arrow beside a pad to repeat just that step.',
      'Pads erkannt. Mit dem Pfeil neben einem Pad wiederholst du nur diesen Schritt.',
    ) +
    '</p>' +
    (message ? '<p class="runNote">' + esc(message) + '</p>' : '') +
    btn(
      'learnApplyAll',
      ico('check') + t('Apply inputs', 'Eingänge übernehmen'),
      '',
      'primary',
      '',
      !!q.reading || !n || !plan || !!plan.pending.length,
    )
}
function paintSequence(q, area) {
  const run = q.all,
    i = run.order.indexOf(q.z),
    name = (z) => esc(learnLabel(run.base, z))
  if (run.review) sequenceReview(q, area)
  else {
    const next = run.order[i + 1],
      previous = run.order[i - 1],
      last = run.hits.get(previous)
    const badge = run.fixing ? t('Repeat pad', 'Pad wiederholen') : t('Learn all pads', 'Alle Pads anlernen')
    const after = run.fixing || next === undefined ? t('Review inputs', 'Eingänge prüfen') : name(next)
    const marks = run.order
      .map((z) => '<i class="' + (z === q.z ? 'current' : run.hits.has(z) ? 'complete' : '') + '"></i>')
      .join('')
    let feedback = ''
    if (q.issue)
      feedback = '<div class="runNote"><b>' + esc(q.issue.title) + '</b> · ' + esc(q.issue.info) + '</div>'
    else if (run.kicks.length)
      feedback =
        '<div class="runNote">Kick ' +
        run.kicks.length +
        ' / 3 · ' +
        t('Skip pad', 'Pad überspringen') +
        '</div>'
    else if (i > 0 && !run.fixing)
      feedback =
        '<div class="runLast">' +
        (last ? ico('check', 16) : '–') +
        name(previous) +
        ' · ' +
        (last ? zoneText(last.zone) : t('Skipped', 'Übersprungen')) +
        '</div>'
    area.innerHTML =
      '<div class="runCaption">' +
      badge +
      '<b>' +
      (i + 1) +
      ' / ' +
      run.order.length +
      '</b></div>' +
      '<div class="runProgress">' +
      marks +
      '</div><div class="runPrompt"><div>' +
      (q.reading ? t('Checking…', 'Prüfe…') : t('Hit now', 'Jetzt anschlagen')) +
      '</div><h3>' +
      name(q.z) +
      '</h3></div>' +
      '<div class="runNext">' +
      ico('right') +
      t('Next', 'Danach') +
      '<strong>' +
      after +
      '</strong></div>' +
      feedback +
      '<p class="learnHint">' +
      t('Hit the highlighted pad once.', 'Spiele das markierte Pad einmal.') +
      (q.z && run.hits.has(0)
        ? ' ' + t('To skip, play three quick kicks.', 'Zum Überspringen dreimal schnell die Kick spielen.')
        : '') +
      '</p>' +
      '<div class="runNav">' +
      btn(
        'learnBack',
        ico('left', 15) + t('Back', 'Zurück'),
        '',
        '',
        '',
        !!q.reading || (!i && !run.fixing),
      ) +
      btn('learnSkip', t('Skip', 'Überspringen') + ico('right', 15), '', '', '', !!q.reading) +
      '</div>'
  }
  area.insertAdjacentHTML(
    'beforeend',
    btn('learnStop', t('Discard run', 'Durchlauf verwerfen'), '', 'plain', '', !!q.reading),
  )
}
