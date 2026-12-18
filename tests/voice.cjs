'use strict'
// Test announcements without opening a MIDI port or an audio output.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const events = [],
  timers = new Set(),
  status = {}
const q = {
  d: {
    rows: [
      { z: 20, name: 'Tom 5' },
      { z: 21, name: 'Cymbal 5' },
      { z: 5, name: 'Deep rack' },
    ],
  },
  z: 0,
  all: { kicks: [], hits: new Map(), review: false },
  voice: { options: { enabled: true, volume: 65, lang: 'auto' } },
}
const c = vm.createContext({
  learnSession: q,
  window: { chrome: { webview: {} } },
  S: { lang: 'de' },
  pads: ['Kick', 'Snare'],
  phys: (z) => z,
  t: (en, de) => (c.S.lang === 'de' ? de : en),
  learnReady: () => true,
  $: (s) => (s === '#learnVoiceStatus' ? status : {}),
  sendHost: (cmd, data) => events.push({ cmd, ...data }),
  setTimeout: (f, ms) => {
    assert.equal(ms, 8000)
    timers.add(f)
    return f
  },
  clearTimeout: (f) => timers.delete(f),
})
const code = fs.readFileSync(path.join(__dirname, '..', 'ui', 'voice.js'), 'utf8')
const voice = vm.runInContext(code + '\npadVoice', c)
const refresh = () => voice.sync(q)
const expect = (text, lang = 'de') => {
  refresh()
  const e = events.at(-1)
  assert.equal(e.cmd, 'learnSpeak')
  assert.equal(e.lang, lang)
  assert.equal(e.volume, 65)
  assert.equal(e.text, text)
  const count = events.length
  refresh()
  assert.equal(events.length, count, 'refresh should not speak twice')
}
expect('Jetzt Kick.')
const [late] = timers
q.z = 1
q.reading = {}
refresh()
assert.equal(events.length, 1)
q.reading = null
expect('Jetzt Snare.')
late()
assert.equal(events.length, 2, 'stale timer')
assert.equal(timers.size, 1)
const [repeat] = timers
repeat()
assert.equal(events.length, 3)
assert.equal(events[2].text, events[1].text)
assert.equal(timers.size, 0, 'only one reminder')
q.all.kicks = [1, 2]
refresh()
assert.equal(events.length, 3)
q.all.kicks = []
q.all.skipped = true
q.z = 20
expect('Übersprungen. Jetzt Tom fünf.')
q.all.skipped = false
q.z = 21
expect('Jetzt Becken fünf.')
voice.reply({ id: 1, status: 'missing' })
assert.equal(status.textContent, undefined, 'stale error')
voice.reply({ id: events.at(-1).id, status: 'missing' })
assert.match(status.textContent, /Windows/)
assert.equal(timers.size, 0)
q.voice.options.lang = 'en'
q.z = 5
expect('Play Deep rack.', 'en')
voice.reply({ id: events.at(-1).id, status: 'ok' })
assert(status.hidden)
q.issue = { retry: true }
expect('MIDI read error. Deep rack.', 'en')
q.issue = null
q.z = 21
expect('Play Cymbal five.', 'en')
q.all.review = true
expect('All done. Review the inputs.', 'en')
assert.equal(timers.size, 0)
q.all = null
refresh()
assert.equal(events.at(-1).cmd, 'learnSilence')
const count = events.length
q.voice.options.enabled = false
q.all = { kicks: [] }
refresh()
assert.equal(events.length, count)
console.log(
  'PASS | voice prompts, language, custom names, reminder, skip, retry, stale replies, review, mute',
)
