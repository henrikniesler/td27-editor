'use strict'
// Two independent profile stores, two local path names and a common folder.
// Native parsing, file integrity and cloud-only files are tested in tests/input.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const crypto = require('node:crypto')
const files = new Map()
function profile(folder) {
  const prefs = new Map(),
    rows = [],
    writes = [],
    notices = []
  const host = {
    async historyFolder() {
      return { folder, isDefault: false }
    },
    async historySave(target, slot, json) {
      assert.equal(target, folder)
      if (host.down) throw Error('offline')
      const data = JSON.parse(json)
      assert.equal(data.format, 'TD27-KitVersion/1')
      assert.equal(data.kit.slot, slot)
      assert.equal(data.kit.format, 'TD27-Studio/1')
      assert(!json.includes(folder))
      assert(!json.includes('"shared"'))
      assert(!json.includes('"id"'))
      writes.push(slot)
      const revision = crypto.createHash('sha256').update(json).digest('hex')
      files.set(revision, json)
      return { revision }
    },
    async historyRead(target, slot, id) {
      assert.equal(target, folder)
      if (!files.has(id)) throw Error('missing')
      return files.get(id)
    },
  }
  const context = vm.createContext({
    document: { addEventListener() {} },
    localStorage: { getItem: (key) => prefs.get(key), setItem: (k, v) => prefs.set(k, v) },
    studioFiles: host,
    setTimeout,
    clearTimeout,
  })
  context.window = context
  for (const name of ['names', 'params', 'engine', 'editor', 'version-sync']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', name + '.js'), 'utf8'), context, {
      filename: name + '.js',
    })
  }
  context.toast = (m) => notices.push(m)
  const { makeKit, versionSync } = context
  const local = {
    slots: async () => [...new Set(rows.map((r) => r.slot))],
    rows: async (slot) => rows.filter((r) => r.slot === slot).map((r) => structuredClone(r)),
    async acknowledge(slot, target, revisions) {
      for (const row of rows.filter((r) => r.slot === slot))
        if (revisions.has(row.id)) row.shared = { folder: target, revision: revisions.get(row.id) }
    },
  }
  const sync = versionSync(local)
  function add(slot, name, time = 1770000000000) {
    rows.push({
      id: rows.length + 1,
      slot,
      name,
      time,
      reason: name ? 'manual' : 'edit',
      source: 'demo',
      blocks: makeKit(slot),
    })
  }
  function remote(slot) {
    return [...files].flatMap(([revision, json]) => {
      const { time, name, reason, kit } = JSON.parse(json)
      return kit.slot === slot ? [{ revision, time, name, reason, title: 'Kit' }] : []
    })
  }
  return { folder, sync, host, add, rows, remote, writes, notices }
}
async function test() {
  const home = profile('Home library'),
    laptop = profile('Tour library')
  home.add(0, 'Gleicher Name')
  home.add(99, '')
  await home.sync.flush()
  assert.equal(files.size, 0, 'legacy history is opt-in')
  home.sync.select(home.folder)
  await Promise.all([home.sync.flush(), home.sync.flush(0)])
  assert.deepEqual(home.writes, [0, 99], 'existing rows from every slot and no duplicate on refresh')
  laptop.sync.select(laptop.folder)
  laptop.add(0, 'Gleicher Name')
  Object.values(laptop.rows[0].blocks)[0][0] = 65
  await laptop.sync.flush()
  assert.equal(files.size, 3, 'same name, time and local ID preserve distinct data')
  const listing = laptop.sync.combine(laptop.rows, laptop.remote(0), laptop.folder)
  assert.equal(listing.length, 2)
  assert.equal(listing.filter((r) => r.mirrored).length, 1)
  const other = listing.find((r) => !r.id)
  const restored = await laptop.sync.read(laptop.folder, 0, other)
  assert.equal(JSON.stringify(restored.blocks), JSON.stringify(home.rows[0].blocks))
  await assert.rejects(laptop.sync.read(laptop.folder, 99, other))
  await assert.rejects(laptop.sync.read(laptop.folder, 0, { ...other, time: 1 }))
  const good = files.get(other.revision)
  const damaged = JSON.parse(good)
  delete damaged.kit.blocks[Object.keys(damaged.kit.blocks)[0]]
  files.set(other.revision, JSON.stringify(damaged))
  await assert.rejects(laptop.sync.read(laptop.folder, 0, other))
  files.set(other.revision, good)
  laptop.host.down = true
  laptop.add(0, 'Neu')
  await assert.rejects(laptop.sync.flush(0), /offline/)
  assert.equal(laptop.rows.at(-1).shared, undefined)
  laptop.host.down = false
  await laptop.sync.flush()
  assert.equal(files.size, 4)
  laptop.sync.folderChanged('Another band')
  assert.equal(laptop.sync.enabled(laptop.folder), false)
  laptop.add(0, 'Private')
  await laptop.sync.flush()
  assert.equal(files.size, 4)
  await assert.rejects(laptop.sync.read(laptop.folder, 0, other))
  console.log(
    'PASS | all slots, two profiles, same-name edits, receipts, strict restore, reconnect and opt-in per folder',
  )
}
test().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
