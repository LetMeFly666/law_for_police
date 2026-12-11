// Run from the Codes directory: node scripts/test-ui-regressions.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'internal/web/app.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'internal/web/index.html'), 'utf8');
const sw = fs.readFileSync(path.join(root, 'internal/web/service-worker.js'), 'utf8');
const server = fs.readFileSync(path.join(root, 'internal/server.go'), 'utf8');

function extract(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, `cannot extract ${startMarker}`);
  return source.slice(start, end);
}

class ClassList {
  constructor() { this.values = new Set(); }
  add(value) { this.values.add(value); }
  remove(value) { this.values.delete(value); }
  contains(value) { return this.values.has(value); }
  toggle(value, force) {
    const next = force === undefined ? !this.contains(value) : !!force;
    if (next) this.add(value); else this.remove(value);
    return next;
  }
}

// Modal queue regression: the first announcement stays visible, the update
// popup waits, and closing one modal immediately reveals the next without
// briefly enabling clicks on the page behind it.
{
  const ids = ['dataResetAnnouncement', 'appUpdateModal'];
  const elements = new Map(ids.map(id => [id, {
    id, inert: true, attrs: {}, classList: new ClassList(),
    setAttribute(name, value) { this.attrs[name] = value; },
  }]));
  const body = { classList: new ClassList() };
  const document = {
    body,
    querySelector(selector) {
      if (selector !== '.modal-backdrop.show') return null;
      return [...elements.values()].find(element => element.classList.contains('show')) || null;
    },
  };
  const context = { document, $: id => elements.get(id), Set, requestAnimationFrame: callback => callback() };
  vm.createContext(context);
  vm.runInContext(extract(app, 'const modalQueue=[];', 'function currentSectionItems(){return'), context);
  context.openModal('dataResetAnnouncement');
  context.openModal('appUpdateModal');
  assert.equal(elements.get('dataResetAnnouncement').classList.contains('show'), true);
  assert.equal(elements.get('appUpdateModal').classList.contains('show'), false);
  assert.equal(body.classList.contains('modal-open'), true);
  context.closeModal('dataResetAnnouncement');
  assert.equal(elements.get('dataResetAnnouncement').classList.contains('show'), false);
  assert.equal(elements.get('appUpdateModal').classList.contains('show'), true);
  assert.equal(body.classList.contains('modal-open'), true, 'background remains blocked while the next modal is shown');
  context.closeModal('appUpdateModal');
  assert.equal(body.classList.contains('modal-open'), false, 'background click lock is removed after the last modal closes');
}

// Auto-submit regression: single-choice and true/false submit on selection;
// multiple-choice still waits for an explicit submit.
{
  const optionsArea = { querySelectorAll: () => [] };
  const submitButton = { disabled: true };
  const elements = { optionsArea, submitAnswer: submitButton };
  const context = {
    selected: new Set(), mode: 'quiz', answerVisible: false, lastResult: null,
    $: id => elements[id],
    currentQ: () => context.question,
    optionPresentation: q => ({ answer: q.answer }),
    applySelfTest: (_q, correct) => { context.recorded = correct; },
  };
  vm.createContext(context);
  vm.runInContext(extract(app, 'function submitObjective(){', 'function handleQuizKeyboardShortcut(e){'), context);

  context.question = { type: '单选', answer: 'B' };
  context.updateSelectedOption('B');
  assert.equal(context.recorded, true, 'single choice submits immediately');
  assert.equal(context.answerVisible, true);

  context.selected = new Set(); context.answerVisible = false; context.lastResult = null; delete context.recorded;
  context.question = { type: '判断', answer: '√' };
  context.updateSelectedOption('√');
  assert.equal(context.recorded, true, 'true/false submits immediately');

  context.selected = new Set(); context.answerVisible = false; context.lastResult = null; delete context.recorded;
  context.question = { type: '多选', answer: 'AC' };
  context.updateSelectedOption('A');
  context.updateSelectedOption('C');
  assert.equal(context.recorded, undefined, 'multiple choice does not submit while selecting');
  context.submitObjective();
  assert.equal(context.recorded, true, 'multiple choice submits correctly on explicit submission');
}

// UI requirements and regression guards.
assert.match(app, /if\(mode==='quiz'&&q\.type==='多选'&&opts\.length\)/, 'only multiple-choice should render the submit button');
assert.match(app, /else if\(!answerVisible&&!opts\.length&&q\.type!==\'填空\'\)/, 'single-choice and true/false do not show a reveal button instead of requiring an answer');
assert.match(app, /function finishInlineNote\(\)\{const input=\$\('inlineNoteText'\);input\?\.blur\(\)/, 'finish note blurs the editor before replacing it');
assert.match(html, /\.inline-note-editor\{font-size:16px/, 'note editor uses iOS-safe 16px text');
assert.match(html, /id="progressLabel"[\s\S]*?id="progressFill"[\s\S]*?id="studyTime"/, 'progress bar appears above study time');
assert.match(html, /class="btn" id="requestEmailCode"/, 'send-binding button keeps its original neutral style');
assert.doesNotMatch(html, /#requestEmailCode[^}]*min-width/, 'send-binding button must not be widened');
assert.match(html, /class="btn primary" id="saveProfile"/, 'save-settings button keeps its original blue style');
assert.match(html, /class="btn primary email-verify-button" id="verifyEmail"/, 'only the verification-submit button is emphasized');
assert.match(html, /\.modal-backdrop\.show\{pointer-events:auto\}/, 'visible modal backdrop captures pointer events');
assert.match(html, /body\.modal-open \.app,body\.modal-open \.bottom-bar\{pointer-events:none!important\}/, 'background content is inert while a modal is open');
assert.match(sw, /law-study-shell-v20/);
assert.match(server, /const currentAppVersion = "1\.2\.5"/);
assert.doesNotMatch(app, /1\.2\.1/);
const bankScript = html.match(/<script>const BANK = (\[.*?\]);<\/script>/s);
assert.ok(bankScript, 'embedded question bank exists');
const bank = JSON.parse(bankScript[1]);
assert.equal(bank.find(question => question.id === '2026-judge-25').answer, '√');
assert.equal(fs.readdirSync(path.join(root, 'docs/2026-exam')).some(name => name.endsWith('.docx')), false, 'project docs directory has no bundled DOCX files');

console.log('UI regression tests passed: modal queue and click isolation, immediate single/true-false judging, multi-select submit, iOS note zoom prevention, button styles, progress order, SW v20, and judge-25 answer.');
