'use strict'
// node tests/studio-files.cjs — real editor, preset and transfer code with
// an in-memory native file bridge and a simulated TD-27.
const assert = require('node:assert/strict')
const { File } = require('node:buffer')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const active = { name: 'Live drums', classId: 'B'.repeat(32), digest: 'd'.repeat(64) }
const saved = { name: 'Saved drums', classId: 'c'.repeat(32), digest: 'e'.repeat(64) }
const missingId = 'f'.repeat(32)
const localAudio = { volume: 27, latency: 12 }

function fixture() {
  const records = new Map(),
    prefs = {},
    calls = [],
    listeners = [],
    confirms = [],
    transfers = []
  let version = 0,
    onRead,
    omitEntry
  const key = (kind, name) => kind + '/' + name.normalize('NFC').toLowerCase()
  const get = (kind, name) => records.get(key(kind, name))
  const entries = () => [...records.values()].map((item) => ({ ...item.entry }))
  function host(m) {
    calls.push(structuredClone(m))
    assert.equal(m.cmd, 'studioFiles', 'shared files cannot launch a plug-in directly')
    const reply = { type: 'studioReply', request: m.request }
    if (m.op === 'index') {
      reply.result = {
        entries: entries().filter((e) => e.name !== omitEntry),
        folder: 'Memory',
        isDefault: false,
        skipped: 0,
        folderError: '',
      }
    } else {
      const kind = m.op === 'recall' ? 'layout' : m.kind
      assert(['kit', 'layout'].includes(kind))
      const current = get(kind, m.name)
      if ((current?.entry.revision ?? '') !== m.revision) {
        reply.error = 'File changed'
        reply.code = 'conflict'
      } else if (m.op === 'save' && m.id === missingId) {
        reply.error = 'Missing local preset'
        reply.code = 'preset'
      } else if (m.op === 'save') {
        assert.equal(typeof m.json, 'string')
        const data = JSON.parse(m.json)
        const mode = m.mode ?? 'none'
        if (m.kind === 'kit') assert.equal(mode, 'none')
        else {
          // Only the native side can attach an instrument to a clean layout.
          assert.deepEqual(Object.keys(data).sort(), ['format', 'layout'])
          assert.equal(data.format, 'TD27-Layout/1')
          assert(['none', 'keep', 'live', 'local'].includes(mode))
          assert(!data.layout.instrument)
        }
        if (mode === 'local') assert.match(m.id, /^[a-f0-9]{32}$/)
        else assert(!m.id)
        const entry = {
          kind: m.kind,
          name: m.name,
          revision: (++version).toString(16).padStart(64, '0'),
          updated: Date.now(),
        }
        if (mode !== 'none') {
          const instrument = mode === 'live' ? active : mode === 'local' ? saved : current.entry.instrument
          entry.instrument = { ...instrument }
          data.format = 'TD27-Layout/2'
          data.instrument = entry.instrument
        }
        records.set(key(m.kind, m.name), { entry, json: JSON.stringify(data) })
        reply.result = structuredClone(entry)
      } else if (m.op === 'recall') {
        assert(current.entry.instrument)
        reply.result = true
      } else {
        assert.equal(m.op, 'read')
        reply.result = current.json
        onRead?.()
      }
    }
    queueMicrotask(() => listeners.forEach((cb) => cb({ data: reply })))
  }
  const dialog = () => ({
    open: false,
    addEventListener() {},
    replaceChildren() {},
    close() {
      this.open = false
    },
    showModal() {
      this.open = true
    },
    classList: { contains: () => false },
  })
  const panels = { '#studioFiles': dialog(), '#layoutLibrary': dialog(), '#dialog': dialog() }
  panels['[data-do=arrangeUndo]'] = {}
  const c = vm.createContext({
    console,
    structuredClone,
    File,
    document: { querySelector: (q) => panels[q] || null, querySelectorAll: () => [], addEventListener() {} },
    dlg: panels['#dialog'],
    addEventListener() {},
    chrome: {
      webview: {
        postMessage: host,
        addEventListener(type, cb) {
          assert.equal(type, 'message')
          listeners.push(cb)
        },
      },
    },
    localStorage: {
      getItem: (k) => prefs[k] ?? null,
      setItem(k, v) {
        prefs[k] = String(v)
      },
    },
    setTimeout(cb, ms) {
      if (ms < 1000) queueMicrotask(cb)
    },
    clearTimeout() {},
    requestAnimationFrame: () => 1,
    confirm(q) {
      confirms.push(q)
      return true
    },
    trackTransfer(file) {
      assert(file instanceof File)
      assert.match(file.name, /\.td27kit$/i)
      assert(!panels['#studioFiles'].open && !panels['#layoutLibrary'].open)
      transfers.push(file)
    },
  })
  c.window = c
  const run = (text) => vm.runInContext(text, c)
  function script(name) {
    const filename = name + '.js'
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', filename), 'utf8'), c, { filename })
  }
  for (const name of [
    'names',
    'params',
    'engine',
    'visual',
    'editor',
    'transfer',
    'views',
    'routing',
    'layout',
    'arrange',
    'presets',
    'live',
  ])
    script(name)
  run(`render=renderStatus=toast=()=>{}
    const realTransfer=transferKit
    transferKit=file=>{ trackTransfer(file); return realTransfer(file) }
    S.kit=2
    prep()`)
  const { link, S } = run('({link,S})')
  Object.assign(run('vi'), localAudio)
  link.send = link.request = () => assert.fail('Unexpected MIDI during local file operation')
  script('studio')
  const api = run('studioFiles')
  return {
    api,
    link,
    S,
    prefs,
    calls,
    panels,
    transfers,
    confirms,
    get,
    entries,
    run,
    duringRead(cb) {
      onRead = cb
    },
    omitFromIndex(name) {
      omitEntry = name
    },
  }
}

