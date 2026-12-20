'use strict'
// Exercise the editor's real history, storage, song forms and studio RPC with
// two synthetic workspaces. No native picker, MIDI device or cloud is needed.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const saved = new Map()
const requests = []
let version = 0
const src = (file) => fs.readFileSync(path.join(__dirname, '../ui', file + '.js'), 'utf8')

function user(prefs = {}) {
  const panel = new EventTarget()
  const controls = new Map()
  const find = (id) => {
    if (!controls.has(id))
      controls.set(id, {
        focus() {},
        select() {},
        replaceChildren(...opts) {
          this.options = opts
        },
        classList: { toggle() {} },
        validity: { valid: true },
        value: '',
      })
    return controls.get(id)
  }
  Object.assign(panel, {
    open: false,
    showModal() {
      this.open = true
    },
    close() {
      this.open = false
      this.dispatchEvent(new Event('close'))
    },
    querySelector: find,
    setAttribute() {},
    removeAttribute() {},
  })
  let listener,
    folder = 'OneDrive'
  const state = { full: '', confirm: true, prefs, panel, find }
  const host = {
    addEventListener(type, cb) {
      listener = cb
    },
    postMessage(m) {
      requests.push(structuredClone(m))
      assert.equal(m.cmd, 'studioFiles')
      const msg = { type: 'studioReply', request: m.request }
      if (m.op === 'setlists')
        msg.result = { folder, entries: [...saved.values()].map((item) => ({ ...item.entry })) }
      else if (m.op === 'pick') msg.result = { folder: 'Band', token: 'one-time' }
      else if (m.op === 'change') {
        assert.equal(m.token, 'one-time')
        assert.equal(m.copy, true)
        assert(!('folder' in m))
        folder = 'Band'
        msg.result = { folder, entries: [], copied: 1 }
      } else {
        const item = saved.get(m.name)
        assert.equal(m.kind, 'setlist')
        if ((item?.entry.revision ?? '') !== m.revision) {
          msg.error = 'File changed'
          msg.code = 'conflict'
        } else if (m.op === 'save') {
          assert.equal(m.mode, 'none')
          msg.result = { kind: m.kind, name: m.name, revision: String(++version), updated: Date.now() }
          saved.set(m.name, { entry: msg.result, json: m.json })
        } else {
          assert.equal(m.op, 'read')
          msg.result = item.json
          state.onRead?.()
        }
      }
      queueMicrotask(() => listener({ data: msg }))
    },
  }
  const context = vm.createContext({
    AbortController,
    queueMicrotask,
    console,
    performance: { now: () => state.now },
    Option: class {
      constructor(text, value) {
        Object.assign(this, { text, value })
      }
    },
    document: { querySelector: (q) => (q === '#songs' ? panel : null) },
    chrome: { webview: host },
    localStorage: {
      getItem: (key) => prefs[key] ?? null,
      setItem(key, v) {
        if (key === state.full) throw Error('Storage full')
        prefs[key] = v
      },
    },
    confirm: () => state.confirm,
  })
  context.window = context
  const run = (text) => vm.runInContext(text, context)
  for (const file of ['names', 'params', 'engine', 'visual', 'editor', 'studio', 'songs']) run(src(file))
  const main = src('main')
  run(main.slice(main.indexOf('function listEdit('), main.indexOf('function monitor(')))
  run(`window.render = window.toast = ()=>{}
       S.tab='set'
       db[sets[0]] ??= setData('Live',[0,0,99])
       link.write=link.send=()=>{throw Error('Unexpected MIDI write')}`)
  function edit(i, title, bpm = '', notes = '') {
    context.songs.edit(i)
    assert(panel.open)
    find('#songTitle').value = title
    find('#songBpm').value = String(bpm)
    find('#songNotes').value = notes
    panel.dispatchEvent(new Event('submit', { cancelable: true }))
  }
  function select(index) {
    const files = find('#songFiles')
    files.selectedIndex = index
    files.onchange()
  }
  async function click(id) {
    const e = new Event('click')
    Object.defineProperty(e, 'target', { value: { closest: () => ({ dataset: { song: id } }) } })
    panel.dispatchEvent(e)
    await new Promise((resolve) => setImmediate(resolve))
  }
  return Object.assign(state, {
    run,
    edit,
    select,
    click,
    songs: context.songs,
    get: (i) => structuredClone(context.songs.get(i)),
  })
}

