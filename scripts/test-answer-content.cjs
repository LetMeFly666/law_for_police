// Run from the Codes directory: node scripts/test-answer-content.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('internal/web/index.html', 'utf8');
const server = fs.readFileSync('internal/server.go', 'utf8');
const sw = fs.readFileSync('internal/web/service-worker.js', 'utf8');
const readme = fs.readFileSync('README.md', 'utf8');
const bankScript = html.match(/<script>const BANK = (\[.*?\]);<\/script>/s);
assert.ok(bankScript, 'question bank exists');
const bank = JSON.parse(bankScript[1]);
const byId = new Map(bank.map(q => [q.id, q]));

const short5 = byId.get('2026-short-5');
assert.equal(short5.answer, [
  '捍卫政治安全能力达到新高度；',
  '维护社会安全稳定能力得到新提高；',
  '公共安全治理水平得到新提升；',
  '服务高质量发展取得新成效；',
  '公安机关新质战斗力实现新突破；',
  '公安工作法治化水平迈上新台阶；',
  '新时代公安铁军建设迈出新步伐。',
].join('\n'));
assert.ok(!short5.answer.includes('按随题参考答案'));
assert.equal(short5.explanation, '', 'short answer 5 does not append a source caveat as an explanation');
assert.equal(short5.law || '', '', 'short answer 5 does not append a generated legal-basis note');
assert.deepEqual(short5.sources, []);
assert.ok(!Object.hasOwn(short5, 'caveat'));

const short6 = byId.get('2026-short-6');
assert.equal(short6.answer.split('\n').length, 6);
assert.ok(short6.answer.startsWith('（1）党员个人服从党的组织'));
assert.ok(short6.answer.endsWith('（6）党禁止任何形式的个人崇拜。'));
assert.ok(!short6.answer.includes('民主集中制的六项基本原则'));
assert.ok(!short6.answer.includes('题目要求任意答出三点即可'));

const short7 = byId.get('2026-short-7');
assert.equal(short7.answer.split('\n').length, 5);
assert.ok(short7.answer.startsWith('（1）以人民安全为宗旨'));
assert.ok(!short7.answer.startsWith('总体国家安全观的五大要素'));
assert.equal(byId.get('2026-short-8').answer, '新时代为什么实行全面依法治国、怎样实行全面依法治国。');
assert.equal(byId.get('2026-short-9').answer.split('\n').length, 8);
assert.ok(!byId.get('2026-short-9').answer.startsWith('八项主要内容是'));