async function kits() {
  const { api, run, get, entries, S } = fixture()
  await api.index()
  run('commit([[K().common[1],0,pack(2,-17)]]);Object.assign(db,makeKit(3))')
  const original = structuredClone(run('subset(db,K().all)'))
  await api.save('kit', 'Live')
  const { entry, json } = get('kit', 'Live')
  assert.deepEqual(JSON.parse(json), { format: 'TD27-Studio/1', slot: 2, source: 'demo', blocks: original })
  run('changeContext(99,"kit")')
  assert(await api.load(entry))
  assert.equal(S.kit, 99)
  assert.deepEqual(structuredClone(run('subset(db,K().all)')), structuredClone(run('relocate(db,2,99)')))
  assert.deepEqual(structuredClone(run('subset(db,kits[2].all)')), original)
  run('commit([[K().common[1],0,pack(2,7)]])')
  await api.save('kit', 'Live', entry.revision)
  const newer = get('kit', 'Live')
  assert.notEqual(newer.entry.revision, entry.revision)
  await assert.rejects(api.save('kit', 'Live', entry.revision))
  assert.equal(entries().length, 1)
  const broken = JSON.parse(newer.json)
  delete broken.blocks[run('K().m')]
  newer.json = JSON.stringify(broken)
  const before = structuredClone(run('db'))
  await assert.rejects(api.load(newer.entry))
  assert.deepEqual(structuredClone(run('db')), before)
  console.log('PASS | edited kit only, offline relocation, stale overwrite and incomplete file protection')
}

async function importKits() {
  const { api, run, get, entries, omitFromIndex } = fixture()
  run('Object.assign(offline,makeKit(3),makeKit(4));delete offline[kits[4].m]')
  const before = structuredClone(run('offline'))
  assert.deepEqual({ ...(await api.importKits()) }, { copied: 2, skipped: 0 })
  assert.equal(entries().length, 2)
  const snapshots = entries().map(({ kind, name }) => JSON.parse(get(kind, name).json))
  assert.deepEqual(
    snapshots.map((k) => k.slot),
    [2, 3],
  )
  for (const kit of snapshots)
    assert.deepEqual(kit.blocks, structuredClone(run('subset(offline,kits[' + kit.slot + '].all)')))
  assert.deepEqual(structuredClone(run('offline')), before)
  const original = entries()
  // The host may have received another file after returning the index.
  omitFromIndex(original[1].name)
  assert.deepEqual({ ...(await api.importKits()) }, { copied: 0, skipped: 2 })
  assert.deepEqual(entries(), original)
  console.log('PASS | import complete slots only, preserve originals and skip concurrent collisions')
}

