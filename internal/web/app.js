const CLIENT_DATA_EPOCH = '2026-12-07';
const CLIENT_DATA_EPOCH_KEY = 'lawStudy.clientDataEpoch';
const RESET_ANNOUNCEMENT_KEY = 'lawStudy.resetAnnouncement.2026-12-07';
function resetClientDataForNewExam(){
  try{
    if(localStorage.getItem(CLIENT_DATA_EPOCH_KEY)===CLIENT_DATA_EPOCH)return;
    for(let i=localStorage.length-1;i>=0;i--){const key=localStorage.key(i);if(key&&key.startsWith('lawStudy'))localStorage.removeItem(key);}
    for(let i=sessionStorage.length-1;i>=0;i--){const key=sessionStorage.key(i);if(key&&key.startsWith('lawStudy'))sessionStorage.removeItem(key);}
    localStorage.setItem(CLIENT_DATA_EPOCH_KEY,CLIENT_DATA_EPOCH);
  }catch(e){console.warn('清理旧题库本地数据失败',e);}
}
resetClientDataForNewExam();

const EMAIL_BIND_COOLDOWN_KEY='lawStudy.emailBindCooldownUntil';
const EMAIL_RECOVERY_COOLDOWN_KEY='lawStudy.emailRecoveryCooldownUntil';
const EMAIL_SEND_COOLDOWN_MS=60000;
let emailCooldownTicker=null;
function updateEmailCooldownButton(buttonId,key,baseText){
  const button=$(buttonId);if(!button)return;
  const until=Number(localStorage.getItem(key)||0),remaining=Math.ceil((until-Date.now())/1000);
  if(remaining<=0){localStorage.removeItem(key);button.disabled=false;button.textContent=baseText;return;}
  button.disabled=true;button.textContent=`重新发送（${remaining}秒）`;
}
function syncEmailCooldowns(){
  updateEmailCooldownButton('requestRecoveryEmail',EMAIL_RECOVERY_COOLDOWN_KEY,'发送找回验证码');
  updateEmailCooldownButton('requestEmailCode',EMAIL_BIND_COOLDOWN_KEY,state.profile?.email?'更换绑定邮箱':'发送绑定验证码');
  if(!emailCooldownTicker)emailCooldownTicker=setInterval(()=>syncEmailCooldowns(),1000);
}
function startEmailCooldown(buttonId,key,baseText){
  localStorage.setItem(key,String(Date.now()+EMAIL_SEND_COOLDOWN_MS));
  updateEmailCooldownButton(buttonId,key,baseText);
}
function restoreEmailSendButton(buttonId,key,baseText){
  if(Number(localStorage.getItem(key)||0)<=Date.now()){
    localStorage.removeItem(key);const button=$(buttonId);if(button){button.disabled=false;button.textContent=baseText;}
  }
}

