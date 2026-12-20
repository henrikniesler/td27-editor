'use strict'
// Exercise real pad maps and preview matching. No browser, module or VSTi needed.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const rows = {
  replaceChildren(...items) {
    this.children = items
  },
}
const save = {},
  filter = {},
  summary = {},
  vst = {},
  preview = {}
const controls = {
  '.checkList': rows,
  '.checkSummary': summary,
  '[data-check="export"]': save,
  '#checkProblems': filter,
  '#needVst': vst,
  '#needPreview': preview,
}
const panel = {
  showModal() {
    this.open = true
  },
  close() {
    this.open = false
  },
  querySelector(q) {
    return controls[q]
  },
  querySelectorAll() {
    return [save, filter, vst, preview]
  },
}
const files = [],
  requests = [],
  messages = []
let blob
const ctx = vm.createContext({
  Blob,
  URL: {
    createObjectURL(value) {
      blob = value
      return 'blob:report'
    },
  },
  document: {
    addEventListener() {},
    querySelector: (q) => controls[q] || panel,
    createElement: (tag) =>
      tag === 'a'
        ? {
            click() {
              files.push({ name: this.download, blob })
            },
          }
        : {
            get classList() {
              return { contains: (name) => this.className.split(' ').includes(name) }
            },
          },
  },
  chrome: { webview: { postMessage: (m) => messages.push(m), addEventListener() {} } },
  setTimeout: (f, ms) => (ms === 20000 ? 0 : setTimeout(f, ms)),
  clearTimeout,
  kitInstruments: { enabled: true, get: () => false },
  songs: { get: (i) => ({ title: ['<Start>', 'Middle', 'Finale'][i], bpm: 115 + i, notes: 'Private cue' }) },
  studioFiles: {
    async soundcheck(names) {
      requests.push([...names])
      return { '001': { state: 'ready', plugin: 'C:\\private\\Drums' }, '003': { state: 'unlinked' } }
    },
  },
  td27SampleSlots: async () => new Set(),
})
ctx.window = ctx
const run = (code) => vm.runInContext(code, ctx)
for (const name of [
  'names',
  'params',
  'engine',
  'visual',
  'editor',
  'views',
  'routing',
  'layout',
  'capture-midi',
  'kit-previews',
  'tools',
])
  run(fs.readFileSync(path.join(__dirname, '..', 'ui', name + '.js'), 'utf8'))
run("S.tab='set';prep();db[sets[0]]=setData('Live',[0,2,0]);Object.assign(db,makeKit(2))")
const tools = run('editorTools')
ctx.usbStudio.index = async () => {}
const kit = run('K()'),
  data = run('db')
const record = (data, slot) => ({
  slot,
  snapshot: run('kitSnapshot')(data, slot),
  masks: Array(24).fill(255),
})
const inspect = (data, catalog, slots = new Set()) => tools.inspect(data, 0, slots, catalog).join('\n')
const click = (key) => panel.onclick({ target: { closest: () => ({ dataset: { check: key } }) } })
function toggle(control, checked) {
  control.checked = checked
  return panel.onchange({ target: control })
}

