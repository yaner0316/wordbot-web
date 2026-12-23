const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const file = path.join(__dirname, '../src/custom-challenge.js');
test('custom entry asks for practice candidates and keeps the server practice identity',async()=>{
 const h=pickerHarness(); const requests=[];
 h.c.api=async(url,options)=>{requests.push({url,body:options?.body&&JSON.parse(options.body)});return options?.body?{testId:'practice-new',mode:'practice',questions:[]}:{candidates:bankSenses};};
 h.c.clearActiveReview=()=>{};h.c.enterFormalQuiz=async()=>true;
 await h.c.refreshChallengeCandidates();
 assert.match(requests[0].url,/mode=practice/);
 h.c.toggleChallengeWord('a');await h.c.beginSelectedChallenge();
 assert.equal(h.c.state.mode,'practice');
 assert.match(h.get('challengeShortNote').textContent,/不计掌握/);
});
test('automatic retry of random preparation never supplies a child-chosen list',async()=>{
 const sent=[];let next;
 const h=loadChallengeFlow({setTimeout:callback=>{next=callback;return 1;},api:async(url,options)=>{sent.push(JSON.parse(options.body).selection);return sent.length===1?{pending:true,meaningIds:['server-choice'],readyCount:0,requiredCount:1}:{mode:'real',questions:[]};}});
 await h.c.beginSelectedChallenge('random');await next();
 assert.deepEqual(sent,[{mode:'random',meaningIds:[]},{mode:'random',meaningIds:[]}]);
});
test('selection searches English only so hidden meanings cannot be inferred through search', () => {
  assert.ok(fs.existsSync(file), 'self-selection module exists');
  const { filterChallengeWords, challengeSelectionSummary } = require(file);
  const words = [ { meaningId:'a',word:'bank',meaning:'银行',status:'pending',eligible:true }, {meaningId:'b',word:'bank',meaning:'河岸',status:'consolidating',eligible:true} ];
  assert.deepEqual(filterChallengeWords(words, '河岸', 'all'), []);
  assert.equal(filterChallengeWords(words, 'BANK', 'pending').length, 1);
  assert.deepEqual(challengeSelectionSummary(words, new Set(['b'])), {total:2,selected:1,automatic:1,available:2});
});

const bankSenses = [
  {meaningId:'a',word:'bank',meaning:'银行',status:'pending',eligible:true},
  {meaningId:'b',word:'bank',meaning:'河岸',status:'consolidating',eligible:true},
];
for (const scenario of ['ready', 'cooldown', 'pending']) {
  test('home random click goes straight to issuance when ' + scenario, async () => {
    const h = pickerHarness([]);
    const requests = [];
    const entered = [];
    const paper = {mode:'real', questions:Array.from({length:10}, (_,i)=>({meaningId:String(i)}))};
    const result = {
      ready: paper,
      cooldown: {code:'CHALLENGE_COOLDOWN', requiredCount:10, availableCount:8, cooldownEndsAt:'2099-07-03T09:30:00Z', questions:[]},
      pending: {pending:true, readyCount:8, requiredCount:10, meaningIds:[], questions:[]},
    }[scenario];
    h.c.navigateTo = page => { h.c.state.currentPage = page; };
    h.c.clearActiveReview = () => {};
    h.c.enterFormalQuiz = async data => { entered.push(data); return true; };
    h.c.setTimeout = () => 1;
    h.c.clearTimeout = () => {};
    h.c.api = async (url, options) => {
      requests.push(url);
      if (url !== '/api/quiz') return {candidates:bankSenses};
      assert.deepEqual(JSON.parse(options.body).selection, {mode:'random',meaningIds:[]});
      return result;
    };
    await h.c.startRandomChallenge();
    assert.deepEqual(requests, ['/api/quiz']);
    assert.deepEqual(entered, scenario === 'ready' ? [paper] : []);
    if (scenario === 'cooldown') {
      assert.match(h.get('challengeShortNote').textContent, /8 个词义.*10 题.*暂不能开始/);
      assert.match(h.get('challengeShortNote').textContent, /17:30/);
    }
    if (scenario === 'pending') assert.match(h.get('challengeStatus').textContent, /8 \/ 10/);
  });
}
test('cached word buttons are disabled during refresh and explicit selections survive loading',async()=>{
 const h=pickerHarness();h.c.toggleChallengeWord('a');let resolve;
 h.c.api=()=>new Promise(r=>{resolve=r;});
 const loading=h.c.refreshChallengeCandidates();
 const buttons=h.get('challengeWordList').innerHTML.match(/<button[^>]*data-meaning-id[^>]*>/g)||[];
 assert.equal(buttons.length,1);assert.ok(buttons.every(tag=>/\sdisabled(?:\s|>)/.test(tag)));
 assert.deepEqual(h.selected(),['a','b']);
 resolve({candidates:bankSenses});await loading;
 assert.deepEqual(h.selected(),['a','b']);
 assert.doesNotMatch(h.get('challengeWordList').innerHTML.match(/<button[^>]*>/)[0],/\sdisabled/);
});
test('random entry hides selection controls and starts with a system-only choice', async () => {
  const h = pickerHarness(); const sent = [];
  h.c.navigateTo = async page => { h.c.state.currentPage = page; };
  h.c.api = async (url, options) => {
    if (!options.body) return {candidates:bankSenses};
    sent.push(JSON.parse(options.body).selection);
    return {mode:'real',questions:[]};
  };
  h.c.clearActiveReview = () => {}; h.c.enterFormalQuiz = async () => true;
  await h.c.startRandomChallenge();
  assert.equal(h.get('challengeWordPicker').hidden, true);
  assert.equal(h.get('challengeCounts').hidden, true);
  assert.doesNotMatch(h.get('challengeDescription').textContent, /挑|选/);
  assert.deepEqual(sent, [{mode:'random',meaningIds:[]}]);
  await h.c.openCustomChallenge();
  assert.equal(h.get('challengeWordPicker').hidden, false);
  assert.equal(h.get('challengeCounts').hidden, false);
});

