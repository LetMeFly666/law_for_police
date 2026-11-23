const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const app = fs.readFileSync('internal/web/app.js', 'utf8');
const html = fs.readFileSync('internal/web/index.html', 'utf8');
const server = fs.readFileSync('internal/server.go', 'utf8');

function getOneLineFunction(name) {
  const line = app.split('\n').find(value => value.startsWith(`function ${name}(`));
  assert.ok(line, `function ${name} exists`);
  return line;
}

const context = {Object, Array, Number, String, Math, Date};
vm.createContext(context);
vm.runInContext([
  getOneLineFunction('noteHasContent'),
  getOneLineFunction('collectPersonalNotes'),
  getOneLineFunction('defaultMySharesTab'),
].join('\n'), context);

const bank = [
  {id: 'q1', section: '简答题', no: 1, question: '第一题'},
  {id: 'q2', section: '判断题', no: 2, question: '第二题'},
];
const notes = {
  q1: {text: '  有文字笔记  ', updatedAt: 20, strokes: [{id: 'a', deleted: true}]},
  q2: {text: '', strokes: [{id: 'b', deleted: false}], strokesUpdatedAt: 30},
  unknown: {text: '无对应题目的旧笔记', updatedAt: 100},
  empty: {text: '  ', strokes: [{id: 'c', deleted: true}]},
};
const collected = context.collectPersonalNotes(notes, bank);
assert.equal(collected.length, 2, 'text notes and active drawing notes are listed; deleted/unknown notes are excluded');
assert.deepEqual(collected.map(item => item.qid), ['q2', 'q1'], 'notes sort by latest update first');
assert.equal(context.defaultMySharesTab(0, 2), 'notes', 'notes are the default when the user has notes but no own experiences');
assert.equal(context.defaultMySharesTab(1, 2), 'experiences', 'own experiences take priority when present');
assert.equal(context.defaultMySharesTab(0, 0), 'experiences', 'experiences is the fallback when both lists are empty');

assert.match(html, /id="mySharesOpen">心得笔记</, 'the launcher is renamed to 心得笔记');
assert.match(html, /id="shareExperiencesTab"[^>]*data-share-tab="experiences"/, '心得 tab exists');
assert.match(html, /id="shareNotesTab"[^>]*data-share-tab="notes"/, '笔记 tab exists');
assert.match(html, /class="share-tab-track" id="shareTabTrack"/, 'tab content uses a horizontal sliding track');
assert.doesNotMatch(html.match(/<button[^>]*id="shareExperiencesTab"[^>]*>/)?.[0] || '', /class="[^"]*btn/, 'tabs are not styled with regular btn classes');
assert.match(html.match(/<button[^>]*id="openReleaseHistory"[^>]*>([^<]*)<\/button>/)?.[1] || '', /版本号 v1\.0\.8/, 'footer shows the current version as the history entry');
assert.match(html, /id="appReleaseHistoryModal"/, 'a dedicated full history modal exists');

assert.match(app, /async function openFullAppReleaseHistory\([\s\S]*?result\.releases\)\?result\.releases\.slice\(\)\.reverse\(\)/, 'full history displays every release in reverse chronological order');
assert.doesNotMatch(app.match(/async function openFullAppReleaseHistory\([\s\S]*?\n\}/)?.[0] || '', /historyReleases\(/, 'full history does not filter already-read releases');
assert.match(app, /if\(myShareOffset>=myShareTotal&&!communityShareLoaded\)await loadMoreCommunityShares\(true\)/, 'community experiences are loaded only after all own experiences');
assert.match(app, /\/api\/experiences\/community\?limit=/, 'community experiences are paginated');
assert.match(app, /function setMySharesTab\([\s\S]*?translateX\(-50%\)/, 'switching tabs slides the content horizontally');

assert.match(server, /GET \/api\/experiences\/community/);
assert.match(server, /const experiencePopularityOrder = "likes_count DESC,e\.created_at DESC,e\.id DESC"/);
assert.match(server, /WHERE e\.user_id<>\?/);
assert.match(server, /ORDER BY ` \+ experiencePopularityOrder/);


function getFunctionLine(name) {
  const line = app.split('\n').find(value => value.startsWith(`async function ${name}(`) || value.startsWith(`function ${name}(`));
  assert.ok(line, `function ${name} exists`);
  return line;
}

async function testOwnFirstPagination() {
  const elements = new Map();
  for (const id of ['shareExperienceCount', 'shareNoteCount', 'mySharesList', 'mySharesModal', 'myOwnSharesList', 'communitySharesList', 'communitySharesSection']) {
    elements.set(id, {id, innerHTML: '',
      classList: {add() {}, remove() {}},
      querySelector() { return {}; },
    });
  }
  const calls = [];
  const rendered = [];
  const context = {
    myShareCache: [], myShareOffset: 0, myShareTotal: 0, mySharePageSize: 2,
    communityShareCache: [], communityShareOffset: 0, communityShareTotal: 0, communityShareLoaded: false,
    state: {notes: {}}, BANK: [],
    $: id => elements.get(id),
    collectPersonalNotes: () => [],
    renderShareList: (items, container, own, append) => rendered.push({container: container.id, ids: items.map(x => x.id), own, append}),
    setInfiniteSentinel() {},
    api: async path => {
      calls.push(path);
      const [base, query=''] = path.split('?');
      const args = new URLSearchParams(query);
      const offset = Number(args.get('offset'));
      if (base.endsWith('/mine')) {
        const all = ['mine-1', 'mine-2', 'mine-3'];
        return {total: all.length, items: all.slice(offset, offset + 2).map(id => ({id}))};
      }
      assert.equal(base, '/api/experiences/community');
      const all = ['peer-1', 'peer-2', 'peer-3'];
      return {total: all.length, items: all.slice(offset, offset + 2).map(id => ({id, is_mine: false}))};
    },
  };
  vm.createContext(context);
  vm.runInContext([
    getFunctionLine('updatePersonalShareCounts'),
    getFunctionLine('updatePersonalShareSentinel'),
    getFunctionLine('loadMoreCommunityShares'),
    getFunctionLine('loadNextPersonalSharePage'),
    getFunctionLine('loadMoreMyShares'),
  ].join('\n'), context);

  await vm.runInContext('loadMoreMyShares(true)', context);
  assert.equal(calls.length, 1, 'first page only requests own experiences');
  assert.ok(calls[0].startsWith('/api/experiences/mine?'));
  assert.equal(context.myShareOffset, 2);
  assert.equal(context.communityShareLoaded, false, 'community loading waits until every own page is loaded');

  await vm.runInContext('loadNextPersonalSharePage()', context);
  assert.ok(calls[1].startsWith('/api/experiences/mine?limit=2&offset=2'));
  assert.ok(calls[2].startsWith('/api/experiences/community?limit=2&offset=0'));
  assert.deepEqual(rendered.map(x => x.ids[0]), ['mine-1', 'mine-3', 'peer-1']);
  assert.deepEqual(rendered.map(x => x.container), ['myOwnSharesList', 'myOwnSharesList', 'communitySharesList']);

  await vm.runInContext('loadNextPersonalSharePage()', context);
  assert.ok(calls[3].startsWith('/api/experiences/community?limit=2&offset=2'));
  assert.equal(context.communityShareOffset, 3);
}

testOwnFirstPagination().then(() => {
  console.log('experience list pagination test passed: all own pages load before community pages, then community pages continue');
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});

console.log('experience/notes UI tests passed: notes collection and default tab, sliding tabs, complete update history, own-first community pagination, and popularity ordering');
