const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const app = fs.readFileSync('internal/web/app.js', 'utf8');
const prefix = app.slice(0, app.indexOf("const STORE_KEY ="));
const values = new Map([
  ['lawStudyBook.v2', '{"mastery":{"old-q":{}}}'],
  ['lawStudy.deviceToken.v1', 'old-token'],
  ['lawStudy.recoveryCode.v1', 'old-recovery-code'],
  ['unrelated-site-key', 'keep-me'],
]);
const sessionValues = new Map([
  ['lawStudy.randomSession.v1', 'old-session'],
  ['unrelated-session-key', 'keep-me-too'],
]);
const storage = map => ({
  get length() { return map.size; },
  key(i) { return [...map.keys()][i] ?? null; },
  getItem(k) { return map.has(k) ? map.get(k) : null; },
  setItem(k, v) { map.set(k, String(v)); },
  removeItem(k) { map.delete(k); },
});
const makeContext = () => ({
  localStorage: storage(values),
  sessionStorage: storage(sessionValues),
  console,
});
vm.runInNewContext(prefix, makeContext());
assert.equal(values.has('lawStudyBook.v2'), false);
assert.equal(values.has('lawStudy.deviceToken.v1'), false);
assert.equal(values.has('lawStudy.recoveryCode.v1'), false);
assert.equal(sessionValues.has('lawStudy.randomSession.v1'), false);
assert.equal(values.get('unrelated-site-key'), 'keep-me');
assert.equal(sessionValues.get('unrelated-session-key'), 'keep-me-too');
assert.equal(values.get('lawStudy.clientDataEpoch'), '2026-12-07');

values.set('lawStudyBook.v2', 'new-user-data');
vm.runInNewContext(prefix, makeContext());
assert.equal(values.get('lawStudyBook.v2'), 'new-user-data', 'same epoch must not clear newly created data');

const sw = fs.readFileSync('internal/web/service-worker.js', 'utf8');
assert.match(sw, /law-study-shell-v15/);
assert.match(sw, /client\.navigate\(client\.url\)/);
const html = fs.readFileSync('internal/web/index.html', 'utf8');
assert.match(html, /法律考试旧数据恢复请联系管理员<a href="mailto:Tisfy@qq\.com">Tisfy@qq\.com<\/a>/);
console.log('data reset tests passed: stale local credentials and study state are cleared once, unrelated storage is preserved, old tabs reload, and the notice is present');
