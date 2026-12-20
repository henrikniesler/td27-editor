'use strict'
// A passive view of received TD-27 data. Never consult the selected editor
// slot, demo blocks, preview velocity or fallback notes for module values.
window.moduleDisplay = (() => {
  const saved = pref('moduleDisplay', {})
  let pinned = saved.pinned === true,
    large = saved.large === true,
    active = pinned,
    x = Number.isFinite(saved.x) ? saved.x : 14,
    y = Number.isFinite(saved.y) ? saved.y : null,
    panel,
    displayedKit,
    drag,
    hit
  const field = (name) => panel.querySelector('[data-md="' + name + '"]')
  const label = (name, value) => (field(name).textContent = value)
  const save = () => savePref('moduleDisplay', { pinned, large, x, y })
  const connected = () => S.live && link.opened && link.verified
  const slot = () => (connected() && Number.isInteger(liveKit) ? kits[liveKit] : null)

  function position(left = x, top = y) {
    if (!active || !panel) return
    const width = panel.offsetWidth,
      height = panel.offsetHeight
    x = clamp(left, 0, innerWidth - width)
    // Leave the bottom status bar and the display toggle reachable.
    y = clamp(top ?? innerHeight - height - 46, 0, innerHeight - height - 38)
    panel.style.left = x + 'px'
    panel.style.top = y + 'px'
  }

  function build() {
    panel = document.createElement('aside')
    panel.id = 'moduleDisplay'
    panel.innerHTML = `
      <div class="mdBar">
        <div data-md="handle" tabindex="0">${ico('move', 15)}<strong>TD-27</strong><span data-md="status"></span></div>
        <button type="button" data-md="pin">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M5 4h14l-3 3v5l3 3H5l3-3V7zM12 15v7"/></svg>
        </button>
        <button type="button" data-md="size">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6"/></svg>
        </button>
        <button type="button" data-md="close">${ico('close', 16)}</button>
      </div>
      <div class="mdScreen">
        <div class="mdKit"><b data-md="number"></b><div><strong data-md="name"></strong><span data-md="subtitle"></span></div></div>
        <div class="mdDetails"><span data-md="tempo"></span><span data-md="volume"></span><span data-md="brush"></span></div>
        <div class="mdHit"><strong data-md="pad"></strong><span data-md="zone"></span></div>
        <div class="mdNote"><span data-md="note"></span><span data-md="velocity"></span></div>
        <div class="mdMeter"><div data-md="fill"></div></div>
      </div>`
    document.body.appendChild(panel)
    const handle = field('handle')
    handle.onpointerdown = (e) => {
      if (drag || e.button !== 0) return
      handle.setPointerCapture(e.pointerId)
      drag = { id: e.pointerId, dx: e.clientX - x, dy: e.clientY - y }
    }
    handle.onpointermove = (e) => {
      if (drag?.id === e.pointerId) position(e.clientX - drag.dx, e.clientY - drag.dy)
    }
    handle.onlostpointercapture = () => {
      drag = null
      save()
    }
    panel.onkeydown = (e) => {
      // Don't let Space on a panel control trigger the editor's pad preview.
      e.stopPropagation()
      if (e.key === 'Escape') close()
      if (e.target !== handle) return
      const step = e.shiftKey ? 40 : 10,
        arrows = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
      if (!Object.hasOwn(arrows, e.key)) return
      e.preventDefault()
      const [dx, dy] = arrows[e.key]
      position(x + dx, y + dy)
      save()
    }
    field('pin').onclick = () => {
      pinned = !pinned
      refresh()
      save()
    }
    field('size').onclick = () => {
      large = !large
      refresh()
      save()
    }
    field('close').onclick = close
    window.addEventListener('resize', () => position())
  }

  function caption(control, title, pressed) {
    const button = field(control)
    button.title = title
    button.setAttribute('aria-label', title)
    if (pressed !== undefined) button.setAttribute('aria-pressed', String(pressed))
  }

  function kitInfo(k) {
    displayedKit = k
    const online = connected(),
      common = k && full(k.c, hw[k.c]) ? hw[k.c] : null
    panel.classList.toggle('mdOnline', online)
    label(
      'status',
      online
        ? link.arm
          ? t('Write enabled', 'Schreibzugriff')
          : t('Read only', 'Lesemodus')
        : t('Live display', 'Live-Anzeige'),
    )
    label('number', k ? padNum(liveKit + 1) : '—')
    label(
      'name',
      common ? textAt(common) || '—' : !online ? 'Offline' : t('Waiting for kit', 'Warte auf Kit'),
    )
    label(
      'subtitle',
      common ? textAt(common, 16, 1, 12) : !online ? t('Connect your TD-27', 'TD-27 verbinden') : '—',
    )
    const bpm = common && val(common, 46, 4),
      volume = common && val(common, 28, 4, true)
    label(
      'tempo',
      'Tempo  ' +
        (!common
          ? '—'
          : common[45] === 0
            ? 'Global'
            : common[45] === 1 && bpm >= 20 && bpm <= 260
              ? bpm + ' BPM'
              : '—'),
    )
    label(
      'volume',
      'Kit  ' +
        (!common || volume < -601 || volume > 60
          ? '—'
          : volume === -601
            ? '−∞ dB'
            : (volume / 10).toFixed(1) + ' dB'),
    )
    label('brush', common?.[42] === 1 ? t('Brush', 'Besen') : '')
  }

  function showHit() {
    const k = slot()
    if (!k || hit?.slot !== k || hit?.session !== guard) hit = null
    let pad = connected() && k ? t('Waiting for hit', 'Warte auf Schlag') : '—',
      zone = ''
    if (hit) {
      const { hits } = hit
      if (hits.length === 1) {
        const z = hits[0]
        // A lone split side must not inherit the name of its neighbour.
        pad = routingSplit(layout, z) && !layout.rows.some((r) => r.z === z) ? pads[phys(z)] : nameZ(z)
        zone = zoneText(z)
      } else pad = hits.length ? t('Ambiguous pad', 'Pad mehrdeutig') : t('Unknown pad', 'Pad unbekannt')
    }
    label('pad', pad)
    label('zone', zone)
    label('note', hit ? 'Note ' + hit.note + ' · CH ' + (hit.ch + 1) : 'Note —')
    label('velocity', t('Velocity ', 'Anschlag ') + (hit?.velocity ?? '—'))
    field('fill').style.width = ((hit?.velocity || 0) / 127) * 100 + '%'
  }

  function refresh() {
    for (const button of $$('[aria-controls="moduleDisplay"]'))
      button.setAttribute('aria-pressed', String(active))
    if (!active) return
    if (!panel) build()
    panel.hidden = false
    panel.classList.toggle('mdLarge', large)
    panel.setAttribute('aria-label', t('TD-27 live display', 'TD-27 Live-Anzeige'))
    caption('handle', t('Move by dragging or using arrow keys', 'Mit Maus oder Pfeiltasten verschieben'))
    caption('pin', t('Keep open on startup', 'Beim Start geöffnet lassen'), pinned)
    caption('size', large ? t('Compact view', 'Kompakte Ansicht') : t('Expand', 'Vergrößern'), large)
    caption('close', t('Close display', 'Anzeige schließen'))
    kitInfo(slot())
    showHit()
    position()
  }
  function midi(note, ch, velocity) {
    const k = slot()
    if (!active || !panel || !k || !okBytes([note, ch, velocity]) || ch > 15 || !velocity) return
    // Keep the mapping at the time of the hit even if the user reassigns a note.
    hit = { note, ch, velocity, session: guard, slot: k, hits: matchHits(hw, k, note, ch) }
    if (k !== displayedKit) refresh()
    else showHit()
  }
  function close() {
    if (!active) return
    active = pinned = false
    hit = drag = null
    if (panel) panel.hidden = true
    save()
    refresh()
  }
  function toggle() {
    if (active) return close()
    active = true
    refresh()
  }
  return {
    toggle,
    refresh,
    midi,
    close,
    get active() {
      return active
    },
  }
})()