async function layouts() {
  const { api, run, get, entries, prefs, calls } = fixture()
  await api.index()
  const before = structuredClone(run('db'))
  run(`layout=routingNormalize(positionedLayout(defaultLayout(5,5)))
    layout.left=true; layout.graphite=false; layout.splits=[3,20]
    layout.cables={0:'mono',1:'usb1',9:'usb2',15:'usb3',22:'stereo'}
    layout.rows[0].name='Floor';layout.rows[0].pos=[321,177,66];layout.fixed[1]=[248,399,82]
    if(!validLayout(layout))throw Error('fixture')`)
  const active = structuredClone(run('layout'))
  await api.save('layout', 'Bühne')
  const stage = get('layout', 'Bühne')
  assert.deepEqual(JSON.parse(stage.json), { format: 'TD27-Layout/1', layout: active })
  run('layout=positionedLayout(defaultLayout(3,3))')
  await api.load(stage.entry)
  assert.deepEqual(structuredClone(run('layout')), active)
  assert.deepEqual(structuredClone(run('db')), before)
  const bad = JSON.parse(stage.json)
  for (const cables of [{1:'usb1',9:'usb1'}, {3:'mono'}, {20:'usb2'}, {22:'unknown'}]) {
    stage.json = JSON.stringify({ ...bad, layout: { ...bad.layout, cables } })
    await assert.rejects(api.load(stage.entry))
    assert.deepEqual(structuredClone(run('layout')), active)
  }
  bad.layout.rows[1].z = bad.layout.rows[0].z
  stage.json = JSON.stringify(bad)
  await assert.rejects(api.load(stage.entry))
  assert.deepEqual(structuredClone(run('layout')), active)
  const original = JSON.stringify({ format: 'TD27-Layout/1', layout: active })
  stage.json = original
  const old = [
    { name: 'BÜHNE', layout: run('positionedLayout(defaultLayout(2,2))') },
    {
      name: 'Live',
      layout: run('positionedLayout(defaultLayout(3,3))'),
      instrument: { id: 'a'.repeat(32), name: 'VST test' },
    },
  ]
  prefs['studio.layoutPresets'] = JSON.stringify(old)
  assert.deepEqual({ ...(await api.importLayouts()) }, { copied: 1, skipped: 1 })
  assert.deepEqual({ ...(await api.importLayouts()) }, { copied: 0, skipped: 2 })
  assert.equal(entries().length, 2)
  assert.equal(get('layout', 'Bühne').json, original)
  const portable = get('layout', 'Live')
  assert(!portable.json.includes('instrument') && !portable.json.includes(old[1].instrument.id))
  await api.save('layout', 'Selected', '', old[1])
  assert.equal(get('layout', 'Selected').json, portable.json)
  // Loading from the pad map changes its draft until the user applies it.
  run('shelf={target:"map"}; layoutRows=()=>{}')
  assert(!api.canSave('kit'))
  assert(await api.load(portable.entry))
  assert(run('draftPreset.shared && sameLayout(draft,draftPreset.layout)'))
  assert.deepEqual(structuredClone(run('layout')), active)
  assert(await api.load(portable.entry))
  assert(run('sameLayout(layout, readPresets()[1].layout)'))
  assert.equal(JSON.parse(prefs['studio.studioLayout']).name, 'Live')
  assert.equal(prefs['studio.layoutPresets'], JSON.stringify(old))
  // Discard unexpected nested metadata and refuse extra top-level links.
  const extra = JSON.parse(portable.json)
  extra.layout.instrument = old[1].instrument
  portable.json = JSON.stringify(extra)
  assert(await api.load(portable.entry))
  assert(run('!("instrument" in layout)'))
  extra.instrument = old[1].instrument
  portable.json = JSON.stringify(extra)
  await assert.rejects(api.load(portable.entry))
  assert.deepEqual(structuredClone(run('db')), before)
  checkRecalls(calls, [])
  console.log('PASS | layout geometry and splits, invalid routing, collision-safe import without VST links')
}

function checkRecalls(calls, entries) {
  assert(
    calls.every((m) => m.cmd === 'studioFiles'),
    'no direct VST or MIDI requests',
  )
  // The host resolves only a shared name and revision. No path, class ID,
  // state data or local preset handle comes back from the web view.
  const recalls = calls.filter((m) => m.op === 'recall').map(({ cmd, request, lang, op, ...args }) => args)
  assert.deepEqual(
    recalls,
    entries.map(({ name, revision }) => ({ name, revision, ...localAudio })),
  )
}

