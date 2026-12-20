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
// Guided calibration shares the single Windows voice channel with pad learn.
// Cancel the earlier reminder and reject late events from both kinds of run.
let saved = { enabled: true, lang: 'auto', volume: 74 }
c.clamp = (x, min, max) => Math.min(max, Math.max(min, x))
c.pref = (key) => {
  assert.equal(key, 'learnVoice')
  return saved
}
c.savePref = (key, value) => {
  assert.equal(key, 'learnVoice')
  saved = { ...value }
  return true
}
q.voice.options.enabled = true
expect('Play Cymbal five.', 'en')
const [oldReminder] = timers
const learnId = events.at(-1).id
const reports = []
const a = voice.guide((msg) => reports.push(msg))
assert.notEqual(a.options, saved)
assert.deepEqual({ ...a.options }, saved)
assert.equal(events.at(-1).cmd, 'learnSilence')
assert.equal(timers.size, 0)
assert.equal(a.name(q.d, 21, true), 'Becken fünf')
assert.equal(a.name(q.d, 20, false), 'Tom five')
assert.equal(a.name(q.d, 5, true), 'Deep rack')
assert.equal(a.name(q.d, 9, true), 'Hai-Hätt')
c.learnSession = null
a.say('Play Tom five.', 'Jetzt Tom fünf.')
const first = events.at(-1)
assert.deepEqual(first, {
  cmd: 'learnSpeak',
  id: learnId + 1,
  text: 'Jetzt Tom fünf.',
  lang: 'de',
  volume: 74,
})
oldReminder()
assert.equal(events.at(-1), first)
assert.equal(timers.size, 0, 'guidance owns its own reminders')
a.say('Four hits.', 'Vier Schläge.')
voice.reply({ id: learnId, status: 'error' })
voice.reply({ id: first.id, status: 'missing' })
assert.deepEqual(reports, [])
voice.reply({ id: events.at(-1).id, status: 'ok' })
assert.deepEqual(reports, [''])
a.set({ lang: 'en' })
a.set({ volume: 81 })
assert.deepEqual(saved, { enabled: true, lang: 'en', volume: 81 })
a.say('Again.\nSnare.', 'Noch einmal.')
assert.equal(events.at(-1).text, 'Again. Snare.')
assert.equal(events.at(-1).volume, 81)
voice.reply({ id: events.at(-1).id, status: 'missing' })
assert.match(reports[1], /Keine Windows-Stimme für Englisch/)
a.say('Play kick.', 'Kick spielen.')
const paused = events.at(-1).id
a.set({ enabled: false })
assert.equal(events.at(-1).cmd, 'learnSilence')
const muted = events.length
a.say('Muted.', 'Stumm.')
voice.reply({ id: paused, status: 'ok' })
assert.equal(events.length, muted)
assert.equal(reports.length, 2)
a.set({ enabled: true, volume: 120, lang: 'xx' })
assert.deepEqual(saved, { enabled: true, lang: 'en', volume: 100 })
a.say('Next.', 'Weiter.')
const superseded = events.at(-1).id
const b = voice.guide((msg) => reports.push(msg))
assert.equal(events.at(-1).cmd, 'learnSilence')
assert.deepEqual({ ...b.options }, saved)
b.say('Verify.', 'Prüfen.')
const latest = events.at(-1)
a.dispose()
a.stop()
a.say('Late.', 'Zu spät.')
a.set({ enabled: false })
assert.equal(saved.enabled, true)
assert.equal(events.at(-1), latest)
voice.reply({ id: superseded, status: 'missing' })
b.stop()
assert.equal(events.at(-1).cmd, 'learnSilence')
voice.reply({ id: latest.id, status: 'error' })
assert.equal(reports.length, 2)
c.window.chrome = null
b.say('Next.', 'Weiter.')
assert.match(reports[2], /Sprachausgabe fehlgeschlagen/)
c.window.chrome = { webview: {} }
b.say('Last pad.', 'Letztes Pad.')
const done = events.at(-1).id
b.dispose()
assert.equal(events.at(-1).cmd, 'learnSilence')
c.learnSession = q
expect('Play Cymbal five.', 'en')
voice.reply({ id: done, status: 'missing' })
assert.equal(reports.length, 3)
assert(status.hidden)

// Long-form guides may advance only when SAPI reports playback completion.
const guide = voice.guide((msg) => reports.push(msg))
let completions = 0
const step = () => completions++
const long = 'Read the kit. '.repeat(85) + 'Check now.'
assert.equal(long.length, 1200)
guide.say(long, 'Prüfen.', step)
const longId = events.at(-1).id
assert.equal(events.at(-1).completion, true)
assert.equal(events.at(-1).text, long)
voice.reply({ id: longId, status: 'ok' })
assert.equal(completions, 0)
voice.reply({ id: longId, status: 'done' })
voice.reply({ id: longId, status: 'done' })
assert.equal(completions, 1)
guide.say('Next.', 'Weiter.', step)
const prior = events.at(-1).id
guide.say('Replacement.', 'Ersatz.', () => {
  step()
  guide.say('Final.', 'Letzte.', step)
})
voice.reply({ id: prior, status: 'done' })
assert.equal(completions, 1)
voice.reply({ id: events.at(-1).id, status: 'done' })
assert.equal(events.at(-1).text, 'Final.')
voice.reply({ id: events.at(-1).id, status: 'done' })
assert.equal(completions, 3)
for (const status of ['missing', 'error']) {
  guide.say('Play.', 'Spielen.', step)
  const id = events.at(-1).id
  voice.reply({ id, status })
  assert.match(reports.at(-1), /Windows|Sprachausgabe/)
  voice.reply({ id, status: 'done' })
}
for (const cancel of [
  () => guide.stop(),
  () => guide.set({ lang: 'de' }),
  () => guide.set({ enabled: false }),
  () => guide.dispose(),
]) {
  guide.set({ enabled: true })
  guide.say('Start.', 'Start.', step)
  const id = events.at(-1).id
  cancel()
  voice.reply({ id, status: 'done' })
}
assert.equal(completions, 3)
assert.equal(timers.size, 0)
console.log(
  'PASS | voice prompts, reminders, long guides, playback completion, mute, bilingual names and stale sessions',
)
