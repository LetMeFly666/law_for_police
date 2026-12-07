const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('internal/web/admin.html', 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/i)?.[1];
assert.ok(script, 'admin page inline script exists');

const ids = [...html.matchAll(/id="([^"]+)"/g)].map(match => match[1]);
const elements = new Map(ids.map(id => [id, {
  id, value: '', innerHTML: '', textContent: '', disabled: false,
  classList: { toggle() {}, add() {}, remove() {} },
  handlers: {},
  addEventListener(name, callback) { this.handlers[name] = callback; },
}]));

const saved = new Map([['lawStudyAdminToken', 'test-admin-token-12345678901234567890']]);
const localStorage = {
  getItem: key => saved.has(key) ? saved.get(key) : null,
  setItem: (key, value) => saved.set(key, String(value)),
  removeItem: key => saved.delete(key),
};
const calls = [];
const sampleUA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

async function fetchMock(url, options = {}) {
  calls.push({url, options});
  let data = {};
  if (url.startsWith('/api/admin/overview')) data = {generated_at: 0};
  else if (url.startsWith('/api/admin/users')) data = {total: 0, items: []};
  else if (url.startsWith('/api/admin/devices')) data = {
    total: 1,
    items: [{id: 'device-1', user_id: 'user-1', nickname: '测试账号', email: '', created_at: 1, last_seen: 2, user_agent: sampleUA}],
  };
  else if (url.startsWith('/api/admin/feedback')) data = [];
  return {ok: true, json: async () => data};
}

const context = {
  document: {getElementById: id => elements.get(id) || null, querySelectorAll: () => []},
  localStorage,
  fetch: fetchMock,
  console,
  Date, Number, String, Math, Promise,
  encodeURIComponent,
};
vm.runInNewContext(script, context);

async function waitForInitialLoad() {
  for (let i = 0; i < 50; i++) {
    if (calls.some(call => call.url.startsWith('/api/admin/feedback'))) return;
    await new Promise(resolve => setTimeout(resolve, 2));
  }
  throw new Error('admin page did not finish initial load');
}

(async () => {
  await waitForInitialLoad();
  assert.ok(calls.length >= 4, 'saved token automatically loads admin data');
  assert.ok(calls.every(call => call.options.headers['X-Admin-Token'] === saved.get('lawStudyAdminToken')));
  assert.ok(calls.some(call => call.url.includes('/api/admin/users?limit=20&offset=0&sort=last_seen_desc')));
  assert.ok(calls.some(call => call.url.includes('/api/admin/devices?limit=20&offset=0&sort=last_seen_desc')));
  assert.match(elements.get('devices').innerHTML, /iPhone · Safari/, 'device and browser are identified from User-Agent');

  await elements.get('userTable').handlers.click({target:{closest:()=>({dataset:{userSort:'study_time'}})}});
  assert.ok(calls.some(call => call.url.includes('sort=study_time_desc')));
  elements.get('userPageSize').value = '50';
  await elements.get('userPageSize').onchange();
  assert.ok(calls.some(call => call.url.includes('users?limit=50')));

  await elements.get('deviceTable').handlers.click({target:{closest:()=>({dataset:{deviceSort:'last_seen'}})}});
  assert.ok(calls.some(call => call.url.includes('sort=last_seen_asc')));
  elements.get('devicePageSize').value = '10';
  await elements.get('devicePageSize').onchange();
  assert.ok(calls.some(call => call.url.includes('devices?limit=10')));

  elements.get('forget').onclick();
  assert.equal(saved.has('lawStudyAdminToken'), false, 'manual token clearing removes persistent value');
  console.log('admin UI tests passed: persistent token, sorting, page-size selection, and device/browser labels');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