const expectedEssays = [
`（1）抓常，就是要经常抓、见常态。要把作风建设时刻摆上位置、有机融入日常工作，做到管事就管人，管人就管思想、管作风；经常分析班子和干部队伍作风状况，及时掌握苗头性、倾向性问题。
（2）抓细，就是要深入抓、见实招。就是要对干部群众特别是基层群众反映的作风问题一一回应、具体解决。要透过现象看本质，在解决个别具体问题的同时，着力解决面上的普遍性问题
（3）抓长，就是要持久抓、见长效。作风建设重在持久，必须反复抓，持之以恒、久久为功。不能三天打鱼两天晒网，集中抓的时候雷霆万钧，平时放任自流。要认真落实作风建设各项制度，做到有章必循、违规必究。
（出自习近平总书记在参加河南省兰考县委常委班子专题民主生活会时的讲话）

关系（无官方出处，合理即可）：
缺一不可，都服务于推进作风建设常态化长效化这一整体要求。“抓常”解决的是“会不会回潮” 的问题，使作风建设不因时段更替而中断；“抓细”解决的是“能不能落地” 的问题，使要求不停留在原则层面；“抓长”解决的是“有没有长效” 的问题，使成效沉淀为制度和习惯。`,
`2026年习近平总书记就建设更高水平平安中国作出重要指示，明确“在国家更加安全、社会更加有序、治理更加有效、人民更加满意上持续用力，以更高水平平安中国建设保障中国式现代化行稳致远”。
习近平强调，新征程上，要以新时代中国特色社会主义思想为指导，坚定不移贯彻总体国家安全观，坚持和加强党的全面领导，统筹发展和安全，注重惩防并举、标本兼治，强化法治支撑、科技赋能，加强国家安全体系和能力建设，提高公共安全治理水平，完善社会治理体系，防范化解各类风险，在国家更加安全、社会更加有序、治理更加有效、人民更加满意上持续用力，以更高水平平安中国建设保障中国式现代化行稳致远。
（出自新华社北京9月28日电 习近平就建设更高水平平安中国作出重要指示强调 坚定不移贯彻总体国家安全观 以更高水平平安中国建设保障中国式现代化行稳致远）

采分点：
1.坚持和加强党的领导，以习近平新时代中国特色社会主义思想为指导。
2.坚定不移贯彻总体国家安全观，加强国家安全体系和能力建设。
3.统筹发展和安全，注重惩防并举、标本兼治。
4.完善社会治理体系，强化法治支撑、科技赋能。`,
`（1）“六个坚持”：坚持政治统领、坚持人民至上、坚持服务大局、坚持法治思维、坚持改革创新、坚持系统观念。
（2）各自的核心要求
① 坚持政治统领：切实将党的绝对领导贯穿公安工作各方面全过程，确保公安工作正确政治方向。
② 坚持人民至上：忠实践行人民公安为人民的初心使命，始终把维护人民群众生命财产安全放在第一位。
③ 坚持服务大局：聚焦国家重大战略和服务高质量发展，自觉将公安工作融入党和国家大局中去谋划推进。
④ 坚持法治思维：落实严格规范公正文明执法的要求，着力建设更高水平的法治公安。
⑤ 坚持改革创新：深入实施改革强警战略，深化推进体制机制改革，着力提升公安机关新质战斗力，不断塑造公安工作发展新优势新动能。
⑥ 坚持系统观念：正确处理改革发展稳定关系，注重统筹兼顾、综合施策、系统推进。`,
`“十五五”规划纲要明确“坚持系统治理、依法治理、综合治理、源头治理，完善共建共治共享的社会治理制度，健全社会工作体制机制和社会治理政策法律法规体系，推进社会治理现代化”。
（1）夯实基层社会治理根基。坚持和发展新时代“枫桥经验”，健全党组织领导的自治、法治、德治相结合的城乡基层治理体系。
（2）提升新兴领域治理效能。加强新经济组织、新社会组织、新就业群体党的建设，进一步扩大党的组织覆盖和工作覆盖，加强和改进对各类社会群体的政治引领和服务管理。
（3）有效维护社会安全稳定。完善正确处理新形势下人民内部矛盾机制，畅通和规范群众诉求表达、利益协调、权益保障通道，深入推动矛盾纠纷源头化解、多元化解、有序化解。
（出自“十五五”规划纲要原文）`,
];
for (let i = 1; i <= 4; i++) {
  const q = byId.get(`2026-essay-${i}`);
  assert.equal(q.answer, expectedEssays[i - 1], `essay ${i} exactly matches the supplied original answer`);
  assert.equal(q.explanation, '', `essay ${i} has no added model-written explanation`);
  assert.equal(q.law || '', '', `essay ${i} does not append a separate generated legal-basis block`);
  assert.deepEqual(q.sources, [], `essay ${i} does not append unrelated source links`);
  assert.ok(!Object.hasOwn(q, 'caveat'), `essay ${i} has no appended caveat`);
}

// The answer container already uses pre-wrap, so newline-delimited answer items render on separate lines.
assert.match(html, /\.answer-content\{[^}]*white-space:pre-wrap/);
assert.match(server, /const currentAppVersion = "1\.2\.6"/);
assert.match(server, /Title:\s+"简答与论述答案按原始内容修订"/);
assert.match(sw, /law-study-shell-v21/);
assert.match(html, /版本号 v1\.2\.6/);
assert.match(readme, /## v1\.2\.6（2026-12-16）/);

console.log('answer-content tests passed: short answers 5–9 cleaned, original essay answers 1–4 preserved exactly, numbered items line-broken, and v1.2.6 release/cache metadata updated');