async function linkedLayouts() {
  const { api, run, calls, get } = fixture()
  await assert.rejects(api.save('layout', 'Empty', '', null, 'live'))
  await assert.rejects(api.save('layout', 'Empty', '', null, 'local'))
  run('vi.state="ready";vi.name="Live drums"')
  await assert.rejects(api.save('kit', 'Empty', '', null, 'live'))
  assert.equal(calls.length, 0)
  const first = await api.save('layout', 'Rehearsal', '', null, 'live')
  assert.deepEqual(first.instrument, active)
  assert.equal((await api.index()).entries[0].instrument.digest, active.digest)
  run('vi.state="stopped";layout=positionedLayout(defaultLayout(3,3))')
  assert(await api.load(first, false))
  assert.equal(run('layout.nt'), 5)
  run('window.usbStudio={state:{online:true}}')
  assert(await api.load(first))
  assert(run('vi.error'))
  run('window.usbStudio.state.online=false')
  checkRecalls(calls, [])
  run('layout.rows[0].pos=[255,215,56]')
  const changed = await api.save('layout', first.name, first.revision, null, 'keep')
  assert.notEqual(changed.revision, first.revision)
  assert.deepEqual(changed.instrument, first.instrument)
  await assert.rejects(api.load(first))
  checkRecalls(calls, [])
  run('layout=positionedLayout(defaultLayout(3,3))')
  assert(await api.load(changed))
  assert.deepEqual(Array.from(run('layout.rows[0].pos')), [255, 215, 56])
  checkRecalls(calls, [changed])
  const item = get('layout', first.name),
    original = item.json
  for (const bad of [
    { classId: 'invalid' },
    { digest: 'invalid' },
    { name: '' },
    { digest: saved.digest },
    { path: 'fake.vst3' },
  ]) {
    const data = JSON.parse(original)
    Object.assign(data.instrument, bad)
    item.json = JSON.stringify(data)
    await assert.rejects(api.load(changed))
  }
  item.json = original
  const plain = await api.save('layout', changed.name, changed.revision, null, 'none')
  assert(!plain.instrument)
  assert(await api.load(plain))
  checkRecalls(calls, [changed])
  console.log(
    'PASS | active VST snapshot, keep on edit, stale and invalid metadata, layout-only load and detach',
  )
}

async function linkedDrafts() {
  const { api, run, calls } = fixture()
  const source = {
    name: 'Tour',
    layout: run('positionedLayout(defaultLayout(3,3))'),
    instrument: { name: 'Saved drums', id: 'a'.repeat(32) },
  }
  const selected = await api.save('layout', 'Tour', '', source, 'local')
  assert.equal(calls.find((m) => m.op === 'save').id, source.instrument.id)
  assert.deepEqual(selected.instrument, saved)
  run('shelf={target:"map"};layoutRows=()=>{}')
  assert(await api.load(selected))
  assert.equal(run('layout.nt'), 5)
  checkRecalls(calls, [])
  run('editLayout("layoutSave")')
  assert.equal(run('layout.nt'), 3)
  checkRecalls(calls, [selected])
  run(`shelf={target:'arrange'}; paintArrangement=()=>{}
    layout=positionedLayout(defaultLayout(5,5))
    arrangement={d:structuredClone(layout),z:1,history:[]}`)
  assert(await api.load(selected))
  checkRecalls(calls, [selected])
  run('handleArrange("arrangeSave")')
  assert.equal(run('layout.nt'), 3)
  checkRecalls(calls, [selected, selected])
  // A later save must not silently change which sound the open draft recalls.
  run('shelf={target:"map"}')
  assert(await api.load(selected))
  await api.save('layout', selected.name, selected.revision, null, 'keep')
  run('editLayout("layoutSave")')
  await new Promise(setImmediate)
  checkRecalls(calls, [selected, selected, selected])
  assert.match(run('vi.error'), /File changed/)
  console.log('PASS | linked layouts recall only when pad-map or arrangement drafts are applied')
}