const STORE_KEY = 'lawStudyBook.v2';
const LEGACY_KEY = 'lawStudyBook.v1';
const TOKEN_KEY = 'lawStudy.deviceToken.v1';
const CURSOR_KEY = 'lawStudy.syncCursor.v1';
const SHADOW_KEY = 'lawStudy.syncShadow.v1';
const RECOVERY_KEY = 'lawStudy.recoveryCode.v1';
const OPTION_ORDER_HISTORY_KEY = 'lawStudy.optionOrderHistory.v1';
const RANDOM_SESSION_KEY = 'lawStudy.randomSession.v1';
const DRAW_TIP_KEY = 'lawStudy.drawTipSeen.v1';
const SECTIONS = ['判断题','填空题','单选题','多选题','简答题','论述题'];
const SECTION_PREFIX = {'判断题':'judge','填空题':'fill','单选题':'single','多选题':'multi','简答题':'short','论述题':'essay'};
const $ = id => document.getElementById(id);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const r=Math.random()*16|0;return (c==='x'?r:(r&0x3|0x8)).toString(16);}));
const now = () => Date.now();
const nicknameParts = {a:['认真','沉稳','好学','敏锐','自律','踏实','清醒','专注','从容','勤勉','理性','坚韧'],b:['白鹭','松鼠','海獭','山雀','青竹','星河','小鹿','云杉','鲸鱼','石榴','远山','月桂']};
function randomNickname(){return nicknameParts.a[Math.floor(Math.random()*nicknameParts.a.length)]+nicknameParts.b[Math.floor(Math.random()*nicknameParts.b.length)]+String(Math.floor(Math.random()*90+10));}
function freshState(){const t=now();return {version:2,profile:{nickname:randomNickname(),email:'',updatedAt:t},settings:{threshold:3,shuffleOptions:true,showUpdates:true,updatedAt:t},notes:{},favorites:{},mastery:{},tests:[],testClearAt:0};}
function mapLegacyId(id){if(!id)return id;const m=String(id).match(/^(判断题|填空题|单选题|多选题|简答题|论述题)-(\d+)$/);return m?`${SECTION_PREFIX[m[1]]}-${m[2]}`:id;}
function loadState(){
  try{const saved=localStorage.getItem(STORE_KEY);if(saved){const s=JSON.parse(saved);return {...freshState(),...s,profile:{...freshState().profile,...(s.profile||{})},settings:{threshold:3,shuffleOptions:true,showUpdates:true,...(s.settings||{})},notes:s.notes||{},favorites:s.favorites||{},mastery:s.mastery||{},tests:Array.isArray(s.tests)?s.tests:[]};}}
  catch(e){console.warn('读取本地学习记录失败',e);}
  const s=freshState();
  try{const raw=localStorage.getItem(LEGACY_KEY);if(raw){const old=JSON.parse(raw);for(const [k,v] of Object.entries(old.notes||{}))s.notes[mapLegacyId(k)]={...v,updatedAt:v.updatedAt||now()};for(const [k,v] of Object.entries(old.records||{})){const id=mapLegacyId(k);s.mastery[id]={status:v.status||'learning',streak:v.status==='mastered'?3:0,attempts:0,correct:0,updatedAt:v.updatedAt||now()};}for(const id of old.stars||[])s.favorites[mapLegacyId(id)]={saved:true,updatedAt:now()};s.tests=(old.tests||[]).map(t=>({...t,qid:mapLegacyId(t.qid),id:t.id||uid()}));}}
  catch(e){console.warn('旧版数据迁移失败',e);}
  return s;
}
let state=loadState();
let section=state.settings.section||'判断题',index=Number(state.settings.index)||0,mode=state.settings.mode||'quiz',filter=state.settings.filter||'all',searchText=state.settings.searchText||'',selected=new Set(),answerVisible=false,lastResult=null,showAnnotations=!!state.settings.showAnnotations,noteEditQID='';
const fillAnswerDrafts=new Map();
let fillSubmittedText='';
let randomMode=false,randomSequence=[],randomCursor=-1;
let cloud={token:localStorage.getItem(TOKEN_KEY)||'',cursor:Number(localStorage.getItem(CURSOR_KEY)||0),shadow:readShadow(),ready:false,checked:false,busy:false,pending:false,timer:0,settingsChanged:false};
let drawState={qid:'',strokes:[],active:null,tool:'pen',color:'#e53935',redoStack:[],lastSave:0,paperHeight:0};
const optionOrderCache=new Map();
let noteTimer=0, shareItems=[];
let logoClickCount=0,logoClickTimer=0;
const infiniteObservers=new WeakMap();
function setInfiniteSentinel(container,root,onLoad,hasMore){const old=infiniteObservers.get(container);if(old)old.disconnect();container.querySelector('[data-infinite-sentinel]')?.remove();if(!hasMore)return;const sentinel=document.createElement('button');sentinel.type='button';sentinel.dataset.infiniteSentinel='1';sentinel.className='btn';sentinel.style.cssText='display:block;margin:12px auto;padding:9px 18px';sentinel.textContent='继续下滑加载…';container.appendChild(sentinel);let busy=false,observer=null;const load=async()=>{if(busy)return;busy=true;sentinel.textContent='正在加载…';try{await onLoad();}catch(e){sentinel.textContent='加载失败，点击重试';observer?.disconnect();console.warn('分页加载失败',e);}finally{busy=false;}};sentinel.addEventListener('click',load);if(!('IntersectionObserver'in window))return;observer=new IntersectionObserver(entries=>{if(entries.some(x=>x.isIntersecting))load();},{root,rootMargin:'280px 0px'});observer.observe(sentinel);infiniteObservers.set(container,observer);}
function appendBeforeSentinel(container,html){const sentinel=container.querySelector('[data-infinite-sentinel]');if(sentinel)container.insertBefore(document.createRange().createContextualFragment(html),sentinel);else container.insertAdjacentHTML('beforeend',html);}
function readShadow(){try{return JSON.parse(localStorage.getItem(SHADOW_KEY)||'{}')}catch{return {}}}
function persistShadow(){localStorage.setItem(SHADOW_KEY,JSON.stringify(cloud.shadow));}
function saveState(schedule=true){state.settings={...state.settings,section,index,mode,filter,searchText,jumpOpen:!!$('jumpHolder')?.classList.contains('open'),showAnnotations,logoFullscreen:!!state.settings.logoFullscreen,updatedAt:now()};try{localStorage.setItem(STORE_KEY,JSON.stringify(state));}catch(e){toast('本地存储空间不足，部分记录可能无法保存');}renderStats();if(schedule)scheduleSync();}
function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function escapeRegExp(s){return s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');}
function highlightText(text, h){let out=esc(text);if(!h)return out;const entries=[];for(const x of (h.red||[]))if(x)entries.push({x,cls:'trap'});for(const x of (h.green||[]))if(x)entries.push({x,cls:'correct-word'});entries.sort((a,b)=>b.x.length-a.x.length);for(const e of entries){const safe=esc(e.x);out=out.replace(new RegExp(escapeRegExp(safe),'g'),m=>`<mark class="${e.cls}">${m}</mark>`);}return out;}
function toast(msg){const el=$('toast');el.textContent=msg;el.classList.add('show');clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.classList.remove('show'),2600);}
const modalQueue=[];
function visibleModal(){return document.querySelector('.modal-backdrop.show');}
function syncModalPageState(){document.body.classList.toggle('modal-open',!!visibleModal()||modalQueue.length>0);}
function revealModal(id){const modal=$(id);if(!modal)return;modal.classList.add('show');modal.setAttribute('aria-hidden','false');modal.inert=false;syncModalPageState();}
function openModal(id){
  const modal=$(id);if(!modal)return;
  const active=visibleModal();
  if(active&&active.id!==id){if(!modalQueue.includes(id))modalQueue.push(id);return;}
  const queuedIndex=modalQueue.indexOf(id);if(queuedIndex>=0)modalQueue.splice(queuedIndex,1);
  revealModal(id);
}
function closeModal(id){
  const modal=$(id);if(!modal)return;
  const wasVisible=modal.classList.contains('show');
  modal.classList.remove('show');modal.setAttribute('aria-hidden','true');modal.inert=true;
  const queuedIndex=modalQueue.indexOf(id);if(queuedIndex>=0)modalQueue.splice(queuedIndex,1);
  if(wasVisible&&!visibleModal()&&modalQueue.length){
    const next=modalQueue.shift();
    revealModal(next);
  }
  syncModalPageState();
}
function currentSectionItems(){return BANK.filter(q=>q.section===section);}
function isFavorite(id){return !!state.favorites[id]?.saved;}
function masteryOf(id){return state.mastery[id]||{status:'untested',streak:0,attempts:0,correct:0};}
function filterQuestions(items){let a=items.slice();if(searchText.trim()){const term=searchText.trim().toLowerCase();a=a.filter(q=>(q.question+' '+q.answer+' '+q.explanation+' '+(q.memory||'')+' '+(q.law||'')).toLowerCase().includes(term));}if(filter==='favorites')a=a.filter(q=>isFavorite(q.id));if(filter==='unmastered')a=a.filter(q=>masteryOf(q.id).status!=='mastered');if(filter==='mastered')a=a.filter(q=>masteryOf(q.id).status==='mastered');if(filter==='untested')a=a.filter(q=>masteryOf(q.id).attempts===0);return a;}
function baseList(){return filterQuestions(searchText.trim()?BANK:BANK.filter(q=>q.section===section));}
function list(){return baseList();}
function currentQ(){if(randomMode){const q=BANK.find(x=>x.id===randomSequence[randomCursor]);if(q){section=q.section;const pos=list().findIndex(x=>x.id===q.id);if(pos>=0)index=pos;return q;}stopRandomMode();}const a=list();if(!a.length)return null;index=Math.max(0,Math.min(index,a.length-1));return a[index];}
function shuffled(items){const out=items.slice();for(let i=out.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[out[i],out[j]]=[out[j],out[i]];}return out;}
function buildRandomSequence(startQuestion,eligibleBySection,sectionOrder){const startAt=sectionOrder.indexOf(startQuestion.section);if(startAt<0)return [];const sequence=[];for(let i=startAt;i<sectionOrder.length;i++){const type=sectionOrder[i];const items=(eligibleBySection(type)||[]).slice();if(!items.length)continue;if(type===startQuestion.section){const rest=shuffled(items.filter(q=>q.id!==startQuestion.id));sequence.push(startQuestion,...rest);}else sequence.push(...shuffled(items));}return sequence;}
function persistRandomSession(){try{if(randomMode)sessionStorage.setItem(RANDOM_SESSION_KEY,JSON.stringify({ids:randomSequence.map(q=>typeof q==='string'?q:q.id),cursor:randomCursor,section,filter,searchText}));else sessionStorage.removeItem(RANDOM_SESSION_KEY);}catch(e){console.warn('无法保存随机做题进度',e);}}
function restoreRandomSession(){try{const raw=sessionStorage.getItem(RANDOM_SESSION_KEY);if(!raw)return;const saved=JSON.parse(raw);if(saved.filter!==filter||saved.searchText!==searchText||!Array.isArray(saved.ids)||!saved.ids.length||!saved.ids.every(id=>BANK.some(q=>q.id===id)))return;randomSequence=saved.ids.slice();randomCursor=Math.max(0,Math.min(Number(saved.cursor)||0,randomSequence.length-1));randomMode=true;const q=BANK.find(x=>x.id===randomSequence[randomCursor]);if(q){section=q.section;index=list().findIndex(x=>x.id===q.id);}}catch(e){console.warn('恢复随机做题进度失败',e);}}
function updateRandomButton(){const b=$('randomBtn');if(!b)return;b.textContent=randomMode?'随机做题：开启':'随机做题：关闭';b.classList.toggle('active',randomMode);b.setAttribute('aria-pressed',randomMode?'true':'false');}
function startRandomMode(){const current=currentQ();if(!current)return;const sequence=buildRandomSequence(current,type=>filterQuestions(BANK.filter(q=>q.section===type)),SECTIONS);if(!sequence.length){toast('当前条件下没有可随机的题目');return;}randomSequence=sequence.map(q=>q.id);randomCursor=0;randomMode=true;section=current.section;index=list().findIndex(q=>q.id===current.id);answerVisible=mode==='study';selected.clear();lastResult=null;persistRandomSession();saveState();updateRandomButton();renderAll();}
function stopRandomMode(){if(!randomMode)return;randomMode=false;randomSequence=[];randomCursor=-1;persistRandomSession();updateRandomButton();}
function toggleRandomMode(){if(randomMode){stopRandomMode();saveState();renderAll();toast('已关闭随机做题');}else startRandomMode();}
function questionOptions(q){if(q.type==='判断')return [{key:'√',text:'正确'},{key:'×',text:'错误'}];return q.options||[];}
function remapOptionReferences(text,keyMap){
  if(!text||!keyMap)return String(text||'');
  // In Chinese explanations, A/B/C/D (including a compact answer such as
  // ABD or ABCD) are option references. Only replace standalone option tokens;
  // Latin words such as DNA are left untouched.
  return String(text).replace(/(^|[^A-Za-z0-9])([A-D]{1,4})(?=$|[^A-Za-z0-9])/g,(whole,prefix,keys)=>prefix+[...keys].map(key=>keyMap[key]||key).sort().join(''));
}
function optionPresentation(q){
  const options=questionOptions(q),identity=Object.fromEntries(options.map(o=>[o.key,o.key]));
  if(state.settings.shuffleOptions===false||!['单选','多选'].includes(q.type)||options.length<2){
    return {options:options.map(o=>({...o,originalKey:o.key})),keyMap:identity,answer:q.answer,explanation:q.explanation,explanationSvg:q.explanationSvg||'',caveat:q.caveat||'',memory:q.memory||''};
  }
  let order=optionOrderCache.get(q.id);
  const keys=options.map(o=>o.key);
  if(!order||order.length!==keys.length||order.some(k=>!keys.includes(k))){
    let previous={};
    try{previous=JSON.parse(localStorage.getItem(OPTION_ORDER_HISTORY_KEY)||'{}')||{};}catch{}
    order=shuffled(keys);
    const last=Array.isArray(previous[q.id])?previous[q.id]:[];
    if(keys.length>1&&last.length===order.length&&order.every((key,i)=>key===last[i]))order.push(order.shift());
    previous[q.id]=order.slice();
    const ids=Object.keys(previous);if(ids.length>300)for(const id of ids.slice(0,ids.length-300))delete previous[id];
    try{localStorage.setItem(OPTION_ORDER_HISTORY_KEY,JSON.stringify(previous));}catch(e){console.warn('无法记录上次选项顺序',e);}
    optionOrderCache.set(q.id,order);
  }
  // Shuffle the option CONTENT, then assign the visible labels in normal order.
  // Example: original A/B/C -> order A/C/B gives A/B/C labels, with original
  // A->A, C->B, B->C. The correct answer AB therefore becomes AC.
  const keyMap={};
  const byKey=new Map(options.map(o=>[o.key,o]));
  const display=order.map((originalKey,i)=>{
    const visibleKey=keys[i];keyMap[originalKey]=visibleKey;
    return {...byKey.get(originalKey),originalKey,key:visibleKey};
  });
  const answer=String(q.answer||'').split('').map(k=>keyMap[k]||k).sort((a,b)=>keys.indexOf(a)-keys.indexOf(b)).join('');
  return {options:display,keyMap,answer,explanation:remapOptionReferences(q.explanation,keyMap),explanationSvg:q.explanationSvg||'',caveat:remapOptionReferences(q.caveat,keyMap),memory:remapOptionReferences(q.memory,keyMap)};
}
function displayOptions(q){return optionPresentation(q).options;}
function displayAnswer(q,presentation=optionPresentation(q)){
  if(['判断'].includes(q.type))return q.answer==='√'?'正确（√）':'错误（×）';
  const answer=presentation.answer;
  if(q.type==='单选'){const o=presentation.options.find(x=>x.key===answer);return o?`${answer}．${o.text}`:answer;}
  if(q.type==='多选')return answer.split('').map(k=>{const o=presentation.options.find(x=>x.key===k);return o?`${k}．${o.text}`:k;}).join('\n');
  return q.answer;
}
function renderAll(){$('studyMode').classList.toggle('active',mode==='study');$('quizMode').classList.toggle('active',mode==='quiz');$('modeDescription').textContent=mode==='study'?'背题模式：答案、解析和题友心得默认展开。':'做题模式：判断题和单选题点击后立即判题，多选题选完后提交。';$('listFilter').value=filter;$('searchInput').value=searchText;$('statusFilters').querySelectorAll('.chip').forEach(x=>x.classList.toggle('active',x.dataset.status===filter));$('jumpHolder').classList.toggle('open',!!state.settings.jumpOpen);$('jumpToggle').innerHTML=state.settings.jumpOpen?'收起题号导航 <span>⌃</span>':'展开题号导航 <span>⌄</span>';renderSections();renderJump();renderSearchResults();renderQuestion();renderStats();}
function renderSections(){const el=$('sectionTabs');el.innerHTML='';for(const s of SECTIONS){const n=BANK.filter(q=>q.section===s).length;const b=document.createElement('button');b.className='section-tab'+(s===section?' active':'');b.innerHTML=`<span>${s}</span><span class="section-count">${n}题</span>`;b.onclick=()=>{stopRandomMode();section=s;index=0;answerVisible=mode==='study';selected.clear();saveState();renderAll();};el.appendChild(b);}}
function renderJump(){const el=$('jumpGrid');el.innerHTML='';const a=list();$('visibleCount').textContent=`${a.length} / ${BANK.filter(q=>q.section===section).length}`;a.forEach((q,i)=>{const b=document.createElement('button');const m=masteryOf(q.id);b.className='jump'+(q===currentQ()?' current':'')+(m.status==='mastered'?' mastered':m.status==='weak'?' weak':m.status==='learning'?' learning':'');b.textContent=searchText.trim()?`${q.section.replace('题','').slice(0,2)}${q.no}`:q.no;b.title=`${q.section} · 第${q.no}题：${q.question}`;b.onclick=()=>{stopRandomMode();const y=window.scrollY;index=i;answerVisible=mode==='study';selected.clear();saveState();renderQuestion();renderJump();requestAnimationFrame(()=>window.scrollTo({top:y,behavior:'instant'}));};el.appendChild(b);});}
function highlightSearch(text,term){let html=esc(text);const needle=String(term||'').trim();if(!needle)return html;const re=new RegExp(escapeRegExp(esc(needle)),'gi');return html.replace(re,match=>`<mark class="search-hit">${match}</mark>`);}
function searchResultSnippet(q,term){const fields=[['题干',q.question],['答案',q.answer],['解析',q.explanation],['助记',q.memory],['法条',q.law]];const lower=String(term||'').toLowerCase();for(const [label,value] of fields){const raw=String(value||'');const at=raw.toLowerCase().indexOf(lower);if(at<0)continue;const start=Math.max(0,at-28),end=Math.min(raw.length,at+needleLength(term)+52);return `${label}：${(start?'…':'')}${raw.slice(start,end)}${end<raw.length?'…':''}`;}return `题干：${String(q.question||'').slice(0,120)}`;}
function needleLength(term){return String(term||'').length;}
function renderSearchResults(){const box=$('searchResults');if(!box)return;const term=searchText.trim();if(!term){box.classList.add('hidden');box.innerHTML='';return;}const matches=baseList().slice(0,40);box.classList.remove('hidden');box.innerHTML=matches.length?matches.map(q=>`<button class="search-result" data-search-q="${esc(q.id)}"><strong>${esc(q.section)} · 第${q.no}题</strong><span>${highlightSearch(searchResultSnippet(q,term),term)}</span></button>`).join(''):'<div class="empty">没有匹配的题目</div>';}
function noteHasContent(note){return !!note&&((typeof note.text==='string'&&note.text.trim().length>0)||(Array.isArray(note.strokes)&&note.strokes.some(stroke=>stroke&&!stroke.deleted)));}
function collectPersonalNotes(noteState,bank){return Object.entries(noteState||{}).filter(([,note])=>noteHasContent(note)).map(([qid,note])=>({qid,note,question:(bank||[]).find(q=>q.id===qid),text:String(note.text||'').trim(),strokes:Array.isArray(note.strokes)?note.strokes.filter(stroke=>stroke&&!stroke.deleted):[],updatedAt:Math.max(Number(note.updatedAt)||0,Number(note.textUpdatedAt)||0,Number(note.strokesUpdatedAt)||0)})).filter(item=>item.question).sort((a,b)=>b.updatedAt-a.updatedAt);}
function defaultMySharesTab(ownExperienceCount,noteCount){return Number(ownExperienceCount)<=0&&Number(noteCount)>0?'notes':'experiences';}
function resolveMySharesTab(ownExperienceCount,noteCount,manuallySelected=''){return manuallySelected==='notes'||manuallySelected==='experiences'?manuallySelected:defaultMySharesTab(ownExperienceCount,noteCount);}
let manuallySelectedMySharesTab='';
function renderStats(){const tested=new Set(state.tests.map(t=>t.qid)).size;const mastered=Object.values(state.mastery).filter(x=>x.status==='mastered').length;const notes=Object.values(state.notes).filter(noteHasContent).length;$('statSeen').textContent=tested;$('statMastered').textContent=mastered;$('statNotes').textContent=notes;$('statTests').textContent=state.tests.length;$('favCount').textContent=Object.values(state.favorites).filter(x=>x.saved).length;const pct=Math.round(mastered/BANK.length*100);$('progressPct').textContent=pct+'%';$('progressFill').style.width=pct+'%';$('progressLabel').textContent=`已掌握 ${mastered} / ${BANK.length} 题`;}
let lastRenderedQuestionID='';
function renderQuestion(){
  updateRandomButton();
  const q=currentQ();if(q&&q.id!==lastRenderedQuestionID){if(noteEditQID&&$('inlineNoteText')){clearTimeout(noteTimer);saveNote();noteEditQID='';}sharePage=0;lastRenderedQuestionID=q.id;selected.clear();lastResult=null;fillSubmittedText='';answerVisible=mode==='study';}if(mode==='study')answerVisible=true;
  if(!q){$('qTags').innerHTML='';$('qTitle').textContent='当前筛选下没有题目';$('qHelp').textContent='更换筛选条件，或者切换题型。';$('textNotePreview')?.classList.add('hidden');$('textNotePreview')&&($('textNotePreview').innerHTML='');$('optionsArea').innerHTML='';$('questionActions').innerHTML='';$('sharePanel').classList.add('hidden');$('answerArea').classList.add('hidden');$('selfCheckArea').innerHTML='';$('questionMemory').innerHTML='';$('crumb').textContent=section+' · 暂无题目';$('qNo').textContent='';$('bottomTitle').textContent='暂无题目';$('bottomSub').textContent='请调整筛选条件';$('prevBtn').disabled=true;$('nextBtn').disabled=true;$('favoriteToggle').textContent='☆ 收藏';$('annotationPreview').classList.add('hidden');$('annotationPreview').innerHTML='';return;}
  const items=list();const m=masteryOf(q.id);const statusLabel=m.status==='mastered'?'已掌握':m.status==='learning'?'学习中':m.status==='weak'?'需复习':'未自测';
  $('crumb').textContent=`${q.section} · 第 ${q.no} / ${BANK.filter(x=>x.section===section).length} 题`;
  $('qNo').textContent=`全卷 ${BANK.findIndex(x=>x.id===q.id)+1} / ${BANK.length}`;
  $('qTags').innerHTML=`<span class="tag blue">${q.type}</span><span class="tag">${mode==='study'?'背题模式':'做题模式'}</span><span class="tag ${m.status==='mastered'?'green':m.status==='weak'?'red':m.status==='learning'?'amber':''}">${statusLabel}</span>`;
  $('qTitle').innerHTML=highlightText(q.question,(mode==='study'||answerVisible)?q.highlights:null);
  renderTextNotePreview(q);
  if(['填空','简答','论述'].includes(q.type))$('qHelp').textContent='';
  else if(mode==='study')$('qHelp').textContent=q.type==='判断'?'先判断题干对错，重点留意绝对化措辞和法律关键词。':'先在心里作答，再查看答案和解析。';
  else if(['判断','单选'].includes(q.type))$('qHelp').textContent='点击选项后立即判题，并记录本次结果。';
  else $('qHelp').textContent='多选题可选择或取消多个选项，选完后点击提交；也可按 A/B/C/D 选择，按 Enter 提交。';
  const opts=mode==='study'&&q.type==='判断'?[]:displayOptions(q);let optsHtml='';if(opts.length){const interactive=mode==='quiz'&&!answerVisible;const answerKeys=answerVisible&&lastResult!==null?String(optionPresentation(q).answer).split(''):[];optsHtml=`<div class="options">${opts.map(o=>{const chosen=selected.has(o.key),resultClass=answerKeys.length?(answerKeys.includes(o.key)?' correct':chosen?' wrong':''):chosen?' selected':'';return `<button class="option${resultClass}" data-opt="${esc(o.key)}" ${interactive?'':'disabled'}><span class="option-key">${esc(o.key)}</span><span class="option-text">${esc(o.text)}</span></button>`;}).join('')}</div>`;}else optsHtml='';
  const fillInputHtml=mode==='quiz'&&q.type==='填空'&&!answerVisible?`<div class="fill-answer-box"><label class="fill-answer-label" for="fillAnswerInput">想自己核对答案？</label><div class="fill-answer-tools"><input class="text-input fill-answer-input" id="fillAnswerInput" type="text" value="${esc(fillAnswerDrafts.get(q.id)||'')}" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="done" placeholder="输入答案（可选）"><button class="btn" id="submitFillAnswer" type="button">提交</button></div><div class="fill-answer-hint">不输入也可以直接跳过；多空题按题目顺序填写。</div></div>`:'';
  $('optionsArea').innerHTML=optsHtml+fillInputHtml;
  let action='';if(mode==='quiz'&&q.type==='填空'&&!answerVisible){action=`<button class="btn primary" id="revealAnswer">跳过输入，查看答案</button>`;}else if(mode==='quiz'&&q.type==='多选'&&opts.length){action=`<button class="btn primary" id="submitAnswer" disabled>提交答案并核对</button><span class="small-muted">多选题需要选择全部正确项</span>`;}else if(!answerVisible&&!opts.length&&q.type!=='填空'){action=`<button class="btn primary" id="revealAnswer">查看参考答案与解析</button>`;}
  $('questionActions').innerHTML=action;
  $('answerArea').classList.toggle('hidden',!answerVisible);if(answerVisible)renderAnswer(q);
  renderSelfCheck(q);renderMemory(q);
  $('bottomTitle').textContent=`${q.section} · ${q.no}/${BANK.filter(x=>x.section===section).length}`;$('bottomSub').textContent=randomMode?`随机做题 · ${randomCursor+1}/${randomSequence.length}`:filter==='all'?'共 110 题':`当前筛选 ${items.length} 题`;
  $('prevBtn').disabled=randomMode?randomCursor<=0:index===0&&(!!searchText.trim()||filter!=='all'||section===SECTIONS[0]);$('nextBtn').disabled=items.length===0||(randomMode&&randomCursor>=randomSequence.length-1);$('nextBtn').textContent=randomMode&&randomCursor>=randomSequence.length-1?'随机已完成':(index>=items.length-1&&section==='论述题'&&filter==='all'&&!searchText.trim())?'已到最后一题':'下一题 →';
  $('favoriteToggle').textContent=isFavorite(q.id)?'★ 已收藏':'☆ 收藏';
  $('sharePanel').classList.toggle('hidden',!(mode==='study'||answerVisible));$('shareNickname').textContent=`发布者：${state.profile.nickname}`;if(mode==='study'||answerVisible)loadPublicShares();
  renderAnnotationPreview(q);
}
function renderTextNotePreview(q){
  const box=$('textNotePreview');if(!box)return;
  const text=String(state.notes[q.id]?.text||'').trim();
  const editing=noteEditQID===q.id;if(editing&&$('inlineNoteText'))return;
  const visible=!!text&&(mode==='study'||showAnnotations)||showAnnotations||editing;
  if(!visible){box.classList.add('hidden');box.innerHTML='';return;}
  box.innerHTML=`<div class="text-note-head"><strong>✎ 我的文字笔记</strong>${editing?'<button class="btn" id="finishInlineNote" type="button">完成</button>':`<button class="btn" id="editInlineNote" type="button">${text?'编辑':'添加笔记'}</button>`}</div>${editing?`<textarea id="inlineNoteText" class="inline-note-editor" placeholder="记录理解、关键词、易错点……仅自己可见，自动保存">${esc(state.notes[q.id]?.text||'')}</textarea><div class="small-muted" id="inlineNoteSaved">停止输入后自动保存</div>`:text?`<div class="text-note-content">${esc(text)}</div>`:'<div class="small-muted">还没有文字笔记，可以直接在这里添加。</div>'}`;
  box.classList.remove('hidden');
}
function renderAnswer(q){const box=$('answerArea');box.classList.remove('hidden');const h=q.highlights||{};const presentation=optionPresentation(q);let result='';if(lastResult!==null)result=`<div class="answer-main" style="color:${lastResult?'var(--green)':'var(--red)'}">${lastResult?'✓ 本次作答正确':'✕ 本次作答不正确'}</div>`;if(q.type==='填空'&&lastResult!==null&&fillSubmittedText)result+=`<div class="fill-submitted-answer">你的答案：${esc(fillSubmittedText)}</div>`;let html=`<div class="answer-head"><span>参考答案与解析</span><span class="tag green">标准答案</span></div><div class="answer-content">${result}<div class="answer-main">答案：${highlightText(displayAnswer(q,presentation),h)}</div><div class="section-label">解析</div><div>${highlightText(presentation.explanation,h)}</div>${presentation.explanationSvg?`<div class="explanation-diagram">${presentation.explanationSvg}</div>`:''}`;if(q.law)html+=`<div class="section-label">法律依据</div><div>${esc(q.law)}</div>`;if(q.sources?.length)html+=`<div class="section-label">参考来源</div><ul class="source-links">${q.sources.map(s=>`<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a></li>`).join('')}</ul>`;if(presentation.caveat)html+=`<div class="section-label">特别提醒</div><div>${highlightText(presentation.caveat,h)}</div>`;if(h.red?.length||h.green?.length)html+=`<div class="section-label">本题关键词</div><div class="keypoints">${(h.red||[]).map(x=>`<span class="keypoint">易错：${esc(x)}</span>`).join('')}${(h.green||[]).map(x=>`<span class="keypoint good">正确依据：${esc(x)}</span>`).join('')}</div>`;html+='</div>';box.innerHTML=html;}
function attemptHistoryStripHTML(q){const rows=state.tests.filter(t=>t.qid===q.id).sort((a,b)=>a.at-b.at);if(!rows.length)return '<div class="attempt-history-empty">答题记录：暂无</div>';const dots=rows.slice(-14).map((t,i)=>`<span class="attempt-dot ${t.correct?'correct':'wrong'}" title="第 ${Math.max(1,rows.length- Math.min(rows.length,14)+i+1)} 次 · ${t.correct?'答对':'答错'} · ${new Date(t.at).toLocaleString()}"></span>`).join('');return `<button class="attempt-history-strip" type="button" data-open-question-history="${esc(q.id)}" aria-label="查看这道题的 ${rows.length} 次答题记录"><span class="attempt-history-label">答题记录</span><span class="attempt-dots">${dots}</span><span class="attempt-history-count">${rows.length} 次 · 查看</span></button>`;}
function buildAttemptChart(rows){if(!rows.length)return '<div class="empty">暂无答题记录</div>';const data=rows.slice(-24),w=640,h=158,left=30,right=18,top=22,bottom=112;const x=i=>data.length===1?w/2:left+(w-left-right)*i/(data.length-1);const y=t=>t.correct?top:bottom;const points=data.map((t,i)=>`${x(i).toFixed(1)},${y(t)}`).join(' ');const circles=data.map((t,i)=>`<circle cx="${x(i).toFixed(1)}" cy="${y(t)}" r="5" fill="${t.correct?'#159568':'#d94b55'}"><title>${new Date(t.at).toLocaleString()} · ${t.correct?'答对':'答错'}</title></circle>`).join('');return `<svg class="attempt-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="最近 ${data.length} 次答题正确与否折线图"><line x1="${left}" y1="${top}" x2="${w-right}" y2="${top}" stroke="#dce2eb" stroke-dasharray="4 4"/><line x1="${left}" y1="${bottom}" x2="${w-right}" y2="${bottom}" stroke="#dce2eb" stroke-dasharray="4 4"/><text x="4" y="${top+4}" fill="#159568" font-size="11">答对</text><text x="4" y="${bottom+4}" fill="#d94b55" font-size="11">答错</text><polyline points="${points}" fill="none" stroke="#8590a4" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>${circles}<text x="${left}" y="145" fill="#7b8495" font-size="10">${new Date(data[0].at).toLocaleDateString()}</text><text x="${w-right}" y="145" text-anchor="end" fill="#7b8495" font-size="10">${new Date(data[data.length-1].at).toLocaleDateString()}</text></svg>`;}
function openQuestionHistory(qid){const q=BANK.find(x=>x.id===qid);if(!q)return;const rows=state.tests.filter(t=>t.qid===qid).sort((a,b)=>a.at-b.at);const correct=rows.filter(t=>t.correct).length;$('questionHistoryTitle').textContent=`${q.section} · 第 ${q.no} 题答题记录`;$('questionHistorySummary').textContent=`共 ${rows.length} 次 · 答对 ${correct} 次 · 答错 ${rows.length-correct} 次 · 正确率 ${rows.length?Math.round(correct/rows.length*100):0}%`;$('questionHistoryChart').innerHTML=buildAttemptChart(rows);$('questionHistoryRows').innerHTML=rows.length?rows.map((t,i)=>`<div class="history-row"><div class="history-meta"><strong>第 ${i+1} 次</strong><span class="tag ${t.correct?'green':'red'}">${t.correct?'答对':'答错'}</span></div><div class="small-muted">${new Date(t.at).toLocaleString()} · ${(t.source==='quiz'||t.source==='fill-input')?'做题模式':t.source==='manual-master'?'手动标记掌握':'背题自评'} · 连续正确 ${t.streak||0} 次</div></div>`).join(''):'<div class="empty">这道题还没有答题记录。</div>';openModal('questionHistoryModal');}
function renderSelfCheck(q){const el=$('selfCheckArea');if(!answerVisible){el.innerHTML='';return;}const m=masteryOf(q.id);const count=m.streak||0;const threshold=Number(state.settings.threshold||3);const strip=attemptHistoryStripHTML(q);if(mode==='quiz'&&(['判断','单选','多选'].includes(q.type)||q.type==='填空')&&lastResult!==null){const fill=q.type==='填空';const title=fill?'本次填空答案已自动核对':'本次客观题自测已自动记录';const detail=fill?(lastResult?'输入内容与参考答案匹配。':'输入内容与参考答案不完全匹配。'):'答题结果已自动记录。';el.innerHTML=`<div class="self-check"><strong>${title}</strong><p>${detail}连续答对 ${count}/${threshold} 次${m.status==='mastered'?'。':''}。${fill?'核对时忽略中英文标点和空白，但答案内容及顺序必须一致。':'答错会将连续正确次数重置。'}</p>${m.status==='mastered'?'<div class="record-info">✓ 已达到掌握标准，无需重复标记。</div>':''}${strip}</div>`;return;}el.innerHTML=`<div class="self-check"><strong>自测：你真正掌握了吗？</strong><p>${['填空','简答','论述'].includes(q.type)?'对照参考答案，按关键词和逻辑判断，不要求逐字一致。':'背题模式下请诚实自评；做题模式下客观题已经自动记录。'} 连续答对 ${count}/${threshold} 次${m.status==='mastered'?'，已达到掌握标准。':''}</p><div class="self-buttons"><button class="btn know" id="selfKnow">✓ 答对一次</button><button class="btn notknow" id="selfNotKnow">↻ 还不熟悉</button>${m.status==='mastered'?'':'<button class="btn soft" id="selfMastered">标记掌握</button>'}</div><div class="record-info">连续答对达到设置次数后自动标记为已掌握；答错会重置连续次数。</div>${strip}</div>`;}
function renderMemory(q){const memory=optionPresentation(q).memory;$('questionMemory').innerHTML=answerVisible&&memory?`<div class="memory-box"><div class="memory-title">助记 / 记忆钩子</div><div class="memory-text">${esc(memory)}</div></div>`:'';}
function applySelfTest(q,correct,source){const old=masteryOf(q.id);const t=now();const threshold=Number(state.settings.threshold||3);const streak=correct?(old.streak||0)+1:0;const attempts=(old.attempts||0)+1;const status=old.status==='mastered'&&correct?'mastered':source==='manual-master'?'mastered':streak>=threshold?'mastered':correct?'learning':'weak';state.mastery[q.id]={status,streak,attempts,correct:(old.correct||0)+(correct?1:0),lastResult:correct,updatedAt:t};state.tests.push({id:uid(),qid:q.id,section:q.section,no:q.no,correct,streak,status,source,at:t});saveState();renderJump();renderQuestionAfterTest(q,correct);toast(correct?(status==='mastered'?'已达到掌握标准':'答对，连续正确次数已记录'):'已记录为需复习');}
function renderQuestionAfterTest(q,correct){answerVisible=true;lastResult=correct;renderQuestion();}
function normalizeFillAnswer(value){return String(value??'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}]+/gu,'');}
function isFillAnswerCorrect(input,expected){const actual=normalizeFillAnswer(input),target=normalizeFillAnswer(expected);return !!actual&&!!target&&actual===target;}
function submitFillAnswer(){const q=currentQ();if(!q||q.type!=='填空'||mode!=='quiz'||answerVisible)return false;const input=$('fillAnswerInput');const entered=String(input?.value??'').trim();if(!entered){toast('请先输入答案；不输入可选择“跳过输入，查看答案”');input?.focus();return false;}fillSubmittedText=entered;fillAnswerDrafts.delete(q.id);applySelfTest(q,isFillAnswerCorrect(entered,q.answer),'fill-input');return true;}
function submitObjective(){const q=currentQ();if(!q||!selected.size)return;const presentation=optionPresentation(q);const expected=q.type==='多选'?presentation.answer.split(''):[presentation.answer];const got=[...selected];const ok=expected.length===got.length&&expected.every(k=>got.includes(k));answerVisible=true;lastResult=ok;applySelfTest(q,ok,'quiz');}
function updateSelectedOption(key){const q=currentQ();if(!q||mode!=='quiz'||answerVisible)return false;if(q.type==='多选'){if(selected.has(key))selected.delete(key);else selected.add(key);}else{selected.clear();selected.add(key);}$('optionsArea').querySelectorAll('[data-opt]').forEach(x=>x.classList.toggle('selected',selected.has(x.dataset.opt)));const submit=$('submitAnswer');if(submit)submit.disabled=!selected.size;if(['单选','判断'].includes(q.type))submitObjective();return true;}
function handleQuizKeyboardShortcut(e){if(!e||e.repeat||e.isComposing||e.ctrlKey||e.metaKey||e.altKey)return false;const target=e.target;if(target?.closest?.('input,textarea,select,[contenteditable="true"]')||target?.isContentEditable)return false;if(document.querySelector('.modal-backdrop.show')||noteEditQID||drawState.active)return false;const q=currentQ();if(mode!=='quiz'||answerVisible||!q||!['判断','单选','多选'].includes(q.type))return false;if(/^[a-d]$/i.test(e.key)){const option=$('optionsArea').querySelector(`[data-opt="${e.key.toUpperCase()}"]`);if(!option||option.disabled)return false;e.preventDefault();option.click();return true;}if(e.key==='Enter'){if(q.type!=='多选')return false;const control=target?.closest?.('button,a,[role="button"]');if(control&&!target.closest?.('#optionsArea')&&control.id!=='submitAnswer')return false;const submit=$('submitAnswer');if(!selected.size||!submit||submit.disabled)return false;e.preventDefault();submitObjective();return true;}return false;}
function markFavorite(){const q=currentQ();if(!q)return;const t=now();const saved=!isFavorite(q.id);state.favorites[q.id]={saved,updatedAt:t};saveState();$('favoriteToggle').textContent=saved?'★ 已收藏':'☆ 收藏';renderJump();toast(saved?'已加入收藏夹':'已从收藏夹移除');}
function saveNote(){const qid=noteEditQID;if(!qid)return;const input=$('inlineNoteText');if(!input)return;const old=state.notes[qid]||{strokes:[]};const t=now();state.notes[qid]={...old,text:input.value,textUpdatedAt:t,updatedAt:Math.max(t,old.updatedAt||0)};const status=$('inlineNoteSaved');if(status)status.textContent='已保存到本机，正在同步云端…';saveState();}
function openNote(){const q=currentQ();if(!q)return;if(noteEditQID===q.id&&$('inlineNoteText')){$('inlineNoteText').focus();return;}noteEditQID=q.id;renderTextNotePreview(q);requestAnimationFrame(()=>{$('inlineNoteText')?.focus();});}
function finishInlineNote(){const input=$('inlineNoteText');input?.blur();clearTimeout(noteTimer);saveNote();noteEditQID='';const q=currentQ();if(q)renderTextNotePreview(q);}
function scrollToQuestion(){const el=$('questionCard');const top=el.getBoundingClientRect().top+window.scrollY-12;window.scrollTo({top,behavior:'smooth'});}
function navigate(delta){if(randomMode){const next=randomCursor+delta;if(next<0){toast('已经是随机队列的第一题');return;}if(next>=randomSequence.length){toast('所有符合条件的题目都已随机完成');return;}randomCursor=next;const q=BANK.find(x=>x.id===randomSequence[randomCursor]);if(!q)return;const oldSection=section;section=q.section;index=list().findIndex(x=>x.id===q.id);answerVisible=mode==='study';selected.clear();lastResult=null;persistRandomSession();saveState();if(oldSection!==section)renderSections();renderQuestion();renderJump();renderSearchResults();return;}const a=list();if(!a.length)return;let next=index+delta;if(next<0||next>=a.length){if(searchText.trim()||filter!=='all'){toast(delta>0?'当前筛选列表已完成':'已经是当前列表的第一题');return;}const si=SECTIONS.indexOf(section)+(delta>0?1:-1);if(si<0){toast('已经是第一道题');return;}if(si>=SECTIONS.length){toast(section==='论述题'?'本题库全部完成':'已经是最后一类题目');return;}section=SECTIONS[si];const nextList=list();index=delta>0?0:Math.max(0,nextList.length-1);answerVisible=mode==='study';selected.clear();saveState();renderAll();return;}const y=window.scrollY;index=next;answerVisible=mode==='study';selected.clear();saveState();renderQuestion();renderJump();renderSearchResults();requestAnimationFrame(()=>window.scrollTo({top:y,behavior:'instant'}));}
function setQuestionById(id){const q=BANK.find(x=>x.id===id);if(!q)return;stopRandomMode();section=q.section;filter='all';$('listFilter').value='all';$('statusFilters').querySelectorAll('.chip').forEach(x=>x.classList.toggle('active',x.dataset.status==='all'));index=list().findIndex(x=>x.id===id);answerVisible=mode==='study';selected.clear();lastResult=null;noteEditQID='';saveState();renderAll();closeModal('favoritesModal');closeModal('mySharesModal');}
function setFilter(f){stopRandomMode();filter=f;index=0;saveState();$('listFilter').value=f;$('statusFilters').querySelectorAll('.chip').forEach(x=>x.classList.toggle('active',x.dataset.status===f));index=0;answerVisible=false;renderJump();renderQuestion();}
function renderFavorites(){const items=BANK.filter(q=>isFavorite(q.id));const el=$('favoritesList');if(!items.length){el.innerHTML='<div class="empty">收藏夹还是空的。点题目上方的“收藏”，这里就能集中复习。</div>';return;}el.innerHTML=items.map(q=>`<div class="list-row"><div style="font-size:12px;font-weight:850">${esc(q.section)} · 第${q.no}题</div><div style="font-size:13px;margin:4px 0 8px">${esc(q.question)}</div><button class="btn soft" data-open-q="${q.id}">打开这道题</button> <button class="btn" data-unfav="${q.id}">取消收藏</button></div>`).join('');}
let historyItems=[],historyOffset=0;const historyPageSize=20;
function historyRowHTML(t){const q=BANK.find(x=>x.id===t.qid);return `<div class="history-row"><div style="display:flex;justify-content:space-between;gap:8px"><strong style="font-size:12px">${esc(q?`${q.section}第${q.no}题`:'题目')}</strong><span class="tag ${t.correct?'green':'red'}">${t.correct?'答对':'需复习'}</span></div><div style="font-size:12px;margin-top:4px">${esc(q?.question||'')}</div><div class="small-muted">${new Date(t.at).toLocaleString()} · ${(t.source==='quiz'||t.source==='fill-input')?'做题模式':'背题自评'} · 连续正确 ${t.streak||0} 次</div></div>`;}
function appendHistoryPage(){const page=historyItems.slice(historyOffset,historyOffset+historyPageSize);if(page.length){appendBeforeSentinel($('historyList'),page.map(historyRowHTML).join(''));historyOffset+=page.length;}setInfiniteSentinel($('historyList'),$('historyModal').querySelector('.modal'),async()=>appendHistoryPage(),historyOffset<historyItems.length);}
function renderHistory(){historyItems=[...state.tests].sort((a,b)=>b.at-a.at);historyOffset=0;$('historySummary').textContent=`共 ${historyItems.length} 次自测，涉及 ${new Set(historyItems.map(x=>x.qid)).size} 道题。`;$('historyList').innerHTML='';if(!historyItems.length){setInfiniteSentinel($('historyList'),$('historyModal').querySelector('.modal'),()=>appendHistoryPage(),false);$('historyList').innerHTML='<div class="empty">还没有自测记录。完成自评或做题后，会自动记录在这里。</div>';return;}appendHistoryPage();}
function renderShareList(items,container,own=false,append=false){const empty=container.id==='publicShares'?$('shareEmpty'):null;if(!items.length&&!append){container.innerHTML=own?'<div class="empty">你还没有发布过心得。</div>':container.id==='publicShares'?'':'<div class="empty">暂时还没有其他学习者发布心得。</div>';if(empty&&!own)empty.classList.remove('hidden');return;}if(empty)empty.classList.add('hidden');const showQuestionLink=own||container.id==='communitySharesList';const html=items.map(x=>{const mine=own||!!x.is_mine;return `<div class="share-item" data-share-id="${esc(x.id)}"><div class="share-meta"><strong>${esc(x.nickname||'匿名同学')}${mine?' · 我分享的':''}</strong><span>${new Date(x.created_at||Date.now()).toLocaleString()}</span></div><div class="share-content">${esc(x.content||'')}</div><div class="share-actions"><button class="btn" data-like="${esc(x.id)}" aria-pressed="${x.liked_by_me?'true':'false'}">${x.liked_by_me?'取消点赞':'点赞'} · ${Number(x.likes_count)||0}</button>${mine?`<button class="btn" data-edit-share="${esc(x.id)}">编辑</button><button class="btn" data-delete-share="${esc(x.id)}">删除</button>`:''}${showQuestionLink?`<button class="btn soft" data-open-q="${esc(x.question_id)}">查看对应题目</button>`:''}<button class="btn" data-like-users="${esc(x.id)}">查看点赞用户</button></div><div class="share-like-users hidden" id="likeUsers-${esc(x.id)}"></div></div>`;}).join('');if(append)appendBeforeSentinel(container,html);else container.innerHTML=html;}
async function api(path,options={}){const headers={...(options.headers||{}),'X-Law-Study-Data-Epoch':CLIENT_DATA_EPOCH};if(cloud.token)headers.Authorization='Bearer '+cloud.token;if(options.body!==undefined)headers['Content-Type']='application/json';const res=await fetch(path,{...options,headers,body:options.body===undefined?undefined:JSON.stringify(options.body)});let data={};try{data=await res.json();}catch{}if(!res.ok){const err=new Error(data.detail||`请求失败（${res.status}）`);err.status=res.status;throw err;}return data;}
function setCloudStatus(status,text){$('cloudDot').className='status-dot '+(status==='online'?'online':status==='offline'?'offline':'');$('cloudStatus').textContent=text;$('syncModalDot').className='status-dot '+(status==='online'?'online':status==='offline'?'offline':'');$('syncModalStatus').textContent=text;}
function applyCurrentRecoveryCode(code,notify=false){
  if(typeof code!=='string'||!code)return false;
  const old=localStorage.getItem(RECOVERY_KEY)||'';
  if(old===code)return false;
  localStorage.setItem(RECOVERY_KEY,code);
  if($('deviceCode'))$('deviceCode').textContent=code;
  if($('syncCodeStatus'))$('syncCodeStatus').textContent='已同步账号当前连接码';
  if(notify&&old)toast('其他设备已轮换连接码，本机已自动更新');
  return true;
}
async function refreshRecoveryCode(notify=false){
  if(!cloud.token||!navigator.onLine)return;
  try{const me=await api('/api/me',{cache:'no-store'});applyCurrentRecoveryCode(me.recovery_code,notify);}
  catch(e){if(e.status===401){cloud.checked=false;}}
}
async function ensureAnonymous(){
  if(cloud.token&&!cloud.checked){
    try{const me=await api('/api/me',{cache:'no-store'});cloud.checked=true;applyCurrentRecoveryCode(me.recovery_code,false);return true;}
    catch(e){if(e.status!==401)throw e;cloud.token='';cloud.checked=false;localStorage.removeItem(TOKEN_KEY);}}
  if(cloud.token&&cloud.checked)return true;
  const previousRecovery=localStorage.getItem(RECOVERY_KEY)||'';
  const data=await api('/api/anonymous',{method:'POST',body:{}});
  cloud.token=data.token;cloud.checked=true;localStorage.setItem(TOKEN_KEY,cloud.token);
  // Store the newly issued code immediately. If joining the previous account
  // fails for a transient reason, this temporary account remains recoverable.
  if(data.recovery_code)localStorage.setItem(RECOVERY_KEY,data.recovery_code);
  if(data.nickname&&!state.profile.nickname){state.profile.nickname=data.nickname;state.profile.updatedAt=now();}
  if(previousRecovery){
    try{
      await api('/api/sync/join',{method:'POST',body:{code:previousRecovery}});
      cloud.cursor=0;cloud.shadow={};localStorage.setItem(CURSOR_KEY,'0');persistShadow();
      localStorage.setItem(RECOVERY_KEY,previousRecovery);
      state.profile={...state.profile,updatedAt:0};state.settings={...state.settings,updatedAt:0};
      toast('已使用本机保存的永久连接码恢复账号');
    }catch(e){
      if(e.status!==401)throw e;
      // The account is silent by default; users can reveal their recovery code in 多设备同步.
    }
  }
  localStorage.setItem(STORE_KEY,JSON.stringify(state));
  return true;
}
function flattenState(){
  const out=[];
  out.push({key:'test-clear',value:{at:state.testClearAt||0},updated_at:state.testClearAt||1});
  out.push({key:'profile',value:state.profile,updated_at:state.profile.updatedAt||1});
  out.push({key:'settings',value:state.settings,updated_at:state.settings.updatedAt||1});
  for(const [id,v] of Object.entries(state.notes)){
    const legacyTimestamps=v.textUpdatedAt===undefined&&v.strokesUpdatedAt===undefined;
    out.push({key:`note-text:${id}`,value:v.text||'',updated_at:v.textUpdatedAt||(legacyTimestamps?v.updatedAt:1)||1});
    out.push({key:`note-strokes:${id}`,value:{strokes:Array.isArray(v.strokes)?v.strokes:[],paperVersion:v.paperVersion||1,paperWidth:v.paperWidth||DRAW_WIDTH,paperHeight:v.paperHeight||0},updated_at:v.strokesUpdatedAt||(legacyTimestamps?v.updatedAt:1)||1});
  }
  for(const [id,v] of Object.entries(state.favorites))out.push({key:`favorite:${id}`,value:v,updated_at:v.updatedAt||1});
  for(const [id,v] of Object.entries(state.mastery))out.push({key:`mastery:${id}`,value:v,updated_at:v.updatedAt||1});
  for(const t of state.tests)out.push({key:`test:${t.id}`,value:t,updated_at:t.at||1});
  return out;
}
function applyRemote(change){
  const {key,value,updated_at}=change;
  cloud.shadow[key]={updated_at,value};
  if(key==='test-clear'){
    state.testClearAt=Math.max(state.testClearAt||0,value?.at||updated_at);
    state.tests=state.tests.filter(t=>(t.at||0)>state.testClearAt);return;
  }
  const mergeNote=(id,field,content,extra={})=>{
    const old=state.notes[id]||{text:'',strokes:[]};
    const stampKey=field==='text'?'textUpdatedAt':'strokesUpdatedAt';
    const hasSplitTimestamps=old.textUpdatedAt!==undefined||old.strokesUpdatedAt!==undefined;
    const oldStamp=old[stampKey]||(hasSplitTimestamps?0:(old.updatedAt||0));
    if(field==='strokes'){
      const merged=mergeStrokeSets(old.strokes,content);
      const metadata=oldStamp<=updated_at?extra:{};
      state.notes[id]={...old,...metadata,strokes:merged,[stampKey]:Math.max(oldStamp,updated_at),updatedAt:Math.max(old.updatedAt||0,updated_at)};
      return true;
    }
    if(oldStamp<=updated_at){
      state.notes[id]={...old,...extra,[field]:content,[stampKey]:updated_at,updatedAt:Math.max(old.updatedAt||0,updated_at)};
      return true;
    }
    return false;
  };
  if(key==='profile'){
    if(!state.profile||(state.profile.updatedAt||0)<=updated_at)state.profile=value;
  }else if(key==='settings'){
    if(!state.settings||(state.settings.updatedAt||0)<=updated_at){
      const incoming=value||{};
      const shuffleSettingChanged=(state.settings?.shuffleOptions!==false)!==(incoming.shuffleOptions!==false);
      if(shuffleSettingChanged)optionOrderCache.clear();
      const nextSection=incoming.section||section;
      const nextIndex=Number(incoming.index)||0;
      const nextMode=incoming.mode||mode;
      const nextFilter=incoming.filter||filter;
      const nextSearchText=incoming.searchText||'';
      const nextShowAnnotations=!!incoming.showAnnotations;
      // Settings are also timestamped during ordinary saves (including answer
      // submissions). Do not reset the in-progress answer when the actual
      // question context has not changed.
      const questionContextChanged=nextSection!==section||nextIndex!==index||nextMode!==mode||nextFilter!==filter||nextSearchText!==searchText;
      state.settings=incoming;
      section=nextSection;index=nextIndex;mode=nextMode;filter=nextFilter;searchText=nextSearchText;showAnnotations=nextShowAnnotations;
      if(questionContextChanged){answerVisible=mode==='study';selected.clear();lastResult=null;lastRenderedQuestionID='';}
      cloud.settingsChanged=true;
    }
  }else if(key.startsWith('note-text:')){
    mergeNote(key.slice(10),'text',String(value??''));
  }else if(key.startsWith('note-strokes:')){
    const payload=Array.isArray(value)?{strokes:value}:value||{};
    mergeNote(key.slice(13),'strokes',Array.isArray(payload.strokes)?payload.strokes:[],{paperVersion:payload.paperVersion||1,paperWidth:payload.paperWidth||DRAW_WIDTH,paperHeight:Number(payload.paperHeight)||0});
  }else if(key.startsWith('note:')){
    // Migrate composite notes from earlier releases without replacing newer
    // text or strokes received from the independent fields above.
    const id=key.slice(5),legacy=value||{};
    if(Object.prototype.hasOwnProperty.call(legacy,'text'))mergeNote(id,'text',String(legacy.text||''));
    if(Array.isArray(legacy.strokes))mergeNote(id,'strokes',legacy.strokes,{paperVersion:legacy.paperVersion||1,paperWidth:legacy.paperWidth||DRAW_WIDTH,paperHeight:legacy.paperHeight||0});
  }else if(key.startsWith('favorite:')){
    const id=key.slice(9),old=state.favorites[id];if(!old||(old.updatedAt||0)<=updated_at)state.favorites[id]=value;
  }else if(key.startsWith('mastery:')){
    const id=key.slice(8),old=state.mastery[id];if(!old||(old.updatedAt||0)<=updated_at)state.mastery[id]=value;
  }else if(key.startsWith('test:')){
    const t=value;if((t.at||0)>(state.testClearAt||0)&&!state.tests.some(x=>x.id===t.id))state.tests.push(t);
  }
}
function stable(v){return JSON.stringify(v);}
function mergeStrokeSets(a=[],b=[]){
  const map=new Map();
  for(const stroke of [...(Array.isArray(a)?a:[]),...(Array.isArray(b)?b:[])]){
    if(!stroke||typeof stroke!=='object')continue;
    const key=stroke.id?String(stroke.id):'legacy:'+stable(stroke);
    const old=map.get(key);
    if(!old)map.set(key,stroke);
    else{const merged={...old,...stroke};if(old.deleted||stroke.deleted){merged.deleted=true;merged.deletedAt=Math.max(old.deletedAt||0,stroke.deletedAt||0);}map.set(key,merged);}
  }
  return [...map.values()].sort((x,y)=>(x.at||0)-(y.at||0));
}
async function syncNow(){if(!navigator.onLine)return;if(cloud.busy){cloud.pending=true;return;}cloud.busy=true;cloud.pending=false;try{await ensureAnonymous();let loops=0;do{const flat=flattenState();const changes=flat.filter(x=>{const old=cloud.shadow[x.key];return !old||old.updated_at!==x.updated_at||stable(old.value)!==stable(x.value);});const res=await api('/api/sync/exchange',{method:'POST',body:{cursor:cloud.cursor,changes}});for(const c of res.changes||[])applyRemote(c);for(const c of res.conflicts||[])applyRemote(c);if(Number.isFinite(res.cursor))cloud.cursor=res.cursor;localStorage.setItem(CURSOR_KEY,String(cloud.cursor));persistShadow();loops++;if(!res.has_more)break;}while(loops<10);localStorage.setItem(STORE_KEY,JSON.stringify(state));if(cloud.settingsChanged&&!drawState.active){cloud.settingsChanged=false;renderAll();}else{renderStats();renderJump();}setCloudStatus('online','已连接学习空间 · 自动同步已开启');if(showAnnotations&&currentQ()&&!drawState.active)renderAnnotationPreview(currentQ());if(currentQ())renderTextNotePreview(currentQ());}catch(e){console.warn('sync failed',e);setCloudStatus('offline','云端暂不可用 · 本地学习记录仍正常保存');}finally{cloud.busy=false;if(cloud.pending){cloud.pending=false;scheduleSync();}}}
function scheduleSync(){if(!cloud.token&& !navigator.onLine)return;clearTimeout(cloud.timer);cloud.timer=setTimeout(syncNow,60);}
async function initializeCloud(){try{const h=await fetch('/api/health',{cache:'no-store'});if(!h.ok)throw new Error('API unavailable');await ensureAnonymous();await syncNow();await checkForAppUpdates();}catch(e){console.warn('cloud init failed',e);setCloudStatus('offline','云端暂不可用 · 本地记录会暂存，恢复网络后自动上传');}}
function showFirstRecoveryCode(code){if(!$('recoveryModal')||!code)return;$('firstRecoveryCode').textContent=code;openModal('recoveryModal');}
async function createPairCode(){try{await ensureAnonymous();const me=await api('/api/me',{cache:'no-store'});let code=me.recovery_code||'';if(!code){const d=await api('/api/recovery/rotate',{method:'POST',body:{}});code=d.recovery_code;}applyCurrentRecoveryCode(code,false);$('deviceCode').textContent=code;$('syncCodeStatus').textContent='已读取账号当前连接码；其他已登录设备也会自动更新';$('syncCreatePanel').classList.remove('hidden');$('syncJoinPanel').classList.add('hidden');}catch(e){toast('读取永久连接码失败：'+e.message);}}
async function rotateRecoveryCode(){if(!confirm('轮换后旧永久连接码立即失效。其他已登录设备会自动获得新码。确定继续？'))return;try{const d=await api('/api/recovery/rotate',{method:'POST',body:{}});applyCurrentRecoveryCode(d.recovery_code,false);$('deviceCode').textContent=d.recovery_code;$('syncCodeStatus').textContent='已轮换；其他在线设备将在短时间内自动更新';toast('新连接码已生成，其他已登录设备会自动更新');}catch(e){toast('轮换失败：'+e.message);}}
async function joinDevice(){const code=$('deviceCodeInput').value.trim().toUpperCase();if(!code){toast('请粘贴永久设备连接码');return;}try{await ensureAnonymous();await api('/api/sync/join',{method:'POST',body:{code}});localStorage.setItem(RECOVERY_KEY,code);cloud.cursor=0;cloud.shadow={};localStorage.setItem(CURSOR_KEY,'0');persistShadow();state.profile={...state.profile,updatedAt:0};state.settings={...state.settings,updatedAt:0};localStorage.setItem(STORE_KEY,JSON.stringify(state));await syncNow();closeModal('syncModal');toast('账号已恢复，服务器中的学习数据正在加载');}catch(e){toast('恢复失败：'+e.message);}}
async function requestRecoveryEmail(){const email=$('recoveryEmailInput').value.trim(),btn=$('requestRecoveryEmail'),base='发送找回验证码';if(!email){toast('请填写此前验证绑定的邮箱');return;}if(btn.disabled)return;btn.disabled=true;btn.textContent='正在发送…';try{await api('/api/recovery/email/request',{method:'POST',body:{email}});$('recoveryEmailCodeField').classList.remove('hidden');$('verifyRecoveryEmailRow').classList.remove('hidden');startEmailCooldown('requestRecoveryEmail',EMAIL_RECOVERY_COOLDOWN_KEY,base);toast('如该邮箱已绑定账号，验证码已发送');}catch(e){restoreEmailSendButton('requestRecoveryEmail',EMAIL_RECOVERY_COOLDOWN_KEY,base);toast('发送失败：'+e.message);}}
async function verifyRecoveryEmail(){const email=$('recoveryEmailInput').value.trim(),code=$('recoveryEmailCode').value.trim(),btn=$('verifyRecoveryEmail');if(!email||!code){toast('请填写邮箱和验证码');return;}if(btn.disabled)return;btn.disabled=true;const label='验证邮箱并恢复账号';btn.textContent='正在验证…';try{const d=await api('/api/recovery/email/verify',{method:'POST',body:{email,code}});localStorage.setItem(RECOVERY_KEY,d.recovery_code);cloud.cursor=0;cloud.shadow={};localStorage.setItem(CURSOR_KEY,'0');persistShadow();state.profile={...state.profile,updatedAt:0};state.settings={...state.settings,updatedAt:0};await syncNow();$('deviceCodeInput').value='';closeModal('syncModal');showFirstRecoveryCode(d.recovery_code);toast('邮箱验证成功，账号已恢复');}catch(e){toast('找回失败：'+e.message);}finally{btn.disabled=false;btn.textContent=label;}}
let sharePage=0,sharePageSize=10,myShareCache=[],myShareOffset=0,myShareTotal=0,mySharePageSize=20,communityShareCache=[],communityShareOffset=0,communityShareTotal=0,communityShareLoaded=false;
function updateSharePager(total){$('sharePrev').disabled=sharePage<=0;$('shareNext').disabled=(sharePage+1)*sharePageSize>=total;$('sharePageInfo').textContent=total?`第 ${sharePage+1} 页 · 共 ${total} 条`:'暂无心得';}
async function loadPublicShares(){const q=currentQ();if(!q)return;const listEl=$('publicShares');listEl.innerHTML='<div class="empty">正在加载题友心得…</div>';try{await ensureAnonymous();const data=await api(`/api/experiences?question_id=${encodeURIComponent(q.id)}&limit=${sharePageSize}&offset=${sharePage*sharePageSize}&sort=likes`);shareItems=data.items||[];renderShareList(shareItems,listEl,false);updateSharePager(data.total||0);}catch(e){listEl.innerHTML='<div class="empty">题友心得暂时无法加载。个人笔记仍会保存在你的账号中。</div>';updateSharePager(0);}}
async function publishShare(){const q=currentQ(),content=$('shareContent').value.trim();if(!q||!content){toast('请填写心得内容');return;}try{await ensureAnonymous();await api('/api/experiences',{method:'POST',body:{question_id:q.id,nickname:state.profile.nickname,content}});$('shareContent').value='';sharePage=0;await loadPublicShares();toast('心得已发布');}catch(e){toast('发布失败：'+e.message);}}
function updatePersonalShareCounts(){$('shareExperienceCount').textContent=`(${myShareTotal+communityShareTotal})`;const noteCount=collectPersonalNotes(state.notes,BANK).length;$('shareNoteCount').textContent=`(${noteCount})`;}
function updatePersonalShareSentinel(){const hasMore=myShareOffset<myShareTotal||!communityShareLoaded||communityShareOffset<communityShareTotal;setInfiniteSentinel($('mySharesList'),$('mySharesModal').querySelector('.modal'),loadNextPersonalSharePage,hasMore);}
async function loadMoreCommunityShares(reset=false){if(reset){communityShareOffset=0;communityShareTotal=0;communityShareCache=[];communityShareLoaded=false;$('communitySharesList').innerHTML='<div class="empty">正在加载其他学习者的心得…</div>';}if(communityShareLoaded&&communityShareOffset>=communityShareTotal)return;$('communitySharesSection').classList.remove('hidden');const data=await api(`/api/experiences/community?limit=${mySharePageSize}&offset=${communityShareOffset}`);communityShareTotal=data.total||0;const items=data.items||[];communityShareCache.push(...items);renderShareList(items,$('communitySharesList'),false,communityShareOffset>0);communityShareOffset+=items.length;communityShareLoaded=true;updatePersonalShareCounts();updatePersonalShareSentinel();}
async function loadNextPersonalSharePage(){if(myShareOffset<myShareTotal)return loadMoreMyShares(false);if(!communityShareLoaded||communityShareOffset<communityShareTotal)return loadMoreCommunityShares(false);}
async function loadMoreMyShares(reset=false){if(reset){myShareOffset=0;myShareCache=[];myShareTotal=0;communityShareOffset=0;communityShareTotal=0;communityShareCache=[];communityShareLoaded=false;$('myOwnSharesList').innerHTML='<div class="empty">正在加载你的心得…</div>';$('communitySharesList').innerHTML='';$('communitySharesSection').classList.add('hidden');}const data=await api(`/api/experiences/mine?limit=${mySharePageSize}&offset=${myShareOffset}`);myShareTotal=data.total||0;const items=data.items||[];myShareCache.push(...items);renderShareList(items,$('myOwnSharesList'),true,myShareOffset>0);myShareOffset+=items.length;updatePersonalShareCounts();if(myShareOffset>=myShareTotal&&!communityShareLoaded)await loadMoreCommunityShares(true);else updatePersonalShareSentinel();}
async function loadMyShares(){myShareCache=[];myShareOffset=0;myShareTotal=0;communityShareCache=[];communityShareOffset=0;communityShareTotal=0;communityShareLoaded=false;$('mySharesList').innerHTML='<section class="share-list-section"><div class="share-list-heading">我的心得</div><div id="myOwnSharesList"></div></section><section class="share-list-section hidden" id="communitySharesSection"><div class="share-list-heading">其他学习者的心得</div><div id="communitySharesList"></div></section>';$('myOwnSharesList').innerHTML='<div class="empty">正在加载…</div>';$('communitySharesSection').classList.add('hidden');await loadMoreMyShares(true);}
function renderPersonalNotes(){const items=collectPersonalNotes(state.notes,BANK),el=$('myNotesList');$('shareNoteCount').textContent=`(${items.length})`;if(!items.length){el.innerHTML='<div class="empty">还没有保存笔记。可以在题目上方添加文字笔记或圈画笔记。</div>';return 0;}el.innerHTML=items.map(item=>{const q=item.question,note=item.note,parts=[];if(item.text)parts.push(`<div class="personal-note-preview">${esc(item.text.slice(0,260))}${item.text.length>260?'…':''}</div>`);if(item.strokes.length)parts.push(`<div class="personal-note-meta">圈画笔记 · ${item.strokes.length} 笔</div>`);return `<article class="personal-note-item"><div class="personal-note-title">${esc(q.section)} · 第 ${q.no} 题：${esc(q.question)}</div>${parts.join('')}<div class="personal-note-meta">${item.text?'文字笔记':''}${item.text&&item.strokes.length?' · ':''}${item.updatedAt?new Date(item.updatedAt).toLocaleString():''}</div><button type="button" class="btn soft" data-open-q="${esc(item.qid)}">查看对应题目</button></article>`;}).join('');return items.length;}
function setMySharesTab(tab,remember=false){if(remember&&(tab==='notes'||tab==='experiences'))manuallySelectedMySharesTab=tab;const notes=tab==='notes';$('shareExperiencesTab').classList.toggle('active',!notes);$('shareNotesTab').classList.toggle('active',notes);$('shareExperiencesTab').setAttribute('aria-selected',notes?'false':'true');$('shareNotesTab').setAttribute('aria-selected',notes?'true':'false');$('shareExperiencesPane').setAttribute('aria-hidden',notes?'true':'false');$('shareNotesPane').setAttribute('aria-hidden',notes?'false':'true');$('shareTabTrack').style.transform=notes?'translateX(-50%)':'translateX(0)';$('shareTabIndicator').style.transform=notes?'translateX(100%)':'translateX(0)';if(notes)renderPersonalNotes();}
async function showMyShares(){openModal('mySharesModal');try{await ensureAnonymous();await syncNow();await loadMyShares();const notes=renderPersonalNotes();setMySharesTab(resolveMySharesTab(myShareTotal,notes,manuallySelectedMySharesTab));}catch(e){$('myOwnSharesList').innerHTML=`<div class="empty">心得暂时无法加载：${esc(e.message)}</div>`;const notes=renderPersonalNotes();setMySharesTab(resolveMySharesTab(0,notes,manuallySelectedMySharesTab));}}
function applyShareLikeResult(id,liked,count){for(const list of [shareItems,myShareCache,communityShareCache]){const item=list.find(x=>x.id===id);if(item){item.liked_by_me=!!liked;item.likes_count=Number(count)||0;}}for(const container of [$('publicShares'),$('myOwnSharesList'),$('communitySharesList')]){const row=[...container.querySelectorAll('[data-share-id]')].find(x=>x.dataset.shareId===id);const button=row?.querySelector('[data-like]');if(button){button.textContent=`${liked?'取消点赞':'点赞'} · ${Number(count)||0}`;button.setAttribute('aria-pressed',liked?'true':'false');}}}
async function handleShareAction(e){const like=e.target.closest('[data-like]'),edit=e.target.closest('[data-edit-share]'),del=e.target.closest('[data-delete-share]'),users=e.target.closest('[data-like-users]');const inMyModal=$('mySharesModal').classList.contains('show');try{if(like){const id=like.dataset.like;like.disabled=true;try{const result=await api(`/api/experiences/${encodeURIComponent(id)}/like`,{method:'POST',body:{}});applyShareLikeResult(id,result.liked,result.likes_count);}finally{like.disabled=false;}}else if(edit){const id=edit.dataset.editShare,item=myShareCache.find(x=>x.id===id)||communityShareCache.find(x=>x.id===id)||shareItems.find(x=>x.id===id);if(!item)return;const content=prompt('修改这条心得',item.content);if(content===null)return;if(!content.trim()){toast('心得内容不能为空');return;}await api(`/api/experiences/${encodeURIComponent(id)}`,{method:'PATCH',body:{content:content.trim()}});if(inMyModal)await loadMyShares();else await loadPublicShares();toast('心得已更新');}else if(del){const id=del.dataset.deleteShare;if(!confirm('确定删除这条心得？'))return;await api(`/api/experiences/${encodeURIComponent(id)}`,{method:'DELETE'});if(inMyModal)await loadMyShares();else await loadPublicShares();toast('心得已删除');}else if(users){const id=users.dataset.likeUsers,box=$('likeUsers-'+id);if(!box)return;if(!box.classList.contains('hidden')){box.classList.add('hidden');return;}const data=await api(`/api/experiences/${encodeURIComponent(id)}/likes`);box.textContent=data.items?.length?'点赞用户：'+data.items.map(x=>x.nickname||'匿名同学').join('、'):'还没有人点赞';box.classList.remove('hidden');}}catch(err){toast('操作失败：'+err.message);}}
function feedbackStatusText(status){return ({new:'待处理',reviewing:'处理中',resolved:'已解决',rejected:'暂不处理'})[status]||status||'待处理';}
let feedbackOffset=0,feedbackTotal=0;const feedbackPageSize=20;
function renderMyFeedback(items,append=false){const el=$('myFeedbackList');if(!items.length&&!append){el.innerHTML='<div class="empty">你还没有提交过反馈。</div>';return;}const html=items.map(x=>`<article class="feedback-item"><div class="feedback-item-head"><span>${esc(x.category)} · ${new Date(x.created_at).toLocaleString()}</span><span class="feedback-status">${esc(feedbackStatusText(x.status))}</span></div><div class="feedback-item-content">${esc(x.content)}</div></article>`).join('');if(append)appendBeforeSentinel(el,html);else el.innerHTML=html;}
async function loadMoreFeedback(reset=false){if(reset){feedbackOffset=0;feedbackTotal=0;$('myFeedbackList').innerHTML='';}const d=await api(`/api/feedback/mine?limit=${feedbackPageSize}&offset=${feedbackOffset}`);feedbackTotal=d.total||0;const items=d.items||[];renderMyFeedback(items,feedbackOffset>0);feedbackOffset+=items.length;setInfiniteSentinel($('myFeedbackList'),$('feedbackModal').querySelector('.modal'),()=>loadMoreFeedback(false),feedbackOffset<feedbackTotal);}
async function loadMyFeedback(){const el=$('myFeedbackList');el.innerHTML='<div class="empty">正在加载历史反馈…</div>';try{await ensureAnonymous();await loadMoreFeedback(true);}catch(e){el.innerHTML='<div class="empty">历史反馈暂时无法加载：'+esc(e.message)+'</div>';}}
async function submitFeedback(){const content=$('feedbackContent').value.trim();if(!content){toast('请填写反馈内容');return;}const btn=$('sendFeedback');btn.disabled=true;btn.textContent='正在提交…';try{await ensureAnonymous();await api('/api/feedback',{method:'POST',body:{nickname:state.profile.nickname,email:state.profile.email||'',category:$('feedbackCategory').value,content}});$('feedbackContent').value='';$('feedbackStatus').textContent='已提交，记录已保存';await loadMyFeedback();toast('建议已提交，可在下方查看处理状态');}catch(e){toast('提交失败：'+e.message);}finally{btn.disabled=false;btn.textContent='提交建议';}}
function renderFavoritesAndOpen(){renderFavorites();openModal('favoritesModal');}
function profileOpen(){ $('nicknameInput').value=state.profile.nickname||'';$('emailInput').value=state.profile.email||'';$('thresholdInput').value=String(state.settings.threshold||3);$('logoFullscreenToggle').checked=!!state.settings.logoFullscreen;$('shuffleOptionsToggle').checked=state.settings.shuffleOptions!==false;$('showUpdatesToggle').checked=state.settings.showUpdates!==false;$('emailCodeField').classList.add('hidden');$('verifyEmailRow').classList.add('hidden');$('emailCodeInput').value='';$('requestEmailCode').textContent=state.profile.email?'更换绑定邮箱':'发送绑定验证码';syncEmailCooldowns();$('emailBindStatus').textContent=state.profile.email?'当前已验证绑定：'+state.profile.email+'。输入新邮箱后可更换。':'尚未绑定经过验证的邮箱';openModal('profileModal');}
function saveProfile(){const nickname=$('nicknameInput').value.trim()||randomNickname();const threshold=Number($('thresholdInput').value)||3;const oldShuffle=state.settings.shuffleOptions!==false;const oldShowUpdates=state.settings.showUpdates!==false;const shuffleOptions=$('shuffleOptionsToggle').checked;const showUpdates=$('showUpdatesToggle').checked;if(oldShuffle!==shuffleOptions)optionOrderCache.clear();state.profile={...state.profile,nickname,updatedAt:now()};state.settings={...state.settings,threshold,logoFullscreen:$('logoFullscreenToggle').checked,shuffleOptions,showUpdates,updatedAt:now()};saveState();$('shareNickname').textContent=`发布者：${nickname}`;closeModal('profileModal');renderQuestion();toast('设置已保存');if(!oldShowUpdates&&showUpdates){appUpdateCheckDone=false;checkForAppUpdates();}}
async function requestBindEmail(){const email=$('emailInput').value.trim(),btn=$('requestEmailCode'),base=state.profile.email?'更换绑定邮箱':'发送绑定验证码';if(!email){toast('请先填写邮箱地址');return;}if(btn.disabled)return;if(state.profile.email&&email.toLowerCase()===state.profile.email.trim().toLowerCase()){ $('emailCodeField').classList.add('hidden');$('verifyEmailRow').classList.add('hidden');$('emailBindStatus').textContent='该邮箱已经是当前绑定邮箱，无需重新验证。';toast('邮箱没有变化，无需发送验证码');return;}btn.disabled=true;btn.textContent='正在发送…';try{await ensureAnonymous();const d=await api('/api/email/request',{method:'POST',body:{email}});if(d.already_bound){state.profile={...state.profile,email:d.email};saveState();$('emailCodeField').classList.add('hidden');$('verifyEmailRow').classList.add('hidden');syncEmailCooldowns();$('emailBindStatus').textContent='该邮箱已经是当前绑定邮箱，无需重新验证。';toast('邮箱没有变化，无需发送验证码');return;}$('emailCodeField').classList.remove('hidden');$('verifyEmailRow').classList.remove('hidden');$('emailBindStatus').textContent='验证码已发送至 '+email+'，请查收邮件。验证码验证完成后再点击下方“保存设置”。';$('emailCodeInput').value='';$('emailCodeInput').focus();startEmailCooldown('requestEmailCode',EMAIL_BIND_COOLDOWN_KEY,base);toast('验证码已发送');}catch(e){$('emailCodeField').classList.add('hidden');$('verifyEmailRow').classList.add('hidden');restoreEmailSendButton('requestEmailCode',EMAIL_BIND_COOLDOWN_KEY,base);toast('发送失败：'+e.message);}}
async function verifyBindEmail(){const email=$('emailInput').value.trim(),code=$('emailCodeInput').value.trim(),btn=$('verifyEmail');if(!email||!code){toast('请填写邮箱和验证码');return;}if(btn.disabled)return;btn.disabled=true;const label='验证并绑定邮箱';btn.textContent='正在验证…';try{const d=await api('/api/email/verify',{method:'POST',body:{email,code}});state.profile={...state.profile,email:d.email,updatedAt:now()};saveState();$('emailCodeField').classList.add('hidden');$('verifyEmailRow').classList.add('hidden');$('emailCodeInput').value='';$('requestEmailCode').textContent='更换绑定邮箱';$('emailBindStatus').textContent='当前已验证绑定：'+d.email+'。输入新邮箱后可更换。';toast('邮箱已验证绑定');}catch(e){toast('绑定失败：'+e.message);}finally{btn.disabled=false;btn.textContent=label;}}
function setRecoveryMethod(method){const email=method==='email';$('deviceRecoveryPanel').classList.toggle('hidden',email);$('emailRecoveryPanel').classList.toggle('hidden',!email);$('toggleRecoveryMethod').textContent=email?'设备连接码找回':'更多找回方式：邮箱找回';}
function openSync(){syncEmailCooldowns();openModal('syncModal');$('syncCreatePanel').classList.add('hidden');$('syncJoinPanel').classList.add('hidden');$('deviceCodeInput').value='';setRecoveryMethod('code');$('recoveryEmailCodeField').classList.add('hidden');$('verifyRecoveryEmailRow').classList.add('hidden');if(cloud.token){setCloudStatus('online','账号已连接，学习数据实时保存到服务端');refreshRecoveryCode(false);}else setCloudStatus('','正在建立账号…');}
const DRAW_WIDTH=700;
function paperLines(value,maxChars=29){
  const lines=[];for(const raw of String(value??'').split('\n')){const chars=Array.from(raw);if(!chars.length){lines.push('');continue;}for(let i=0;i<chars.length;i+=maxChars)lines.push(chars.slice(i,i+maxChars).join(''));}return lines;
}
function paperBlock(value,cls){return `<div class="${cls}">${paperLines(value).map(line=>`<div class="paper-line">${line?esc(line):'&nbsp;'}</div>`).join('')}</div>`;}
function paperContentHTML(q){
  let html=paperBlock(`${q.section} · 第 ${q.no} 题\n${q.question}`,'draw-paper-question');
  for(const o of displayOptions(q))html+=paperBlock(`${o.key}．${o.text}`,'draw-paper-option');
  if(['填空','简答','论述'].includes(q.type))html+='<div class="draw-paper-foot">在这里圈出题干关键词、标注法条要点或写下自己的记忆提示。</div>';
  return html;
}
function paperHTML(prefix,q){
  return `<div class="paper-stage" id="${prefix}Stage"><div class="paper-scaler" id="${prefix}Scaler"><div class="draw-paper" id="${prefix}Paper"><div class="draw-paper-content" id="${prefix}Text">${paperContentHTML(q)}</div><canvas id="${prefix}Canvas"></canvas></div></div></div>`;
}
function renderAnnotationPreview(q){
  const box=$('annotationPreview');if(!box)return;
  if(q&&drawState.qid!==q.id){
    const saved=state.notes[q.id]||{};
    drawState={qid:q.id,strokes:JSON.parse(JSON.stringify(saved.strokes||[])),active:null,tool:'pen',color:'#e53935',redoStack:[],lastSave:0,paperHeight:Number(saved.paperHeight)||0,enabled:showAnnotations};
  }
  const note=state.notes[q.id]||{},strokes=Array.isArray(note.strokes)?note.strokes:[];
  const visible=drawState.strokes.filter(x=>!x.deleted).length;
  box.classList.toggle('hidden',!showAnnotations);
  $('toggleAnnotations').classList.toggle('active',showAnnotations);
  if(!showAnnotations){box.innerHTML='';return;}
  const colors=[['#e53935','红色'],['#2563eb','蓝色'],['#16835d','绿色'],['#8b5cf6','紫色'],['#202638','黑色']];
  box.innerHTML=`<div class="annotation-preview-head"><strong>本题圈画笔记</strong><span>${visible?`${visible} 笔`:'暂无圈画'}</span></div>
    <div class="draw-toolbar">
      <div class="draw-tool-group" aria-label="绘图工具">
        <button class="btn draw-tool ${drawState.tool==='pen'?'active':''}" data-draw-tool="pen" title="画笔">✎ 画笔</button>
        <button class="btn draw-tool ${drawState.tool==='highlighter'?'active':''}" data-draw-tool="highlighter" title="荧光笔">▰ 荧光笔</button>
        <button class="btn draw-tool ${drawState.tool==='eraser'?'active':''}" data-draw-tool="eraser" title="橡皮">▱ 橡皮</button>
      </div>
      <div class="draw-color-group" aria-label="画笔颜色">${colors.map(([color,label])=>`<button class="draw-color ${drawState.color===color?'active':''}" data-draw-color="${color}" style="--draw-color:${color}" title="${label}" aria-label="${label}"></button>`).join('')}</div>
      <div class="draw-action-group" aria-label="圈画操作">
        <button class="btn" id="undoStroke" title="撤销一笔" ${visible?'':'disabled'}>↶ 撤销</button>
        <button class="btn" id="redoStroke" title="恢复一笔" ${drawState.redoStack.length?'':'disabled'}>↷ 恢复</button>
        <button class="btn" id="clearStrokes" title="清空本题圈画" ${visible?'':'disabled'}>⌫ 清空</button>
      </div>
      <button class="btn draw-done" id="finishDrawing">✓ 完成</button>
    </div>
    ${paperHTML('preview',q)}
    <div class="small-muted" id="drawSaveStatus" style="margin-top:8px">在题目纸面上直接圈画，自动保存并同步</div>`;
  requestAnimationFrame(()=>{resizePaperCanvas('preview',drawState.strokes,note.paperHeight||0);bindPreviewCanvas();});
}
function resizePaperCanvas(prefix,strokes,storedHeight=0){const stage=$(prefix+'Stage'),scaler=$(prefix+'Scaler'),paper=$(prefix+'Paper'),textEl=$(prefix+'Text'),canvas=$(prefix+'Canvas');if(!stage||!scaler||!paper||!textEl||!canvas)return;const height=Math.max(650,Math.ceil(textEl.scrollHeight),Number(storedHeight)||0);if(prefix==='preview'){drawState.paperHeight=height;}paper.style.height=height+'px';const dpr=Math.max(1,Math.min(3,window.devicePixelRatio||1));canvas.width=Math.round(DRAW_WIDTH*dpr);canvas.height=Math.round(height*dpr);canvas.style.width=DRAW_WIDTH+'px';canvas.style.height=height+'px';canvas.style.touchAction='none';canvas.style.pointerEvents=drawState.enabled?'auto':'none';const ctx=canvas.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,DRAW_WIDTH,height);for(const stroke of(strokes||[]))drawOneStroke(ctx,stroke,DRAW_WIDTH,height);if(drawState.active)drawOneStroke(ctx,drawState.active,DRAW_WIDTH,height);const parent=stage.parentElement,available=Math.max(220,parent.clientWidth-24),scale=Math.min(1,available/DRAW_WIDTH);stage.style.width=DRAW_WIDTH*scale+'px';stage.style.height=height*scale+'px';scaler.style.transform=`scale(${scale})`;}
function drawOneStroke(ctx,stroke,w,h){const pts=stroke.points||[];if(stroke.deleted||!pts.length)return;ctx.save();ctx.lineCap='round';ctx.lineJoin='round';ctx.globalCompositeOperation=stroke.tool==='eraser'?'destination-out':'source-over';ctx.strokeStyle=stroke.color||'#e53935';ctx.fillStyle=stroke.color||'#e53935';ctx.globalAlpha=stroke.tool==='highlighter'?.28:1;ctx.lineWidth=stroke.width||3;if(pts.length===1){ctx.beginPath();ctx.arc(pts[0].x*w,pts[0].y*h,(stroke.width||3)/2,0,Math.PI*2);ctx.fill();}else{ctx.beginPath();ctx.moveTo(pts[0].x*w,pts[0].y*h);for(let i=1;i<pts.length;i++)ctx.lineTo(pts[i].x*w,pts[i].y*h);ctx.stroke();}ctx.restore();}
function pointerPoint(e){const canvas=e.currentTarget,rect=canvas.getBoundingClientRect();return{x:Math.max(0,Math.min(1,(e.clientX-rect.left)/Math.max(1,rect.width))),y:Math.max(0,Math.min(1,(e.clientY-rect.top)/Math.max(1,rect.height)))};}
function drawLiveSegment(a,b,stroke){const c=$('previewCanvas');if(!c)return;const ctx=c.getContext('2d'),dpr=Math.max(1,Math.min(3,window.devicePixelRatio||1));ctx.save();ctx.setTransform(dpr,0,0,dpr,0,0);ctx.lineCap='round';ctx.lineJoin='round';ctx.globalCompositeOperation=stroke.tool==='eraser'?'destination-out':'source-over';ctx.globalAlpha=stroke.tool==='highlighter'?.28:1;ctx.strokeStyle=stroke.color;ctx.fillStyle=stroke.color;ctx.lineWidth=stroke.width;if(a&&b){ctx.beginPath();ctx.moveTo(a.x*DRAW_WIDTH,a.y*drawState.paperHeight);ctx.lineTo(b.x*DRAW_WIDTH,b.y*drawState.paperHeight);ctx.stroke();}else{ctx.beginPath();ctx.arc(b.x*DRAW_WIDTH,b.y*drawState.paperHeight,stroke.width/2,0,Math.PI*2);ctx.fill();}ctx.restore();}
function saveDrawStrokes(){if(!drawState.qid)return;const old=state.notes[drawState.qid]||{text:''},t=now();state.notes[drawState.qid]={...old,strokes:drawState.strokes,strokesUpdatedAt:t,paperVersion:2,paperWidth:DRAW_WIDTH,paperHeight:drawState.paperHeight||old.paperHeight||0,updatedAt:Math.max(t,old.updatedAt||0)};try{localStorage.setItem(STORE_KEY,JSON.stringify(state));}catch{toast('本地存储空间不足，圈画可能无法暂存');}renderStats();scheduleSync();const status=$('drawSaveStatus');if(status)status.textContent='已保存到本机，正在同步云端…';const head=$('annotationPreview')?.querySelector('.annotation-preview-head span');if(head)head.textContent=`${drawState.strokes.filter(x=>!x.deleted).length} 笔`;const undo=$('undoStroke'),redo=$('redoStroke'),clear=$('clearStrokes');if(undo)undo.disabled=!drawState.strokes.some(x=>!x.deleted);if(redo)redo.disabled=!drawState.redoStack.length;if(clear)clear.disabled=!drawState.strokes.some(x=>!x.deleted);}
function undoStroke(){const last=[...drawState.strokes].reverse().find(x=>!x.deleted);if(!last)return;drawState.redoStack.push(JSON.parse(JSON.stringify(last)));last.deleted=true;last.deletedAt=now();resizePaperCanvas('preview',drawState.strokes,drawState.paperHeight);saveDrawStrokes();}
function redoStroke(){const stroke=drawState.redoStack.pop();if(!stroke)return;const restored={...JSON.parse(JSON.stringify(stroke)),id:uid(),at:now()};delete restored.deleted;delete restored.deletedAt;drawState.strokes.push(restored);resizePaperCanvas('preview',drawState.strokes,drawState.paperHeight);saveDrawStrokes();}
function clearStrokes(){if(!drawState.strokes.some(x=>!x.deleted))return;if(!confirm('确定清空本题全部圈画？'))return;const t=now();for(const x of drawState.strokes)if(!x.deleted){x.deleted=true;x.deletedAt=t;}drawState.redoStack=[];resizePaperCanvas('preview',drawState.strokes,drawState.paperHeight);saveDrawStrokes();}
function beginStroke(e){if(!drawState.enabled||drawState.active)return;if(e.cancelable)e.preventDefault();const p=pointerPoint(e),tool=drawState.tool;drawState.redoStack=[];drawState.active={tool,color:tool==='highlighter'?'#f5c542':tool==='eraser'?'#000':drawState.color,width:tool==='highlighter'?15:tool==='eraser'?24:3,points:[p],pointerId:e.pointerId};try{e.currentTarget.setPointerCapture(e.pointerId);}catch{}drawLiveSegment(null,p,drawState.active);}
function moveStroke(e){if(!drawState.active)return;if(e.cancelable)e.preventDefault();const p=pointerPoint(e),pts=drawState.active.points,last=pts[pts.length-1];if(Math.hypot(p.x-last.x,p.y-last.y)<.0005)return;pts.push(p);drawLiveSegment(last,p,drawState.active);}
function finishStroke(e){if(!drawState.active)return;if(e&&drawState.active.pointerId!=null&&e.pointerId!=null&&e.pointerId!==drawState.active.pointerId)return;delete drawState.active.pointerId;drawState.active.id=uid();drawState.active.at=now();drawState.strokes.push(drawState.active);drawState.active=null;saveDrawStrokes();}
function bindPreviewCanvas(){const c=$('previewCanvas');if(!c||c.dataset.bound)return;c.dataset.bound='1';c.style.touchAction='none';c.addEventListener('pointerdown',beginStroke,{passive:false});c.addEventListener('pointermove',moveStroke,{passive:false});c.addEventListener('pointerup',finishStroke);c.addEventListener('pointercancel',finishStroke);c.addEventListener('lostpointercapture',finishStroke);}
function openDrawMode(tool='pen'){showAnnotations=true;drawState.tool=tool;const q=currentQ();if(!q)return;if(drawState.qid!==q.id){const old=state.notes[q.id]||{};drawState={qid:q.id,strokes:JSON.parse(JSON.stringify(old.strokes||[])),active:null,tool,color:'#e53935',redoStack:[],lastSave:0,paperHeight:Number(old.paperHeight)||0,enabled:true};}else drawState.enabled=true;renderTextNotePreview(q);renderAnnotationPreview(q);$('annotationPreview').scrollIntoView({block:'nearest',behavior:'smooth'});}
function closeDrawMode(){if(drawState.active)finishStroke();drawState.enabled=false;const c=$('previewCanvas');if(c)c.style.pointerEvents='none';}
function bindDraw(){drawState.enabled=false;$('toggleAnnotations').onclick=()=>{showAnnotations=!showAnnotations;if(showAnnotations)openDrawMode();else{closeDrawMode();renderAnnotationPreview(currentQ());renderTextNotePreview(currentQ());}saveState();};window.addEventListener('resize',()=>{const q=currentQ();if(showAnnotations&&q&&!drawState.active)renderAnnotationPreview(q);});$('annotationPreview').addEventListener('click',e=>{const tool=e.target.closest('[data-draw-tool]'),color=e.target.closest('[data-draw-color]');if(tool){if(drawState.active)finishStroke();drawState.tool=tool.dataset.drawTool;renderAnnotationPreview(currentQ());return;}if(color){drawState.color=color.dataset.drawColor;renderAnnotationPreview(currentQ());return;}if(e.target.closest('#undoStroke'))undoStroke();else if(e.target.closest('#redoStroke'))redoStroke();else if(e.target.closest('#clearStrokes'))clearStrokes();else if(e.target.closest('#finishDrawing')){closeDrawMode();toast('圈画已保存');}});}
function showAndBindRecovery(){
  $('copyFirstRecoveryCode').onclick=async()=>{try{await navigator.clipboard.writeText($('firstRecoveryCode').textContent);toast('已复制新的永久连接码');}catch{toast('请手动选中连接码复制');}};
  $('closeRecoveryModal').onclick=()=>closeModal('recoveryModal');
  $('syncCreateChoice').onclick=createPairCode;$('newDeviceCode').onclick=rotateRecoveryCode;
  $('copyDeviceCode').onclick=async()=>{try{await navigator.clipboard.writeText($('deviceCode').textContent);toast('已复制永久连接码');}catch{toast('请手动选中连接码并复制');}};
  $('syncJoinChoice').onclick=()=>{$('syncJoinPanel').classList.remove('hidden');$('syncCreatePanel').classList.add('hidden');setRecoveryMethod('code');$('recoveryEmailCodeField').classList.add('hidden');$('verifyRecoveryEmailRow').classList.add('hidden');};$('toggleRecoveryMethod').onclick=()=>setRecoveryMethod($('emailRecoveryPanel').classList.contains('hidden')?'email':'code');
  $('joinDevice').onclick=joinDevice;$('requestRecoveryEmail').onclick=requestRecoveryEmail;$('verifyRecoveryEmail').onclick=verifyRecoveryEmail;
  $('requestEmailCode').onclick=requestBindEmail;$('verifyEmail').onclick=verifyBindEmail;
}
const STUDY_PENDING_KEY='lawStudy.pendingStudyMs.v1',STUDY_BATCH_KEY='lawStudy.pendingStudyBatch.v1',STUDY_TOTAL_KEY='lawStudy.totalStudyMs.v1';
let studyAccumulated=Math.max(0,Number(localStorage.getItem(STUDY_TOTAL_KEY)||0)||0),studyLastTick=0,studyTimer=null,studyReported=Math.max(0,Number(localStorage.getItem(STUDY_PENDING_KEY)||0)||0),studyBatch=null,studyBusy=false;
try{studyBatch=JSON.parse(localStorage.getItem(STUDY_BATCH_KEY)||'null');}catch{studyBatch=null;}
function formatStudyTime(ms){const minutes=Math.floor(ms/60000),hours=Math.floor(minutes/60),rest=minutes%60;return hours?`${hours} 小时 ${rest} 分钟`:`${minutes} 分钟`;}
function renderStudyTime(){if($('studyTime'))$('studyTime').textContent=formatStudyTime(studyAccumulated);}
function persistStudyQueue(){localStorage.setItem(STUDY_PENDING_KEY,String(studyReported));if(studyBatch)localStorage.setItem(STUDY_BATCH_KEY,JSON.stringify(studyBatch));else localStorage.removeItem(STUDY_BATCH_KEY);}
function studyActive(){return !document.hidden&&document.hasFocus();}
async function reportStudyTime(){if(studyBusy||!navigator.onLine||(!studyBatch&&studyReported<=0))return;studyBusy=true;try{await ensureAnonymous();while(studyBatch||studyReported>0){if(!studyBatch){const delta=Math.min(60000,studyReported);studyBatch={batch_id:uid(),delta_ms:delta};studyReported-=delta;persistStudyQueue();}const d=await api('/api/study-time',{method:'POST',body:studyBatch});studyBatch=null;persistStudyQueue();studyAccumulated=Math.max(studyAccumulated,Number(d.total_ms)||0);localStorage.setItem(STUDY_TOTAL_KEY,String(studyAccumulated));renderStudyTime();}}catch(e){console.warn('study time sync failed; queued locally',e);}finally{studyBusy=false;}}
function studyTick(){const t=Date.now();if(studyLastTick&&studyActive()){const d=Math.min(5000,t-studyLastTick);studyAccumulated+=d;studyReported+=d;persistStudyQueue();renderStudyTime();if(studyReported>=30000){localStorage.setItem(STUDY_TOTAL_KEY,String(studyAccumulated));reportStudyTime();}}studyLastTick=t;}
async function loadStudyTime(){try{await ensureAnonymous();const path=studyBatch?'/api/study-time?batch_id='+encodeURIComponent(studyBatch.batch_id):'/api/study-time';const d=await api(path);if(studyBatch&&d.batch_applied){studyBatch=null;persistStudyQueue();}studyAccumulated=(Number(d.total_ms)||0)+studyReported+(studyBatch?.delta_ms||0);localStorage.setItem(STUDY_TOTAL_KEY,String(studyAccumulated));renderStudyTime();if(studyReported||studyBatch)reportStudyTime();}catch{const cached=Math.max(0,Number(localStorage.getItem(STUDY_TOTAL_KEY)||0)||0);studyAccumulated=Math.max(studyAccumulated,cached+studyReported+(studyBatch?.delta_ms||0));renderStudyTime();}}
let appUpdateCheckDone=false,appUpdateCheckPromise=null,displayedUpdateVersions=new Set();
function showDataResetAnnouncement(){
  try{if(localStorage.getItem(RESET_ANNOUNCEMENT_KEY)==='1')return;openModal('dataResetAnnouncement');localStorage.setItem(RESET_ANNOUNCEMENT_KEY,'1');}
  catch(e){console.warn('显示题库更新公告失败',e);}
}

function historyReleases(releases,shownVersions){return (Array.isArray(releases)?releases:[]).filter(release=>!shownVersions.has(String(release.version))).slice().reverse();}
function updateReleaseHTML(release){
  const highlights=(release.highlights||[]).map(word=>`<span class="update-focus">${esc(word)}</span>`).join('');
  const items=(release.items||[]).map(item=>`<li>${esc(item)}</li>`).join('');
  return `<section class="update-release">${highlights?`<div class="update-release-focus">${highlights}</div>`:''}<div class="update-release-meta">v${esc(release.version)} · ${esc(release.date||'')}</div><strong>${esc(release.title||'版本更新')}</strong><ul>${items}</ul></section>`;
}
async function checkForAppUpdates(){
  if(!cloud.token||!navigator.onLine||appUpdateCheckDone)return;
  if(appUpdateCheckPromise)return appUpdateCheckPromise;
  appUpdateCheckPromise=(async()=>{
    try{
      const result=await api('/api/app-updates/claim',{method:'POST',body:{enabled:state.settings.showUpdates!==false}});
      appUpdateCheckDone=true;
      if(!result.show||!Array.isArray(result.updates)||!result.updates.length)return;
      $('appUpdateVersion').textContent=`当前版本 v${result.current_version} · 以下是你上次使用后新增的内容`;
      displayedUpdateVersions=new Set(result.updates.map(release=>String(release.version)));
      $('appUpdateCurrent').innerHTML=result.updates.map(updateReleaseHTML).join('');
      $('appUpdateHistory').classList.add('hidden');$('appUpdateHistory').innerHTML='';
      $('toggleAppUpdateHistory').textContent='查看历史更新';$('toggleAppUpdateHistory').dataset.loaded='';
      openModal('appUpdateModal');
    }catch(e){console.warn('load app updates failed',e);}
    finally{appUpdateCheckPromise=null;}
  })();
  return appUpdateCheckPromise;
}
async function toggleAppUpdateHistory(){
  const box=$('appUpdateHistory');
  if(!box.classList.contains('hidden')){box.classList.add('hidden');$('toggleAppUpdateHistory').textContent='查看历史更新';return;}
  box.classList.remove('hidden');$('toggleAppUpdateHistory').textContent='收起历史更新';
  if(box.dataset.loaded==='1')return;
  box.innerHTML='<div class="small-muted">正在加载历史更新…</div>';
  try{
    const result=await api('/api/app-updates/history',{cache:'no-store'});
    const older=historyReleases(result.releases,displayedUpdateVersions);
    box.innerHTML=older.map(updateReleaseHTML).join('')||'<div class="empty">没有更早的历史更新</div>';
    box.dataset.loaded='1';
  }catch(e){box.innerHTML=`<div class="small-muted">加载失败：${esc(e.message)}</div>`;}
}
async function openFullAppReleaseHistory(){
  openModal('appReleaseHistoryModal');
  const box=$('fullAppReleaseHistory');
  if(box.dataset.loaded==='1')return;
  box.innerHTML='<div class="small-muted">正在加载全部版本历史…</div>';
  try{
    await ensureAnonymous();
    const result=await api('/api/app-updates/history',{cache:'no-store'});
    const all=Array.isArray(result.releases)?result.releases.slice().reverse():[];
    box.innerHTML=all.map(updateReleaseHTML).join('')||'<div class="empty">暂无更新历史</div>';
    box.dataset.loaded='1';
  }catch(e){box.innerHTML=`<div class="small-muted">加载失败：${esc(e.message)}</div>`;}
}

function bindPWAPullToRefresh(){const standalone=navigator.standalone===true||!!window.matchMedia?.('(display-mode: standalone)').matches||!!window.matchMedia?.('(display-mode: minimal-ui)').matches;if(!standalone)return;document.documentElement.classList.add('pwa-standalone');document.body.classList.add('pwa-standalone');const indicator=$('pullRefreshIndicator');if(!indicator)return;let startX=0,startY=0,pulling=false,eligible=false;const threshold=88;const reset=()=>{pulling=false;eligible=false;indicator.classList.remove('visible','ready');indicator.textContent='↓ 下拉刷新';};document.addEventListener('touchstart',e=>{if(e.touches.length!==1||window.scrollY>0||document.documentElement.scrollTop>0||document.querySelector('.modal-backdrop.show')){eligible=false;return;}const target=e.target;if(target.closest('input,textarea,select,button,a,canvas,.draw-paper,[data-no-pull-refresh],.search-results')){eligible=false;return;}startX=e.touches[0].clientX;startY=e.touches[0].clientY;pulling=false;eligible=true;},{passive:true,capture:true});document.addEventListener('touchmove',e=>{if(!eligible)return;if(e.touches.length!==1){reset();return;}const dx=e.touches[0].clientX-startX,dy=e.touches[0].clientY-startY;if(dy<=0||Math.abs(dx)>Math.abs(dy)){reset();return;}if(dy<10)return;pulling=true;indicator.classList.add('visible');const ready=dy>=threshold;indicator.classList.toggle('ready',ready);indicator.textContent=ready?'↑ 松开立即刷新':'↓ 下拉刷新';e.preventDefault();},{passive:false,capture:true});document.addEventListener('touchend',e=>{if(!eligible)return;const dy=e.changedTouches?.[0]?.clientY-startY;const shouldRefresh=pulling&&dy>=threshold;reset();if(shouldRefresh)window.location.reload();},{passive:true,capture:true});document.addEventListener('touchcancel',reset,{passive:true,capture:true});window.addEventListener('scroll',()=>{if(window.scrollY>0)reset();},{passive:true});}

function bind(){
 $('studyMode').onclick=()=>{mode='study';$('studyMode').classList.add('active');$('quizMode').classList.remove('active');$('modeDescription').textContent='背题模式：答案、解析和题友心得默认展开。';answerVisible=true;saveState();renderQuestion();};
 $('quizMode').onclick=()=>{mode='quiz';$('quizMode').classList.add('active');$('studyMode').classList.remove('active');$('modeDescription').textContent='做题模式：判断题和单选题点击后立即判题，多选题选完后提交。';answerVisible=false;$('sharePanel').classList.add('hidden');saveState();renderQuestion();};
 $('prevBtn').onclick=()=>navigate(-1);$('nextBtn').onclick=()=>navigate(1);
 $('randomBtn').onclick=toggleRandomMode;
 $('questionHistoryClose').onclick=()=>closeModal('questionHistoryModal');
 $('questionActions').addEventListener('click',e=>{if(e.target.id==='revealAnswer'){const q=currentQ();if(q?.type==='填空'){fillAnswerDrafts.delete(q.id);fillSubmittedText='';}answerVisible=true;lastResult=null;renderQuestion();}if(e.target.id==='submitAnswer')submitObjective();if(e.target.id==='retryAnswer'){answerVisible=false;lastResult=null;selected.clear();renderQuestion();}});
 $('optionsArea').addEventListener('input',e=>{if(e.target.id==='fillAnswerInput'){const q=currentQ();if(q)fillAnswerDrafts.set(q.id,e.target.value);}});
 $('optionsArea').addEventListener('keydown',e=>{if(e.target.id==='fillAnswerInput'&&e.key==='Enter'&&!e.isComposing&&e.keyCode!==229){e.preventDefault();submitFillAnswer();}});
 $('optionsArea').addEventListener('click',e=>{if(e.target.closest('#submitFillAnswer')){submitFillAnswer();return;}const b=e.target.closest('[data-opt]');if(b)updateSelectedOption(b.dataset.opt);});
 $('selfCheckArea').addEventListener('click',e=>{const history=e.target.closest('[data-open-question-history]');if(history){openQuestionHistory(history.dataset.openQuestionHistory);return;}const q=currentQ();if(!q)return;if(e.target.closest('#selfKnow'))applySelfTest(q,true,'self');if(e.target.closest('#selfNotKnow'))applySelfTest(q,false,'self');if(e.target.closest('#selfMastered'))applySelfTest(q,true,'manual-master');});
 $('favoriteToggle').onclick=markFavorite;$('noteOpen').onclick=openNote;$('textNotePreview').addEventListener('click',e=>{if(e.target.closest('#editInlineNote'))openNote();if(e.target.closest('#finishInlineNote'))finishInlineNote();});$('textNotePreview').addEventListener('input',e=>{if(e.target.id==='inlineNoteText'){clearTimeout(noteTimer);const status=$('inlineNoteSaved');if(status)status.textContent='正在保存…';noteTimer=setTimeout(saveNote,250);}});bindDraw();showAndBindRecovery();
 $('shareOpen').onclick=()=>{const panel=$('sharePanel');panel.classList.toggle('hidden');if(!panel.classList.contains('hidden')){sharePage=0;loadPublicShares();}};$('refreshShares').onclick=()=>{sharePage=0;loadPublicShares();};$('publishShare').onclick=publishShare;$('sharePrev').onclick=()=>{sharePage=Math.max(0,sharePage-1);loadPublicShares();};$('shareNext').onclick=()=>{sharePage++;loadPublicShares();};$('publicShares').addEventListener('click',handleShareAction);$('mySharesModal').addEventListener('click',e=>{const tab=e.target.closest('[data-share-tab]');if(tab){setMySharesTab(tab.dataset.shareTab,true);return;}handleShareAction(e);});
 $('sectionTabs').addEventListener('click',()=>{});$('searchInput').addEventListener('input',e=>{stopRandomMode();searchText=e.target.value;index=0;renderJump();renderSearchResults();renderQuestion();saveState();});$('searchResults').addEventListener('click',e=>{const b=e.target.closest('[data-search-q]');if(b){searchText='';$('searchInput').value='';$('searchResults').classList.add('hidden');setQuestionById(b.dataset.searchQ);}});$('listFilter').onchange=e=>setFilter(e.target.value);$('statusFilters').onclick=e=>{const b=e.target.closest('[data-status]');if(b)setFilter(b.dataset.status);};$('jumpToggle').onclick=()=>{$('jumpHolder').classList.toggle('open');$('jumpToggle').innerHTML=$('jumpHolder').classList.contains('open')?'收起题号导航 <span>⌃</span>':'展开题号导航 <span>⌄</span>';saveState();};
 $('syncOpen').onclick=openSync;
 $('profileOpen').onclick=profileOpen;$('saveProfile').onclick=saveProfile;$('toggleAppUpdateHistory').onclick=toggleAppUpdateHistory;$('closeAppUpdate').onclick=()=>closeModal('appUpdateModal');$('brandMark').onclick=()=>{logoClickCount++;clearTimeout(logoClickTimer);if(logoClickCount>=3){logoClickCount=0;window.location.assign('/admin');return;}logoClickTimer=setTimeout(()=>{logoClickCount=0;},900);};$('favoritesOpen').onclick=renderFavoritesAndOpen;$('historyOpen').onclick=()=>{renderHistory();openModal('historyModal');};$('clearHistory').onclick=()=>{if(confirm('确定清空自测历史？掌握状态、笔记和收藏不会被删除。')){state.tests=[];state.testClearAt=now();saveState();renderHistory();toast('自测历史已清空');}};
 $('mySharesOpen').onclick=showMyShares;$('openReleaseHistory').onclick=openFullAppReleaseHistory;$('feedbackOpen').onclick=()=>{openModal('feedbackModal');loadMyFeedback();};$('refreshMyFeedback').onclick=loadMyFeedback;$('sendFeedback').onclick=submitFeedback;
 document.addEventListener('click',e=>{const close=e.target.closest('[data-close]');if(close){e.preventDefault();e.stopPropagation();closeModal(close.dataset.close);return;}const open=e.target.closest('[data-open-q]');if(open)setQuestionById(open.dataset.openQ);const unfav=e.target.closest('[data-unfav]');if(unfav){const id=unfav.dataset.unfav;state.favorites[id]={saved:false,updatedAt:now()};saveState();renderFavorites();renderJump();toast('已从收藏夹移除');}},true);
 document.querySelectorAll('.modal-backdrop').forEach(m=>m.addEventListener('click',e=>{if(e.target===m){closeModal(m.id);}}));
 document.addEventListener('keydown',e=>{if(e.key==='Escape'){if(document.body.classList.contains('fullscreen-fallback'))document.body.classList.remove('fullscreen-fallback');const openModals=[...document.querySelectorAll('.modal-backdrop.show')];if(openModals.length){closeModal(openModals[openModals.length-1].id);return;}}if(handleQuizKeyboardShortcut(e))return;if(e.target.matches('textarea,input,select,[contenteditable="true"]'))return;if(document.querySelector('.modal-backdrop.show'))return;if(e.key==='ArrowRight')navigate(1);if(e.key==='ArrowLeft')navigate(-1);});
}
const touchDevice=/iPad|iPhone|iPod|Android/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);if(touchDevice)document.body.classList.add('touch');
restoreRandomSession();syncEmailCooldowns();bindPWAPullToRefresh();bind();updateRandomButton();renderStudyTime();if(state.settings.jumpOpen){$('jumpHolder').classList.add('open');$('jumpToggle').innerHTML='收起题号导航 <span>⌃</span>';}$('searchInput').value=searchText;renderAll();showDataResetAnnouncement();initializeCloud().then(loadStudyTime);document.addEventListener('visibilitychange',()=>{studyTick();if(document.hidden&&(studyReported||studyBatch))reportStudyTime();});window.addEventListener('focus',studyTick);window.addEventListener('blur',()=>{studyTick();if(studyReported||studyBatch)reportStudyTime();});studyLastTick=Date.now();studyTimer=setInterval(studyTick,1000);window.addEventListener('pagehide',()=>{if(studyReported||studyBatch)reportStudyTime();});window.addEventListener('online',()=>{setCloudStatus('','网络已恢复，正在同步…');syncNow().then(checkForAppUpdates);reportStudyTime();});window.addEventListener('visibilitychange',()=>{if(!document.hidden){syncNow();refreshRecoveryCode(true);}});window.addEventListener('focus',()=>refreshRecoveryCode(true));setInterval(()=>{if(!document.hidden){syncNow();refreshRecoveryCode(true);}},15000);if('serviceWorker' in navigator&&(location.protocol==='https:'||location.hostname==='localhost'))window.addEventListener('load',()=>navigator.serviceWorker.register('/service-worker.js').catch(e=>console.warn('service worker registration failed',e)));
