'use strict'
// node tests/rehearsal-steps.cjs — saved results rely on the same IDs in both languages.
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm')
let language = 'en'
const context = vm.createContext({
  t: (en, de) => (language === 'de' ? de : en),
})
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', 'rehearsal-steps.js'), 'utf8'), context, {
  filename: 'rehearsal-steps.js',
})
const steps = () => structuredClone(context.rehearsalSteps())
const english = steps()
language = 'de'
const german = steps()
const counts = [9, 5, 9, 8, 8, 8, 5]
const actions = new Set([
  'connect',
  'display',
  'layout',
  'learn',
  'analysis',
  'calibrate',
  'monitor',
  'usb',
  'library',
  'vst',
  'set',
  'check',
  'groove',
  'versions',
  'pads',
  'scan',
  'arm',
  'panel',
  'files',
  'stage',
])
function checkText(en, de) {
  for (const text of [en, de]) {
    assert.equal(typeof text, 'string')
    assert(text.trim() && text.trim() === text)
    assert.doesNotMatch(text, /[<>\r\n]/)
  }
  assert.notEqual(en, de, 'Missing translation for ' + en)
}
assert.equal(english.length, counts.length)
assert.equal(german.length, counts.length)
for (const [i, count] of counts.entries()) {
  const en = english[i]
  const de = german[i]
  checkText(en.title, de.title)
  checkText(en.lead, de.lead)
  assert.equal(en.steps.length, count)
  assert.equal(de.steps.length, count)
  for (const [j, item] of en.steps.entries()) {
    const translated = de.steps[j]
    assert.equal(item.id, i + 1 + '.' + (j + 1))
    assert.equal(translated.id, item.id)
    checkText(item.title, translated.title)
    checkText(item.text, translated.text)
    assert.equal(translated.action, item.action)
    if ('action' in item) assert(actions.has(item.action), item.id + ' unknown action ' + item.action)
  }
}
assert.equal(english.flatMap((section) => section.steps).length, 52)
assert.match(english[3].lead, /backup/i)
assert.match(german[3].lead, /Backup|Sicherung/)
assert.match(english[4].lead, /replaces|overwrites/i)
assert.match(german[4].lead, /ersetzt|überschreibt/)
assert.equal(english[3].steps[1].action, 'arm')
assert.equal(german[1].steps[3].action, 'panel')
language = 'en'
assert.deepEqual(steps(), english)
console.log('PASS | 7 rehearsal sections, 52 stable IDs, bilingual content, safe actions and write cautions')