async function migrateInstruments() {
  const { api, calls, run, prefs, get } = fixture()
  const layout = run('positionedLayout(defaultLayout(5,5))')
  const original = JSON.stringify([
    { name: 'Linked', layout, instrument: { name: 'Drums', id: 'a'.repeat(32) } },
    { name: 'Absent', layout, instrument: { name: 'Missing', id: missingId } },
    { name: 'Invalid', layout, instrument: { name: 'Invalid', id: 'bad' } },
    { name: 'Plain', layout },
  ])
  prefs['studio.layoutPresets'] = original
  const result = await api.importLayouts(true)
  assert.equal(result.copied, 2)
  assert.equal(result.unavailable, 2)
  assert.deepEqual(get('layout', 'Linked').entry.instrument, saved)
  assert(!get('layout', 'Plain').entry.instrument)
  assert(!get('layout', 'Absent'))
  assert(!calls.some((m) => m.name === 'Invalid'))
  assert.equal(calls.find((m) => m.name === 'Linked').id, 'a'.repeat(32))
  assert.equal(prefs['studio.layoutPresets'], original)
  checkRecalls(calls, [])
  console.log('PASS | opt-in linked layout import reports unavailable local presets without losing originals')
}

async function transfer() {
  const t = fixture()
  const { api, run, link, get, panels, transfers, confirms, prefs } = t
  await api.index()
  await api.save('kit', 'Source')
  const { entry, json } = get('kit', 'Source')
  run('vi.state="ready";vi.name="Live drums"')
  const linked = await api.save('layout', 'Source', '', null, 'live')
  run('vi.state="stopped"')
  assert(!api.canTransfer())
  run(`S.live=true;liveKit=S.kit=99;db=hw=relocate(offline,2,99)
    link.opened=link.verified=true;link.revision=2
    put(db[K().common[1]],0,pack(2,-17))`)
  assert(!api.canTransfer())
  assert.equal(await api.transfer(entry), false)
  link.arm = true
  assert(api.canTransfer())
  assert.equal(await api.transfer(linked), false)
  run('liveKit=98')
  assert(!api.canTransfer())
  run('liveKit=99')
  const before = structuredClone(run('db'))
  await api.save('kit', 'Module')
  const live = JSON.parse(get('kit', 'Module').json)
  assert.equal(live.source, 'module')
  assert.deepEqual(live.blocks, before)
  assert.equal(await api.load(entry), false)
  assert.deepEqual(structuredClone(run('db')), before)
  t.duringRead(() => run('guard++'))
  await assert.rejects(api.transfer(entry), /Target changed/)
  t.duringRead(() => {
    link.arm = false
  })
  assert.equal(await api.transfer(entry), false)
  assert(!transfers.length)
  link.arm = true
  t.duringRead(null)

  // Run the real transfer path, including the two confirmations, original
  // kit backup, a single field change and verification against the device.
  const device = structuredClone(before)
  let writes = 0
  const { join7, lookup, put } = run('({join7,lookup,put})')
  link.request = async (addr) => (addr === 0 ? [99] : device[addr].slice())
  link.send = (bytes) => {
    assert.equal(confirms.length, 2)
    assert.deepEqual(JSON.parse(prefs['studio.rescue']).blocks, before)
    assert.equal(bytes[7], 18)
    const addr = join7(bytes.slice(8, 12))
    const page = lookup(addr).addr
    assert.equal(page, run('K().common[1]'))
    put(device[page], addr - page, bytes.slice(12, -2))
    writes++
  }
  panels['#studioFiles'].showModal()
  panels['#layoutLibrary'].showModal()
  run("shelf={target:'kit'}")
  confirms.length = 0
  await api.transfer(entry)
  assert.equal(transfers.length, 1)
  assert.equal(await transfers[0].text(), json)
  assert.equal(writes, 1)
  assert(!link.arm && !link.busy)
  assert.deepEqual(structuredClone(run('db')), device)
  assert.deepEqual(device, structuredClone(run('relocate(offline,2,99)')))
  checkRecalls(t.calls, [])
  console.log('PASS | guarded live transfer, stale session blocked, rescue and device readback')
}

async function main() {
  await kits()
  await importKits()
  await layouts()
  await linkedLayouts()
  await linkedDrafts()
  await migrateInstruments()
  await transfer()
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
