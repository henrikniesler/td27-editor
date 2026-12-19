'use strict'
// node tests/studio-files.cjs — real editor, preset and transfer code with
// an in-memory native file bridge and a simulated TD-27.
const assert = require('node:assert/strict')
const { File } = require('node:buffer')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

function fixture() {
  const records = new Map(),
    prefs = {},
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
    assert.equal(m.cmd, 'studioFiles', 'loading a portable layout must never start a plug-in')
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
      assert(['kit', 'layout'].includes(m.kind))
      const current = get(m.kind, m.name)
      if ((current?.entry.revision ?? '') !== m.revision) {
        reply.error = 'File changed'
        reply.code = 'conflict'
      } else if (m.op === 'save') {
        assert.equal(typeof m.json, 'string')
        const entry = {
          kind: m.kind,
          name: m.name,
          revision: (++version).toString(16).padStart(64, '0'),
          updated: Date.now(),
        }
        records.set(key(m.kind, m.name), { entry, json: m.json })
        reply.result = { ...entry }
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
  ])
    script(name)
  run(`render=renderStatus=toast=()=>{}
    const realTransfer=transferKit
    transferKit=file=>{ trackTransfer(file); return realTransfer(file) }
    S.kit=2
    prep()`)
  const { link, S } = run('({link,S})')
  link.send = link.request = () => assert.fail('Unexpected MIDI during local file operation')
  script('studio')
  const api = run('studioFiles')
  return {
    api,
    link,
    S,
    prefs,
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
  const { api, run, get, entries, prefs } = fixture()
  await api.index()
  const before = structuredClone(run('db'))
  run(`layout=routingNormalize(positionedLayout(defaultLayout(5,5)))
    layout.left=true; layout.graphite=false; layout.splits=[3,20]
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
  console.log('PASS | layout geometry and splits, invalid routing, collision-safe import without VST links')
}

async function transfer() {
  const t = fixture()
  const { api, run, link, get, panels, transfers, confirms, prefs } = t
  await api.index()
  await api.save('kit', 'Source')
  const { entry, json } = get('kit', 'Source')
  assert(!api.canTransfer())
  run(`S.live=true;liveKit=S.kit=99;db=hw=relocate(offline,2,99)
    link.opened=link.verified=true;link.revision=2
    put(db[K().common[1]],0,pack(2,-17))`)
  assert(!api.canTransfer())
  assert.equal(await api.transfer(entry), false)
  link.arm = true
  assert(api.canTransfer())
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
  console.log('PASS | guarded live transfer, stale session blocked, rescue and device readback')
}

async function main() {
  await kits()
  await importKits()
  await layouts()
  await transfer()
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
