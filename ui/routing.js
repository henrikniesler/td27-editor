'use strict'
// Editor layout only. Inputs use TD-27 zone IDs. The fixed pads and the
// three-zone ride stay intact. Splits describe analogue adapters and leave
// digital pad assignments and trigger settings on the module untouched.
const triggerLoom = new Map([
  [0, 'KIK'],
  [1, 'SNR'],
  [3, 'T1'],
  [5, 'T2'],
  [7, 'T3'],
  [9, 'HH + HHC'],
  [11, 'CR1'],
  [15, 'RD + RDB'],
])
const triggerJacks = [22, 20, 18, 13]
const triggerSocket = (h) => pads[phys(h)].toUpperCase()
const triggerLead = (h) => triggerLoom.get(h) ?? triggerSocket(h)
const routingHeads = Object.freeze([3, 5, 7, 11, 13, 15, 18, 20, 22])
const routingPairs = Object.freeze(routingHeads.filter((z) => z !== 15))
const routingCableHeads = Object.freeze([0, 1, 9, ...routingHeads])
const routingCableModes = Object.freeze(['mono', 'stereo', 'usb1', 'usb2', 'usb3'])

// An old layout has no splits array. Even a lone rim in one of those layouts
// signifies a split. New layouts can also retain an empty or head-only split.
function routingSplit(d, z) {
  const head = routingPairs.find((h) => z === h || z === h + 1)
  if (head === undefined) return false
  if (d.splits !== undefined) return Array.isArray(d.splits) && d.splits.includes(head)
  return d.rows.some((r) => r.z === head + 1)
}

// Cables belong to physical inputs, even while a socket has no layout row.
// Both sides of a splitter share one connection, inferred from routing.
function cableMode(d, h) {
  if (!routingCableHeads.includes(h)) return ''
  return routingSplit(d, h) ? 'split' : (d.cables?.[h] ?? '')
}
function cableSet(d, h, mode) {
  if (!routingCableHeads.includes(h) || !routingValid(d)) return false
  const cables = { ...d.cables }
  if (mode === '') delete cables[h]
  else {
    if (!routingCableModes.includes(mode) || routingSplit(d, h)) return false
    if (mode.startsWith('usb') && cables[h] !== mode && Object.values(cables).includes(mode)) return false
    cables[h] = mode
  }
  if (Object.keys(cables).length) d.cables = cables
  else delete d.cables
  return true
}

// Additional routing check for validLayout. Names may be temporarily blank
// while the user is editing a draft. Validate them when the layout is saved.
function routingValid(d) {
  if (!Array.isArray(d?.rows)) return false
  if (d.splits !== undefined) {
    if (!Array.isArray(d.splits) || new Set(d.splits).size !== d.splits.length) return false
    for (const z of d.splits) if (!routingPairs.includes(z)) return false
  }
  const used = new Set()
  for (const row of d.rows) {
    const z = row?.z
    if (used.has(z)) return false
    used.add(z)
    if (routingHeads.includes(z) || z === 16 || z === 17) continue
    if (!Number.isInteger(z) || !routingPairs.includes(z - 1) || !routingSplit(d, z)) return false
  }
  if (d.cables !== undefined) {
    if (Object.prototype.toString.call(d.cables) !== '[object Object]') return false
    const usb = new Set()
    for (const [key, mode] of Object.entries(d.cables)) {
      const h = Number(key)
      if (String(h) !== key || !routingCableHeads.includes(h) || routingSplit(d, h)) return false
      if (!routingCableModes.includes(mode) || usb.has(mode)) return false
      if (mode.startsWith('usb')) usb.add(mode)
    }
  }
  return true
}

function routingNormalize(d) {
  const copy = structuredClone(d)
  // Keep the property order stable for comparison with saved presets.
  delete copy.splits
  copy.splits = routingPairs.filter((z) => routingSplit(d, z))
  return copy
}

// A legacy ride edge or bell assignment remains readable and can be moved
// elsewhere, but no new pad can take any part of that ride until it is clear.
function routingZones(d) {
  const legacyRide = d.rows.some((r) => r.z === 16 || r.z === 17)
  return routingHeads.flatMap((z) => {
    if (z === 15 && legacyRide) return []
    return routingSplit(d, z) ? [z, z + 1] : [z]
  })
}

function routingFree(d, preferred = [], allowSplit = false) {
  const used = new Set(d.rows.map((r) => r.z))
  const zones = routingZones(d)
  const free = [...preferred, ...routingHeads, ...zones].find((z) => zones.includes(z) && !used.has(z))
  if (free !== undefined) return free
  if (allowSplit !== true) return null
  // For explicit expansion beyond the current capacity. The caller must
  // enable the corresponding split before inserting the new row.
  // Only an explicit split may replace a known cable.
  const rims = routingPairs.filter((h) => !cableMode(d, h)).map((h) => h + 1)
  return [...preferred, ...rims].find((z) => rims.includes(z) && !used.has(z)) ?? null
}

function routingMode(d, head, split) {
  if (!routingValid(d) || typeof split !== 'boolean') return { ok: false, error: 'invalid' }
  if (!routingPairs.includes(head)) return { ok: false, error: 'locked' }
  const index = d.rows.findIndex((r) => r.z === head + 1)
  if (!split && index !== -1 && d.rows.some((r) => r.z === head))
    return { ok: false, error: 'merge', index }
  const layout = routingNormalize(d)
  if (split && layout.cables?.[head]) cableSet(layout, head, '')
  layout.splits = routingPairs.filter((z) => (z === head ? split : layout.splits.includes(z)))
  // If only the second pad remains, promote it to the whole input.
  if (!split && index !== -1) layout.rows[index].z = head
  return { ok: true, layout }
}

function routingMove(d, i, z, allowSwap = false) {
  if (!routingValid(d) || !Number.isInteger(i) || i < 0 || i >= d.rows.length || !Number.isInteger(z))
    return { ok: false, error: 'invalid' }
  const from = d.rows[i].z
  if (from === z) return { ok: true, layout: routingNormalize(d) }
  const zones = routingZones(d)
  if (!zones.includes(z))
    return { ok: false, error: routingPairs.includes(z - 1) ? 'split' : 'locked' }
  const index = d.rows.findIndex((r) => r.z === z)
  if (index !== -1) {
    if (!zones.includes(from)) return { ok: false, error: 'locked' }
    if (allowSwap !== true) return { ok: false, error: 'occupied', index }
  }
  const layout = routingNormalize(d)
  if (index !== -1) layout.rows[index].z = from
  layout.rows[i].z = z
  return { ok: true, layout }
}