async function test() {
  const clean = record(data, 0)
  assert.equal(inspect(data, [clean]), '')
  const partial = record(data, 0)
  partial.masks[21] &= ~0b10000001
  partial.masks[2] = 0 // Hidden snare rim is outside the visible primary pad check.
  assert.match(inspect(data, [partial]), /102\/104.*\nCymbal 5 · Aux 2 · Rim · 16, 127$/)
  const older = structuredClone(data)
  older[kit.c][0]++
  assert.equal(inspect(data, [partial, record(older, 0)]), '')
  const split = structuredClone(data)
  split[kit.common[21]][7] = 1
  split[kit.common[21]][8] = 4 // At v90 the layer switches to an empty instrument.
  const limited = record(split, 0)
  limited.masks[21] = 31
  assert.equal(inspect(split, [limited]), '')
  limited.masks[21] = 30
  assert.match(inspect(split, [limited]), /100\/101.*\nCymbal 5 · Aux 2 · Rim · 16$/)
  run('put')(split[kit.m], run('noteAt[21]'), run('pack(4,128)'))
  assert.match(inspect(split, []), /Note OFF.*\n.*0\/96.*1 pad/)
  assert.doesNotMatch(inspect(split, []), /Rim · 16/)
  split[kit.inst[1][21]][8] = 1
  assert.match(inspect(split), /Cymbal 5 · Aux 2 · Rim · Sub.*U001/)
  assert.doesNotMatch(inspect(split, null, null), /U001/)
  assert.match(inspect(split, null, null), /inventory unavailable/)

  ctx.usbStudio.state.catalog = [partial, record(data, 2)]
  await tools.run('check')
  assert.deepEqual(requests[0], ['001', '003'])
  assert.match(summary.textContent, /3 steps · 2 Kits · 0 to review/)
  await toggle(preview, true)
  assert.match(summary.textContent, /2 to review/)
  assert.match(rows.children[0].innerHTML, /&lt;Start&gt;.*\n/)
  assert.match(rows.children[0].innerHTML, /<details>.*Missing velocities/)
  assert.match(rows.children[1].innerHTML, /104\/104/)
  await toggle(filter, true)
  assert.deepEqual(
    rows.children.map((r) => r.hidden),
    [false, true, false],
  )
  await click('export')
  assert.equal(requests.length, 2)
  assert.equal(files[0].name, 'TD27-Soundcheck-01.txt')
  const txt = await files[0].blob.text()
  assert.match(txt, /01 · <Start> · Review.*\r\n.*Kit 001.*115 BPM.*Drums/)
  assert.match(txt, /02 · Middle · OK.*\r\n.*Kit 003/)
  assert.match(txt, /03 · Finale · Review/)
  assert.equal(txt.match(/Rim · 16, 127/g).length, 2)
  assert.doesNotMatch(txt, /private|Private cue/)
  ctx.usbStudio.state.folderError = 'C:\\private'
  await click('refresh')
  assert.match(rows.children[0].innerHTML, /Offline previews not checked/)
  assert.doesNotMatch(rows.children[0].innerHTML, /<details>|private|102\/104/)
  ctx.usbStudio.state.folderError = ''
  run("db[sets[0]]=setData('Other',[0,2,0])")
  await click('export')
  assert.equal(files.length, 1)
  assert.equal(save.disabled, true)
  assert.equal(rows.children.length, 0)
  await click('close')

  run("S.lang='de';S.live=true;busy=async(_,action)=>action()")
  let reads = 0
  run('link').fetch = async (keys) => {
    reads++
    assert.equal(new Set(keys).size, kit.all.length * 2)
    return data
  }
  await tools.run('check')
  assert.equal(reads, 0)
  await click('read')
  await toggle(filter, false)
  await click('export')
  assert.equal(reads, 1)
  assert.match(
    await files[1].blob.text(),
    /TD-27 ausgelesen[\s\S]*Fehlende Anschlagstärken pro Pad[\s\S]*Becken 5/,
  )
  await click('refresh')
  assert.equal(reads, 2)
  run('link').busy = true
  await click('refresh')
  assert.equal(save.disabled, true)
  assert.equal(rows.children.length, 0)
  run('link').busy = false
  await toggle(vst, true)
  assert.match(summary.textContent, /Editor-Daten/)
  assert.equal(reads, 2)
  await click('refresh')
  assert.equal(reads, 3)
  assert.match(summary.textContent, /TD-27 ausgelesen/)
  let release
  ctx.studioFiles.soundcheck = () => new Promise((resolve) => (release = resolve))
  const pending = toggle(vst, false)
  run('guard++')
  release({})
  await pending
  assert.equal(save.disabled, true)
  assert.match(summary.textContent, /erneut öffnen/)
  assert(!messages.some((m) => m.cmd === 'send'))
  console.log(
    'PASS | soundcheck, split-pad velocities, layer thresholds, unavailable files, full report, filter, live refresh and stale session',
  )
}
test().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