async function test() {
  const tapper = user()
  tapper.songs.edit(1)
  const tap = (now) => {
    tapper.now = now
    tapper.find('#songTap').onclick()
    return tapper.find('#songBpm').value
  }
  assert.equal(tap(0), '')
  assert.equal(tap(500), '120')
  assert.equal(tap(540), '120')
  assert.equal(tap(990), '121')
  assert.equal(tap(1500), '120')
  assert.equal(tap(5000), '120')
  assert.equal(tap(8000), '20')
  tapper.find('#songBpm').oninput()
  assert.equal(tap(8300), '20')
  assert.equal(tap(8500), '300')
  assert.equal(tap(12000), '300')
  assert.equal(tap(12180), '300')
  assert.match(tapper.find('#songTapStatus').textContent, /20 and 300/)
  for (let i = 1; i <= 10; i++) tap(12180 + i * 400)
  assert.equal(tapper.find('#songBpm').value, '150')
  assert.match(tapper.find('#songTapStatus').textContent, /9 taps/)
  assert.equal(tapper.get(1).bpm, 0)
  tapper.panel.dispatchEvent(new Event('submit', { cancelable: true }))
  assert.equal(tapper.get(0).bpm, 0)
  assert.equal(tapper.get(1).bpm, 150)
  assert.equal(user(tapper.prefs).get(1).bpm, 150)
  tapper.run('historyStep(true)')
  assert.equal(tapper.get(1).bpm, 0)
  console.log('PASS | tap tempo, bounds, rolling window, manual reset, save/undo by step')
  const { run, edit, get, songs, panel, find, prefs, click } = user()
  edit(0, 'Intro', 112, 'Kick\nZwei Takte')
  edit(1, 'Überall 🎵', 145, '<b>Solo</b>')
  edit(2, 'Finale', 300)
  assert(!panel.open)
  assert.deepEqual(get(0), { title: 'Intro', bpm: 112, notes: 'Kick\nZwei Takte' })
  run('listEdit(arr=>arr.splice(0,0,arr.splice(1,1)[0]),1,0)')
  assert.equal(get(0).title, 'Überall 🎵')
  run('historyStep(true)')
  assert.equal(get(0).title, 'Intro')
  run('historyStep(false)')
  assert.equal(get(0).title, 'Überall 🎵')
  run('listEdit(arr=>arr.splice(2,0,arr.splice(0,1)[0]),0,2)')
  assert.equal(get(2).title, 'Überall 🎵')
  run('listEdit(arr=>arr.splice(1,1),1)')
  assert.equal(get(1).title, 'Überall 🎵')
  run('listEdit(arr=>arr.push(99))')
  assert.equal(get(2).title, '')
  run('historyStep(true);historyStep(true)')
  assert.equal(get(1).title, 'Finale')
  run('commit([[sets[0],0,encodeName("Festival",12,2)]])')
  assert.equal(get(0).title, 'Intro')
  assert.deepEqual(user({ ...prefs }).get(2), get(2))
  run('historyStep(true)')
  assert.equal(get(1).title, 'Finale')
  edit(1, 'Invalid', 301)
  assert(panel.open)
  panel.close()
  assert.equal(get(1).title, 'Finale')
  console.log(
    'PASS | per-step Unicode song cues, duplicate kits, reorder, append, delete, rename, restart and history',
  )

  await songs.open()
  find('#songFileName').value = 'Bühne'
  await click('new')
  assert.equal(saved.size, 1)
  const file = saved.get('Bühne')
  const payload = JSON.parse(file.json)
  assert.deepEqual(Object.keys(payload).sort(), ['format', 'name', 'steps'])
  assert.deepEqual(
    payload.steps.map((s) => s.kit),
    [0, 99, 0],
  )
  assert.equal(payload.steps[2].notes, '<b>Solo</b>')
  await click('compare')
  assert.equal(find('#songPreview').hidden, false)
  assert.doesNotMatch(find('#songPreviewTable').innerHTML, /songDiff/)
  await click('back')
  assert.equal(find('#songPreview').hidden, true)
  file.entry.revision = 'other'
  await click('overwrite')
  assert.equal(find('#songStatus').textContent, 'File changed')
  assert.equal(saved.get('Bühne').entry.revision, 'other')
  assert.equal(find('[data-song="overwrite"]').disabled, true)
  panel.close()

  const laptop = user()
  laptop.run('S.lang="de"')
  await laptop.songs.open()
  assert.match(laptop.panel.innerHTML, /Setlisten abgleichen/)
  laptop.select(0)
  const untouched = structuredClone(laptop.prefs)
  await laptop.click('compare')
  const table = laptop.find('#songPreviewTable').innerHTML
  assert.equal((table.match(/songDiff/g) || []).length, 3)
  assert.match(table, /145 BPM/)
  assert.match(table, /&lt;b&gt;Solo&lt;\/b&gt;/)
  assert.match(table, /Kit 100/)
  assert.deepEqual(laptop.prefs, untouched)
  file.entry.revision = 'remote-change'
  await laptop.click('apply')
  assert.equal(laptop.find('#songStatus').textContent, 'File changed')
  assert.equal(laptop.find('#songPreview').hidden, true)
  assert.deepEqual(laptop.prefs, untouched)
  laptop.select(0)
  await laptop.click('compare')
  laptop.panel.dispatchEvent(new Event('cancel', { cancelable: true }))
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(laptop.find('#songPreview').hidden, true)
  console.log('PASS | saved list comparison, escaping, read-only preview and remote changes before apply')
  laptop.confirm = false
  await laptop.click('open')
  assert.equal(laptop.get(2).title, '')
  laptop.confirm = true
  file.json = JSON.stringify({ ...payload, path: 'untrusted' })
  await laptop.click('open')
  assert.equal(laptop.get(2).title, '')
  file.json = JSON.stringify({ ...payload, steps: [{ ...payload.steps[0], kit: 100 }] })
  await laptop.click('open')
  assert.equal(laptop.get(0).title, '')
  file.json = JSON.stringify(payload)
  laptop.full = 'studio.offline'
  await laptop.click('open')
  assert.equal(laptop.get(0).title, '')
  assert(laptop.panel.open)
  laptop.full = ''
  await laptop.click('compare')
  await laptop.click('apply')
  assert(!laptop.panel.open)
  assert.deepEqual(laptop.get(2), get(2))
  laptop.run('historyStep(true)')
  assert.equal(laptop.get(2).title, '')
  laptop.run('historyStep(false)')
  assert.deepEqual(laptop.get(2), get(2))
  await laptop.songs.open()
  laptop.select(0)
  laptop.onRead = () => laptop.run('guard++')
  await laptop.click('open')
  assert(laptop.panel.open)
  assert.match(laptop.find('#songStatus').textContent, /geändert/)
  laptop.panel.close()
  laptop.onRead = null
  console.log(
    'PASS | cross-PC save/load, stale revision, closed session, invalid documents, cancellation and storage rollback',
  )

  laptop.run(
    'S.live=true; link.opened=true; link.arm=false; db=hw; hw[sets[0]]=setData("Other",[0,99,0]);resetHistory()',
  )
  assert.equal(laptop.get(2).title, '')
  laptop.edit(0, 'Live only', 20)
  assert.equal(laptop.get(0).title, 'Live only')
  laptop.run('historyStep(true)')
  assert.equal(laptop.get(0).title, '')
  laptop.run('historyStep(false)')
  assert.equal(laptop.get(0).title, 'Live only')
  await laptop.songs.open()
  laptop.select(0)
  await laptop.click('open')
  assert(laptop.panel.open)
  assert.equal(laptop.get(0).title, 'Live only')
  laptop.panel.close()
  const restarted = user({ ...laptop.prefs })
  restarted.edit(0, 'Offline change')
  restarted.run('S.live=true;db=hw;hw[sets[0]]=setData("Other",[0,99,0])')
  assert.equal(restarted.get(0).title, 'Live only')
  laptop.run('hw[sets[0]]=offline[sets[0]].slice()')
  assert.deepEqual(laptop.get(2), get(2))
  laptop.edit(0, 'Intro 2')
  await laptop.songs.open()
  laptop.select(0)
  await laptop.click('open')
  assert(!laptop.panel.open)
  assert.deepEqual(laptop.get(0), get(0))
  assert(requests.every((m) => ['read', 'save', 'setlists'].includes(m.op)))
  console.log(
    'PASS | independent live and offline orders, read-only matching-list recall with no MIDI or host commands',
  )
  await songs.open()
  await click('choose')
  await click('cancel')
  assert.equal(find('#songFolder').textContent, 'OneDrive')
  assert(!requests.some((r) => r.op === 'change'))
  await click('choose')
  find('#songCopy').checked = true
  await click('use')
  assert.equal(find('#songFolder').textContent, 'Band')
  assert.equal(requests.filter((r) => r.op === 'change').length, 1)
  console.log('PASS | native folder picker token, cancellation, optional migration and refresh')
}
test().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