test('random waiting offers no word replacement and cancellation keeps random mode', async () => {
  const h = waitingPicker();
  await h.c.beginSelectedChallenge('random');
  assert.doesNotMatch(h.get('challengeMissingWords').innerHTML, /换掉|data-replace/);
  assert.doesNotMatch(h.get('challengeStatus').textContent, /换词|选择/);
  h.c.navigateTo = page => { h.c.state.currentPage = page; };
  h.c.stopChallengeWaiting();
  assert.equal(h.value('challengePicker.mode'), 'random');
  assert.equal(h.c.state.currentPage, 'home');
  assert.deepEqual(h.selected(), []);
});

test('random preparation deadline keeps retry random and never populates chosen words', async () => {
  const h = waitingPicker();
  await h.c.beginSelectedChallenge('random');
  h.advance(120001); await h.timers.at(-1)();
  assert.equal(h.value('challengePicker.busy'), false);
  assert.deepEqual(h.selected(), []);
  assert.doesNotMatch(h.get('challengeStatus').textContent, /换词|选择/);
});
test('one time-qualified meaning cannot promise a complete three-question challenge', () => {
  const { challengeAvailability } = require(file);
  const ends = '2026-10-14T10:00:00Z';
  const result = challengeAvailability([{eligible:true},{eligible:false,cooldownEndsAt:ends},{eligible:false,cooldownEndsAt:ends}]);
  assert.equal(result.canStart, false);
  assert.equal(result.required, 3);
  assert.equal(result.cooldownEndsAt, ends);
  assert.match(result.message, /1 个词义已符合时间条件/);
  assert.match(result.message, /暂不能开始/);
});
test('estimated cooldown waits until enough meanings qualify rather than only the first one', () => {
  const { challengeAvailability } = require(file);
  const result = challengeAvailability([{eligible:true},{eligible:false,cooldownEndsAt:'2026-10-14T09:00:00Z'},{eligible:false,cooldownEndsAt:'2026-10-14T10:00:00Z'}]);
  assert.equal(result.cooldownEndsAt,'2026-10-14T10:00:00Z');
  assert.equal(challengeAvailability([{eligible:true}],{ready:0}).canStart,false);
  assert.match(challengeAvailability([{eligible:true}],{ready:0}).message,/题目正在准备/);
});
function pickerHarness(words = bankSenses) {
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) nodes.set(id,{value:'',textContent:'',innerHTML:'',querySelectorAll:()=>[]});
    return nodes.get(id);
  };
  const c = {$:get,document:{querySelectorAll:()=>[]},escapeHtml:String,showToast:()=>{},setTimeout,clearTimeout,
    state:{user:'child',currentPage:'challenge'},DEMO_MODE:false};
  vm.createContext(c);vm.runInContext(fs.readFileSync(file,'utf8'),c);
  c.words=words;vm.runInContext('challengePicker.candidates=words',c);
  return {c,get,selected:()=>Array.from(vm.runInContext('[...challengePicker.selected]',c))};
}

