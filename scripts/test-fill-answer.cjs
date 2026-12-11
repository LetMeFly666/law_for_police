// Run from the Codes directory: node scripts/test-fill-answer.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const app = fs.readFileSync('internal/web/app.js', 'utf8');
const html = fs.readFileSync('internal/web/index.html', 'utf8');
const server = fs.readFileSync('internal/server.go', 'utf8');
const sw = fs.readFileSync('internal/web/service-worker.js', 'utf8');

function functionSource(name) {
  const line = app.split('\n').find(value => value.startsWith(`function ${name}(`));
  assert.ok(line, `function ${name} exists`);
  return line;
}

// Matching rules: ignore punctuation and whitespace, but preserve all content
// characters and their order. NFKC also makes full-width punctuation/text usable.
{
  const context = {};
  vm.createContext(context);
  vm.runInContext([
    functionSource('normalizeFillAnswer'),
    functionSource('isFillAnswerCorrect'),
  ].join('\n'), context);

  const cases = [
    ['十个坚持', '十个坚持', true, 'exact answer'],
    ['十个坚持。', '十个坚持', true, 'Chinese punctuation is ignored'],
    ['十个坚持!', '十个坚持，', true, 'English and Chinese punctuation are ignored'],
    ['十 个\n坚 持', '十个坚持', true, 'whitespace is ignored'],
    ['全面, 严！治。', '全面；严；治', true, 'multi-blank separators/punctuation are ignored'],
    ['全面严治', '全面；严；治', true, 'multi-blank answer can be entered without separators'],
    ['治；严；全面', '全面；严；治', false, 'multi-blank order is significant'],
    ['锤头；镰刀', '镰刀；锤头', false, 'reversed multi-blank order is wrong'],
    ['十个坚持和', '十个坚持', false, 'extra answer content is not ignored'],
    ['十个坚决', '十个坚持', false, 'different answer content is wrong'],
    ['', '十个坚持', false, 'empty input never matches'],
    ['ＡＢＣ', 'ABC', true, 'full-width Latin characters normalize consistently'],
  ];
  for (const [input, expected, want, description] of cases) {
    assert.equal(context.isFillAnswerCorrect(input, expected), want, description);
  }
}

// Submission records exactly one automatic attempt; an empty input stays on
// the page so the user can choose the manual reveal/self-evaluation path.
{
  let recorded = null;
  let toastMessage = '';
  let focused = false;
  const input = {value: ' 十个坚持。 ', focus() { focused = true; }};
  const context = {
    mode: 'quiz', answerVisible: false, fillSubmittedText: '',
    currentQ: () => ({id: 'fill-1', type: '填空', answer: '十个坚持'}),
    $: id => id === 'fillAnswerInput' ? input : null,
    fillAnswerDrafts: new Map([['fill-1', input.value]]),
    applySelfTest: (q, correct, source) => { recorded = {qid: q.id, correct, source}; },
    toast: message => { toastMessage = message; },
  };
  vm.createContext(context);
  vm.runInContext([
    functionSource('normalizeFillAnswer'),
    functionSource('isFillAnswerCorrect'),
    functionSource('submitFillAnswer'),
  ].join('\n'), context);

  assert.equal(context.submitFillAnswer(), true);
  assert.deepEqual(recorded, {qid: 'fill-1', correct: true, source: 'fill-input'});
  assert.equal(context.fillSubmittedText, '十个坚持。');
  assert.equal(context.fillAnswerDrafts.has('fill-1'), false, 'submitted draft is removed');

  recorded = null;
  input.value = '   ';
  assert.equal(context.submitFillAnswer(), false);
  assert.equal(recorded, null, 'empty input does not create an attempt');
  assert.equal(focused, true, 'empty input directs focus back to the field');
  assert.match(toastMessage, /跳过输入/);

  context.answerVisible = true;
  input.value = '十个坚持';
  assert.equal(context.submitFillAnswer(), false, 'an already revealed answer cannot be submitted twice');
  assert.equal(recorded, null);
}

// Verify the rendered route for manual self-evaluation remains available.
assert.match(app, /跳过输入，查看答案/);
assert.match(app, /id=\"revealAnswer\"[^>]*>跳过输入，查看答案<\/button>/);
assert.match(app, /fill-answer-tools[\s\S]*?id=\"submitFillAnswer\"/);
assert.match(app, /fill-answer-tools[\s\S]*?fill-answer-input/);
assert.match(app, /if\(e\.target\.id==='revealAnswer'\)[\s\S]*?answerVisible=true;lastResult=null;renderQuestion\(\)/);
assert.match(app, /function renderSelfCheck\(q\)[\s\S]*?if\(mode==='quiz'&&\(\['判断','单选','多选'\]\.includes\(q\.type\)\|\|q\.type==='填空'\)&&lastResult!==null\)/);
assert.match(app, /e\.target\.closest\('#submitFillAnswer'\)\)\{submitFillAnswer\(\);return;/);
assert.match(app, /id="fillAnswerInput"[^>]*enterkeyhint="done"/);
assert.match(html, /\.fill-answer-input\{font-size:16px/);
assert.match(server, /const currentAppVersion = "1\.2\.5"/);
assert.match(sw, /law-study-shell-v20/);

const bankScript = html.match(/<script>const BANK = (\[.*?\]);<\/script>/s);
assert.ok(bankScript, 'question bank exists');
const bank = JSON.parse(bankScript[1]);
const fillQuestions = bank.filter(question => question.type === '填空');
const bankMatcher = {};
vm.createContext(bankMatcher);
vm.runInContext([functionSource('normalizeFillAnswer'), functionSource('isFillAnswerCorrect')].join('\n'), bankMatcher);
assert.equal(fillQuestions.length, 20, 'the current bank has 20 fill-in questions');
const fill14 = fillQuestions.find(question => question.no === 14);
assert.equal(fill14.question, '党执政后的最大危险是________。');
assert.equal(fill14.answer, '脱离群众');
assert.ok(!fill14.question.includes('脱离群众'), 'question 14 must not reveal its answer in the prompt');
assert.deepEqual(fillQuestions.filter(question => /[；;]/.test(question.answer)).map(question => question.no), [10, 11], 'only questions 10 and 11 have multiple blanks');
for (const question of fillQuestions) {
  assert.ok(question.answer.trim(), `fill-in question ${question.no} has a reference answer`);
  assert.equal(bankMatcher.isFillAnswerCorrect(question.answer, question.answer), true, `question ${question.no} reference answer matches itself`);
}
assert.match(app, /t\.source==='fill-input'\)\?'做题模式'/, 'fill-answer attempts are shown as quiz attempts in history');
assert.match(app, /e\.key==='Enter'&&!e\.isComposing&&e\.keyCode!==229/, 'Enter does not submit while a Chinese IME composition is active');

console.log('fill-answer tests passed: punctuation/whitespace tolerance, strict content and order, multi-blank handling, empty-input manual route, duplicate-submit guard, 20 bank entries, and v1.2.5 cache update');