test('switching a random wait to practice removes formal cooldown from the picker', () => {
 const {c,get}=pickerHarness([{meaningId:'a',word:'bank',eligible:true},{meaningId:'b',word:'river',eligible:false,cooldownEndsAt:'2099-01-01T00:00:00Z'}]);
 vm.runInContext("challengePicker.mode='random';toggleChallengeWord('a')",c);
 assert.equal(get('challengeStart').disabled,false);
 assert.equal(vm.runInContext('challengePicker.candidates[1].eligible',c),true);
});
test('picker hides meanings and merges the word even under a single-status filter', () => {
  const h=pickerHarness();h.c.setChallengeFilter('pending');
  const html=h.get('challengeWordList').innerHTML;
  assert.equal((html.match(/class="challenge-word /g)||[]).length,1);
  assert.ok(!html.includes('银行')&&!html.includes('河岸'));
  h.c.toggleChallengeWord('a');assert.deepEqual(h.selected(),['a','b']);
  h.c.toggleChallengeWord('a');assert.deepEqual(h.selected(),[]);
});
test('a grouped word is never partially selected when one sense is cooling or the quiz has one slot left', () => {
  const cooling=pickerHarness([bankSenses[0],{...bankSenses[1],eligible:false}]);
  cooling.c.toggleChallengeWord('a');assert.deepEqual(cooling.selected(),[]);
  const h=pickerHarness();vm.runInContext("challengePicker.selected=new Set(Array.from({length:9},(_,i)=>'other-'+i))",h.c);
  h.c.toggleChallengeWord('a');assert.equal(h.selected().length,9);
});
test('selected word sends both meaning IDs to quiz creation', async () => {
  const h=pickerHarness();let sent;
  h.c.api=async(url,options)=>{sent=JSON.parse(options.body);return {questions:[]};};
  h.c.clearActiveReview=()=>{};h.c.enterFormalQuiz=async()=>true;
  h.c.toggleChallengeWord('a');await h.c.beginSelectedChallenge();
  assert.deepEqual(sent.selection.meaningIds,['a','b']);
});
test('cooling words cannot increase the available count or selected count', () => {
  const { challengeSelectionSummary } = require(file);
  assert.deepEqual(challengeSelectionSummary([{meaningId:'a',eligible:false},{meaningId:'b',eligible:true}],new Set(['a','b'])), {total:2,selected:1,automatic:1,available:1});
});
test('short formal count accepts declared complete sets and rejects truncated sets', () => {
  const app = fs.readFileSync(path.join(__dirname,'../src/app.js'),'utf8');
  const start = app.indexOf('function getFormalChallengeQuestionCountIssue(');
  const end = app.indexOf('\nasync function enterFormalQuiz',start);
  const c = {};vm.createContext(c);vm.runInContext(app.slice(start,end),c);
  const quiz = {mode:'real',questions:[{challengeSize:2},{challengeSize:2}]};
  assert.equal(c.getFormalChallengeQuestionCountIssue(quiz), null);
  assert.ok(c.getFormalChallengeQuestionCountIssue({...quiz,questions:quiz.questions.slice(0,1)}));
  assert.ok(c.getFormalChallengeQuestionCountIssue({mode:'real',questions:[{}]}));
});

function loadChallengeFlow(overrides = {}) {
  const backedUp = [];
  const oldQuiz = {testId:'real-unconfirmed',submissionUnknown:true,submissionPayload:{answers:[{option:2}]}};
  const c = {
    state:{user:'child',currentPage:'challenge',mode:'real',quiz:oldQuiz,answers:[2]}, DEMO_MODE:false,
    setTimeout, clearTimeout, $:()=>null,
    api:async()=>({testId:'real-new',level:'中学',questions:[{challengeSize:1}]}),
    renderChallengePicker(){}, challengeStatus(){}, clearActiveReview(){}, showToast(){},
    preserveUnsyncedQuiz:(user,quiz)=>backedUp.push({user,quiz,answers:[...c.state.answers]}),
    enterFormalQuiz:async quiz=>{c.state.quiz=quiz;c.state.answers=[null];return true;},
    ...overrides,
  };
  vm.createContext(c);
  vm.runInContext(fs.readFileSync(file,'utf8'),c);
  c.renderChallengePicker=()=>{};
  c.challengeStatus=()=>{};
  vm.runInContext("challengePicker.selected.add('meaning-one');",c);
  return {c,backedUp,oldQuiz,selected:()=>vm.runInContext('[...challengePicker.selected]',c)};
}

test('custom entry preserves an unconfirmed answer before replacing the quiz and consumes this selection only once', async () => {
  const h=loadChallengeFlow();
  await h.c.beginSelectedChallenge();
  assert.equal(h.backedUp.length,1);
  assert.equal(h.backedUp[0].quiz,h.oldQuiz);
  assert.deepEqual(h.backedUp[0].answers,[2]);
  assert.equal(h.c.state.quiz.testId,'real-new');
  assert.equal(h.selected().length,0);
});

test('failed opening and supply preparation retain the chosen meanings', async () => {
  for (const overrides of [
    {enterFormalQuiz:async()=>false},
    {api:async()=>({pending:true,meaningIds:['meaning-one'],requiredCount:1,readyCount:0}),setTimeout:()=>1},
  ]) {
    const h=loadChallengeFlow(overrides);
    await h.c.beginSelectedChallenge();
    assert.equal(h.selected().join(','),'meaning-one');
  }
});

test('a successful challenge does not make its selected words the next challenge default', async () => {
  const h=loadChallengeFlow();
  h.c.state.quiz=null;
  await h.c.beginSelectedChallenge();
  assert.equal(h.selected().length,0);
});

// Advance only the short network backoffs. The separate two-minute deadline
// stays pending even when scheduling it has already taken a millisecond.
function runNetworkRetryTimer(callback, delay) {
  if (delay <= 3000) callback();
  return 1;
}

test('a transient network error retries the identical choice and resumes the server quiz', async () => {
  const sent=[];const h=loadChallengeFlow({setTimeout:runNetworkRetryTimer,api:async(url,options)=>{
    sent.push(options.body);if(sent.length===1)throw new TypeError('Failed to fetch');
    return {testId:'real-recovered',questions:[]};
  }});
  await h.c.beginSelectedChallenge();
  assert.equal(sent.length,2);assert.equal(sent[0],sent[1]);
  assert.equal(h.c.state.quiz.testId,'real-recovered');
});
test('persistent network failure stops after bounded retries and keeps the selection', async () => {
  let calls=0;const h=loadChallengeFlow({setTimeout:runNetworkRetryTimer,api:async()=>{calls++;throw new TypeError('Failed to fetch');}});
  await h.c.beginSelectedChallenge();assert.equal(calls,3);assert.equal(h.selected().join(','),'meaning-one');
});

test('manual retry of a failed random challenge keeps random priority',async()=>{
  const sent=[];const h=loadChallengeFlow({setTimeout:runNetworkRetryTimer,api:async(p,o)=>{
    sent.push(JSON.parse(o.body).selection);if(sent.length<=3)throw new TypeError('Failed to fetch');return {questions:[]};
  }});
  await h.c.beginSelectedChallenge('random');await h.c.beginSelectedChallenge();
  assert.deepEqual(sent.map(x=>x.mode),['random','random','random','random']);
  assert.ok(sent.every(x=>x.meaningIds.length===0));
});
test('changing the word choice after a random failure explicitly switches to custom',async()=>{
  const h=pickerHarness();h.c.setTimeout=runNetworkRetryTimer;h.c.api=async()=>{throw new TypeError('Failed to fetch');};
  await h.c.beginSelectedChallenge('random');h.c.toggleChallengeWord('a');
  let selection;h.c.api=async(p,o)=>{selection=JSON.parse(o.body).selection;return {questions:[]};};
  h.c.clearActiveReview=()=>{};h.c.enterFormalQuiz=async()=>true;await h.c.beginSelectedChallenge();
  assert.deepEqual(selection,{mode:'custom',meaningIds:['a','b']});
});

function waitingPicker(){const h=pickerHarness(Array.from({length:11},(_,i)=>({meaningId:'m'+i,word:'word'+i,meaning:'隐藏释义',status:'pending',eligible:true})));let now=1000;const timers=[];h.c.Date={now:()=>now,parse:Date.parse};h.c.setTimeout=(cb)=>{timers.push(cb);return timers.length;};h.c.clearActiveReview=()=>{};h.c.enterFormalQuiz=async()=>true;h.c.api=async()=>({pending:true,meaningIds:Array.from({length:10},(_,i)=>'m'+i),readyCount:9,requiredCount:10,missingWords:[{meaningId:'m9',word:'word9',state:'retry_wait',retryAt:new Date(3601000).toISOString()}]});return {...h,timers,advance:ms=>{now+=ms;},value:code=>vm.runInContext(code,h.c)};}
test('9 of 10 waiting names the missing word without leaking definitions',async()=>{const h=waitingPicker();await h.c.beginSelectedChallenge();assert.match(h.get('challengeMissingWords').innerHTML,/word9/);assert.doesNotMatch(h.get('challengeMissingWords').innerHTML,/隐藏释义/);assert.match(h.get('challengeMissingWords').innerHTML,/换/);});
test('persistent preparation stops after two minutes and keeps the selected list for manual recovery',async()=>{const h=waitingPicker();await h.c.beginSelectedChallenge();h.advance(120001);await h.timers.at(-1)();assert.equal(h.value('challengePicker.busy'),false);assert.match(h.get('challengeStatus').textContent,/暂时|未能|稍后/);assert.equal(h.value('challengePicker.pendingIds.length'),10);});
test('replacing a missing word preserves the other nine and cancels stale polling',async()=>{const h=waitingPicker();await h.c.beginSelectedChallenge();const oldToken=h.value('challengePicker.token');h.c.replaceChallengeWord('m9');assert.deepEqual(h.selected(),Array.from({length:9},(_,i)=>'m'+i));assert.equal(h.value('challengePicker.busy'),false);assert.ok(h.value('challengePicker.token')>oldToken);h.c.toggleChallengeWord('m10');let selection;h.c.api=async(p,o)=>{selection=JSON.parse(o.body).selection;return {questions:[]};};await h.c.beginSelectedChallenge();assert.ok(selection.meaningIds.includes('m10'));assert.ok(!selection.meaningIds.includes('m9'));assert.equal(selection.meaningIds.length,10);});

test('swapping a multi-meaning word removes all its senses and a late response cannot reopen the old quiz',async()=>{
 const h=waitingPicker();h.c.words=[...bankSenses,...Array.from({length:8},(_,i)=>({meaningId:'m'+i,word:'word'+i,status:'pending',eligible:true}))];
 vm.runInContext("challengePicker.candidates=words;challengePicker.pendingIds=words.map(w=>w.meaningId)",h.c);
 let resolve;h.c.api=()=>new Promise(r=>{resolve=r;});let entered=false;h.c.enterFormalQuiz=async()=>{entered=true;};
 const preparing=h.c.beginSelectedChallenge();h.c.replaceChallengeWord('a');
 assert.deepEqual(h.selected(),Array.from({length:8},(_,i)=>'m'+i));
 resolve({questions:[]});await preparing;assert.equal(entered,false);
});

function deadlineHarness() {
 const h=waitingPicker(); const timers=new Map();let id=0;
 h.c.setTimeout=(callback,delay)=>{timers.set(++id,{callback,delay});return id;};
 h.c.clearTimeout=timer=>timers.delete(timer);
 const fire=async delay=>{const entry=[...timers].find(([,timer])=>timer.delay===delay);assert.ok(entry,'expected timer '+delay);timers.delete(entry[0]);return entry[1].callback();};
 return {...h,timers,fire};
}
test('a stalled preparation request unlocks at the deadline, and retry ignores the old response',async()=>{
 const h=deadlineHarness();let resolveOld;let calls=0;
 h.c.api=()=>{calls++;return new Promise(resolve=>{resolveOld=resolve;});};
 const first=h.c.beginSelectedChallenge('random');
 assert.equal(h.value('challengePicker.busy'),true);
 h.advance(120001);await h.fire(120000);
 assert.equal(h.value('challengePicker.busy'),false);
 assert.equal(h.get('challengeStart').disabled,false);
 assert.match(h.get('challengeStatus').textContent,/停止自动等待/);
 h.c.api=async()=>{calls++;return {pending:true,meaningIds:['new-choice'],readyCount:6,requiredCount:10};};
 await h.c.beginSelectedChallenge();
 assert.equal(h.value('challengePicker.busy'),true);
 resolveOld({mode:'real',testId:'old-late-response',questions:[]});await first;
 assert.equal(h.value('challengePicker.busy'),true);
 assert.ok(h.get('challengeStatus').textContent.includes('6 / 10'));
 h.advance(120001);await h.fire(120000);
 assert.equal(h.value('challengePicker.busy'),false);
 assert.equal(calls,2);
});
test('a pending response arriving exactly at the deadline cannot keep retry busy',async()=>{
 const h=deadlineHarness();await h.c.beginSelectedChallenge('random');
 let resolve;h.c.api=()=>new Promise(r=>{resolve=r;});
 h.advance(5000);const polling=h.fire(5000);
 h.advance(115001);await h.fire(120000);
 assert.equal(h.value('challengePicker.busy'),false);
 resolve({pending:true,readyCount:6,requiredCount:10,meaningIds:['stale']});await polling;
 assert.equal(h.value('challengePicker.busy'),false);
 assert.match(h.get('challengeStatus').textContent,/停止自动等待/);
 assert.equal(h.timers.size,0);
});
test('successful entry and cancellation clear the independent preparation deadline',async()=>{
 for(const cancel of [true,false]) {
  const h=deadlineHarness();
  if(!cancel) h.c.api=async()=>({mode:'real',questions:[]});
  await h.c.beginSelectedChallenge('random');
  if(cancel) {h.c.navigateTo=()=>{};h.c.stopChallengeWaiting();}
  assert.equal(h.timers.size,0);
 }
});

test('starting a challenge aborts in-flight home candidate lookup and blocks off-home availability fetches', async () => {
  const h = pickerHarness();
  h.c.AbortController = AbortController;
  h.c.getLevelCacheReadyCount = () => 10;
  h.c.state.currentPage = 'home';
  let readinessCancelled = 0;
  h.c.cancelQuizReadinessQuery = () => { readinessCancelled++; };
  h.c.navigateTo = async page => { h.c.state.currentPage = page; };
  h.c.clearActiveReview = () => {};
  h.c.enterFormalQuiz = async () => true;

  const calls = [];
  let candidateSignal = null;
  let rejectCandidate;
  h.c.api = (url, options = {}) => {
    calls.push(url);
    if (url.startsWith('/api/quiz/candidates')) {
      candidateSignal = options.signal;
      return new Promise((_resolve, reject) => { rejectCandidate = reject; });
    }
    return Promise.resolve({ mode: 'real', questions: [] });
  };

  const homeLookup = h.c.renderHomeChallengeAvailability({ eligibleReadyMeanings: 10 }, '中学');
  assert.equal(calls.length, 1);
  assert.ok(candidateSignal, 'home candidate lookup must carry an abort signal');
  assert.equal(candidateSignal.aborted, false);

  await h.c.startRandomChallenge();
  assert.equal(candidateSignal.aborted, true, 'entering random challenge must abort in-flight home candidate lookup');
  assert.equal(readinessCancelled, 1, 'entering random challenge must cancel home readiness query');

  rejectCandidate(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
  await homeLookup;

  const beforeOffHome = calls.length;
  await h.c.renderHomeChallengeAvailability({ eligibleReadyMeanings: 10 }, '中学');
  assert.equal(calls.length, beforeOffHome, 'off-home readiness callback must not issue /api/quiz/candidates');
});
