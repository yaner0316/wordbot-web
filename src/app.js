// ========== State ==========
const {
  adaptDemoContextByLevel,
  buildContextTranslationHtml,
  buildOptionMeaningsExplanation,
  buildQuestionExplanation,
  buildTeachingAnalysisHtml,
  buildMeaningReviewExplanation,
  formatOptionDisplayText,
  normalizeApiPayload,
  mergeResultQuestionSnapshot,
  inspectQuizContentForBlockingIssue,
  inspectFormalQuizResponse,
  normalizeArticleContext,
  optionWord,
} = WordBotQuizLogic;
const {
  buildReviewSummary,
  getResultActions,
} = WordBotReviewFlow;
const DEFAULT_LEVEL = '中学';
const LEVEL_LABELS = { '中学': '初中' };
const STATUS_LABELS = {
  Pending: '已录入',
  Recognized: '巩固中',
  Consolidating: '巩固中',
  Mastered: '已掌握',
};
const STATUS_OPTIONS = ['Pending', 'Consolidating', 'Mastered'];
const parentWordLibraryState = {
  page: 1,
  pageSize: 20,
  total: 0,
  totalPages: 1,
  words: [],
  hasMore: true,
  loading: false,
  loadedPages: new Set(),
  scrollAttached: false,
  selectedIds: new Set(),
  deleting: false,
  paginationDirty: false,
  demoDeletedIds: new Set(),
};
function formatLearningLevel(level) {
  if (level === '小学') return '小学高年级（4–6年级）';
  if (level === '小学低年级') return '小学低年级（1–3年级）';
  return LEVEL_LABELS[level] || level || DEFAULT_LEVEL;
}

function formatWordStatus(status) {
  return STATUS_LABELS[status] || status || STATUS_LABELS.Pending;
}

function parentWordRecordId(item) {
  return String(item?.recordId || item?.id || item?.record_id || '');
}

function mergeParentWordPages(existing = [], incoming = []) {
  const merged = [];
  const seen = new Set();
  for (const item of [...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])]) {
    const recordId = parentWordRecordId(item);
    if (!recordId || seen.has(recordId)) continue;
    seen.add(recordId);
    merged.push(item);
  }
  return merged;
}

function isParentWordSubmissionSuccessful(result) {
  if (!result || result.success !== true) return false;
  if (!Number.isFinite(Number(result.count)) || Number(result.count) < 0) return false;
  if (Array.isArray(result.errors) && result.errors.length > 0) return false;
  if (result.errors && !Array.isArray(result.errors) && typeof result.errors === 'object' && Object.keys(result.errors).length > 0) return false;
  return true;
}

function buildParentWordCooldownNotice(count = 0) {
  const safeCount = Number.isFinite(Number(count)) ? Number(count) : 0;
  return `已录入 ${safeCount} 个单词。系统会自动准备题目；首次挑战也需从录入起冷却满 18 小时，之后每次挑战同样需间隔至少 18 小时。`;
}
const SESSION_USER_KEY = 'wordbot:session-user';
const LOCAL_AUTH_USERS_KEY = 'wordbot:local-auth-users';
const GAME_TIME_BANK_KEY_PREFIX = 'wordbot:game-time-bank:';
const GAME_TIME_REWARD_CLAIM_KEY_PREFIX = 'wordbot:game-time-reward-claims:';
const ANIMAL_GARDEN_STATE_KEY_PREFIX = 'wordbot:animal-garden:';
const REWARD_GAME_ASSET_MANIFEST = 'assets/reward-game/v1/manifest.json';
const SEEDED_LOCAL_USERS = ['yusi', 'qiuqiu'];
let remoteQuizSession = null;
let parentExitPromise = null;

const state = {
  user: null,
  authMode: 'login',
  quizReadinessRevealed: false,
  parentAccess: false,
  parentAuth: null,
  level: DEFAULT_LEVEL,
  mode: 'real',
  historyMode: 'real',
  currentPage: 'login',
  historyInitialized: false,
  quiz: null,
  currentQuestion: 0,
  answers: [],
  users: [],
  learningSettings: null,
  quizDiagnostics: null,
  submitting: false,
  session: {
    kind: 'quiz',
    sourceTestId: null,
    reviewId: null,
    parentReviewId: null,
    round: 0,
    firstResult: null,
    reviewRounds: [],
    remainingRecordIds: [],
    deferredRecordIds: [],
    analysisViewed: false,
  },
};

const URL_PARAMS = new URLSearchParams(window.location.search);
const API_BASE = (URL_PARAMS.get('api') || window.WORDBOT_CONFIG?.API_BASE || '').replace(/\/$/, '');
const DEMO_MODE = URL_PARAMS.get('demo') === '1';
const DEV_MODE = URL_PARAMS.get('dev') === '1' || DEMO_MODE;
const GAME_PREVIEW_MODE = URL_PARAMS.get('game') === '1' && DEMO_MODE;

// ========== Demo Mode ==========
const DEMO_WORDS = [
  { word:'opportunity', meaning:'a chance to do something', cn:'机会', context:'This job is a great opportunity for young people to grow.', pos:'n.' },
  { word:'abandon', meaning:'to leave someone or something', cn:'放弃；遗弃', context:'They had to abandon the project due to lack of funds.', pos:'v.' },
  { word:'significant', meaning:'important or meaningful', cn:'重要的；有意义的', context:'There has been a significant increase in sales this year.', pos:'adj.' },
  { word:'benevolent', meaning:'well-meaning and kindly', cn:'仁慈的；乐善好施的', context:'The benevolent donor gave millions to charity.', pos:'adj.' },
  { word:'elaborate', meaning:'detailed and complicated', cn:'精心制作的；详尽的', context:'She gave an elaborate explanation of the entire process.', pos:'adj.' },
  { word:'inevitable', meaning:'certain to happen', cn:'不可避免的', context:'Change is inevitable in any growing organization.', pos:'adj.' },
  { word:'persistent', meaning:'continuing firmly despite difficulties', cn:'坚持不懈的', context:'Her persistent efforts finally paid off.', pos:'adj.' },
  { word:'ambiguous', meaning:'having more than one meaning', cn:'模糊的；模棱两可的', context:'The contract language was deliberately ambiguous.', pos:'adj.' },
  { word:'resilient', meaning:'able to recover quickly', cn:'有弹性的；适应力强的', context:'Children are remarkably resilient in the face of adversity.', pos:'adj.' },
  { word:'fluctuate', meaning:'to change frequently', cn:'波动；变化不定', context:'Stock prices fluctuate throughout the trading day.', pos:'v.' },
  { word:'accumulate', meaning:'to gather or collect', cn:'积累；积聚', context:'Dust tends to accumulate on neglected surfaces.', pos:'v.' },
  { word:'compelling', meaning:'very convincing or interesting', cn:'令人信服的；引人入胜的', context:'The detective found compelling evidence at the scene.', pos:'adj.' },
  { word:'deteriorate', meaning:'to become worse', cn:'恶化；退化', context:'His health began to deteriorate after the accident.', pos:'v.' },
  { word:'feasible', meaning:'possible and practical', cn:'可行的', context:'The engineer confirmed the plan was technically feasible.', pos:'adj.' },
  { word:'genuine', meaning:'real and sincere', cn:'真正的；真诚的', context:'She showed genuine concern for her colleagues.', pos:'adj.' },
];
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length-1; i > 0; i--) { const j = Math.floor(Math.random()*(i+1)); [a[i],a[j]] = [a[j],a[i]]; }
  return a;
}

function generateDemoQuiz(level) {
  const selected = shuffle(DEMO_WORDS).slice(0, 6);
  // fill remaining with more words
  const remaining = shuffle(DEMO_WORDS.filter(w => !selected.includes(w)));
  const words = [...selected, ...remaining.slice(0, 4)];
  const types = ['小学','小学低年级'].includes(level) ? [1,1,1,1,1,1,1,1,1,1] : [1,1,1,1,1,1,2,2,3,3];
  const shuffledTypes = shuffle(types);
  const questions = words.map((w, i) => {
    const type = shuffledTypes[i];
    const distractors = shuffle(DEMO_WORDS.filter(d => d.word !== w.word)).slice(0, 3).map(d => d.word);
    const opts = shuffle([w.word, ...distractors]);
    const correctIdx = opts.indexOf(w.word);
    const letters = ['A','B','C','D'];
    let context = '';
    if (type === 1) {
      const pattern = new RegExp('\\b' + w.word + '\\b', 'gi');
      context = adaptDemoContextByLevel(w, type, level).replace(pattern, '_____');
      context = normalizeArticleContext(context);
    } else if (type === 2) {
      context = adaptDemoContextByLevel(w, type, level);
    } else {
      context = adaptDemoContextByLevel(w, type, level);
    }
    const optionMeanings = opts.map(optionWord => {
      const optionInfo = DEMO_WORDS.find(item => item.word === optionWord);
      return optionInfo?.cn || '中文释义补充失败';
    });
    return { type, word: w.word, meaningId: `demo:${w.word}:${i}`, context, options: opts.map((o, i) => `${letters[i]}. ${o}`), optionMeanings, answer: letters[correctIdx], _correctIdx: correctIdx };
  });
  return { testId: 'DEMO-' + Date.now().toString(36), questions };
}

function generateDemoStats(user) {
  const total = DEMO_WORDS.length;
  const mastered = Math.floor(total * 0.4);
  const consolidating = Math.floor(total * 0.25);
  const recognized = Math.floor(total * 0.2);
  const totalTests = 5;
  const correctCount = 32;
  const totalQuestions = 50;
  return {
    totalMeanings: total, meaningStageCounts: {
      mastered, consolidating: consolidating + recognized, entered: total - mastered - consolidating - recognized,
    },
    totalTests, totalQuestions, correctCount,
    accuracyRate: ((correctCount/totalQuestions)*100).toFixed(1) + '%',
    lastTestTime: Date.now() - 86400000
  };
}

function generateDemoHistory(user) {
  const history = [];
  const now = Date.now();
  for (let i = 0; i < 5; i++) {
    const total = 10;
    const correct = Math.floor(Math.random() * 5) + 4;
    const questions = shuffle(DEMO_WORDS).slice(0, total).map(w => ({
      word: w.word, question: w.cn, type: Math.random() > 0.5 ? 3 : 2,
      options: ['A','B','C','D'], yourAnswer: 'A', correctAnswer: 'A', isCorrect: true
    }));
    history.push({
      testId: 'hist-' + i, time: now - i * 86400000 * 2,
      questions: questions.map((q, j) => ({ ...q, isCorrect: j < correct })),
      correct, total
    });
  }
  return { history };
}

function calculateDemoGameReward(correct, total, mode) {
  if (mode !== 'real') {
    return { eligible: false, minutes: 0, tier: 'none', reason: 'test_mode' };
  }
  if (total !== 10) {
    return { eligible: false, minutes: 0, tier: 'none', reason: 'incomplete_quiz' };
  }
  if (correct <= 5) {
    return { eligible: true, minutes: -5, tier: 'penalty', reason: 'five_or_more_wrong' };
  }
  if (correct >= total) {
    return { eligible: true, minutes: 10, tier: 'perfect', reason: 'perfect_score' };
  }
  if (correct >= 9) {
    return { eligible: true, minutes: 5, tier: 'excellent', reason: 'excellent_score' };
  }
  return { eligible: false, minutes: 0, tier: 'none', reason: 'score_below_threshold' };
}

// ========== Helpers ==========
function $(id) { return document.getElementById(id); }

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function showLoading(text) {
  $('loadingText').textContent = text || '加载中...';
  $('loadingOverlay').classList.add('active');
}
function hideLoading() { $('loadingOverlay').classList.remove('active'); }

function showToast(msg, type) {
  const t = $('toast');
  t.textContent = msg; t.className = 'toast ' + type + ' show';
  clearTimeout(t._timer); t._timer = setTimeout(() => t.classList.remove('show'), 2500);
}

function closeQuestionPoolExhaustedDialog() {
  const dialog = $('questionPoolExhaustedDialog');
  if (dialog) dialog.remove();
}


function handleQuestionPoolReview() {
  if (restoreActiveReview(state.user)) return;
  if (state.session?.sourceTestId && state.quiz?.questions?.length) {
    startWrongAnswerReview();
    return;
  }
  showToast('暂无可复习错题，请先录入新词或稍后再试', 'info');
}
function showQuestionPoolExhaustedDialog() {
  closeQuestionPoolExhaustedDialog();
  const dialog = document.createElement('div');
  dialog.id = 'questionPoolExhaustedDialog';
  dialog.className = 'pool-exhausted-overlay';
  dialog.innerHTML = `
    <div class="pool-exhausted-dialog" role="dialog" aria-modal="true" aria-labelledby="poolExhaustedTitle">
      <h2 id="poolExhaustedTitle">题目做完了</h2>
      <p>本级别的题目都做完啦，休息一下，或去复习/录入新词～</p>
      <div class="pool-exhausted-actions">
        <button class="btn btn-primary" type="button" data-action="home">休息一下</button>
        <button class="btn btn-secondary" type="button" data-action="review">去复习</button>
        <button class="btn btn-secondary" type="button" data-action="wait">等新题生成</button>
        <button class="btn btn-secondary" type="button" data-action="entry">录入新词</button>
      </div>
    </div>
  `;
  dialog.addEventListener('click', event => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    closeQuestionPoolExhaustedDialog();
    if (action === 'home') navigateTo('home');
    if (action === 'review') handleQuestionPoolReview();
    if (action === 'wait') showToast('新词录入后约18小时生成新题，请稍后再来', 'info');
    if (action === 'entry') openStudentWordEntry();
  });
  document.body.appendChild(dialog);
}

function getLocalAuthUsers() {
  try {
    const raw = localStorage.getItem(LOCAL_AUTH_USERS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    const users = Array.isArray(parsed) ? parsed.filter(Boolean) : [];
    return Array.from(new Set([...SEEDED_LOCAL_USERS, ...users]));
  } catch {
    return [...SEEDED_LOCAL_USERS];
  }
}

function saveLocalAuthUsers(users) {
  localStorage.setItem(LOCAL_AUTH_USERS_KEY, JSON.stringify(Array.from(new Set(users))));
}

function getSessionUser() {
  return localStorage.getItem(SESSION_USER_KEY) || '';
}

function setSessionUser(user) {
  localStorage.setItem(SESSION_USER_KEY, user);
}

function clearSessionUser() {
  localStorage.removeItem(SESSION_USER_KEY);
}

function gameTimeBankKey(user) {
  return `${GAME_TIME_BANK_KEY_PREFIX}${user}`;
}

function gameTimeRewardClaimKey(user) {
  return `${GAME_TIME_REWARD_CLAIM_KEY_PREFIX}${user}`;
}

function getBankedGameMinutes(user = state.user) {
  if (!user) return 0;
  const minutes = Number(localStorage.getItem(gameTimeBankKey(user)) || 0);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : 0;
}

function setBankedGameMinutes(minutes, user = state.user) {
  if (!user) return 0;
  const safeMinutes = Math.max(0, Math.floor(Number(minutes) || 0));
  localStorage.setItem(gameTimeBankKey(user), String(safeMinutes));
  return safeMinutes;
}

function getClaimedGameRewardIds(user = state.user) {
  if (!user) return new Set();
  try {
    const parsed = JSON.parse(localStorage.getItem(gameTimeRewardClaimKey(user)) || '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter(Boolean) : []);
  } catch {
    return new Set();
  }
}

function markGameRewardClaimed(claimId, user = state.user) {
  if (!user || !claimId) return;
  const claimed = getClaimedGameRewardIds(user);
  claimed.add(String(claimId));
  localStorage.setItem(gameTimeRewardClaimKey(user), JSON.stringify([...claimed]));
}

const gameStateByUser = new Map();
const gameMutationQueues = new Map();

function gameStatePayload(user = state.user) {
  return { minutes: getBankedGameMinutes(user), claimIds: [...getClaimedGameRewardIds(user)], garden: getAnimalGardenState(user), baseRevision: gameStateByUser.get(user)?.revision };
}

function applyServerGameState(remote, user = state.user) {
  if (!remote || !user) return null;
  gameStateByUser.set(user, remote);
  setBankedGameMinutes(remote.minutes, user);
  localStorage.setItem(gameTimeRewardClaimKey(user), JSON.stringify(remote.claimIds || []));
  setAnimalGardenState(remote.garden || {}, user);
  return remote;
}

async function readGameStateFromServer(user) {
  const data = await api('/api/game/state/' + encodeURIComponent(user));
  if (!data.state) throw new Error('小游戏状态读取失败');
  return applyServerGameState(data.state, user);
}

async function persistGameState(user = state.user, value = gameStatePayload(user)) {
  if (!user || DEMO_MODE) return value;
  const data = await api('/api/game/state/' + encodeURIComponent(user), {
    method: 'PUT', body: JSON.stringify(value),
  });
  if (!data.state) throw new Error('小游戏状态保存失败');
  return applyServerGameState(data.state, user);
}

async function syncGameStateFromServer(user) {
  if (!user || DEMO_MODE) return null;
  const inFlight = syncGameStateFromServer._inFlight || (syncGameStateFromServer._inFlight = new Map());
  if (!gameMutationQueues.get(user) && inFlight.has(user)) {
    return inFlight.get(user);
  }
  const task = (async () => {
    try {
      await gameMutationQueues.get(user);
      return await readGameStateFromServer(user);
    } catch (error) {
      if (state.user === user) showToast('小游戏时间未同步，请联网后重试', 'error');
      return null;
    } finally {
      if (inFlight.get(user) === task) inFlight.delete(user);
    }
  })();
  if (!gameMutationQueues.get(user)) inFlight.set(user, task);
  return task;
}

function mutateGameState(user, buildNext) {
  const task = (gameMutationQueues.get(user) || Promise.resolve()).catch(() => {}).then(async () => {
    try {
      const remote = DEMO_MODE ? gameStatePayload(user) : await readGameStateFromServer(user);
      const next = buildNext(remote);
      if (!next) return remote;
      if (DEMO_MODE) return applyServerGameState(next, user);
      return await persistGameState(user, { ...next, baseRevision: remote.revision });
    } catch (error) {
      if (error.code === 'GAME_STATE_CONFLICT') {
        await readGameStateFromServer(user).catch(() => {});
        showToast('另一设备已更新小游戏，本次操作未保存，请重试', 'info');
      } else showToast('小游戏保存结果未确认，请联网后刷新余额再重试', 'error');
      return null;
    }
  });
  gameMutationQueues.set(user, task);
  void task.finally(() => { if (gameMutationQueues.get(user) === task) gameMutationQueues.delete(user); });
  return task;
}
function buildQuizDiagnosticsSummary(quizData) {
  const diagnostics = quizData?.diagnostics || null;
  if (!diagnostics) return null;
  return {
    source: quizData.source || '',
    level: formatLearningLevel(diagnostics.level || quizData.level || state.level || ''),
    readyCount: diagnostics.readyCount,
    requiredCount: diagnostics.requiredCount,
    fallbackUsed: Boolean(diagnostics.fallbackUsed),
    cacheReadLatencyMs: diagnostics.cacheReadLatencyMs,
    liveGenerationLatencyMs: diagnostics.liveGenerationLatencyMs,
    testRecordWriteLatencyMs: diagnostics.testRecordWriteLatencyMs,
    cacheUsageWriteLatencyMs: diagnostics.cacheUsageWriteLatencyMs,
  };
}

function renderQuizDiagnosticsPanel() {
  const diagnostics = state.quizDiagnostics;
  if (!diagnostics) return '';
  const sourceLabel = diagnostics.source === 'question_cache' ? '预生成题库' : '实时生成';
  const readyText = diagnostics.readyCount === null || diagnostics.readyCount === undefined
    ? '未读取'
    : `${diagnostics.readyCount}/${diagnostics.requiredCount || 10}`;
  const cacheLatency = diagnostics.cacheReadLatencyMs === null || diagnostics.cacheReadLatencyMs === undefined
    ? '-'
    : `${diagnostics.cacheReadLatencyMs}ms`;
  const liveLatency = diagnostics.liveGenerationLatencyMs === null || diagnostics.liveGenerationLatencyMs === undefined
    ? '-'
    : `${diagnostics.liveGenerationLatencyMs}ms`;
  const testWriteLatency = diagnostics.testRecordWriteLatencyMs === null || diagnostics.testRecordWriteLatencyMs === undefined
    ? '-'
    : `${diagnostics.testRecordWriteLatencyMs}ms`;
  const cacheWriteLatency = diagnostics.cacheUsageWriteLatencyMs === null || diagnostics.cacheUsageWriteLatencyMs === undefined
    ? '-'
    : `${diagnostics.cacheUsageWriteLatencyMs}ms`;
  return `<div class="parent-cache-status quiz-diagnostics-panel">
    <span>本次出题来源</span>
    <strong>${escapeHtml(sourceLabel)}</strong>
    <small>level: ${escapeHtml(diagnostics.level || '-')}；ready: ${escapeHtml(readyText)}；cache: ${escapeHtml(cacheLatency)}；testWrite: ${escapeHtml(testWriteLatency)}；cacheWrite: ${escapeHtml(cacheWriteLatency)}；live: ${escapeHtml(liveLatency)}；fallback: ${diagnostics.fallbackUsed ? 'yes' : 'no'}</small>
  </div>`;
}
function addGameRewardToBank(reward, user = state.user, claimId = '') {
  if (!DEMO_MODE) return getBankedGameMinutes(user);
  if (!reward?.eligible || !reward.minutes || !user) return getBankedGameMinutes(user);
  const normalizedClaimId = String(claimId || '').trim();
  if (normalizedClaimId && getClaimedGameRewardIds(user).has(normalizedClaimId)) {
    return getBankedGameMinutes(user);
  }
  const minutes = setBankedGameMinutes(getBankedGameMinutes(user) + Number(reward.minutes), user);
  markGameRewardClaimed(normalizedClaimId, user);
  return minutes;
}

function animalGardenStateKey(user = state.user) {
  return `${ANIMAL_GARDEN_STATE_KEY_PREFIX}${user}`;
}

function getAnimalGardenState(user = state.user) {
  const fallback = { hearts: 0, feed: 0, outfit: '草帽', visits: 0, lastAction: 'idle', lastGain: {} };
  if (!user) return fallback;
  try {
    return { ...fallback, ...JSON.parse(localStorage.getItem(animalGardenStateKey(user)) || '{}') };
  } catch {
    return fallback;
  }
}

function setAnimalGardenState(nextState, user = state.user) {
  if (!user) return nextState;
  localStorage.setItem(animalGardenStateKey(user), JSON.stringify(nextState));
  return nextState;
}

function normalizeGardenOutfit(outfit) {
  return ({ '红围巾': '莓果领结', '星星背包': '星星挎包' }[outfit] || outfit || '草帽');
}

const REWARD_GAME_FALLBACK_ASSETS = {
  fallback: {
    character: 'assets/reward-game/v1/placeholders/character.svg',
    habitat: 'assets/reward-game/v1/placeholders/habitat.svg',
    equipment: 'assets/reward-game/v1/placeholders/equipment.svg',
    reward: 'assets/reward-game/v1/placeholders/item.svg',
  },
  habitats: { meadowDay: 'assets/reward-game/v1/habitats/meadow-day.svg' },
  characters: {
    wordDragon: {
      stage00: { idle: 'assets/reward-game/v1/characters/word-dragon/stage-00/idle.svg' },
      stage01: {
        idle: 'assets/reward-game/v1/characters/word-dragon/stage-01/idle.svg',
        happy: 'assets/reward-game/v1/characters/word-dragon/stage-01/happy.svg',
        care: 'assets/reward-game/v1/characters/word-dragon/stage-01/care.svg',
        collect: 'assets/reward-game/v1/characters/word-dragon/stage-01/collect.svg',
        equip: 'assets/reward-game/v1/characters/word-dragon/stage-01/equip.svg',
      },
    },
  },
  companions: { pigKnight: { idle: 'assets/reward-game/v1/companions/pig-knight/idle.svg' } },
  equipment: {
    strawHat: 'assets/reward-game/v1/equipment/straw-hat.svg',
    berryBow: 'assets/reward-game/v1/equipment/berry-bow.svg',
    starSatchel: 'assets/reward-game/v1/equipment/star-satchel.svg',
    explorerBell: 'assets/reward-game/v1/equipment/explorer-bell.svg',
  },
  rewards: {
    wordCrystal: 'assets/reward-game/v1/rewards/word-crystal.svg',
    feedCarrot: 'assets/reward-game/v1/rewards/feed-carrot.svg',
    intimacyStar: 'assets/reward-game/v1/rewards/intimacy-star.svg',
  },
};
let rewardGameAssetManifestCache = null;

function getGardenOutfitAssetKey(outfit) {
  return ({
    '草帽': 'strawHat',
    '莓果领结': 'berryBow',
    '星星挎包': 'starSatchel',
    '探险铃': 'explorerBell',
  }[normalizeGardenOutfit(outfit)] || 'strawHat');
}

function getGardenCharacterState(action) {
  return ({ care: 'care', collect: 'collect', outfit: 'equip' }[action] || 'idle');
}

function getGardenDropAssetKey(action) {
  return ({ care: 'intimacyStar', collect: 'feedCarrot', outfit: 'wordCrystal' }[action] || 'wordCrystal');
}

async function loadRewardGameAssetManifest() {
  if (rewardGameAssetManifestCache) return rewardGameAssetManifestCache;
  try {
    const response = await fetch(REWARD_GAME_ASSET_MANIFEST, { cache: 'no-cache' });
    if (!response.ok) throw new Error('manifest load failed');
    rewardGameAssetManifestCache = { ...REWARD_GAME_FALLBACK_ASSETS, ...(await response.json()) };
  } catch {
    rewardGameAssetManifestCache = REWARD_GAME_FALLBACK_ASSETS;
  }
  return rewardGameAssetManifestCache;
}

function getGardenLevel(garden) {
  const score = (garden.hearts || 0) + (garden.feed || 0) + (garden.visits || 0);
  return Math.max(1, Math.min(9, Math.floor(score / 12) + 1));
}

function getGardenMood(garden) {
  if ((garden.hearts || 0) >= 24) return '开心';
  if ((garden.feed || 0) <= 2) return '期待投喂';
  return '安静陪伴';
}

function getGardenProgress(value, step) {
  return Math.min(100, Math.round(((value || 0) % step) / step * 100));
}

function renderGardenMeters(garden) {
  const hearts = garden.hearts || 0;
  const feed = garden.feed || 0;
  const visits = garden.visits || 0;
  const deltas = garden.lastGain || {};
  const rows = [
    { key: 'hearts', label: '亲密', icon: '♥', value: hearts, max: 10, color: '#E85D82' },
    { key: 'feed', label: '饲料', icon: '◆', value: feed, max: 8, color: '#E6A23C' },
    { key: 'visits', label: '来访', icon: '●', value: visits, max: 6, color: '#4C8ED9' },
  ];
  return `
    <div class="garden-meters" aria-label="花园资源">
      ${rows.map(row => `
        <div class="garden-meter-card ${row.key}">
          <div class="garden-meter-head"><span>${row.icon} ${row.label}</span><strong>${escapeHtml(row.value)}</strong>${deltas[row.key] ? `<em>+${escapeHtml(deltas[row.key])}</em>` : ''}</div>
          <div class="garden-meter-track"><span class="garden-meter-fill" style="width:${getGardenProgress(row.value, row.max)}%;background:${row.color};"></span></div>
        </div>
      `).join('')}
    </div>
  `;
}

function renderGardenInventory(garden) {
  const feed = garden.feed || 0;
  const foods = [
    { icon: '🥕', name: '胡萝卜', count: Math.max(1, Math.ceil(feed / 4)) },
    { icon: '🍓', name: '莓果', count: Math.max(0, Math.floor(feed / 5)) },
    { icon: '🌽', name: '玉米', count: Math.max(0, Math.floor(feed / 7)) },
  ];
  return `
    <div class="garden-inventory" aria-label="饲料库存">
      <div class="garden-section-label">饲料库存</div>
      <div class="garden-inventory-row">
        ${foods.map(item => `<span class="garden-inventory-item ${item.count ? '' : 'locked'}" title="${escapeHtml(item.name)}"><b>${item.icon}</b><span>${escapeHtml(item.name)}</span><small>x${escapeHtml(item.count)}</small></span>`).join('')}
      </div>
    </div>
  `;
}

function renderGardenStageStats(garden) {
  const stats = [
    { key: 'hearts', label: '亲密', value: garden.hearts || 0 },
    { key: 'feed', label: '饲料', value: garden.feed || 0 },
    { key: 'visits', label: '来访', value: garden.visits || 0 },
  ];
  return `
    <div class="garden-stage-stat-row" aria-label="花园状态">
      ${stats.map(item => `<span class="garden-stage-stat ${item.key}"><small>${item.label}</small><strong>${escapeHtml(item.value)}</strong></span>`).join('')}
    </div>
  `;
}

function renderGardenWardrobe(garden) {
  const current = normalizeGardenOutfit(garden.outfit);
  const outfits = [
    { name: '草帽', icon: '⌒' },
    { name: '莓果领结', icon: '◆' },
    { name: '星星挎包', icon: '★' },
    { name: '探险铃', icon: '◔' },
  ];
  return `
    <div class="garden-wardrobe" aria-label="动物装备">
      <div class="garden-section-label">装备</div>
      <div class="garden-wardrobe-row">
        ${outfits.map(item => `<span class="garden-wardrobe-item ${item.name === current ? 'active' : ''}"><b>${item.icon}</b>${escapeHtml(item.name)}</span>`).join('')}
      </div>
    </div>
  `;
}

function renderAnimalGardenGame() {
  const minutes = getBankedGameMinutes();
  const garden = getAnimalGardenState();
  const level = getGardenLevel(garden);
  const mood = getGardenMood(garden);
  const outfitName = normalizeGardenOutfit(garden.outfit);
  const actionText = {
    care: '亲密星落进花园，花丛长高了',
    collect: '收到了新的饲料，食盆更满了',
    outfit: `换上了${outfitName}`,
    idle: '完成复习得到的小游戏时间可以慢慢用',
  }[garden.lastAction || 'idle'];
  return `
    <div class="animal-garden-game garden-v3" id="animalGardenGame">
      <div
        class="animal-garden-stage garden-art-stage"
        id="animalGardenArtStage"
        data-action="${escapeHtml(garden.lastAction || 'idle')}"
        data-outfit="${escapeHtml(outfitName)}"
        aria-label="词语花园美术预览"
      >
        <div class="garden-art-fallback">词语花园美术资源加载中...</div>
      </div>
      <div class="garden-stage-overlay" aria-label="花园状态概览">
        <div class="garden-level-badge">Lv.${escapeHtml(level)} · ${escapeHtml(mood)}</div>
        ${renderGardenStageStats(garden)}
        <div class="garden-action-pop ${garden.lastAction || 'idle'}">${escapeHtml(actionText)}</div>
      </div>
      <div class="animal-garden-panel">
        <div class="animal-garden-topline">
          <div><div class="animal-garden-game-title">动物花园</div><small>照顾、收集和换装都会消耗 1 分钟</small></div>
          <div class="animal-garden-game-bank">可玩时间 <strong>${escapeHtml(minutes)}</strong> 分钟</div>
        </div>
        ${renderGardenMeters(garden)}
        ${renderGardenInventory(garden)}
        ${renderGardenWardrobe(garden)}
        <div class="animal-garden-actions">
          <button class="btn btn-primary btn-small" onclick="playAnimalGardenAction('care')">照顾</button>
          <button class="btn btn-secondary btn-small" onclick="playAnimalGardenAction('collect')">收集</button>
          <button class="btn btn-secondary btn-small" onclick="playAnimalGardenAction('outfit')">装备</button>
        </div>
        <button class="btn btn-outline btn-small" onclick="closeAnimalGardenGame()">回到学习总结</button>
      </div>
    </div>
  `;
}

async function mountCurrentRewardGardenArt() {
  const stage = $('animalGardenArtStage');
  if (!stage) return;
  const garden = getAnimalGardenState();
  const outfitName = normalizeGardenOutfit(garden.outfit);
  const action = garden.lastAction || 'idle';
  const manifest = await loadRewardGameAssetManifest();
  const characterState = getGardenCharacterState(action);
  const character = manifest.characters?.wordDragon?.stage01?.[characterState]
    || manifest.characters?.wordDragon?.stage01?.idle
    || manifest.fallback?.character;
  const habitat = manifest.habitats?.meadowDay || manifest.fallback?.habitat;
  const equipment = manifest.equipment?.[getGardenOutfitAssetKey(outfitName)] || manifest.fallback?.equipment;
  const companion = (garden.visits || 0) >= 50 ? manifest.companions?.pigKnight?.idle : '';
  const drop = action === 'idle' ? '' : (manifest.rewards?.[getGardenDropAssetKey(action)] || manifest.fallback?.reward);
  const layers = [
    '<img class="garden-art-habitat" src="' + escapeHtml(habitat) + '" alt="" aria-hidden="true">',
    '<img class="garden-art-character ' + escapeHtml(characterState) + '" src="' + escapeHtml(character) + '" alt="词灵幼龙占位图">',
    '<img class="garden-art-equipment ' + escapeHtml(getGardenOutfitAssetKey(outfitName)) + '" src="' + escapeHtml(equipment) + '" alt="' + escapeHtml(outfitName) + '">',
  ];
  if (companion) layers.push('<img class="garden-art-companion" src="' + escapeHtml(companion) + '" alt="里程碑伙伴占位图">');
  if (drop) layers.push('<img class="garden-art-drop ' + escapeHtml(action) + '" src="' + escapeHtml(drop) + '" alt="奖励掉落占位图">');
  stage.innerHTML = layers.join('');
}

async function playAnimalGardenAction(action) {
  const user = state.user;
  if (!user || !['care', 'collect', 'outfit'].includes(action)) return;
  const saved = await mutateGameState(user, remote => {
    const minutes = Number(remote.minutes) || 0;
    if (minutes <= 0) {
      showToast('小游戏时间已经用完，下次学习再来玩', 'info');
      return;
    }
    const garden = remote.garden || {};
    const outfits = ['草帽', '莓果领结', '星星挎包', '探险铃'];
    const gain = {
      hearts: action === 'care' ? 2 : 1,
      feed: action === 'collect' ? 2 : 1,
      visits: action === 'outfit' ? 2 : 1,
    };
    const currentOutfit = normalizeGardenOutfit(garden.outfit);
    const nextOutfitIndex = (outfits.indexOf(currentOutfit) + 1 + outfits.length) % outfits.length;
    const next = {
      ...garden,
      visits: (garden.visits || 0) + gain.visits,
      hearts: (garden.hearts || 0) + gain.hearts,
      feed: (garden.feed || 0) + gain.feed,
      outfit: action === 'outfit' ? outfits[nextOutfitIndex] : currentOutfit,
      lastAction: action,
      lastGain: gain,
      lastActionAt: Date.now(),
    };
    return { ...remote, garden: next, minutes: minutes - 1 };
  });
  if (!saved || state.user !== user) return;
  const host = $('animalGardenMount');
  if (host) {
    host.innerHTML = renderAnimalGardenGame();
    mountCurrentRewardGardenArt();
  }
}

function closeAnimalGardenGame() {
  const host = $('animalGardenMount');
  if (host) host.innerHTML = '';
}

function startGamePreview() {
  if (!state.user) {
    showToast('请先登录再体验小游戏', 'info');
    return;
  }
  if (DEMO_MODE && getBankedGameMinutes() <= 0) setBankedGameMinutes(12);
  const mount = $('animalGardenMount') || document.createElement('div');
  mount.id = 'animalGardenMount';
  if (!mount.parentNode) $('pageHome').appendChild(mount);
  mount.innerHTML = renderAnimalGardenGame();
  mountCurrentRewardGardenArt();
}

function renderGameTimePrompt() {
  if (!(state.session.reviewRounds.length > 0)) return '';
  const minutes = getBankedGameMinutes();
  if (minutes <= 0) return '';
  return `
    <div class="game-time-prompt">
      <div class="game-time-window">
        <div class="game-time-title">小游戏时间</div>
        <div class="game-time-bank">存留时间 <strong>${escapeHtml(minutes)}</strong> 分钟</div>
        <div class="game-time-copy">复习已经完成至少一轮，可以现在玩，也可以把时间存到下次一起玩。</div>
        <div class="game-time-actions">
          <button class="btn btn-primary btn-small" onclick="startBankedGameNow()">现在玩</button>
          <button class="btn btn-secondary btn-small" onclick="keepBankedGameForLater()">下次玩</button>
        </div>
      </div>
    </div>
  `;
}

function startBankedGameNow() {
  if (getBankedGameMinutes() <= 0) {
    showToast('暂无可用小游戏时间', 'info');
    return;
  }
  const host = $('animalGardenMount') || document.createElement('div');
  host.id = 'animalGardenMount';
  if (!host.parentNode) $('pageHome')?.appendChild(host);
  host.innerHTML = renderAnimalGardenGame();
  mountCurrentRewardGardenArt();
}

function keepBankedGameForLater() {
  showToast('小游戏时间已存留：' + getBankedGameMinutes() + ' 分钟', 'success');
}
function updateAuthMode(mode) {
  state.authMode = mode;
  const isRegister = mode === 'register';
  if ($('authLoginForm')) $('authLoginForm').style.display = 'flex';
  if ($('authPasswordRecoveryForm')) $('authPasswordRecoveryForm').style.display = 'none';
  if ($('authRecoveryEntry')) $('authRecoveryEntry').style.display = '';

  $('loginTab')?.classList.toggle('active', !isRegister);
  $('registerTab')?.classList.toggle('active', isRegister);
  $('authUsernameWrap').style.display = 'flex';
  $('authPasswordWrap').style.display = 'flex';
  $('authConfirmWrap').style.display = isRegister ? 'flex' : 'none';
  $('authIdentifierLabel').textContent = '用户名';
  authSubmitBtn.textContent = isRegister ? '注册并登录' : '登录';
  authHint.textContent = isRegister
    ? '注册后可在任意浏览器用用户名和密码登录。'
    : '请输入用户名和密码登录。';
}

function setAuthMode(mode) {
  updateAuthMode(mode);
}

function activatePage(page) {
  const target = $('page' + page.charAt(0).toUpperCase() + page.slice(1));
  if (!target) return false;
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  target.classList.add('active');
  state.currentPage = page;
  return true;
}

function updateAppHistory(page, { replace = false } = {}) {
  if (!window.history) return;
  const entry = { wordbotPage: page };
  if (replace || !state.historyInitialized) {
    history.replaceState(entry, '', window.location.href);
  } else {
    history.pushState(entry, '', window.location.href);
  }
  state.historyInitialized = true;
}

function showLoginPage(options = {}) {
  if (activatePage('login')) updateAppHistory('login', { replace: options.replace !== false });
}

function showAppPage(options = {}) {
  if (activatePage('home')) updateAppHistory('home', { replace: options.replace !== false });
}

function applyEnvironmentControls() {
  const modeWrap = $('modeSelectorWrap');
  const historyWrap = $('historyModeSelectorWrap');
  const gamePreviewBtn = $('gamePreviewBtn');
  if (modeWrap) modeWrap.style.display = URL_PARAMS.get('dev') === '1' ? 'block' : 'none';
  if (historyWrap) historyWrap.style.display = 'flex';
  if (gamePreviewBtn) gamePreviewBtn.style.display = 'none';
  if (!DEV_MODE && state.mode === 'test') state.mode = 'real';
  if (!DEV_MODE && state.historyMode === 'test') state.historyMode = 'real';
  const realModeBtn = document.querySelector('.mode-btn[data-mode="real"]');
  if (realModeBtn && !state.user) {
    realModeBtn.classList.add('level-active');
  }
  document.querySelectorAll('.mode-btn, .history-mode-btn').forEach(button => {
    if (button.dataset.mode === 'test' && !DEV_MODE) {
      button.style.display = 'none';
    } else {
      button.style.display = '';
    }
  });
}

function formatDate(ts) {
  if (!ts) return '暂无';
  const d = new Date(Number(ts));
  const pad = n => n.toString().padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function handleUnauthorizedSession(response, data) {
  if (response?.status !== 401 && data?.code !== 'UNAUTHORIZED') return false;
  clearSessionUser();
  state.user = null;
  state.users = [];
  state.quiz = null;
  state.answers = [];
  state.parentAccess = false;
  state.parentAuth = null;
  showLoginPage({ replace: true });
  return true;
}

async function api(path, opts = {}) {
  const timeoutMs = opts.timeoutMs || 45000;
  const { timeoutMs: _timeoutMs, signal, resetOnUnauthorized = true, ...fetchOptions } = opts;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(API_BASE + path, {
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include', // 包含 session cookie
      ...fetchOptions,
      signal: signal || controller.signal
    });
    let data = {};
    try {
      data = await response.json();
    } catch {
      if (response.ok) {
        const error = new Error('服务器响应未能读取，请重试确认结果。');
        error.code = 'RESPONSE_UNREADABLE';
        throw error;
      }
      data = {};
    }
    if (!response.ok) {
      if (resetOnUnauthorized) handleUnauthorizedSession(response, data);
      const error = new Error(data.error || ('请求失败（HTTP ' + response.status + '）'));
      error.status = response.status;
      error.code = data.code || 'HTTP_ERROR';
      error.source = data.source;
      error.diagnostics = data.diagnostics;
      error.payload = data;
      error.duplicateWords = data.duplicateWords;
      error.missingWords = data.missingWords;
      throw error;
    }
    return normalizeApiPayload(data);
  } catch (error) {
    if (controller.signal.aborted && !signal?.aborted) {
      const timeoutError = new Error('REQUEST_TIMEOUT');
      timeoutError.name = 'AbortError';
      timeoutError.code = 'REQUEST_TIMEOUT';
      timeoutError.timeoutMs = timeoutMs;
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeApiError(error) {
  if (error?.code === 'PARENT_SESSION_REQUIRED' || /Parent session required/i.test(error?.message || '')) {
    return Object.assign(new Error('请进入家长设置重新登录后再试；当前输入仍保留在页面中。'), { code: 'PARENT_SESSION_REQUIRED' });
  }
  if (error?.name === 'AbortError' || error?.code === 'REQUEST_TIMEOUT') {
    return new Error('请求超时，可能是当前网络波动或服务繁忙，请稍后重试。');
  }
  return error;
}
function formatParentLoginError(error) {
  const message = normalizeApiError(error).message || '';
  if (/parent username\/password error/i.test(message)) {
    return `当前孩子 ${state.user || ''} 绑定的家长用户名或密码不对，请确认用的是这个孩子账号下设置的家长密码。`;
  }
  return message;
}

function navigateTo(page, options = {}) {
  if (state.currentPage === 'parent' && page !== 'parent') return exitParentMode(page, options);
  return performPageNavigation(page, options);
}

function performPageNavigation(page, options = {}) {
  if (typeof closeLevelChangeConfirmDialog === 'function') closeLevelChangeConfirmDialog();
  if (page !== 'challenge' && typeof cancelChallengePreparation === 'function') cancelChallengePreparation();
  if (page !== 'home') {
    if (typeof cancelQuizReadinessQuery === 'function') cancelQuizReadinessQuery();
    if (typeof cancelHomeChallengeAvailability === 'function') cancelHomeChallengeAvailability();
  }
  if (!state.user && page !== 'login') {
    showLoginPage({ replace: true });
    return;
  }
  if (!activatePage(page)) return;
  if (!options.skipHistory) updateAppHistory(page, { replace: Boolean(options.replace) });
  if (page === 'home') loadHome();
  if (page === 'history') loadHistory();
}
function hasInProgressSession() {
  return state.currentPage === 'quiz' && Boolean(state.quiz?.questions?.length && !state.quiz.result);
}

function handleInAppBack() {
  if (hasInProgressSession()) {
    saveCurrentSessionProgress();
    navigateTo('home', { replace: true });
    showToast('\u5df2\u4fdd\u5b58\u8fdb\u5ea6\uff0c\u53ef\u4ece\u9996\u9875\u7ee7\u7eed', 'info');
    return true;
  }
  if (['parent', 'history', 'results', 'challenge'].includes(state.currentPage)) {
    navigateTo('home', { replace: true });
    return true;
  }
  return false;
}

function handleBrowserBack() {
  const handled = handleInAppBack();
  if (!handled && state.currentPage === 'home') {
    updateAppHistory('home', { replace: true });
  }
}

function isEditableTarget(target) {
  if (!target) return false;
  const tag = target.tagName?.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}

function handleQuizEnterKeydown(event) {
  if (event.key !== 'Enter') return false;
  if (event.repeat || event.isComposing || event.keyCode === 229) return false;
  if (event.ctrlKey || event.altKey || event.metaKey) return false;
  if (state.currentPage !== 'quiz') return false;
  const questions = state.quiz?.questions;
  if (!Array.isArray(questions) || questions.length === 0 || state.quiz?.result) return false;
  if (state.submitting || state.quiz?.submissionUnknown) return false;
  if ($('questionPoolExhaustedDialog') || $('levelChangeConfirmDialog')) return false;
  if ($('loadingOverlay')?.classList?.contains('active')) return false;
  const hdSheet = $('hdSheet');
  if (hdSheet && !hdSheet.inert) return false;

  const target = event.target;
  if (target?.id === 'meaningAnswerInput') {
    if (event.shiftKey) return false;
  } else if (event.shiftKey || isEditableTarget(target)) {
    return false;
  } else {
    const interactive = typeof target?.closest === 'function'
      ? target.closest('button, a, [role="button"]')
      : (target?.tagName?.toLowerCase() === 'button' ? target : null);
    if (interactive) {
      const isNavForwardBtn = interactive.id === 'nextBtn' || interactive.id === 'submitBtn';
      const isOptionBtn = Boolean(interactive.classList?.contains('option-btn'));
      if (isOptionBtn) {
        const optIdx = Number(interactive.dataset?.optionIndex);
        const currentAns = state.answers?.[state.currentQuestion];
        if (!Number.isInteger(optIdx) || currentAns !== optIdx) return false;
      } else if (!isNavForwardBtn) {
        return false;
      }
    }
  }

  event.preventDefault();
  if (state.currentQuestion < questions.length - 1) {
    nextQuestion();
  } else {
    submitQuiz();
  }
  return true;
}

function handleGlobalKeydown(event) {
  if (event.key === 'Escape') {
    closeVocabularyProgressDefinitions();
  }
  if (event.key === 'Enter' && typeof handleQuizEnterKeydown === 'function') {
    handleQuizEnterKeydown(event);
    return;
  }
  if (event.key === 'Backspace' && !isEditableTarget(event.target)) {
    event.preventDefault();
    handleInAppBack();
  }
}

let deviceRefreshPromise = null;

function preserveUnsyncedQuiz(user, quiz) {
  if (!(quiz?.syncFailed || quiz?.submissionUnknown) || state.quiz !== quiz || state.user !== user) return;
  const answers = quiz.submissionUnknown ? quiz.submissionAnswers || state.answers : state.answers;
  localStorage.setItem('wordbot_unsynced_quiz_' + user + '_' + quiz.testId, JSON.stringify({ quiz, answers, currentQuestion: state.currentQuestion, savedAt: Date.now() }));
}

async function refreshDeviceState() {
  if (DEMO_MODE || !state.user || state.submitting || document.visibilityState === 'hidden') return;
  if (deviceRefreshPromise) return deviceRefreshPromise;
  const user = state.user;
  const task = (async () => {
    await Promise.all([syncLearningSettingsFromServer(user, { silent: false }), syncGameStateFromServer(user)]);
    if (state.user !== user) return;
    if (state.currentPage === 'home') await loadQuizCacheReadiness(user);
    if (state.user !== user) return;
    const host = $('animalGardenMount');
    if (host?.innerHTML) { host.innerHTML = renderAnimalGardenGame(); void mountCurrentRewardGardenArt(); }
    const quiz = state.session.kind === 'quiz' && !state.quiz?.result ? state.quiz : null;
    await quizProgressSavePromise;
    const localSnapshot = JSON.stringify([state.currentQuestion, state.answers]);
    const remote = await loadRemoteQuizSession(user);
    if (state.submitting || quiz?.result || state.user !== user || state.quiz !== quiz || !quiz?.testId || state.currentPage !== 'quiz') return;
    // Do not replace answers entered while the cloud read was in flight.
    if (localSnapshot !== JSON.stringify([state.currentQuestion, state.answers])) return;
    if (quiz.submissionUnknown) {
      preserveUnsyncedQuiz(user, quiz);
      showToast('提交结果尚未确认；原答卷已保留在首页的本机备份中，可查看考核历史核对。', 'info');
      if (remote?.testId === quiz.testId) return;
    }
    if (remote?.testId === quiz.testId) {
      if ((remote.progress?.revision || 0) === (quiz.progressRevision || 0)) {
        if (quiz.syncFailed) {
          quiz.syncFailed = false;
          await saveQuizProgressToServer();
        }
      } else {
        preserveUnsyncedQuiz(user, quiz);
        await restoreRemoteQuizSession();
        showToast('已更新为另一设备保存的答题进度', 'info');
      }
    } else {
      preserveUnsyncedQuiz(user, quiz);
      if (remote?.questions?.length && await restoreRemoteQuizSession()) return;
      clearQuizDraft(state.mode);
      state.quiz = null;
      state.session.kind = null;
      if (state.currentPage === 'quiz') navigateTo('home');
      if (!quiz.submissionUnknown) showToast('本次考核已在另一设备结束，请从首页继续', 'info');
    }
  })().catch(() => { if (state.user === user) showToast('跨设备同步失败，请联网后重新进入页面', 'error'); });
  deviceRefreshPromise = task;
  try { await task; } finally { if (deviceRefreshPromise === task) deviceRefreshPromise = null; }
}

function initializeAppHistory() {
  if (state.historyInitialized) return;
  history.replaceState({ wordbotPage: state.currentPage }, '', window.location.href);
  state.historyInitialized = true;
  window.addEventListener('popstate', handleBrowserBack);
  window.addEventListener('keydown', handleGlobalKeydown);
  window.addEventListener('focus', refreshDeviceState);
  window.addEventListener('online', refreshDeviceState);
  document.addEventListener('visibilitychange', refreshDeviceState);
  document.addEventListener('click', handleVocabularyProgressOutsideClick);
}

function setVocabularyProgressDefinitions(open) {
  const button = document.querySelector('[data-vocabulary-progress-info]');
  const popover = document.getElementById('homeVocabProgressDefinitions');
  if (!button || !popover) return;
  button.setAttribute('aria-expanded', String(Boolean(open)));
  popover.hidden = !open;
}

function handleVocabularyProgressInfoFocus(event) {
  if (event.currentTarget.matches(':focus-visible')) {
    setVocabularyProgressDefinitions(true);
  }
}

function closeVocabularyProgressDefinitions() {
  setVocabularyProgressDefinitions(false);
}

function handleVocabularyProgressOutsideClick(event) {
  if (!event.target.closest?.('[data-vocabulary-progress-info-wrap]')) {
    closeVocabularyProgressDefinitions();
  }
}

// ========== Auth ==========
function normalizeUsername(value) {
  return String(value || '').trim().replace(/\s+/g, '');
}

function handleUnregisteredPasswordLogin(error) {
  const message = normalizeApiError(error).message;
  const isUnregisteredPassword = message.includes('尚未注册密码') || message.includes('user has no password yet');
  if (state.authMode !== 'login' || !isUnregisteredPassword) return false;
  updateAuthMode('register');
  authPasswordConfirm.value = authPassword.value;
  authHint.textContent = '这个账号还没有绑定服务端密码。首次使用请再点一次注册并登录，之后任何浏览器都可以直接登录。';
  showToast('首次使用请再点一次注册并登录，完成密码绑定', 'info');
  return true;
}

function openPasswordRecovery() {
  updateAuthMode('login');
  $('authLoginForm').style.display = 'none';
  $('authPasswordRecoveryForm').style.display = 'flex';
  $('authRecoveryEntry').style.display = 'none';
  if (!$('recoveryChildUsername').value) $('recoveryChildUsername').value = normalizeUsername(authUsername.value);
}

function closePasswordRecovery() {
  $('authLoginForm').style.display = 'flex';
  $('authPasswordRecoveryForm').style.display = 'none';
  $('authRecoveryEntry').style.display = '';
  for (const id of ['recoveryParentPassword', 'recoveryNewPassword', 'recoveryNewPasswordConfirm']) $(id).value = '';
  updateAuthMode('login');
}

async function submitPasswordRecovery() {
  const user = normalizeUsername($('recoveryChildUsername').value);
  const parentUsername = normalizeUsername($('recoveryParentUsername').value);
  const parentPassword = $('recoveryParentPassword').value;
  const newPassword = $('recoveryNewPassword').value;
  if (!user || !parentUsername || !parentPassword) {
    showToast('请输入孩子用户名、家长用户名和家长密码', 'error');
    return;
  }
  if (newPassword.length < 4) { showToast('新密码至少需要 4 位', 'error'); return; }
  if (newPassword !== $('recoveryNewPasswordConfirm').value) { showToast('两次输入的新密码不一致', 'error'); return; }
  if (state.passwordRecoverySubmitting) return;
  state.passwordRecoverySubmitting = true;
  showLoading('正在验证家长并重置密码...');
  try {
    const result = await api('/api/auth/parent/reset-child-password', {
      method: 'POST', body: JSON.stringify({ user, parentUsername, parentPassword, newPassword }),
    });
    if (!result.ok || normalizeUsername(result.user).toLowerCase() !== user.toLowerCase()) throw new Error('重置结果未确认');
    authUsername.value = result.user;
    authPassword.value = '';
    authPasswordConfirm.value = '';
    closePasswordRecovery();
    showLoginPage();
    showToast('孩子密码已重置，请用新密码登录', 'success');
  } catch (error) {
    const message = /parent username\/password error/i.test(error.message || '') ? '家长用户名或密码不正确，请确认使用该孩子绑定的家长账号。' : normalizeApiError(error).message;
    showToast('重置失败: ' + message, 'error');
  } finally {
    state.passwordRecoverySubmitting = false;
    hideLoading();
  }
}

async function submitAuth() {
  const username = normalizeUsername(authUsername.value);
  const password = authPassword.value;
  const confirm = authPasswordConfirm.value;

  if (state.authMode === 'register') {
    if (!username) { showToast('请输入用户名', 'error'); return; }
    if (/^\d{11}$/.test(username)) { showToast('用户名不能是手机号', 'error'); return; }
    if (!password || password.length < 4) { showToast('密码至少需要 4 位', 'error'); return; }
    if (password !== confirm) { showToast('两次输入的密码不一致', 'error'); return; }
  } else {
    if (!username) { showToast('请输入用户名', 'error'); return; }
    if (!password || password.length < 4) { showToast('密码至少需要 4 位', 'error'); return; }
  }

  const isRegister = state.authMode === 'register';
  const endpoint = isRegister ? '/api/auth/register' : '/api/auth/login';
  const body = isRegister
    ? { username, password }
    : { identifier: username, password };

  showLoading(isRegister ? '正在注册...' : '正在登录...');
  try {
    const data = await api(endpoint, {
      method: 'POST',
      body: JSON.stringify(body)
    });
    loginAs(data.user || username);
    showToast(isRegister ? '注册成功，已登录' : '登录成功', 'success');
  } catch (error) {
    if (!handleUnregisteredPasswordLogin(error)) {
      const message = normalizeApiError(error).message;
      showToast((isRegister ? '注册失败: ' : '登录失败: ') + message, 'error');
    }
  } finally {
    hideLoading();
  }
}

function loginAs(user) {
  state.user = user;
  state.users = [user];
  state.level = loadUserDifficulty(user);
  state.learningSettings = null;
  state.parentAccess = false;
  state.parentAuth = null;
  state.mode = 'real';
  state.historyMode = 'real';
  setSessionUser(user);
  showAppPage();
  applyEnvironmentControls();
  renderUsers(state.users);
  updateLevelButtons();
  Promise.all([
    syncLearningSettingsFromServer(user),
    syncGameStateFromServer(user),
    loadHome(),
  ]).then(() => renderStudentTools());
}

async function logout() {
  try { await api('/api/auth/logout', { method: 'POST' }); }
  catch (_) { showToast('退出未完成，请联网后重试', 'error'); return; }
  clearAllQuizDrafts();
  clearSessionUser();
  state.user = null;
  state.quiz = null;
  state.answers = [];
  state.parentAccess = false;
  state.parentAuth = null;
  resetParentConsole();
  showLoginPage();
  showToast('已退出登录', 'info');
}

// ========== User ==========
function renderUsers(users) {
  const el = $('userList');
  el.replaceChildren();
  const currentUser = state.user || users[0];
  if (!currentUser) {
    const empty = document.createElement('div');
    empty.className = 'current-user-empty';
    empty.textContent = '尚未登录';
    el.appendChild(empty);
    return;
  }
  const card = document.createElement('div');
  card.className = 'current-user-card';
  const avatar = document.createElement('span');
  avatar.className = 'avatar';
  avatar.textContent = currentUser.charAt(0).toUpperCase();
  const text = document.createElement('div');
  text.className = 'current-user-text';
  const label = document.createElement('span');
  label.className = 'current-user-label';
  label.textContent = '当前用户：';
  const name = document.createElement('strong');
  name.textContent = currentUser;
  const mode = document.createElement('small');
  mode.textContent = URL_PARAMS.get('dev') === '1' ? '开发预览模式' : '正式学习模式';
  const title = document.createElement('div');
  title.className = 'current-user-title';
  title.append(label, name);
  text.append(title, mode);
  card.append(avatar, text);
  el.appendChild(card);
}

function selectUser(user) {
  if (!state.user) {
    loginAs(user);
    return;
  }
  state.user = user;
  state.level = loadUserDifficulty(user);
  state.learningSettings = null;
  state.parentAccess = false;
  state.parentAuth = null;
  resetParentConsole();
  updateLevelButtons();
  renderUsers(state.users);
  renderStudentTools();
  Promise.all([
    syncLearningSettingsFromServer(user),
    syncGameStateFromServer(user),
    loadStats(user),
  ]).then(async () => {
    await loadRemoteQuizSession(user);
    await loadQuizCacheReadiness(user);
    renderStudentTools();
  });
  restoreActiveReview(user);
}

function difficultyPreferenceKey(user) {
  return `wordbot:difficulty:${user}`;
}

function loadUserDifficulty(user) {
  return localStorage.getItem(difficultyPreferenceKey(user)) || DEFAULT_LEVEL;
}

function saveUserDifficulty(user, level) {
  if (user && level) localStorage.setItem(difficultyPreferenceKey(user), level);
}

async function syncLearningSettingsFromServer(user, { silent = true } = {}) {
  if (!user || DEMO_MODE) return state.learningSettings;
  const inFlight = syncLearningSettingsFromServer._inFlight || (syncLearningSettingsFromServer._inFlight = new Map());
  if (inFlight.has(user)) {
    return inFlight.get(user);
  }
  const task = (async () => {
    try {
      const data = await api(`/api/admin/userSettings?userId=${encodeURIComponent(user)}`);
      const settings = data.settings || null;
      if (state.user !== user) return null;
      if (settings?.learningLevel) {
        state.learningSettings = settings;
        state.level = settings.learningLevel;
        saveUserDifficulty(user, settings.learningLevel);
        updateLevelButtons();
        if (state.questionCacheStatus) {
          renderQuizCacheReadiness(state.questionCacheStatus, state.level);
        }
      }
      return settings;
    } catch (error) {
      if (!silent) showToast('学习设置同步失败: ' + normalizeApiError(error).message, 'error');
      return state.learningSettings;
    } finally {
      if (inFlight.get(user) === task) inFlight.delete(user);
    }
  })();
  inFlight.set(user, task);
  return task;
}

function getLevelCacheStatus(status, level = state.level) {
  return status?.byLevel?.[level] || {};
}

function getLevelCacheReadyCount(status, level = state.level) {
  const countsByLevel = status?.eligibleReadyMeaningsByLevel;
  const hasLevelCounts = countsByLevel && typeof countsByLevel === 'object';
  const backendReadyCount = hasLevelCounts
    ? (countsByLevel[level] ?? 0)
    : (status?.eligibleReadyMeanings ?? 0);
  const readyCount = Number(backendReadyCount);
  return Number.isFinite(readyCount) ? Math.max(0, Math.floor(readyCount)) : 0;
}

function hasLevelCacheReadyCount(status, level = state.level) {
  const byLevel = status?.eligibleReadyMeaningsByLevel;
  return Boolean((byLevel && Object.prototype.hasOwnProperty.call(byLevel, level))
    || status?.eligibleReadyMeanings !== undefined
    || status?.readyCount !== undefined
    || getLevelCacheStatus(status, level)?.eligibleReadyMeanings !== undefined);
}

function isLevelCacheReady(status, level = state.level, requiredCount = 10) {
  return getLevelCacheReadyCount(status, level) >= requiredCount;
}

function getQuizCacheReadiness(status, level = state.level, requiredCount = 10) {
  if (status?.operation === 'querying') {
    return {
      readyCount: null,
      disabled: true,
      buttonLabel: '正在检查题库',
      detail: '正在读取题库状态，请稍候',
      state: 'querying',
      action: null,
      canRetry: false,
    };
  }
  const learning = status?.learning || {};
  const hasTotalMeanings = learning.totalMeanings !== undefined && Number.isFinite(Number(learning.totalMeanings));
  const totalMeanings = hasTotalMeanings ? Math.max(0, Number(learning.totalMeanings)) : null;
  const readyCountKnown = hasLevelCacheReadyCount(status, level);
  const readyCount = readyCountKnown ? getLevelCacheReadyCount(status, level) : null;
  const remainingQuestionCount = readyCountKnown ? Math.max(0, requiredCount - readyCount) : requiredCount;
  if (status?.queryError && !readyCountKnown) {
    return {
      readyCount: null,
      disabled: true,
      buttonLabel: '题库数量暂不可用',
      detail: `题库数量暂不可用 · 状态查询失败：${status.queryError}`,
      state: 'query-error',
      action: 'query',
      canRetry: true,
    };
  }
  if (status?.queryError && readyCountKnown) {
    const lastSuccess = status.lastSuccessAt
      ? ` · 上次成功查询：${new Date(status.lastSuccessAt).toLocaleString()}`
      : '';
    return {
      readyCount,
      disabled: true,
      buttonLabel: '题库状态暂不可用',
      detail: `显示上次成功的题库数量：${readyCount} 题 · 还需准备 ${remainingQuestionCount} 题 · 状态查询失败：${status.queryError}${lastSuccess}`,
      state: 'query-error',
      action: 'query',
      canRetry: true,
    };
  }
  const blockedCounts = status?.generation?.counts || {};
  const blockedInvalidWord = Math.max(0, Number(blockedCounts.blockedInvalidWord ?? status?.readiness?.queue?.blockedInvalidWordCount) || 0);
  if (blockedInvalidWord > 0 && readyCountKnown) {
    const canStart = readyCount >= requiredCount || (state.mode === 'test' && readyCount > 0);
    const progressText = Number(blockedCounts.retrying) > 0 ? '正在重试' : (Number(blockedCounts.pending) > 0 ? '正在生成' : '');
    return {
      readyCount,
      disabled: !canStart,
      buttonLabel: canStart ? '开始测试' : '有词义需要修正',
      detail: [`当前可测试 ${readyCount} 题`, '有词义格式需修正，请家长在词库中检查', progressText].filter(Boolean).join(' · '),
      state: canStart ? 'ready' : 'needs-attention',
      action: canStart ? null : 'query',
      canRetry: !canStart,
      notice: true,
    };
  }
  if (hasTotalMeanings && totalMeanings === 0 && !(readyCountKnown && readyCount >= requiredCount)) {
    return {
      readyCount: readyCountKnown ? readyCount : null,
      disabled: true,
      buttonLabel: '添加单词后开始',
      detail: '还没有添加学习单词，先录入一个单词开始学习吧。',
      state: 'empty',
      action: 'add-word',
      canRetry: false,
    };
  }
  if (hasTotalMeanings && totalMeanings > 0
    && Number(learning.masteredMeanings) >= totalMeanings
    && !(readyCountKnown && readyCount >= requiredCount)) {
    return {
      readyCount: readyCountKnown ? readyCount : null,
      disabled: true,
      buttonLabel: '继续添加单词',
      detail: `太棒了，${totalMeanings} 个义项都已掌握！可以继续添加新单词。`,
      state: 'all-mastered',
      action: 'add-word',
      canRetry: false,
    };
  }
  if (Number(learning.coolingMeanings) > 0 && learning.nextCooldownEndsAt
    && Number(learning.availableMeanings) === 0) {
    const nextCooldownText = new Date(learning.nextCooldownEndsAt).toLocaleString();
    const coolingDetail = `${learning.coolingMeanings} 个义项正在冷却，最早于 ${nextCooldownText} 后可继续练习；这不代表题库届时一定已就绪。`;
    if (readyCountKnown && readyCount >= requiredCount) {
      return {
        readyCount,
        disabled: false,
        buttonLabel: '开始单词挑战吧！',
        detail: `${coolingDetail} 当前已有足够题目，可以开始挑战。`,
        state: 'ready',
        action: null,
        canRetry: false,
      };
    }
    return {
      readyCount: readyCountKnown ? readyCount : null,
      disabled: true,
      buttonLabel: '等待复习时间',
      detail: coolingDetail,
      state: 'cooling',
      action: null,
      canRetry: false,
    };
  }
  if (!readyCountKnown) {
    return {
      readyCount: null,
      disabled: true,
      buttonLabel: '题库数量暂不可用',
      detail: '题库可用题量未知，请重新查询状态。',
      state: 'unknown',
      action: 'query',
      canRetry: true,
    };
  }
  const generation = status?.generation || {};
  const counts = generation.counts || {};
  const failures = Array.isArray(generation.failures) ? generation.failures : [];
  const rawStatus = String(getLevelCacheStatus(status, level).status || status?.status || '').toLowerCase();
  const needsManualReview = Boolean(generation.needsManualReview)
    || Math.max(0, Number(counts.manualReview) || 0) > 0
    || failures.length > 0;
  const retrying = Boolean(generation.retrying) || Math.max(0, Number(counts.retrying) || 0) > 0;
  const pending = Boolean(generation.pending)
    || Math.max(0, Number(counts.pending) || 0) > 0
    || ['building', 'pending'].includes(rawStatus);
  const countText = `当前可测试 ${readyCount} 题（每个义项计1题；已掌握、冷却中和题目未就绪的义项不计入）`;

  const canStartTestQuiz = state.mode === 'test' && readyCount > 0;

  if (!canStartTestQuiz && status?.operation === 'rebuilding' && readyCount < requiredCount) {
    return {
      readyCount,
      disabled: true,
      buttonLabel: '\u9898\u5e93\u6062\u590d\u4e2d',
      detail: `${countText} \u00b7 \u8fd8\u9700\u51c6\u5907 ${remainingQuestionCount} \u9898 \u00b7 \u6b63\u5728\u91cd\u5efa\u9898\u5e93`,
      state: 'rebuilding',
      action: null,
      canRetry: false,
    };
  }

  if (!canStartTestQuiz && status?.queryError) {
    return {
      readyCount,
      disabled: true,
      buttonLabel: '\u91cd\u65b0\u67e5\u8be2\u9898\u5e93',
      detail: `${countText} \u00b7 \u8fd8\u9700\u51c6\u5907 ${remainingQuestionCount} \u9898 \u00b7 \u9898\u5e93\u72b6\u6001\u67e5\u8be2\u5931\u8d25\uff1a${status.queryError}`,
      state: 'query-error',
      action: 'query',
      canRetry: true,
    };
  }

  if (canStartTestQuiz || readyCount >= requiredCount) {
    const progressText = retrying ? '\u6b63\u5728\u91cd\u8bd5' : (pending ? '\u6b63\u5728\u751f\u6210' : '');
    return {
      readyCount,
      disabled: false,
      buttonLabel: '\u5f00\u59cb\u6d4b\u8bd5',
      detail: progressText ? `${countText} \u00b7 ${progressText}` : countText,
      state: 'ready',
      action: null,
      canRetry: false,
    };
  }

  if (needsManualReview || failures.length > 0 || ['failed', 'error'].includes(rawStatus)) {
    const detailParts = [
      countText,
      `\u8fd8\u9700\u51c6\u5907 ${remainingQuestionCount} \u9898`,
      needsManualReview ? '\u9700\u8981\u4eba\u5de5\u68c0\u67e5' : '\u751f\u6210\u5931\u8d25',
    ];
    return {
      readyCount,
      disabled: true,
      buttonLabel: '\u9898\u5e93\u51c6\u5907\u5931\u8d25',
      detail: detailParts.join(' \u00b7 '),
      state: 'manual-review',
      action: 'rebuild',
      canRetry: true,
    };
  }

  const progressText = retrying ? '\u6b63\u5728\u91cd\u8bd5' : (pending ? '\u6b63\u5728\u751f\u6210' : '');
  const generationText = [`\u8fd8\u9700\u51c6\u5907 ${remainingQuestionCount} \u9898`, progressText]
    .filter(Boolean).join(' \u00b7 ');
  return {
    readyCount,
    disabled: true,
    buttonLabel: '\u9898\u5e93\u51c6\u5907\u4e2d',
    detail: `${countText} \u00b7 ${generationText}`,
    state: retrying ? 'retrying' : (readyCount > 0 ? 'partial' : 'building'),
    action: null,
    canRetry: false,
  };
}

function renderQuizCacheReadiness(status, level = state.level) {
  const button = document.querySelector('#pageHome .home-primary-cta');
  if (!button) return null;
  if (button.dataset?.challengeMode === 'random') {
    if (typeof renderHomeChallengeAvailability === 'function') void renderHomeChallengeAvailability(status, level);
    return getQuizCacheReadiness(status, level);
  }
  let label = button.querySelector('.home-primary-cta-label');
  if (!label) {
    Array.from(button.childNodes).forEach(node => {
      if (node.nodeType === 3) node.remove();
    });
    label = document.createElement('span');
    label.className = 'home-primary-cta-label';
    button.appendChild(label);
  }
  let inlineStatus = document.querySelector('#quizReadinessInline');
  if (!inlineStatus) {
    inlineStatus = document.createElement('div');
    inlineStatus.id = 'quizReadinessInline';
    inlineStatus.className = 'quiz-readiness-inline';
    inlineStatus.setAttribute('role', 'status');
    inlineStatus.setAttribute('aria-live', 'polite');
    button.insertAdjacentElement('afterend', inlineStatus);
  }

  const readiness = getQuizCacheReadiness(status, level);
  button.disabled = readiness.disabled;
  label.textContent = (state.quizReadinessRevealed || readiness.disabled) ? readiness.buttonLabel : '开始单词挑战吧！';
  inlineStatus.className = `quiz-readiness-inline ${readiness.state}`;
  inlineStatus.hidden = !state.quizReadinessRevealed && !readiness.disabled && !readiness.notice;
  inlineStatus.innerHTML = `
    <span>${escapeHtml(readiness.detail)}</span>
    ${readiness.action === 'query'
      ? '<button type="button" onclick="retryQuestionCacheStatusQuery()">\u91cd\u65b0\u67e5\u8be2</button>'
      : (readiness.action === 'rebuild'
        ? '<button type="button" onclick="rebuildQuestionCachePreparation()">\u7ba1\u7406\u5458\u91cd\u5efa\u9898\u5e93</button>'
        : (readiness.action === 'add-word'
          ? '<button type="button" onclick="openStudentWordEntry()">\u5f55\u5165\u5355\u8bcd</button>'
          : ''))}
  `;
  return readiness;
}

function renderQuizCacheReadinessFromDiagnostics(diagnostics = {}) {
  const readyCount = diagnostics.eligibleReadyMeanings
    ?? diagnostics.readyCount
    ?? diagnostics.readyCacheCount
    ?? 0;
  const generation = diagnostics.generation || {};
  const status = {
    configured: true,
    eligibleReadyMeanings: readyCount,
    generation: {
      counts: generation.counts || {
        pending: (generation.pending ?? true) ? 1 : 0,
        retrying: (generation.retrying ?? diagnostics.retrying ?? false) ? 1 : 0,
        manualReview: (generation.needsManualReview ?? diagnostics.needsManualReview ?? false) ? 1 : 0,
        ready: 0,
      },
      failures: Array.isArray(generation.failures) ? generation.failures : [],
      lastError: generation.lastError ?? diagnostics.lastError ?? '',
    },
  };
  state.questionCacheStatus = status;
  return renderQuizCacheReadiness(status, state.level);
}

let quizReadinessRefreshTimer = null;
let quizReadinessRequestId = 0;

function cancelQuizReadinessQuery() {
  clearTimeout(quizReadinessRefreshTimer);
  quizReadinessRefreshTimer = null;
  quizReadinessRequestId++;
  if (state.quizReadinessController) {
    state.quizReadinessController.abort();
    state.quizReadinessController = null;
  }
}

function scheduleQuizReadinessRefresh(user) {
  clearTimeout(quizReadinessRefreshTimer);
  quizReadinessRefreshTimer = null;
  if (DEMO_MODE || !user || state.user !== user || state.currentPage !== 'home' || document.visibilityState === 'hidden') return;
  const readiness = getQuizCacheReadiness(state.questionCacheStatus, state.level);
  if (!readiness.disabled || readiness.canRetry) return;
  quizReadinessRefreshTimer = setTimeout(() => {
    quizReadinessRefreshTimer = null;
    if (state.user === user && state.currentPage === 'home' && document.visibilityState !== 'hidden') {
      void loadQuizCacheReadiness(user);
    }
  }, 15000);
}

async function loadQuizCacheReadiness(user = state.user) {
  if (!user) return null;
  if (DEMO_MODE) {
    const demoStatus = {
      eligibleReadyMeanings: 10,
    };
    state.questionCacheStatus = demoStatus;
    return renderQuizCacheReadiness(demoStatus, state.level);
  }

  const previousStatus = state.questionCacheStatus;
  if (state.quizReadinessController) {
    state.quizReadinessController.abort();
    state.quizReadinessController = null;
  }
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  state.quizReadinessController = controller;
  const requestId = ++quizReadinessRequestId;

  renderQuizCacheReadiness({
    operation: 'querying',
  }, state.level);
  try {
    const data = await api(`/api/admin/questionCache/status?userId=${encodeURIComponent(user)}`, {
      cache: 'no-store',
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (controller?.signal.aborted || state.user !== user || requestId !== quizReadinessRequestId) return null;
    state.questionCacheStatus = { ...(data.status || {}), lastSuccessAt: new Date().toISOString() };
    return renderQuizCacheReadiness(state.questionCacheStatus, state.level);
  } catch (error) {
    if (controller?.signal.aborted || state.user !== user || requestId !== quizReadinessRequestId) return null;
    const failedStatus = {
      ...(previousStatus || {}),
      operation: 'query-error',
      queryError: normalizeApiError(error).message,
    };
    state.questionCacheStatus = failedStatus;
    return renderQuizCacheReadiness(failedStatus, state.level);
  } finally {
    if (state.quizReadinessController === controller) state.quizReadinessController = null;
    if (!controller?.signal.aborted && state.user === user && requestId === quizReadinessRequestId) scheduleQuizReadinessRefresh(user);
  }
}

async function retryQuestionCacheStatusQuery() {
  return await loadQuizCacheReadiness(state.user);
}

async function rebuildQuestionCachePreparation() {
  if (!state.user || DEMO_MODE) return await loadQuizCacheReadiness(state.user);
  const currentStatus = state.questionCacheStatus || {};
  renderQuizCacheReadiness({
    ...currentStatus,
    operation: 'rebuilding',
  }, state.level);
  try {
    await requestQuestionCacheRebuild(state.user);
  } catch (error) {
    showToast('\u9898\u5e93\u91cd\u5efa\u5931\u8d25\uff1a' + normalizeApiError(error).message, 'error');
    throw error;
  } finally {
    await loadQuizCacheReadiness(state.user);
  }
}

async function requestQuestionCacheRebuild(user) {
  if (DEMO_MODE || !user) return null;
  return await api('/api/admin/questionCache/rebuild', {
    method: 'POST',
    timeoutMs: 90000,
    body: JSON.stringify({ userId: user })
  });
}

async function recoverQuestionCacheAfterQuizFailure(diagnostics) {
  renderQuizCacheReadinessFromDiagnostics(diagnostics);
  try {
    await requestQuestionCacheRebuild(state.user);
  } catch (error) {
    showToast(
      '题库恢复失败：' + normalizeApiError(error).message + '。请稍后重试，或请家长在设置中重建题库。',
      'error'
    );
  } finally {
    await loadQuizCacheReadiness(state.user);
  }
}
async function ensureLevelCacheReadyForQuiz(user, level) {
  if (DEMO_MODE) return true;
  const data = await api(`/api/admin/questionCache/status?userId=${encodeURIComponent(user)}`, { cache: 'no-store' });
  const status = data.status || {};
  const requiredCount = 10;
  if (isLevelCacheReady(status, level, requiredCount)) return true;
  const readyCount = getLevelCacheReadyCount(status, level);
  requestQuestionCacheRebuild(user);
  showToast(`${formatLearningLevel(level)}\u9898\u5e93\u6b63\u5728\u81ea\u52a8\u51c6\u5907\u4e2d\uff08${readyCount}/${requiredCount}\uff09\uff0c\u8bf7\u7a0d\u540e\u518d\u8bd5`, 'info');
  return false;
}

function activeQuizKey(user, mode = state.mode || 'real') {
  return `wordbot:active-quiz:${user}${mode === 'test' ? ':test' : mode === 'practice' ? ':practice' : ''}`;
}

function hasActiveQuizDraft(user) {
  if (!user) return false;
  try {
    const mode = state.mode || 'real';
    const saved = JSON.parse(localStorage.getItem(activeQuizKey(user, mode)) || 'null');
    const savedMode = saved?.quiz?.mode || 'real';
    const hasLocalDraft = savedMode === mode && Boolean(saved?.quiz?.questions?.length && !saved.quiz.result);
    const remoteMode = remoteQuizSession?.mode || 'real';
    return hasLocalDraft || (remoteMode === mode && Boolean(remoteQuizSession?.questions?.length));
  } catch {
    return false;
  }
}

function saveQuizDraft() {
  if (!state.user || state.session.kind !== 'quiz' || !state.quiz?.questions?.length || state.quiz.result) return;
  localStorage.setItem(activeQuizKey(state.user, state.mode), JSON.stringify({
    session: state.session,
    quiz: state.quiz,
    currentQuestion: state.currentQuestion,
    answers: state.quiz.submissionUnknown ? state.quiz.submissionAnswers || state.answers : state.answers,
    savedAt: Date.now(),
  }));
  renderStudentTools();
}

function clearQuizDraft(mode) {
  if (state.user) localStorage.removeItem(activeQuizKey(state.user, mode));
  renderStudentTools();
}

function clearAllQuizDrafts() {
  if (state.user) {
    localStorage.removeItem(activeQuizKey(state.user, 'real'));
    localStorage.removeItem(activeQuizKey(state.user, 'test'));
    localStorage.removeItem(activeQuizKey(state.user, 'practice'));
  }
  renderStudentTools();
}

async function recoverFromFormalQuizBlock(issue) {
  state.quiz = null;
  state.answers = [];
  const currentStatus = state.questionCacheStatus || {};
  renderQuizCacheReadiness({
    ...currentStatus,
    operation: 'rebuilding',
  }, state.level);
  showToast(issue.message || '正式题库尚未准备好，请稍后重试', 'error');
  try {
    await requestQuestionCacheRebuild(state.user);
  } catch (error) {
    showToast('题库恢复失败：' + normalizeApiError(error).message, 'error');
  } finally {
    await loadQuizCacheReadiness(state.user);
  }
}

function getFormalChallengeQuestionCountIssue(quiz, requiredCount = 10) {
  const questionCount = Array.isArray(quiz?.questions) ? quiz.questions.length : 0;
  if (quiz?.mode === 'test') return null;
  if (questionCount > 0 && questionCount <= 10 && quiz.questions.every(q => q.challengeSize === questionCount)) return null;
  if (questionCount === requiredCount) return null;
  const remainingQuestionCount = Math.max(0, requiredCount - questionCount);
  return {
    blocked: true,
    code: 'FORMAL_QUIZ_REQUIRES_TEN',
    message: `\u6b63\u5f0f\u6311\u6218\u9700\u8981\u5b8c\u6574 ${requiredCount} \u9898\uff0c\u5f53\u524d\u8fd8\u9700\u51c6\u5907 ${remainingQuestionCount} \u9898\u3002\u8bf7\u8fd4\u56de\u9996\u9875\u7a0d\u540e\u91cd\u8bd5\uff1b\u82e5\u6301\u7eed\u51fa\u73b0\uff0c\u8bf7\u8ba9\u5bb6\u957f\u91cd\u5efa\u9898\u5e93\u3002`,
  };
}

async function enterFormalQuiz(quiz, options) {
  options = options || {};
  const {
    session = state.session,
    currentQuestion = quiz?.progress?.currentQuestion || 0,
    answers = quiz?.progress?.answers || null,
  } = options;
  const formalQuizIssue = quiz?.mode === 'test'
    ? { blocked: false }
    : getFormalChallengeQuestionCountIssue(quiz) || inspectFormalQuizResponse(quiz);
  if (formalQuizIssue.blocked) {
    await recoverFromFormalQuizBlock(formalQuizIssue);
    return false;
  }
  const quizContentIssue = inspectQuizContentForBlockingIssue(quiz);
  if (quizContentIssue.blocked) {
    state.quiz = null;
    state.answers = [];
    showToast(quizContentIssue.message || '题库正在修复，请稍后再试或换一套', 'info');
    return false;
  }
  state.session = session || { kind: 'quiz' };
  state.quiz = { ...quiz, progressRevision: Number(quiz.progress?.revision ?? quiz.progressRevision ?? 0), syncFailed: false, syncFailedNotified: false, syncTerminal: false };
  state.currentQuestion = Math.min(
    Math.max(0, Number(currentQuestion) || 0),
    quiz.questions.length - 1
  );
  state.answers = Array.isArray(answers)
    ? Array.from({ length: quiz.questions.length }, (_, index) => answers[index] ?? null)
    : new Array(quiz.questions.length).fill(null);
  saveQuizDraft();
  navigateTo('quiz');
  renderQuestion(state.currentQuestion);
  return true;
}

async function restoreQuizDraft(user = state.user) {
  const mode = state.mode || 'real';
  const key = activeQuizKey(user, mode);
  const raw = localStorage.getItem(key);
  if (!raw) return false;
  let saved;
  try {
    saved = JSON.parse(raw);
  } catch {
    localStorage.removeItem(key);
    return false;
  }
  if (!saved?.quiz?.questions?.length || saved.quiz.result) return false;
  if ((saved.quiz.mode || 'real') !== mode) return false;
  const restored = await enterFormalQuiz(saved.quiz, {
    session: saved.session || { kind: 'quiz' },
    currentQuestion: saved.currentQuestion,
    answers: saved.answers,
  });
  if (!restored) {
    localStorage.removeItem(key);
    renderStudentTools();
  }
  return restored;
}

let quizProgressSavePromise = Promise.resolve();
let quizProgressDebounceTimer = null;

function saveQuizProgressToServer() {
  if (typeof quizProgressDebounceTimer !== 'undefined' && quizProgressDebounceTimer) {
    clearTimeout(quizProgressDebounceTimer);
    quizProgressDebounceTimer = null;
  }
  if (DEMO_MODE || !state.user || state.session.kind !== 'quiz' || !state.quiz?.questions?.length || !state.quiz?.testId || state.quiz.submissionUnknown) return Promise.resolve(false);
  const user = state.user;
  const quiz = state.quiz;
  const snapshot = { currentQuestion: state.currentQuestion, answers: JSON.parse(JSON.stringify(state.answers)) };
  quiz.syncPending = true;
  saveQuizDraft();
  const task = quizProgressSavePromise.then(async () => {
    if (quiz.syncTerminal || quiz.result || quiz.submissionUnknown) return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      quiz.syncFailed = true;
      if (state.user === user && state.quiz === quiz) {
        saveQuizDraft();
        if (!quiz.syncFailedNotified && state.currentPage !== 'home') {
          quiz.syncFailedNotified = true;
          showToast('进度未同步，本机草稿已保留，请联网后重试', 'error');
        }
      }
      return false;
    }
    const postProgress = async (currentSnapshot, baseRevision) => {
      const data = await api('/api/quiz/session/progress', {
        method: 'POST', body: JSON.stringify({ user, testId: quiz.testId, ...currentSnapshot, baseRevision }),
      });
      if (!data.saved || (quiz.mode !== 'test' && !Number.isInteger(data.progress?.revision))) throw new Error('进度未被服务器确认');
      quiz.progressRevision = data.progress?.revision ?? quiz.progressRevision ?? 0;
      quiz.syncFailed = false;
      quiz.syncFailedNotified = false;
      quiz.syncPending = JSON.stringify(currentSnapshot) !== JSON.stringify({ currentQuestion: state.currentQuestion, answers: state.answers });
      if (state.user === user && state.quiz === quiz) { remoteQuizSession = null; saveQuizDraft(); }
      return true;
    };
    try {
      return await postProgress(snapshot, quiz.progressRevision || 0);
    } catch (error) {
      quiz.syncFailed = true;
      if (state.user === user && state.quiz === quiz) {
        saveQuizDraft();
        if (error.code === 'QUIZ_PROGRESS_CONFLICT') {
          let remoteSession = null;
          try {
            remoteSession = await api('/api/quiz/session?user=' + encodeURIComponent(user) + '&mode=' + encodeURIComponent(quiz.mode || 'real'));
          } catch {
            if (state.user === user && state.quiz === quiz && !quiz.syncFailedNotified && state.currentPage !== 'home') {
              quiz.syncFailedNotified = true;
              showToast('进度未同步，本机草稿已保留，请联网后重试', 'error');
            }
            return false;
          }
          if (state.user !== user || state.quiz !== quiz || quiz.result || quiz.submissionUnknown) return false;
          if (!remoteSession?.active || remoteSession.testId !== quiz.testId) {
            quiz.syncTerminal = true;
            saveQuizDraft();
            showToast('本次练习已结束，本机草稿已保留，请返回首页继续', 'error');
            return false;
          }
          const remoteAnswers = Array.isArray(remoteSession.progress?.answers) ? remoteSession.progress.answers : [];
          const hasMeaningfulAnswer = val => val !== null && val !== undefined && val !== '';
          const compatible = remoteAnswers.every((remoteAnswer, idx) => {
            if (!hasMeaningfulAnswer(remoteAnswer)) return true;
            return JSON.stringify(state.answers[idx] ?? null) === JSON.stringify(remoteAnswer);
          });
          if (compatible && Number.isInteger(remoteSession.progress?.revision)) {
            const latestSnapshot = { currentQuestion: state.currentQuestion, answers: JSON.parse(JSON.stringify(state.answers)) };
            try {
              quiz.progressRevision = remoteSession.progress.revision;
              return await postProgress(latestSnapshot, remoteSession.progress.revision);
            } catch (retryError) {
              if (state.user !== user || state.quiz !== quiz) return false;
              if (retryError.code === 'QUIZ_SESSION_INACTIVE' || retryError.message === 'FORMAL_CHALLENGE_NOT_FOUND') {
                quiz.syncTerminal = true;
                saveQuizDraft();
                showToast('本次练习已结束，本机草稿已保留，请返回首页继续', 'error');
                return false;
              }
              if (retryError.code !== 'QUIZ_PROGRESS_CONFLICT') {
                saveQuizDraft();
                if (!quiz.syncFailedNotified && state.currentPage !== 'home') {
                  quiz.syncFailedNotified = true;
                  showToast('进度未同步，本机草稿已保留，请联网后重试', 'error');
                }
                return false;
              }
            }
          }
          quiz.syncTerminal = true;
          saveQuizDraft();
          showToast('另一设备已更新进度，请返回首页继续答题；本机草稿已保留', 'error');
        } else if (error.code === 'QUIZ_SESSION_INACTIVE' || error.message === 'FORMAL_CHALLENGE_NOT_FOUND') {
          quiz.syncTerminal = true;
          showToast('本次练习已结束，本机草稿已保留，请返回首页继续', 'error');
        } else if (!quiz.syncFailedNotified && state.currentPage !== 'home') {
          quiz.syncFailedNotified = true;
          showToast('进度未同步，本机草稿已保留，请联网后重试', 'error');
        }
      }
      return false;
    }
  });
  quizProgressSavePromise = task.catch(() => false);
  return task;
}

function scheduleQuizProgressSave(delayMs = 600) {
  if (quizProgressDebounceTimer) clearTimeout(quizProgressDebounceTimer);
  quizProgressDebounceTimer = setTimeout(() => {
    quizProgressDebounceTimer = null;
    saveQuizProgressToServer();
  }, delayMs);
}

function saveCurrentSessionProgress() {
  saveActiveReview();
  saveQuizDraft();
  saveQuizProgressToServer();
}
function activeReviewKey(user) {
  return `wordbot:active-review:${user}`;
}

function saveActiveReview() {
  if (!state.user || state.session.kind !== 'review') return;
  localStorage.setItem(activeReviewKey(state.user), JSON.stringify({
    session: state.session,
    quiz: state.quiz,
    currentQuestion: state.currentQuestion,
    answers: state.answers,
  }));
}

function clearActiveReview() {
  if (state.user) localStorage.removeItem(activeReviewKey(state.user));
}

function restoreActiveReview(user) {
  const raw = localStorage.getItem(activeReviewKey(user));
  if (!raw) return false;
  try {
    const saved = JSON.parse(raw);
    if (!saved?.session || !saved?.quiz?.questions?.length) return false;
    state.session = saved.session;
    state.quiz = saved.quiz;
    state.currentQuestion = saved.currentQuestion || 0;
    state.answers = saved.answers || new Array(saved.quiz.questions.length).fill(null);
    if (saved.quiz.result) {
      navigateTo('results');
      renderResults(saved.quiz.result);
    } else {
      navigateTo('quiz');
      renderQuestion(state.currentQuestion);
    }
    return true;
  } catch {
    localStorage.removeItem(activeReviewKey(user));
    return false;
  }
}

function updateLevelButtons() {
  const currentLevelText = $('currentLevelText');
  if (currentLevelText) currentLevelText.textContent = formatLearningLevel(state.level || DEFAULT_LEVEL);
  document.querySelectorAll('.level-btn[data-level]').forEach(button => {
    button.classList.toggle('level-active', button.dataset.level === state.level);
  });
}

function ensureHomeV2Hero() {
  const hero = document.querySelector('#pageHome .dragon-hero-card');
  if (!hero) return;
  hero.classList.add('home-v2-hero-card');

  const content = hero.querySelector('.dragon-hero-content');
  if (content) {
    content.classList.add('home-v2-hero-copy');
    const titleWrap = content.querySelector('.dragon-hero-title-wrap');
    if (titleWrap) {
      titleWrap.innerHTML = '<h2>和小龙一起学单词</h2><p class="home-v2-hero-note">把新词慢慢变成朋友</p>';
    }
  }

  const chips = hero.querySelector('.dragon-hero-chips');
  if (chips) {
    chips.classList.add('home-v2-hero-chips');
    const parentChip = chips.querySelector('.hero-chip-parent');
    if (parentChip) parentChip.classList.add('home-v2-parent-chip');
  }

  const dragon = hero.querySelector('.home-dragon');
  if (dragon) {
    dragon.src = 'assets/xiaolong-transparent.png';
    dragon.removeAttribute('data-legacy-src');
  }

  const scene = hero.querySelector('.dragon-scene');
  if (scene && !scene.querySelector('.home-v2-mountain')) {
    scene.insertAdjacentHTML('afterbegin', [
      '<span class="home-v2-cloud home-v2-cloud-one"></span>',
      '<span class="home-v2-cloud home-v2-cloud-two"></span>',
      '<span class="home-v2-mountain"></span>',
      '<span class="home-v2-water"></span>',
      '<span class="home-v2-grass home-v2-grass-one"></span>',
      '<span class="home-v2-grass home-v2-grass-two"></span>',
      '<span class="home-v2-grass home-v2-grass-three"></span>'
    ].join(''));
  }
}
// ========== Home ==========
async function loadHome() {
  ensureHomeV2Hero();
  if (!state.user) {
    showLoginPage();
    return;
  }
  state.users = [state.user];
  renderUsers(state.users);
  renderStudentTools();
  const user = state.user;
  const tasks = [
    syncLearningSettingsFromServer(user, { silent: false }),
    syncGameStateFromServer(user),
    loadStats(state.user, { showOverlay: false }),
    loadQuizCacheReadiness(state.user),
  ];
  if (DEMO_MODE) {
    showToast('当前为演示模式，数据不会写入服务器', 'info');
  } else {
    tasks.push((async () => {
      try {
        await loadRemoteQuizSession(state.user, state.mode || 'real', { includePractice: true });
      } catch (error) {
        if (state.user === user && state.currentPage === 'home' && error.code !== 'REQUEST_TIMEOUT') {
          showToast('未能查询上次练习，请点「继续上次练习」重试', 'info');
        }
      }
    })());
  }
  await Promise.all(tasks);
}
// 清理测试数据确认
function showCleanupConfirm() {
  const user = state.user;
  if (!user) { showToast('请先选择用户', 'warn'); return; }
  if (!confirm('确定删除用户 "' + user + '" 的全部测试模式答题记录吗？\n\n正式学习记录不会被删除。')) return;
  cleanupUserData(user);
}

async function cleanupUserData(user) {
  if (DEMO_MODE) {
    showToast('演示模式没有可清理的服务器记录', 'info');
    return;
  }
  showLoading('正在清理测试数据...');
  try {
    const res = await api('/api/admin/cleanup', {
      method: 'POST',
      body: JSON.stringify({ user })
    });
    if (res.success) {
      showToast('已删除 ' + res.deleted + ' 条测试记录', 'success');
      // 刷新统计
      loadStats(user);
    } else {
      showToast(res.error || '清理失败', 'error');
    }
  } catch(e) {
    showToast('清理失败: ' + e.message, 'error');
  }
  hideLoading();
}

function selectMode(el, mode) {
  if (!DEV_MODE && mode === 'test') return;
  state.mode = mode;
  if (state.questionCacheStatus) {
    renderQuizCacheReadiness(state.questionCacheStatus, state.level);
  }
  document.querySelectorAll('.mode-btn').forEach(button => {
    button.classList.toggle('level-active', button.dataset.mode === mode);
  });
  $('modeHint').textContent = mode === 'test'
    ? '测试模式只保存答题记录，不改变掌握状态和正式统计'
    : '正式学习会更新掌握状态和统计';
}

function selectHistoryMode(el, mode) {
  if (!DEV_MODE && mode === 'test') return;
  state.historyMode = mode;
  document.querySelectorAll('.history-mode-btn').forEach(button => {
    button.classList.toggle('level-active', button.dataset.mode === mode);
  });
  loadHistory();
}

function manualSelectUser() {
  const name = $('userInput').value.trim();
  if (!name) { showToast('请输入用户名', 'warn'); return; }
  state.users = [name];
  $('userInputWrap').style.display = 'none';
  renderUsers([name]);
  selectUser(name);
}

async function loadRemoteQuizSession(user = state.user, mode = state.mode || 'real', options) {
  if (DEMO_MODE || !user) return null;
  const includePractice = options?.includePractice === true;
  const requestedMode = mode || 'real';
  let data = await api('/api/quiz/session?user=' + encodeURIComponent(user) + '&mode=' + encodeURIComponent(requestedMode));
  if (state.user !== user || (state.mode || 'real') !== requestedMode) return null;
  let unresolvedDraft = false;
  try {
    const draft = JSON.parse(localStorage.getItem(activeQuizKey(user, requestedMode)) || 'null');
    unresolvedDraft = Boolean(draft?.quiz?.submissionUnknown || draft?.quiz?.syncPending || draft?.quiz?.syncFailed);
  } catch { unresolvedDraft = true; }
  if (includePractice && requestedMode === 'real' && state.currentPage === 'home' && !data?.active && !unresolvedDraft) {
    data = await api('/api/quiz/session?user=' + encodeURIComponent(user) + '&mode=practice');
    if (state.user !== user || (state.mode || 'real') !== requestedMode || state.currentPage !== 'home') return null;
    if (data?.active && data.mode === 'practice') state.mode = 'practice';
  }
  const effectiveMode = state.mode || 'real';
  const sessionMode = data?.mode || 'real';
  remoteQuizSession = data?.active && sessionMode === effectiveMode
    ? { ...data, mode: sessionMode }
    : null;
  renderStudentTools();
  return remoteQuizSession;
}

async function restoreRemoteQuizSession() {
  const saved = remoteQuizSession;
  const savedMode = saved?.mode || 'real';
  if (savedMode !== (state.mode || 'real')) return false;
  if (!saved?.questions?.length || !saved.testId) return false;
  const progress = saved.progress || { currentQuestion: 0, answers: [] };
  const session = { kind: 'quiz', sourceTestId: null, reviewId: null, parentReviewId: null, round: 0, firstResult: null, reviewRounds: [], remainingRecordIds: [], deferredRecordIds: [], analysisViewed: false };
  const quiz = {
    testId: saved.testId,
    mode: savedMode,
    level: saved.level || state.level,
    source: saved.source,
    diagnostics: saved.diagnostics,
    partialFormalChallenge: saved.partialFormalChallenge,
    questions: saved.questions,
    progress,
  };
  remoteQuizSession = null;
  return await enterFormalQuiz(quiz, {
    session,
    currentQuestion: progress.currentQuestion,
    answers: progress.answers,
  });
}

async function recoverPendingQuizDraft() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(activeQuizKey(state.user, state.mode)) || 'null'); } catch { return false; }
  if (saved?.quiz?.submissionUnknown) {
    localStorage.setItem('wordbot_unsynced_quiz_' + state.user + '_' + saved.quiz.testId, JSON.stringify(saved));
    showToast('提交结果尚未确认；原答卷已保留在首页的本机备份中，可查看考核历史核对。', 'info');
    return false;
  }
  if (!saved?.quiz || !(saved.quiz.syncFailed || saved.quiz.syncPending)) return false;
  const remote = remoteQuizSession;
  if (remote?.testId === saved.quiz.testId && (remote.progress?.revision || 0) === (saved.quiz.progressRevision || 0)) {
    if (await enterFormalQuiz({ ...remote, progress: remote.progress }, { session: saved.session, answers: saved.answers, currentQuestion: saved.currentQuestion })) {
      await saveQuizProgressToServer();
      return true;
    }
  }
  localStorage.setItem('wordbot_unsynced_quiz_' + state.user + '_' + saved.quiz.testId, JSON.stringify(saved));
  showToast('云端进度已变化，已保留本机未同步草稿并使用云端进度', 'info');
  return false;
}

async function handleContinueQuizEntry() {
  if (DEMO_MODE && await restoreQuizDraft()) return true;
  await quizProgressSavePromise;
  try {
    await loadRemoteQuizSession(state.user, state.mode || 'real', { includePractice: true });
  } catch (error) {
    showToast('未能查询上次测试：' + normalizeApiError(error).message, 'error');
    renderStudentTools();
    return false;
  }
  let submissionUnknown = Boolean(state.quiz?.submissionUnknown);
  try { submissionUnknown ||= Boolean(JSON.parse(localStorage.getItem(activeQuizKey(state.user, state.mode)) || 'null')?.quiz?.submissionUnknown); } catch { /* Keep the existing recovery handling for unreadable drafts. */ }
  if (await recoverPendingQuizDraft()) return true;
  preserveUnsyncedQuiz(state.user, state.quiz);
  if (await restoreRemoteQuizSession()) return true;
  clearQuizDraft(state.mode || 'real');
  if (!submissionUnknown) showToast('暂无未完成考核', 'info');
  renderStudentTools();
  return false;
}
function renderStudentTools() {
  if (!state.user) return;
  let section = $('studentTools');
  if (!section) {
    section = document.createElement('section');
    section.id = 'studentTools';
    section.className = 'home-v2-quick-card student-tools';
    const stats = $('statsContent');
    stats?.insertAdjacentElement('afterend', section);
  }
  section.className = 'home-v2-quick-card student-tools';
  const hasDraft = hasActiveQuizDraft(state.user);
  const bankedMinutes = getBankedGameMinutes(state.user);
  const quickToolsHtml = [
    '<div class="home-v2-quick-grid">',
    '<button class="home-v2-quick-item home-v2-quick-continue" type="button" onclick="handleContinueQuizEntry()"><span class="home-v2-quick-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m8 5 10 7-10 7z"/></svg></span><span class="home-v2-quick-text"><strong>继续上次练习</strong><small>' + (hasDraft ? '回到未完成练习' : '查询上次进度') + '</small></span></button>',
    '<button class="home-v2-quick-item home-v2-quick-bank" type="button" onclick="startBankedGameNow()"><span class="home-v2-quick-icon green" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 8h8v8H8z"/><path d="M9 4h6"/><path d="M9 20h6"/></svg></span><span class="home-v2-quick-text"><strong>已存游戏时间</strong><small>' + escapeHtml(bankedMinutes) + ' 分钟</small></span></button>',
    '<button class="home-v2-quick-item home-v2-quick-add" type="button" onclick="openStudentWordEntry()"><span class="home-v2-quick-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="M5 12h14"/></svg></span><span class="home-v2-quick-text"><strong>录入单词</strong><small>添加新词</small></span></button>',
    '<button class="home-v2-quick-item home-v2-quick-history" type="button" onclick="navigateTo(\'history\')"><span class="home-v2-quick-icon blue" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><path d="M12 7.5v4.8l3.1 1.7"/></svg></span><span class="home-v2-quick-text"><strong>考核历史</strong><small>查看记录</small></span></button>',
    '</div>'
  ].join('');
  if (section.dataset.studentToolsUser === state.user && section.querySelector('#studentToolPanel')) {
    section.querySelector('.home-v2-quick-grid').outerHTML = quickToolsHtml;
    section.querySelector('#studentBackupPanel').innerHTML = renderUnsyncedQuizBackups();
  } else {
    section.innerHTML = quickToolsHtml + '<div id="studentBackupPanel">' + renderUnsyncedQuizBackups()
      + '</div><div class="parent-tool-panel student-tool-panel" id="studentToolPanel" style="display:none;"></div>';
    section.dataset.studentToolsUser = state.user;
  }
}
function readUnsyncedQuizBackups() {
  if (!state.user) return [];
  const prefix = 'wordbot_unsynced_quiz_' + state.user + '_';
  const backups = new Map();
  const add = (raw, key) => {
    try {
      const saved = JSON.parse(raw || 'null');
      if (!saved?.quiz?.testId || !saved.quiz.questions?.length || (saved.quiz.mode || 'real') !== (state.mode || 'real')) return;
      if (key && key !== prefix + saved.quiz.testId) return;
      backups.set(saved.quiz.testId, saved);
    } catch { /* Keep unreadable backups untouched. */ }
  };
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith(prefix)) add(localStorage.getItem(key), key);
  }
  try {
    const raw = localStorage.getItem(activeQuizKey(state.user, state.mode));
    const saved = JSON.parse(raw || 'null');
    if (saved?.quiz?.syncFailed || saved?.quiz?.syncPending || saved?.quiz?.submissionUnknown) add(raw);
  } catch { /* Viewing never removes a draft. */ }
  return [...backups.values()].sort((a, b) => (Number(b.savedAt) || 0) - (Number(a.savedAt) || 0)).slice(0, 5);
}

function renderUnsyncedQuizBackups() {
  const backups = readUnsyncedQuizBackups();
  if (!backups.length) return '';
  const answerText = answer => {
    if (answer === null || answer === undefined || answer === '') return '未作答';
    if (typeof answer === 'number') return String.fromCharCode(65 + answer);
    if (typeof answer === 'object') return answer.text ?? (Number.isInteger(answer.option) ? String.fromCharCode(65 + answer.option) : '未作答');
    return String(answer);
  };
  return '<details class="parent-help"><summary>查看本机未同步备份（' + backups.length + '）</summary><p>仅供查看，不会覆盖云端进度。继续练习仍以云端确认的进度为准。</p>' + backups.map(saved => {
    const remote = remoteQuizSession?.testId === saved.quiz.testId ? remoteQuizSession : null;
    const cloud = remote?.progress;
    const positions = cloud ? `本机位置：第 ${Number(saved.currentQuestion || 0) + 1} 题；云端位置：第 ${Number(cloud.currentQuestion || 0) + 1} 题` : '未取得同一场练习的云端进度';
    const rows = saved.quiz.questions.slice(0, 30).map((question, index) => {
      const localAnswer = answerText(saved.answers?.[index]);
      const cloudAnswer = cloud ? answerText(cloud.answers?.[index]) : '';
      return '<li>' + escapeHtml(question.word || `第 ${index + 1} 题`) + '：本机 ' + escapeHtml(localAnswer)
        + (cloud ? '；云端 ' + escapeHtml(cloudAnswer) + (localAnswer === cloudAnswer ? '（相同）' : '（不同）') : '') + '</li>';
    }).join('');
    const resultStatus = saved.quiz.submissionUnknown ? '<p>提交结果尚未确认；以下为原答卷，仅供核对。请查看考核历史确认结果。</p>' : '';
    return '<details><summary>' + escapeHtml(saved.quiz.testId) + ' · ' + escapeHtml(formatDate(saved.savedAt)) + '</summary>' + resultStatus + '<p>' + positions + '</p><ol>' + rows + '</ol></details>';
  }).join('') + '</details>';
}
function openStudentWordEntry() {
  const attempt = Number(arguments[0] || 0);
  const panel = $('studentToolPanel');
  if (!panel) {
    if (attempt === 0) navigateTo('home');
    if (attempt < 20) setTimeout(() => openStudentWordEntry(attempt + 1), 100);
    return;
  }
  panel.style.display = 'block';
  panel.innerHTML = `
    <div class="parent-panel-head">
      <strong>录入单词</strong>
      <button type="button" onclick="closeStudentTool()" aria-label="关闭">×</button>
    </div>
    <label class="parent-field">
      <span>英文单词或短语</span>
      <textarea id="studentWordsInput" rows="2" placeholder="例如 take care of"></textarea>
    </label>
    <div class="parent-help">可批量输入，一行一个词或短语，也可用逗号、分号分隔。下一步为每个词选择具体意思。</div>
    <div id="studentWordEntryCooldownNotice" class="parent-cooldown-notice">新录入的单词需要约 18 小时冷却，冷却期结束后才会进入孩子的正式挑战。</div>
    <div id="studentWordEntryDuplicatePanel" class="wordEntryDuplicatePanel"></div>
    <button class="btn btn-primary btn-small" type="button" onclick="submitWordEntry()">下一步</button>
  `;
}

function closeStudentTool() {
  const panel = $('studentToolPanel');
  if (!panel) return;
  panel.style.display = 'none';
  panel.innerHTML = '';
}

function ensureParentPage() {
  if ($('pageParent')) return;
  const page = document.createElement('div');
  page.className = 'page';
  page.id = 'pageParent';
  page.innerHTML = `
    <div class="header">
      <div class="header-title">
        <div class="logo">⚙</div>
        家长控制台
      </div>
      <div class="header-actions">
        <button class="header-btn parent-exit-btn" onclick="exitParentMode()" title="退出家长模式，返回首页" aria-label="退出家长模式，返回首页">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/><path d="M20 12H9"/></svg>
          <span>退出家长模式</span>
        </button>
      </div>
    </div>
    <section class="parent-console parent-console-page" aria-label="家长控制台">
      <div id="parentPageMount"></div>
    </section>
  `;
  $('app')?.appendChild(page);
  const mount = $('parentPageMount');
  for (const id of ['parentGatePanel', 'parentToolGrid', 'parentToolPanel']) {
    const node = $(id);
    if (node && mount) mount.appendChild(node);
  }
  const grid = $('parentToolGrid');
  if (grid) {
    grid.innerHTML = `
      <button class="parent-tool-card" type="button" onclick="openParentTool('queryWord')">
        <span class="parent-tool-icon">⌕</span>
        <span>查询单词</span>
        <small>查看单词状态</small>
      </button>
      <button class="parent-tool-card" type="button" onclick="openParentTool('editWords')">
        <span class="parent-tool-icon">✎</span>
        <span>编辑词库</span>
        <small>分页管理状态</small>
      </button>
      <button class="parent-tool-card" type="button" onclick="openParentTool('learningSettings')">
        <span class="parent-tool-icon">⚙</span>
        <span>学习设置</span>
        <small>难度与缓存</small>
      </button>
      <button class="parent-tool-card" type="button" onclick="openParentTool('resetChildPassword')">
        <span class="parent-tool-icon">钥</span>
        <span>重置孩子密码</span>
        <small>为当前孩子设置新密码</small>
      </button>
    `;
  }

}
function getParentToolPanel() {
  return $('parentToolPanel');
}

function resetParentConsole() {
  if (typeof closeLevelChangeConfirmDialog === 'function') closeLevelChangeConfirmDialog();
  state.parentSetupCreatedFor = null;
  for (const id of ['parentPasswordInput', 'parentChildPasswordInput', 'parentPasswordConfirmInput']) {
    if ($(id)) $(id).value = '';
  }
  const gate = $('parentGatePanel');
  const grid = $('parentToolGrid');
  const panel = $('parentToolPanel');
  if (gate) gate.style.display = 'none';
  if (grid) grid.style.display = 'none';
  if (panel) {
    panel.style.display = 'none';
    panel.innerHTML = '';
  }
}

function showParentTools() {
  const gate = $('parentGatePanel');
  const grid = $('parentToolGrid');
  if (gate) gate.style.display = 'none';
  if (grid) grid.style.display = 'grid';
}

function renderParentGate(hasParentCredentials) {
  const gate = $('parentGatePanel');
  if (!gate) return;
  if (gate.dataset?.formKind === (hasParentCredentials ? 'login' : 'setup')) return;
  if (gate.dataset) gate.dataset.formKind = hasParentCredentials ? 'login' : 'setup';
  gate.innerHTML = `
    <div class="parent-panel-head"><strong>${hasParentCredentials ? '家长验证' : '首次设置家长账号'}</strong><button type="button" onclick="closeParentConsole()" aria-label="关闭">×</button></div>
    ${hasParentCredentials ? '' : '<div class="parent-inline-form"><input id="parentChildPasswordInput" type="password" autocomplete="off" aria-label="当前孩子登录密码" placeholder="当前孩子的登录密码" /></div>'}
    <div class="parent-inline-form"><input id="parentUsernameInput" type="text" autocomplete="username" aria-label="家长用户名" placeholder="家长用户名" /></div>
    <div class="parent-inline-form"><input id="parentPasswordInput" type="password" autocomplete="${hasParentCredentials ? 'current-password' : 'new-password'}" aria-label="家长密码" placeholder="家长密码（至少4位）" /></div>
    ${hasParentCredentials ? '' : '<div class="parent-inline-form"><input id="parentPasswordConfirmInput" type="password" autocomplete="new-password" aria-label="再次输入家长密码" placeholder="再次输入家长密码" /></div>'}
    <button class="btn btn-primary btn-small" type="button" onclick="${hasParentCredentials ? 'verifyParentPassword()' : 'submitParentSetup()'}">${hasParentCredentials ? '进入' : '设置并进入家长控制台'}</button>
    <div class="parent-help">${hasParentCredentials ? '请输入当前孩子绑定的家长用户名和密码。' : '验证孩子密码后，为当前孩子设置家长账号。请妥善保管家长密码。'}</div>`;
}

async function openParentConsole() {
  if (!state.user) {
    showToast('请先登录用户', 'error');
    return;
  }
  ensureParentPage();
  navigateTo('parent');
  if (state.parentAccess) {
    showParentTools();
    return;
  }
  const gate = $('parentGatePanel');
  const grid = $('parentToolGrid');
  if (grid) grid.style.display = 'none';
  const user = state.user;
  showLoading('正在查询家长账号...');
  try {
    const status = DEMO_MODE ? { hasParentCredentials: true } : await api('/api/auth/parent/status?user=' + encodeURIComponent(user));
    if (state.user !== user || state.parentAccess) return;
    renderParentGate(status.hasParentCredentials);
    if (gate) gate.style.display = 'block';
  } catch (error) {
    showToast('家长账号查询失败，请重新打开重试：' + formatParentLoginError(error), 'error');
  } finally { hideLoading(); }
}

async function exitParentMode(page = 'home', options = {}) {
  if (parentExitPromise) return parentExitPromise;
  const user = state.user;
  const task = (async () => {
    showLoading(options.startup ? '正在加载...' : '正在退出家长模式...');
    try {
      if (state.parentAuthenticationPromise) {
        await state.parentAuthenticationPromise;
        if (state.user !== user) return false;
        showLoading(options.startup ? '正在加载...' : '正在退出家长模式...');
      }
      if (!DEMO_MODE) {
        const result = await api('/api/auth/parent/logout', { method: 'POST', body: '{}', resetOnUnauthorized: false });
        if (!result.ok || normalizeUsername(result.user) !== normalizeUsername(user)) throw new Error('会话未确认');
      }
      if (state.user !== user) return false;
      state.parentAccess = false;
      state.parentAuth = null;
      resetParentConsole();
      performPageNavigation(page, options);
      return true;
    } catch (error) {
      if (state.user === user) {
        if (error.code === 'UNAUTHORIZED') {
          handleUnauthorizedSession({ status: 401 }, { code: 'UNAUTHORIZED' });
          resetParentConsole();
          showToast('登录已过期，请重新登录', 'info');
          return false;
        }
        showToast(options.startup ? '加载失败，请检查网络后重试' : '未退出家长模式，请检查网络后重试', 'error');
        if (state.currentPage === 'parent') updateAppHistory('parent', { replace: true });
      }
      return false;
    } finally { hideLoading(); }
  })();
  parentExitPromise = task;
  try { return await task; }
  finally { if (parentExitPromise === task) parentExitPromise = null; }
}

async function submitParentSetup() {
  if (parentExitPromise || state.parentAuthenticationPromise) return;
  const user = state.user;
  const parentUsername = normalizeUsername($('parentUsernameInput')?.value);
  const parentPassword = $('parentPasswordInput')?.value || '';
  const childPassword = $('parentChildPasswordInput')?.value || '';
  if (!parentUsername || parentPassword.length < 4 || childPassword.length < 4) {
    showToast('请输入孩子密码、家长用户名和至少4位的家长密码', 'error');
    return;
  }
  if (parentPassword !== ($('parentPasswordConfirmInput')?.value || '')) {
    showToast('两次家长密码不一致', 'error');
    return;
  }
  if (state.parentSetupSubmitting) return;
  state.parentSetupSubmitting = true;
  showLoading('正在设置家长账号...');
  let finishAuthentication;
  state.parentAuthenticationPromise = new Promise(resolve => { finishAuthentication = resolve; });
  try {
    if (state.parentSetupCreatedFor !== user) {
      await api('/api/auth/parent/setup', { method: 'POST', body: JSON.stringify({ user, childPassword, parentUsername, parentPassword }) });
      if (state.user !== user) return;
      state.parentSetupCreatedFor = user;
    }
    if (state.user !== user) return;
    const result = await api('/api/auth/parent/login', { method: 'POST', body: JSON.stringify({ user, parentUsername, password: parentPassword }) });
    if (state.user !== user || normalizeUsername(result.user) !== normalizeUsername(user)) throw new Error('家长账号不属于当前孩子');
    state.parentAccess = true;
    state.parentAuth = { parentUsername, password: parentPassword };
    for (const id of ['parentPasswordInput', 'parentChildPasswordInput', 'parentPasswordConfirmInput']) {
      if ($(id)) $(id).value = '';
    }
    showParentTools();
    showToast('已设置并进入家长控制台', 'success');
  } catch (error) {
    showToast((state.parentSetupCreatedFor === user ? '家长账号已保存，登录未确认，请重试：' : '设置失败，请重试：') + formatParentLoginError(error), 'error');
  } finally {
    state.parentSetupSubmitting = false;
    state.parentAuthenticationPromise = null;
    finishAuthentication();
    hideLoading();
  }
}

function closeParentConsole() {
  if (typeof closeLevelChangeConfirmDialog === 'function') closeLevelChangeConfirmDialog();
  return navigateTo('home');
}

function ensureParentAccess() {
  if (state.parentAccess) return true;
  openParentConsole();
  showToast('请先完成家长用户名和密码验证', 'info');
  return false;
}

async function verifyParentPassword() {
  if (parentExitPromise || state.parentAuthenticationPromise) return;
  const parentUsername = normalizeUsername($('parentUsernameInput')?.value);
  const password = $('parentPasswordInput')?.value || '';
  if (!parentUsername || !password) {
    showToast('请输入家长用户名和密码', 'error');
    return;
  }
  showLoading('正在验证...');
  let finishAuthentication;
  state.parentAuthenticationPromise = new Promise(resolve => { finishAuthentication = resolve; });
  try {
    const data = DEMO_MODE
      ? { user: state.user }
      : await api('/api/auth/parent/login', {
          method: 'POST',
          body: JSON.stringify({ user: state.user, parentUsername, password })
        });
    if (normalizeUsername(data.user) !== normalizeUsername(state.user)) {
      throw new Error('家长账号不属于当前孩子');
    }
    state.parentAccess = true;
    state.parentAuth = { parentUsername, password };
    showParentTools();
    showToast('已进入家长控制台', 'success');
  } catch (error) {
    showToast('验证失败: ' + formatParentLoginError(error), 'error');
  } finally {
    state.parentAuthenticationPromise = null;
    finishAuthentication();
    hideLoading();
  }
}
function openParentTool(tool) {
  if (!state.user) {
    showToast('请先登录用户', 'error');
    return;
  }
  if (!ensureParentAccess()) return;
  const panel = getParentToolPanel();
  if (!panel) return;
  panel.style.display = 'block';

  if (tool === 'addWords') {
    panel.innerHTML = `
      <div class="parent-panel-head">
        <strong>录入单词</strong>
        <button type="button" onclick="closeParentTool()" aria-label="关闭">×</button>
      </div>
      <label class="parent-field">
        <span>英文单词或短语</span>
        <textarea id="parentWordsInput" rows="2" placeholder="例如 take care of"></textarea>
      </label>
      <div class="parent-help">可批量输入，一行一个词或短语，也可用逗号、分号分隔。下一步为每个词选择具体意思。</div>
      <div id="parentWordEntryCooldownNotice" class="parent-cooldown-notice">新录入的单词需要约 18 小时冷却，冷却期结束后才会进入孩子的正式挑战。</div>
      <div id="parentWordEntryDuplicatePanel" class="wordEntryDuplicatePanel"></div>
    <button class="btn btn-primary btn-small" type="button" onclick="submitWordEntry()">下一步</button>
    `;
    return;
  }

  if (tool === 'queryWord') {
    panel.innerHTML = `
      <div class="parent-panel-head">
        <strong>查询单词</strong>
        <button type="button" onclick="closeParentTool()" aria-label="关闭">×</button>
      </div>
      <div class="parent-inline-form">
        <input id="parentSearchWordInput" type="text" placeholder="输入英文单词" onkeydown="if(event.key==='Enter')searchParentWord()" />
        <button class="btn btn-secondary btn-small" type="button" onclick="searchParentWord()">查询</button>
      </div>
      <div id="parentWordResult" class="parent-result-empty">输入一个单词，只查看它在当前孩子词库里的状态。</div>
    `;
    return;
  }

  if (tool === 'editWords') {
    panel.innerHTML = `
      <div class="parent-panel-head">
        <strong>编辑词库</strong>
        <button type="button" onclick="closeParentTool()" aria-label="关闭">×</button>
      </div>
      <div class="parent-help">单词管理 → 单词列表 → 点击单词进入编辑。</div>
      <label class="parent-field parent-word-filter">
        <span>按状态筛选</span>
        <select id="parentWordStatusFilter" onchange="loadParentWordLibrary(1)">
          <option value="">全部状态</option>
          ${STATUS_OPTIONS.map(status => `<option value="${status}">${STATUS_LABELS[status]}</option>`).join('')}
        </select>
      </label>
      <div id="parentWordLibrary" class="parent-result-empty">正在加载词库...</div>
      <div id="parentWordEditor" class="parent-word-editor"></div>
    `;
    resetParentWordLibraryState();
    attachParentWordLibraryScroll();
    loadParentWordLibrary(1, { reset: true });
    return;
  }
  if (tool === 'learningSettings') {
    panel.innerHTML = `
      <div class="parent-panel-head">
        <strong>学习设置</strong>
        <button type="button" onclick="closeParentTool()" aria-label="关闭">×</button>
      </div>
      <div id="parentSettingsContent" class="parent-result-empty">正在加载学习设置...</div>
    `;
    loadParentLearningSettings();
    return;
  }

  if (tool === 'resetChildPassword') {
    panel.innerHTML = `
      <div class="parent-panel-head">
        <strong>重置孩子密码</strong>
        <button type="button" onclick="closeParentTool()" aria-label="关闭">×</button>
      </div>
      <label class="parent-field">
        <span>新密码</span>
        <input id="parentResetChildPassword" type="password" autocomplete="new-password" placeholder="至少 4 位" />
      </label>
      <label class="parent-field">
        <span>再次输入</span>
        <input id="parentResetChildPasswordConfirm" type="password" autocomplete="new-password" placeholder="再输一次新密码" onkeydown="if(event.key==='Enter')resetChildPassword()" />
      </label>
      <div class="parent-help">只会重置当前孩子 ${escapeHtml(state.user)} 的登录密码；家长身份会由后端再次校验。</div>
      <button class="btn btn-primary btn-small" type="button" onclick="resetChildPassword()">确认重置</button>
    `;
  }
}

async function resetChildPassword() {
  if (!state.user) {
    showToast('请先登录用户', 'error');
    return;
  }
  if (!state.parentAuth?.parentUsername || !state.parentAuth?.password) {
    state.parentAccess = false;
    state.parentAuth = null;
    openParentConsole();
    showToast('请先重新完成家长验证', 'info');
    return;
  }
  const newPassword = $('parentResetChildPassword')?.value || '';
  const confirmPassword = $('parentResetChildPasswordConfirm')?.value || '';
  if (newPassword.length < 4) {
    showToast('新密码至少需要 4 位', 'error');
    return;
  }
  if (newPassword !== confirmPassword) {
    showToast('两次输入的新密码不一致', 'error');
    return;
  }
  showLoading('正在重置孩子密码...');
  try {
    if (!DEMO_MODE) {
      await api('/api/auth/parent/reset-child-password', {
        method: 'POST',
        body: JSON.stringify({
          user: state.user,
          parentUsername: state.parentAuth.parentUsername,
          parentPassword: state.parentAuth.password,
          newPassword,
        })
      });
    }
    $('parentResetChildPassword').value = '';
    $('parentResetChildPasswordConfirm').value = '';
    showToast('孩子密码已重置', 'success');
  } catch (error) {
    showToast('重置失败: ' + normalizeApiError(error).message, 'error');
  } finally {
    hideLoading();
  }
}

function closeParentTool() {
  const panel = getParentToolPanel();
  if (!panel) return;
  panel.style.display = 'none';
  panel.innerHTML = '';
}

function parseParentWordEntries(value) {
  const raw = String(value || '');
  return Array.from(new Map(raw
    .split(/\n+/)
    .flatMap(line => line.includes('|') ? [line] : line.split(/[,，;；]+/))
    .map(item => item.trim())
    .filter(Boolean)
    .map(item => {
      const [wordPart, ...meaningParts] = item.split('|');
      const word = String(wordPart || '').trim().replace(/\s+/g, ' ').toLowerCase();
      const cnMeaning = meaningParts.join('|').trim();
      return { word, cnMeaning };
    })
    .filter(entry => entry.word)
    .map(entry => [`${entry.word}|${entry.cnMeaning}`, entry])
  ).values());
}

function parseParentWordsInput(value) {
  return parseParentWordEntries(value).map(entry => entry.word);
}

function getWordEntryDuplicatePanel() {
  return $('parentWordsInput') ? $('parentWordEntryDuplicatePanel') : $('studentWordEntryDuplicatePanel');
}

function getWordEntryEndpoint() {
  return $('parentWordsInput') ? '/api/admin/addWords' : '/api/words';
}

function renderDuplicateWordConfirmation() {
  showToast('请从词义列表选择要学习的具体意思', 'info');
  return lookupSelectedSenses();
}

function clearDuplicateWordConfirmation() {
  const panel = getWordEntryDuplicatePanel();
  if (panel) { panel.innerHTML = ''; delete panel._senseBatch; delete panel._dictionarySenses; }
}

function buildSelectedSenseEntries(word, senses, selectedIndexes) {
  const normalizedWord = String(word || '').trim().toLowerCase();
  const selected = new Set((selectedIndexes || []).map(Number));
  if (!normalizedWord || !selected.size) return [];
  return (senses || []).flatMap((sense, index) => {
    if (!selected.has(index)) return [];
    const meaning = String(sense?.definition || '').trim();
    const cnMeaning = String(sense?.cnMeaning || '').trim();
    if (!meaning || !sense.selectionToken || !/^[\u3400-\u9fff，、；（）·]{1,20}$/.test(cnMeaning)) return [];
    return [{ word: normalizedWord, selectionToken: sense.selectionToken }];
  });
}

function shouldChooseDictionarySenses(entries) {
  return Array.isArray(entries) && entries.length > 0 && entries.every(entry => !entry.meaning && !entry.cnMeaning);
}

function validateWordEntryFormat(entries) {
  if (entries.some(entry => entry.meaning || entry.cnMeaning)) {
    showToast('请只输入英文单词或短语，再从列表选择具体词义；不支持手写释义。', 'warn');
    return false;
  }
  if (entries.length > 50) { showToast('每批最多输入 50 个单词或短语', 'warn'); return false; }
  const invalid = entries.filter(entry => {
    const word = String(entry?.word || '');
    return !/^(?:[a-z]+(?:[ '-][a-z]+)*|-[a-z]+)$/i.test(word);
  });
  if (!invalid.length) return true;
  const examples = invalid.slice(0, 3).map(entry => String(entry.word).slice(0, 30)).join('、');
  showToast(`“${examples}”不是有效的英文输入。请填写英文单词或短语，然后选择具体词义。`, 'warn');
  return false;
}

async function submitWordEntry() {
  return lookupSelectedSenses();
}

async function lookupSelectedSenses() {
  const input = $('parentWordsInput') || $('studentWordsInput');
  const entries = parseParentWordEntries(input?.value);
  if (!validateWordEntryFormat(entries)) return;
  if (!entries.length) { showToast('请先输入英文单词或短语', 'warn'); return; }
  const host = getWordEntryDuplicatePanel(), user = state.user;
  if (!host) return;
  const key = entries.map(entry => entry.word).join('\n');
  const previous = host._senseBatch;
  if (previous?.loading || previous?.saving) return;
  const batch = previous?.user === user && previous.key === key ? previous : {
    user, key, items: entries.map(entry => previous?.user === user
      ? previous.items.find(item => item.word === entry.word) || { word: entry.word, senses: [], selected: [] }
      : { word: entry.word, senses: [], selected: [] })
  };
  host._senseBatch = batch; batch.loading = true;
  showLoading('正在查询词义...');
  try {
    const pendingItems = batch.items.filter(item => !item.senses.length);
    const concurrency = Math.min(2, pendingItems.length || 1);
    let cursor = 0;
    const worker = async () => {
      while (cursor < pendingItems.length) {
        const item = pendingItems[cursor++];
        if (state.user !== user || getWordEntryDuplicatePanel() !== host || host._senseBatch !== batch) return;
        try {
          const data = await api('/api/word-senses?word=' + encodeURIComponent(item.word));
          if (state.user !== user || getWordEntryDuplicatePanel() !== host || host._senseBatch !== batch) return;
          item.suggestedWord = data?.suggestion?.word || '';
          const senses = item.suggestedWord ? data.suggestion.senses : data?.senses;
          item.senses = (Array.isArray(senses) ? senses : []).filter(sense => sense.selectionToken && /^[\u3400-\u9fff，、；（）·]{1,20}$/.test(String(sense.cnMeaning || '').trim()));
          if (!item.senses.length) throw new Error('暂未找到可选词义');
          item.error = '';
        } catch (error) {
          item.suggestedWord = '';
          item.error = normalizeApiError(error).code === 'DICTIONARY_SENSES_NOT_FOUND'
            ? '未找到可靠的词义或拼写建议，请检查输入' : '词义查询失败，请重试';
        }
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
  } finally {
    batch.loading = false;
    if (state.user === user && getWordEntryDuplicatePanel() === host && host._senseBatch === batch) renderEntrySenseBatch(host);
    hideLoading();
  }
}

function renderEntrySenseBatch(host) {
  const batch = host._senseBatch;
  host.innerHTML = '<div class="sense-picker"><p>每个单词至少选择一个要学习的意思。</p>' + batch.items.map((item, wordIndex) =>
    '<fieldset class="duplicate-word-card"><legend>' + escapeHtml(item.word) + '</legend>' +
    (item.suggestedWord ? '<p role="alert">你想录入的是 <strong>' + escapeHtml(item.suggestedWord) + '</strong> 吗？如是，请选择下面的词义并确认。如需换词，请修改输入后重新查询。</p>' : '') +
    (item.error ? '<p role="alert">' + escapeHtml(item.error) + '</p>' : '') +
    item.senses.map((sense, index) => renderDictionarySenseOption(sense, index, wordIndex, item.selected.includes(index))).join('') + '</fieldset>'
  ).join('') + (batch.items.some(item => item.error) ? '<button type="button" class="btn btn-secondary btn-small" onclick="lookupSelectedSenses()">重试未查到的词</button>' : '') +
    '<button type="button" class="btn btn-primary btn-small" onclick="submitSelectedSenses()">确认录入所选词义</button></div>';
}

function setEntrySense(wordIndex, senseIndex, checked) {
  const batch = getWordEntryDuplicatePanel()?._senseBatch;
  if (!batch || batch.user !== state.user || batch.saving) return;
  const item = batch.items[wordIndex];
  if (!item?.senses[senseIndex]) return;
  item.selected = checked ? Array.from(new Set([...item.selected, senseIndex])) : item.selected.filter(index => index !== senseIndex);
}

function renderDictionarySenseOption(sense, index, wordIndex = 0, checked = false) {
  const posLabels = { noun: '名词', verb: '动词', adjective: '形容词', adverb: '副词', preposition: '介词', pronoun: '代词', conjunction: '连词', interjection: '感叹词', determiner: '限定词', phrase: '短语' };
  const note = String(sense.usageNote || '').trim();
  const chineseNote = /^[\u3400-\u9fff，。、“”；：（）·？！\s]{1,60}$/.test(note) ? note : '';
  const explanation = [posLabels[sense.partOfSpeech], chineseNote].filter(Boolean).join(' · ');
  const example = sense.example && sense.exampleCN
    ? `<p class="sense-example">${escapeHtml(sense.example)}<br>${escapeHtml(sense.exampleCN)}</p>`
    : '<p class="sense-example">此义项暂未提供例句。</p>';
  return `<div class="sense-option-row"><label class="sense-option"><input type="checkbox" data-selected-sense="${index}" ${checked ? 'checked' : ''} onchange="setEntrySense(${wordIndex}, ${index}, this.checked)" /><span>${escapeHtml(sense.cnMeaning)}</span></label>${example}${explanation ? `<details class="sense-explanation"><summary>查看义项说明</summary><p>${escapeHtml(explanation)}</p></details>` : ''}</div>`;
}

async function submitSelectedSenses() {
  const host = getWordEntryDuplicatePanel(), batch = host?._senseBatch;
  const input = $('parentWordsInput') || $('studentWordsInput');
  const current = parseParentWordEntries(input?.value);
  if (!validateWordEntryFormat(current)) return;
  if (!batch || batch.user !== state.user || current.map(entry => entry.word).join('\n') !== batch.key) {
    showToast('输入已变更，请重新查询并选择词义', 'warn'); return;
  }
  if (batch.loading || batch.saving) return;
  const entries = [];
  for (const item of batch.items) {
    const selected = buildSelectedSenseEntries(item.suggestedWord || item.word, item.senses, item.selected);
    if (!selected.length) { showToast('请为 ' + item.word + ' 选择至少一个具体词义', 'warn'); return; }
    entries.push(...selected);
  }
  batch.saving = true; showLoading('正在录入所选词义...');
  try {
    const result = await api(getWordEntryEndpoint(), { method: 'POST', timeoutMs: 90000,
      body: JSON.stringify({ targetUser: batch.user, words: entries }) });
    if (!isParentWordSubmissionSuccessful(result)) throw new Error(result?.error || '录入未完成，请重试');
    if (state.user !== batch.user || getWordEntryDuplicatePanel() !== host) return;
    showToast(buildParentWordCooldownNotice(result.count), 'success');
    if (parseParentWordEntries(input.value).map(entry => entry.word).join('\n') === batch.key) input.value = '';
    clearDuplicateWordConfirmation(); loadStats(batch.user);
  } catch (error) {
    if (state.user === batch.user && getWordEntryDuplicatePanel() === host) {
      const normalized = normalizeApiError(error);
      if (normalized.code === 'SELECTED_SENSE_REQUIRED') {
        for (const item of batch.items) { item.senses = []; item.selected = []; item.error = '词义选择已失效，请重新查询'; }
        renderEntrySenseBatch(host);
      }
      showToast('录入失败: ' + normalized.message, 'error');
    }
  } finally { batch.saving = false; hideLoading(); }
}

async function submitParentWords() {
  return lookupSelectedSenses();
}

async function searchParentWord() {
  const word = $('parentSearchWordInput')?.value.trim();
  const resultEl = $('parentWordResult');
  if (!word) {
    showToast('请输入要查询的单词', 'warn');
    return;
  }
  if (!resultEl) return;
  resultEl.textContent = '正在查询...';
  try {
    const data = DEMO_MODE
      ? { exists: true, word, meaning: 'demo meaning', cnMeaning: '演示释义', pos: 'n.', context: `A demo sentence uses ${word}.`, status: 'Pending' }
      : await api(`/api/word?userId=${encodeURIComponent(state.user)}&word=${encodeURIComponent(word)}`);
    if (!data || data.exists === false) {
      resultEl.innerHTML = `<div class="parent-result-empty">没有找到 ${escapeHtml(word)}，可以先在“录入单词”里添加。</div>`;
      return;
    }
    const cnMeaning = data.cnMeaning || data.CN_Meaning || '暂无中文释义';
    const meaning = data.meaning || data.Meaning || '暂无英文释义';
    const pos = data.pos || data.POS || '';
    const context = data.context || data.Context || '';
    resultEl.innerHTML = `
      <div class="parent-word-query-card">
        <div class="parent-word-query-head">
          <strong>${escapeHtml(data.word || word)}</strong>
          <span class="parent-word-status">${escapeHtml(formatWordStatus(data.status || data.Status || 'Pending'))}</span>
        </div>
        <dl class="parent-word-detail-list">
          <div><dt>中文释义</dt><dd>${escapeHtml(cnMeaning)}</dd></div>
          <div><dt>英文释义</dt><dd>${escapeHtml(meaning)}</dd></div>
          ${pos ? `<div><dt>词性</dt><dd>${escapeHtml(pos)}</dd></div>` : ''}
          ${context ? `<div><dt>例句</dt><dd>${escapeHtml(context)}</dd></div>` : ''}
        </dl>
      </div>
    `;
  } catch (error) {
    resultEl.innerHTML = `<div class="parent-result-empty">查询失败：${escapeHtml(normalizeApiError(error).message)}</div>`;
  }
}

function parentWordDomId(recordId) {
  return String(recordId || '').replace(/[^a-zA-Z0-9_-]/g, '_');
}

function getParentWordStatusFilter() {
  const status = $('parentWordStatusFilter')?.value || '';
  return STATUS_OPTIONS.includes(status) ? status : '';
}

function parentWordStatusOptions(currentStatus) {
  if (currentStatus === 'Recognized') currentStatus = 'Consolidating';
  const selectedStatus = STATUS_OPTIONS.includes(currentStatus) ? currentStatus : 'Pending';
  return STATUS_OPTIONS.map(status => `<option value="${status}" ${status === selectedStatus ? 'selected' : ''}>${escapeHtml(STATUS_LABELS[status])}</option>`).join('');
}

function resetParentWordLibraryState() {
  parentWordLibraryState.selectedIds = new Set();
  parentWordLibraryState.paginationDirty = false;
  parentWordLibraryState.page = 1;
  parentWordLibraryState.total = 0;
  parentWordLibraryState.totalPages = 1;
  parentWordLibraryState.words = [];
  parentWordLibraryState.hasMore = true;
  parentWordLibraryState.loadedPages = new Set();
}

function attachParentWordLibraryScroll() {
  if (parentWordLibraryState.scrollAttached || typeof window === 'undefined') return;
  window.addEventListener('scroll', handleParentWordLibraryScroll, { passive: true });
  parentWordLibraryState.scrollAttached = true;
}

function handleParentWordLibraryScroll() {
  const libraryEl = $('parentWordLibrary');
  if (!libraryEl || parentWordLibraryState.loading || parentWordLibraryState.deleting || parentWordLibraryState.paginationDirty || !parentWordLibraryState.hasMore) return;
  const viewportBottom = window.scrollY + window.innerHeight;
  const documentBottom = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
  if (viewportBottom < documentBottom - 320) return;
  loadParentWordLibrary(parentWordLibraryState.page + 1, { append: true });
}

async function loadParentWordLibrary(page = 1, options = {}) {
  const libraryEl = $('parentWordLibrary');
  if (!libraryEl) return;
  const append = Boolean(options.append);
  const reset = options.reset !== undefined ? Boolean(options.reset) : !append && Number(page) <= 1;
  if (parentWordLibraryState.loading || parentWordLibraryState.deleting) return;
  if (reset) resetParentWordLibraryState();
  if (!reset && (!parentWordLibraryState.hasMore || parentWordLibraryState.loadedPages.has(Number(page)))) return;
  if (!append) libraryEl.textContent = '正在加载词库...';
  parentWordLibraryState.loading = true;
  const statusFilter = getParentWordStatusFilter();
  try {
    const pageSize = 20;
    const data = DEMO_MODE
      ? (() => {
          const allWords = DEMO_WORDS.map((item, index) => ({
            recordId: `demo-${index}`,
            word: item.word,
            cnMeaning: item.cn,
            meaning: item.meaning,
            pos: item.pos,
            context: item.context,
            status: index % 4 === 0 ? 'Mastered' : index % 4 === 1 ? 'Recognized' : index % 4 === 2 ? 'Consolidating' : 'Pending',
          }));
          const visibleWords = allWords.filter(item => !parentWordLibraryState.demoDeletedIds.has(item.recordId));
          const words = statusFilter ? visibleWords.filter(item => (item.status === 'Recognized' ? 'Consolidating' : item.status) === statusFilter) : visibleWords;
          const total = words.length;
          const totalPages = Math.max(1, Math.ceil(total / pageSize));
          const safePage = Math.min(Math.max(1, Number(page) || 1), totalPages);
          const start = (safePage - 1) * pageSize;
          return { words: words.slice(start, start + pageSize), page: safePage, pageSize, total, totalPages };
        })()
      : await api(`/api/admin/words?userId=${encodeURIComponent(state.user)}&page=${encodeURIComponent(page)}&pageSize=${encodeURIComponent(pageSize)}${statusFilter ? `&status=${encodeURIComponent(statusFilter)}` : ''}`);
    const incomingWords = Array.isArray(data?.words) ? data.words : [];
    const mergedWords = reset
      ? mergeParentWordPages([], incomingWords)
      : mergeParentWordPages(parentWordLibraryState.words, incomingWords);
    const loadedPage = Number(data?.page || page || 1);
    parentWordLibraryState.page = loadedPage;
    parentWordLibraryState.pageSize = Number(data?.pageSize || 20);
    parentWordLibraryState.total = Number(data?.total || mergedWords.length);
    parentWordLibraryState.totalPages = Number(data?.totalPages || loadedPage || 1);
    parentWordLibraryState.hasMore = loadedPage < parentWordLibraryState.totalPages && incomingWords.length > 0;
    parentWordLibraryState.loadedPages.add(loadedPage);
    parentWordLibraryState.words = mergedWords;
    parentWordLibraryState.loading = false;
    renderParentWordLibrary({ ...data, page: loadedPage, words: mergedWords, total: parentWordLibraryState.total, totalPages: parentWordLibraryState.totalPages });
  } catch (error) {
    if (!append) libraryEl.innerHTML = `<div class="parent-result-empty">加载词库失败：${escapeHtml(normalizeApiError(error).message)}</div>`;
    const editorEl = $('parentWordEditor');
    if (editorEl && !append) editorEl.innerHTML = '';
  } finally {
    parentWordLibraryState.loading = false;
  }
}
function formatParentWordEnteredAt(item) {
  const raw = item?.entered_at || item?.recordTime || item?.Record_Time;
  if (!raw) return '时间未知';
  const date = new Date(raw);
  if (!Number.isFinite(date.getTime())) return '时间未知';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const value = type => parts.find(part => part.type === type)?.value || '';
  return '录入于 ' + value('year') + '-' + value('month') + '-' + value('day') + ' ' + value('hour') + ':' + value('minute');
}
function updateParentWordSelectionControls() {
  const selected = parentWordLibraryState.selectedIds || new Set();
  const busy = parentWordLibraryState.deleting;
  const count = $('parentWordSelectionCount');
  if (count) count.textContent = '已选 ' + selected.size + ' 个词义';
  const remove = $('parentWordBulkDelete');
  if (remove) remove.disabled = busy || selected.size === 0;
  const all = $('parentWordSelectAll');
  const ids = parentWordLibraryState.words.map(parentWordRecordId).filter(Boolean);
  if (all) {
    all.checked = ids.length > 0 && ids.every(id => selected.has(id));
    all.indeterminate = selected.size > 0 && !all.checked;
    all.disabled = busy || ids.length === 0;
  }
  const library = $('parentWordLibrary');
  library?.querySelectorAll?.('[data-parent-word-select]').forEach(input => {
    input.checked = selected.has(input.dataset.parentWordSelect);
    input.disabled = busy;
  });
  library?.querySelectorAll?.('button, select').forEach(control => {
    control.disabled = busy || (control.id === 'parentWordBulkDelete' && selected.size === 0);
  });
  const filter = $('parentWordStatusFilter');
  if (filter) filter.disabled = busy;
}
function toggleParentWordSelection(recordId, checked) {
  if (parentWordLibraryState.deleting) return;
  if (!parentWordLibraryState.words.some(item => parentWordRecordId(item) === recordId)) return;
  if (!parentWordLibraryState.selectedIds) parentWordLibraryState.selectedIds = new Set();
  if (checked) parentWordLibraryState.selectedIds.add(recordId);
  else parentWordLibraryState.selectedIds.delete(recordId);
  updateParentWordSelectionControls();
}
function selectAllLoadedParentWords(checked) {
  if (parentWordLibraryState.deleting) return;
  parentWordLibraryState.selectedIds = checked
    ? new Set(parentWordLibraryState.words.map(parentWordRecordId).filter(Boolean)) : new Set();
  updateParentWordSelectionControls();
}
async function deleteSelectedParentWords() {
  if (parentWordLibraryState.deleting || parentWordLibraryState.loading) return;
  const ids = [...(parentWordLibraryState.selectedIds || [])];
  if (!ids.length) return;
  if (!window.confirm('确定删除所选 ' + ids.length + ' 个词义吗？删除后不再出新题，历史成绩和答题记录会保留。')) return;
  const owner = state.user;
  parentWordLibraryState.deleting = true;
  updateParentWordSelectionControls();
  showLoading('正在删除所选词义...');
  let completed = 0;
  try {
    for (let offset = 0; offset < ids.length; offset += 100) {
      const recordIds = ids.slice(offset, offset + 100);
      if (state.user !== owner) throw new Error('账号已切换，请刷新词库');
      if (!DEMO_MODE) {
        const response = await api('/api/admin/words/delete', {
          method: 'POST', body: JSON.stringify({userId: owner, recordIds}),
        });
        if (response?.success !== true) throw new Error('删除未确认，请重试');
        if (state.user !== owner) throw new Error('账号已切换，请刷新词库');
      } else {
        recordIds.forEach(id => parentWordLibraryState.demoDeletedIds.add(id));
      }
      recordIds.forEach(id => parentWordLibraryState.selectedIds.delete(id));
      parentWordLibraryState.words = parentWordLibraryState.words.filter(item => !recordIds.includes(parentWordRecordId(item)));
      parentWordLibraryState.total = Math.max(0, parentWordLibraryState.total - recordIds.length);
      parentWordLibraryState.paginationDirty = true;
      completed += recordIds.length;
    }
    parentWordLibraryState.deleting = false;
    // Deletion changes server page offsets; restart instead of skipping records.
    await loadParentWordLibrary(1, {reset: true});
    showToast('已删除 ' + completed + ' 个词义，历史记录已保留', 'success');
    loadStats(owner);
  } catch (error) {
    if (completed) renderParentWordLibrary({...parentWordLibraryState});
    showToast((completed ? '已删除 ' + completed + ' 个，其余未完成：' : '删除失败：') + normalizeApiError(error).message, 'error');
  } finally {
    parentWordLibraryState.deleting = false;
    updateParentWordSelectionControls();
    hideLoading();
  }
}
function renderParentWordLibrary(data) {
  const libraryEl = $('parentWordLibrary');
  if (!libraryEl) return;
  const words = Array.isArray(data?.words) ? data.words : [];
  const page = Number(data?.page || 1);
  const totalPages = Number(data?.totalPages || 1);
  const total = Number(data?.total || words.length);
  parentWordLibraryState.page = page;
  parentWordLibraryState.pageSize = Number(data?.pageSize || parentWordLibraryState.pageSize || 20);
  parentWordLibraryState.total = total;
  parentWordLibraryState.totalPages = totalPages;
  parentWordLibraryState.hasMore = page < totalPages;
  const editorEl = $('parentWordEditor');
  if (editorEl) editorEl.innerHTML = '';
  if (!words.length) {
    libraryEl.innerHTML = '<div class="parent-result-empty">当前筛选条件下没有单词。</div>';
    return;
  }
  const rows = words.map(item => {
    const recordId = parentWordRecordId(item);
    const storedStatus = item.status || item.Status || 'Pending';
    const currentStatus = storedStatus === 'Recognized' ? 'Consolidating' : storedStatus;
    const word = item.word || item.Word || '';
    const actionArg = escapeHtml(JSON.stringify(recordId));
    return `
      <div class="parent-word-list-item" data-record-id="${escapeHtml(recordId)}">
        <input class="parent-word-checkbox" type="checkbox" data-parent-word-select="${escapeHtml(recordId)}" aria-label="选择 ${escapeHtml(word)}：${escapeHtml(item.cnMeaning || item.meaning || '')}" onchange="toggleParentWordSelection(${actionArg}, this.checked)" ${parentWordLibraryState.selectedIds?.has(recordId) ? 'checked' : ''}>
        <button class="parent-word-list-main" type="button" onclick="openParentWordEditor(${actionArg}, ${page})">
          <div class="parent-word-main">
            <div class="parent-word-title"><strong>${escapeHtml(word)}</strong><span class="parent-word-entered-at">${escapeHtml(formatParentWordEnteredAt(item))}</span></div>
            <small>${escapeHtml(item.cnMeaning || item.CN_Meaning || item.meaning || item.Meaning || '暂无释义')}</small>
          </div>
        </button>
        <div class="parent-word-list-actions">
          <button class="btn btn-secondary btn-small" type="button" onclick="openParentWordEditor(${actionArg}, ${page})">编辑</button>
          <button class="btn btn-danger btn-small" type="button" onclick="deleteParentWord(${actionArg})">删除</button>
          <select class="parent-word-status-select" aria-label="修改 ${escapeHtml(word)} 状态" data-record-id="${escapeHtml(recordId)}" data-previous-status="${escapeHtml(currentStatus)}" onchange="saveParentWordStatusFromList(this)">
            ${parentWordStatusOptions(currentStatus)}
          </select>
        </div>
      </div>
    `;
  }).join('');
  libraryEl.innerHTML = `
    <div class="parent-word-library">
      <div class="parent-word-library-head">
        <strong>共 ${escapeHtml(total)} 个单词</strong>
        <span>${parentWordLibraryState.loading ? '正在加载...' : (parentWordLibraryState.hasMore ? '向下滚动加载更多' : '已加载全部')}</span>
      </div>
      <div class="parent-word-bulk-toolbar">
        <label><input id="parentWordSelectAll" type="checkbox" onchange="selectAllLoadedParentWords(this.checked)"> 全选已加载</label>
        <span id="parentWordSelectionCount" aria-live="polite">已选 0 个词义</span>
        <button id="parentWordBulkDelete" class="btn btn-danger btn-small" type="button" onclick="deleteSelectedParentWords()" disabled>删除所选</button>
        <button class="btn btn-secondary btn-small" type="button" onclick="loadParentWordLibrary(1, {reset:true})">刷新列表</button>
      </div>
      ${rows}
      <div class="parent-word-load-status" aria-live="polite">${parentWordLibraryState.loading ? '正在加载更多单词...' : (parentWordLibraryState.hasMore ? '继续向下拖动以加载更多' : '没有更多单词')}</div>
    </div>
  `;
  updateParentWordSelectionControls();
}


async function saveParentWordStatusFromList(selectEl) {
  const recordId = selectEl?.dataset?.recordId || '';
  const status = STATUS_OPTIONS.includes(selectEl?.value) ? selectEl.value : '';
  if (!recordId || !status) return;
  const previousStatus = STATUS_OPTIONS.includes(selectEl?.dataset?.previousStatus) ? selectEl.dataset.previousStatus : '';
  selectEl.disabled = true;
  try {
    if (!DEMO_MODE) {
      await api('/api/word', {
        method: 'PUT',
        body: JSON.stringify({ userId: state.user, recordId, status })
      });
    }
    const item = parentWordLibraryState.words.find(wordItem => {
      const itemRecordId = wordItem.recordId || wordItem.id || wordItem.record_id || '';
      return itemRecordId === recordId;
    });
    if (item) {
      item.status = status;
      item.Status = status;
    }
    selectEl.dataset.previousStatus = status;
    showToast(`状态已更新为${formatWordStatus(status)}`, 'success');
    const activeFilter = getParentWordStatusFilter();
    if (activeFilter && activeFilter !== status) {
      await loadParentWordLibrary(1, { reset: true });
    } else {
      loadStats(state.user);
    }
  } catch (error) {
    if (previousStatus) selectEl.value = previousStatus;
    showToast('状态保存失败: ' + normalizeApiError(error).message, 'error');
  } finally {
    selectEl.disabled = false;
  }
}

async function openParentWordEditor(recordId, page = parentWordLibraryState.page) {
  const editorEl = $('parentWordEditor');
  if (!editorEl) return;
  const cached = parentWordLibraryState.words.find(item => {
    const itemRecordId = item.recordId || item.id || item.record_id || '';
    return itemRecordId === recordId;
  });
  let item = cached;
  if (!item && recordId && !DEMO_MODE) {
    editorEl.innerHTML = '<div class="parent-result-empty">正在加载单词详情...</div>';
    item = await api(`/api/word?recordId=${encodeURIComponent(recordId)}`);
  }
  if (!item || item.exists === false) {
    editorEl.innerHTML = '<div class="parent-result-empty">没有找到这条单词记录。</div>';
    return;
  }
  parentWordLibraryState.page = Number(page) || parentWordLibraryState.page || 1;
  const word = item.word || item.Word || '';
  const meaning = item.meaning || item.Meaning || '';
  const cnMeaning = item.cnMeaning || item.CN_Meaning || '';
  const pos = item.pos || item.POS || '';
  const context = item.context || item.Context || '';
  const currentStatus = item.status || item.Status || 'Pending';
  const statusOptions = parentWordStatusOptions(currentStatus);
  editorEl.innerHTML = `
    <div class="parent-word-editor-card">
      <div class="parent-word-editor-head">
        <strong>编辑单词：${escapeHtml(word)}</strong>
        <button class="btn btn-secondary btn-small" type="button" onclick="$('parentWordEditor').innerHTML=''">返回列表</button>
      </div>
      <input id="parentEditRecordId" type="hidden" value="${escapeHtml(recordId)}" />
      <label class="parent-field">
        <span>单词</span>
        <input id="parentEditWord" type="text" value="${escapeHtml(word)}" />
      </label>
      <label class="parent-field">
        <span>状态</span>
        <select id="parentEditStatus">${statusOptions}</select>
      </label>
      <label class="parent-field">
        <span>中文释义</span>
        <input id="parentEditCnMeaning" readonly type="text" value="${escapeHtml(cnMeaning)}" />
      </label>
      <label class="parent-field">
        <span>英文释义</span>
        <input id="parentEditMeaning" readonly type="text" value="${escapeHtml(meaning)}" />
      </label>
      <label class="parent-field">
        <span>词性</span>
        <input id="parentEditPos" type="text" value="${escapeHtml(pos)}" />
      </label>
      <label class="parent-field">
        <span>例句</span>
        <textarea id="parentEditContext" rows="3">${escapeHtml(context)}</textarea>
      </label>
      <button class="btn btn-primary btn-small" type="button" onclick="saveParentWord()">保存修改</button>
    </div>
  `;
}
async function saveParentWord() {
  const word = $('parentEditWord')?.value.trim();
  if (!word) {
    showToast('单词不能为空', 'warn');
    return;
  }
  showLoading('正在保存...');
  try {
    if (!DEMO_MODE) {
      await api('/api/word', {
        method: 'PUT',
        body: JSON.stringify({
          userId: state.user,
          recordId: $('parentEditRecordId')?.value || undefined,
          word,
          pos: $('parentEditPos')?.value || '',
          context: $('parentEditContext')?.value || '',
          status: $('parentEditStatus')?.value || undefined
        })
      });
    }
    showToast('已保存单词记录', 'success');
    await loadParentWordLibrary(1, { reset: true });
    loadStats(state.user);
  } catch (error) {
    showToast('保存失败: ' + normalizeApiError(error).message, 'error');
  } finally {
    hideLoading();
  }
}

async function deleteParentWord(recordId) {
  const stableRecordId = String(recordId || '');
  if (!stableRecordId) {
    showToast('缺少单词释义记录编号，无法删除', 'error');
    return;
  }
  if (parentWordLibraryState.deleting || parentWordLibraryState.loading) return;
  if (!window.confirm('确定删除这个单词释义吗？其他同拼写释义不会受影响，历史成绩和答题记录会保留。')) return;
  parentWordLibraryState.deleting = true;
  updateParentWordSelectionControls();
  showLoading('正在删除单词释义...');
  try {
    if (!DEMO_MODE) {
      await api(`/api/word?recordId=${encodeURIComponent(stableRecordId)}&userId=${encodeURIComponent(state.user || '')}`, {
        method: 'DELETE',
      });
    } else {
      parentWordLibraryState.demoDeletedIds.add(stableRecordId);
    }
    parentWordLibraryState.selectedIds?.delete(stableRecordId);
    parentWordLibraryState.words = parentWordLibraryState.words.filter(item => parentWordRecordId(item) !== stableRecordId);
    parentWordLibraryState.total = Math.max(0, parentWordLibraryState.total - 1);
    renderParentWordLibrary({
      words: parentWordLibraryState.words,
      page: parentWordLibraryState.page,
      pageSize: parentWordLibraryState.pageSize,
      total: parentWordLibraryState.total,
      totalPages: parentWordLibraryState.totalPages,
    });
    parentWordLibraryState.deleting = false;
    await loadParentWordLibrary(1, {reset: true});
    showToast('单词释义已删除，历史记录已保留', 'success');
    loadStats(state.user);
  } catch (error) {
    showToast('删除失败：' + normalizeApiError(error).message, 'error');
  } finally {
    parentWordLibraryState.deleting = false;
    updateParentWordSelectionControls();
    hideLoading();
  }
}
const LEVEL_CHANGE_COOLDOWN_DAYS = 7;
let activeLevelChangeDialogCleanup = null;

function formatNextLevelChangeMonthDay(timestampMs) {
  const numeric = Number(timestampMs);
  if (!Number.isFinite(numeric) || numeric <= 0) return '';
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(new Date(numeric));
  const monthPart = parts.find(part => part.type === 'month')?.value;
  const dayPart = parts.find(part => part.type === 'day')?.value;
  const month = Number(monthPart);
  const day = Number(dayPart);
  if (!Number.isFinite(month) || !Number.isFinite(day) || month <= 0 || day <= 0) return '';
  return `${month}月${day}号`;
}

function closeLevelChangeConfirmDialog() {
  if (typeof activeLevelChangeDialogCleanup === 'function') {
    const cleanup = activeLevelChangeDialogCleanup;
    activeLevelChangeDialogCleanup = null;
    cleanup(false);
    return;
  }
  const existing = $('levelChangeConfirmDialog');
  if (existing) existing.remove();
}

function confirmParentLearningLevelChange({ nextLevel, nowMs = Date.now() } = {}) {
  closeLevelChangeConfirmDialog();
  const previousActiveElement = document.activeElement;
  const nextTimestamp = Number(nowMs) + LEVEL_CHANGE_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
  const nextDateLabel = formatNextLevelChangeMonthDay(nextTimestamp) || `${LEVEL_CHANGE_COOLDOWN_DAYS}天后`;
  const levelLabel = formatLearningLevel(nextLevel);

  return new Promise(resolve => {
    const dialog = document.createElement('div');
    dialog.id = 'levelChangeConfirmDialog';
    dialog.className = 'pool-exhausted-overlay';
    dialog.innerHTML = `
      <div class="pool-exhausted-dialog" role="dialog" aria-modal="true" aria-labelledby="levelChangeConfirmTitle" aria-describedby="levelChangeConfirmDesc">
        <h2 id="levelChangeConfirmTitle">确认调整难度</h2>
        <p id="levelChangeConfirmDesc">确定将难度调整为「${escapeHtml(levelLabel)}」吗？本次调整后，下次可调整难度的时间是 ${escapeHtml(nextDateLabel)}。</p>
        <div class="pool-exhausted-actions">
          <button class="btn btn-secondary" type="button" data-action="cancel">取消</button>
          <button class="btn btn-primary" type="button" data-action="confirm">确认调整</button>
        </div>
      </div>
    `;

    let settled = false;
    function finish(confirmed) {
      if (settled) return;
      settled = true;
      if (activeLevelChangeDialogCleanup === finish) activeLevelChangeDialogCleanup = null;
      document.removeEventListener('keydown', onKeydown, true);
      dialog.remove();
      if (previousActiveElement && typeof previousActiveElement.focus === 'function') {
        try { previousActiveElement.focus(); } catch {}
      }
      resolve(Boolean(confirmed));
    }

    function onKeydown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
        return;
      }
      if (event.key === 'Backspace') {
        event.preventDefault();
        event.stopPropagation();
      }
    }

    activeLevelChangeDialogCleanup = finish;
    dialog.addEventListener('click', event => {
      if (event.target === dialog) {
        finish(false);
        return;
      }
      const button = event.target?.closest ? event.target.closest('button[data-action]') : null;
      if (!button) return;
      finish(button.dataset.action === 'confirm');
    });
    document.addEventListener('keydown', onKeydown, true);
    document.body.appendChild(dialog);
    const cancelBtn = dialog.querySelector('[data-action="cancel"]');
    if (cancelBtn && typeof cancelBtn.focus === 'function') {
      try { cancelBtn.focus(); } catch {}
    }
  });
}

async function loadParentLearningSettings() {
  const content = $('parentSettingsContent');
  try {
    const settingsData = DEMO_MODE
      ? { settings: { learningLevel: state.level, questionCacheStatus: 'ready' } }
      : await api(`/api/admin/userSettings?userId=${encodeURIComponent(state.user)}`);
    const cacheData = DEMO_MODE
      ? { status: { status: 'ready', totalQuestions: 30 } }
      : await api(`/api/admin/questionCache/status?userId=${encodeURIComponent(state.user)}`, { cache: 'no-store' });
    const settings = settingsData.settings || {};
    if (settings.learningLevel) state.learningSettings = settings;
    const cacheStatus = cacheData.status || {};
    const currentLevel = settings.learningLevel || state.level || DEFAULT_LEVEL;
    const levelLocked = settings.canChangeLevel === false;
    const levelNotice = levelLocked ? '难度每 7 天可调整一次，下次可调整时间：' + (settings.nextLevelChangeAt ? new Date(settings.nextLevelChangeAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '请稍后查看') : '难度每 7 天可调整一次';
    const levelCacheStatus = getLevelCacheStatus(cacheStatus, currentLevel);
    const readyCountForCurrentLevel = getLevelCacheReadyCount(cacheStatus, currentLevel);
    const totalCountForCurrentLevel = Number(levelCacheStatus.total || cacheStatus.totalQuestions || cacheStatus.total || 0);
    const derivedCacheStatus = readyCountForCurrentLevel >= 10 ? 'ready' : (cacheStatus.status || settings.questionCacheStatus || 'unknown');
    const cacheStatusDetail = totalCountForCurrentLevel
      ? `${formatLearningLevel(currentLevel)}已可用 ${readyCountForCurrentLevel}/${totalCountForCurrentLevel} 题`
      : '后端会按学习设置生成题目缓存';
    content.innerHTML = `
      <label class="parent-field">
        <span>题干语言难度</span>
        <select id="parentLearningLevel" data-current-level="${escapeHtml(currentLevel)}" ${levelLocked ? 'disabled' : ''}>
          ${['小学低年级','小学','中学','高中','CET4_6_TOEFL'].map(level => `<option value="${level}" ${level === currentLevel ? 'selected' : ''}>${formatLearningLevel(level)}</option>`).join('')}
        </select>
      </label>
      <small>${escapeHtml(levelNotice)}</small>
      <div class="parent-cache-status">
        <span>题目缓存</span>
        <strong>${escapeHtml(derivedCacheStatus)}</strong>
        <small>${escapeHtml(cacheStatusDetail)}</small>
      </div>
      ${renderQuizDiagnosticsPanel()}
      <div class="parent-actions-row">
        <button class="btn btn-primary btn-small" type="button" onclick="saveParentLearningSettings()" ${levelLocked ? 'disabled' : ''}>保存设置</button>
        <button class="btn btn-secondary btn-small" type="button" onclick="rebuildParentQuestionCache()">重建缓存</button>
      </div>
    `;
  } catch (error) {
    content.innerHTML = `<div class="parent-result-empty">加载失败：${escapeHtml(normalizeApiError(error).message)}</div>`;
  }
}

async function saveParentLearningSettings() {
  const targetUser = state.user;
  const selectEl = $('parentLearningLevel');
  const learningLevel = selectEl?.value || state.level;
  const currentLevel = selectEl?.dataset?.currentLevel || state.learningSettings?.learningLevel || state.level || DEFAULT_LEVEL;
  if (learningLevel && learningLevel !== currentLevel) {
    const confirmed = await confirmParentLearningLevelChange({ nextLevel: learningLevel });
    if (!confirmed || state.user !== targetUser) return;
  }
  showLoading('\u6b63\u5728\u4fdd\u5b58\u8bbe\u7f6e...');
  try {
    let data = {
      settings: {
        ...(state.learningSettings || {}),
        learningLevel,
        questionCacheStatus: 'ready',
      },
    };
    if (!DEMO_MODE) {
      data = await api('/api/admin/userSettings', {
        method: 'PUT',
        body: JSON.stringify({ userId: state.user, learningLevel })
      });
    }

    state.learningSettings = data?.settings || state.learningSettings;
    state.level = state.learningSettings?.learningLevel || learningLevel;
    saveUserDifficulty(state.user, state.level);
    updateLevelButtons();
    const serverNextDate = formatNextLevelChangeMonthDay(data?.settings?.nextLevelChangeAt);

    if (!DEMO_MODE && data?.settings?.questionCacheStatus === 'building') {
      try {
        await requestQuestionCacheRebuild(state.user);
        showToast(
          serverNextDate
            ? `学习难度已保存，下次可调整：${serverNextDate}（新题准备中…）`
            : '\u5b66\u4e60\u96be\u5ea6\u5df2\u4fdd\u5b58\uff0c\u65b0\u96be\u5ea6\u9898\u5e93\u6b63\u5728\u81ea\u52a8\u51c6\u5907\u4e2d\u2026',
          'success'
        );
      } catch (rebuildError) {
        const suffix = serverNextDate ? `（下次可调整：${serverNextDate}）` : '';
        showToast('\u8bbe\u7f6e\u5df2\u4fdd\u5b58' + suffix + '\uff0c\u4f46\u9898\u5e93\u81ea\u52a8\u91cd\u5efa\u5931\u8d25: ' + normalizeApiError(rebuildError).message, 'error');
      }
    } else {
      showToast('\u5b66\u4e60\u8bbe\u7f6e\u5df2\u4fdd\u5b58', 'success');
    }
  } catch (error) {
    const isCooldownError = (error?.status === 409 && error?.payload?.error === 'cooldown') || error?.message === 'cooldown';
    if (isCooldownError) {
      const cooldownDate = formatNextLevelChangeMonthDay(error?.payload?.settings?.nextLevelChangeAt) || '请稍后查看';
      showToast(`距离上次调整未满 7 天，下次可调整时间是 ${cooldownDate}`, 'error');
    } else {
      showToast('\u4fdd\u5b58\u5931\u8d25: ' + normalizeApiError(error).message, 'error');
    }
  } finally {
    await Promise.allSettled([
      loadQuizCacheReadiness(state.user),
      loadParentLearningSettings(),
    ]);
    hideLoading();
  }
}

async function rebuildParentQuestionCache() {
  showLoading('正在重建题目缓存...');
  try {
    if (!DEMO_MODE) {
      await requestQuestionCacheRebuild(state.user);
    }
    showToast('缓存重建已提交', 'success');
  } catch (error) {
    showToast('重建失败: ' + normalizeApiError(error).message, 'error');
    throw error;
  } finally {
    await loadQuizCacheReadiness(state.user);
    await loadParentLearningSettings();
    hideLoading();
  }
}

async function loadStats(user, { showOverlay = true } = {}) {
  if (!user) return;
  if (showOverlay) showLoading('加载统计...');
  try {
    const data = DEMO_MODE
      ? generateDemoStats(user)
      : await api('/api/stats/' + encodeURIComponent(user), { timeoutMs: 12000 });
    const meaningStages = data.meaningStageCounts;
    const total = Number((meaningStages ? data.totalMeanings : data.totalWords) || 0);
    const mastered = Number(meaningStages?.mastered ?? data.masteredWords ?? 0);
    const consolidating = Number(meaningStages?.consolidating ?? (Number(data.consolidatingWords || 0) + Number(data.recognizedWords || 0)));
    const entered = Number(meaningStages?.entered ?? data.unseenWords ?? Math.max(0, total - mastered - consolidating));
    const totalTests = Number(data.totalTests || 0);
    const totalQuestions = Number(data.totalQuestions || 0);
    const correctCount = Number(data.correctCount || 0);
    const accuracyRate = data.accuracyRate || '0%';
    const lastTestTime = data.lastTestTime;
    const pct = total > 0 ? Math.round(mastered / total * 100) : 0;

    $('statsContent').innerHTML = `
      <section class="home-v2-progress-card" aria-label="词汇进度">
        <div class="home-v2-section-head">
          <span class="home-v2-section-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 5.5h8.8a2.7 2.7 0 0 1 0 5.4H6.5z"/><path d="M6.5 10.9h10a2.8 2.8 0 0 1 0 5.6h-10z"/></svg></span>
          <h2>词汇进度</h2>
          <span class="home-v2-progress-info-wrap" data-vocabulary-progress-info-wrap onmouseenter="setVocabularyProgressDefinitions(true)" onmouseleave="closeVocabularyProgressDefinitions()">
            <button class="home-v2-progress-info" type="button" data-vocabulary-progress-info aria-label="查看词汇进度状态定义" aria-expanded="false" aria-controls="homeVocabProgressDefinitions" onclick="setVocabularyProgressDefinitions(true)" onfocus="handleVocabularyProgressInfoFocus(event)">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 10.5v6"/><path d="M12 7.5h.01"/></svg>
            </button>
            <div class="home-v2-progress-info-popover" id="homeVocabProgressDefinitions" role="tooltip" hidden>
              <dl>
                <div><dt>已录入</dt><dd>已加入词库，还没有提交有效学习。</dd></div>
                <div><dt>巩固中</dt><dd>已做过有效学习，答对或答错都算巩固中。达到掌握条件后进入已掌握。</dd></div>
                <div><dt>已掌握</dt><dd>同一词义用不同题干连续两次正式答对，间隔为 18 小时至 30 天。也可由家长标记。</dd></div>
              </dl>
            </div>
          </span>
        </div>
        <div class="home-v2-progress-body">
          <div class="home-v2-donut" aria-label="已掌握 ${escapeHtml(pct)}%" style="--pct:${pct};">
            <div class="home-v2-donut-core"><strong>${escapeHtml(pct)}%</strong><span>已掌握</span></div>
          </div>
          <ul class="home-v2-progress-list">
            <li><span>已掌握</span><strong>${escapeHtml(mastered)}</strong></li>
            <li><span>巩固中</span><strong>${escapeHtml(consolidating)}</strong></li>
            <li><span>已录入</span><strong>${escapeHtml(entered)}</strong></li>
            <li><span>${meaningStages ? '总词义' : '总单词'}</span><strong>${escapeHtml(total)}</strong></li>
          </ul>
        </div>
      </section>
      <section class="home-v2-stats-grid" aria-label="学习统计">
        <div class="home-v2-stat-card">
          <div class="home-v2-stat-top"><span class="home-v2-stat-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4.5 14.3 9l5 .7-3.6 3.5.8 4.9L12 15.8l-4.5 2.3.8-4.9L4.7 9.7l5-.7z"/></svg></span><span>考核次数</span></div>
          <strong class="home-v2-stat-value">${escapeHtml(totalTests)}</strong>
          <span class="home-v2-stat-sub home-v2-stat-sub-placeholder" aria-hidden="true">${escapeHtml(correctCount)}/${escapeHtml(totalQuestions)}</span>
        </div>
        <div class="home-v2-stat-card">
          <div class="home-v2-stat-top"><span class="home-v2-stat-icon green" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 12.5 4 4L18.5 8"/></svg></span><span>正确率</span></div>
          <strong class="home-v2-stat-value green">${escapeHtml(accuracyRate)}</strong>
          <span class="home-v2-stat-sub">${escapeHtml(correctCount)}/${escapeHtml(totalQuestions)}</span>
        </div>
      </section>
      ${lastTestTime ? `<p class="home-v2-last-test"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 7.5v4.8l3.1 1.7"/></svg>上次考核：${escapeHtml(formatDate(lastTestTime))}</p>` : ''}
    `;
  } catch(e) {
    // Stats are non-blocking; a slow database must not make login look broken.
    if (e.code !== 'REQUEST_TIMEOUT') {
      showToast('加载统计失败: ' + normalizeApiError(e).message, 'error');
    }
  } finally {
    if (showOverlay) hideLoading();
  }
}
// ========== Quiz ==========
async function startQuiz() {
  if (!state.user) { showToast('请先选择一个用户', 'error'); return; }
  state.quizReadinessRevealed = true;
  showLoading('正在读取本次题目...');
  clearActiveReview();
  if (state.quiz?.submissionUnknown) preserveUnsyncedQuiz(state.user, state.quiz);
  clearQuizDraft(state.mode);
  state.session = {
    kind: 'quiz',
    sourceTestId: null,
    reviewId: null,
    parentReviewId: null,
    round: 0,
    firstResult: null,
    reviewRounds: [],
    remainingRecordIds: [],
    deferredRecordIds: [],
    analysisViewed: false,
  };
  try {
    if (DEMO_MODE) {
      const demo = generateDemoQuiz(state.level);
      demo.mode = state.mode;
      demo.level = state.level;
      state.quiz = demo;
      state.currentQuestion = 0;
      state.answers = new Array(demo.questions.length).fill(null);
      saveQuizDraft();
      navigateTo('quiz');
      renderQuestion(0);
      return;
    }
    await syncLearningSettingsFromServer(state.user);
    const data = await api('/api/quiz', {
      method: 'POST',
      timeoutMs: 70000,
      body: JSON.stringify({ user: state.user, level: state.level, mode: state.mode })
    });
    if (data.level === state.level && data.difficultyApplied === false) {
      await recoverQuestionCacheAfterQuizFailure(data.diagnostics);
      return;
    }
    state.quizDiagnostics = buildQuizDiagnosticsSummary(data);
    if (data.warning) showToast(data.warning, 'info');
    await enterFormalQuiz(data);
  } catch(e) {
    if (e.code === 'QUESTION_CACHE_NOT_READY') {
      await recoverQuestionCacheAfterQuizFailure(e.diagnostics);
    } else if (e.code === 'QUESTION_POOL_EXHAUSTED') {
      const ready = e.diagnostics?.readyCount ?? e.diagnostics?.readyCacheCount ?? 0;
      const required = e.diagnostics?.requiredCount ?? 10;
      if (ready < required) {
        await recoverQuestionCacheAfterQuizFailure(e.diagnostics);
      } else {
        showQuestionPoolExhaustedDialog();
      }
    } else {
      showToast('生成题目失败: ' + normalizeApiError(e).message, 'error');
    }
  } finally {
    hideLoading();
  }
}

function isMeaningReviewQuestion(question) {
  return Number(question?.type) === 4 || question?.answerMode === 'cn_meaning';
}
function isSenseChoiceReviewQuestion(question) {
  return question?.answerMode === 'sense_choice' && Array.isArray(question?.options) && question.options.length === 4;
}

function meaningAnswerValue(index) {
  return String(state.answers[index] ?? '');
}
function renderQuestion(idx) {
  const modeTitle = $('quizModeTitle');
  if (modeTitle) modeTitle.textContent = state.quiz?.mode === 'practice' ? '自选练习 · 不计掌握或游戏时间' : '单词考核';
  const q = state.quiz.questions[idx];
  const total = state.quiz.questions.length;
  $('quizProgressFill').style.width = ((idx+1)/total*100) + '%';
  $('quizProgressText').textContent = idx + 1;
  $('quizTotalText').textContent = total;

  if (isMeaningReviewQuestion(q)) {
    if (isSenseChoiceReviewQuestion(q)) {
      const optsHtml = q.options.map((option, index) => {
        const selected = state.answers[idx] === index ? 'selected' : '';
        const pressed = state.answers[idx] === index ? 'true' : 'false';
        return `<button class="option-btn ${selected}" type="button" aria-pressed="${pressed}" data-option-index="${index}" onclick="selectOption(${idx}, ${index})"><span class="letter">${String.fromCharCode(65 + index)}</span><span>${escapeHtml(option)}</span></button>`;
      }).join('');
      $('questionArea').innerHTML = `<div class="question-card meaning-review-card"><div class="question-type-badge type4">CN 释义选择</div><div class="question-text meaning-review-word">${escapeHtml(q.word || '')}</div><div class="options">${optsHtml}</div></div>`;
      const isLastQuestion = idx === total - 1;
      const canContinue = state.answers[idx] !== null;
      $('prevBtn').style.visibility = idx === 0 ? 'hidden' : 'visible';
      $('nextBtn').style.display = isLastQuestion ? 'none' : 'flex';
      $('submitBtn').style.display = isLastQuestion ? 'flex' : 'none';
      $('nextBtn').disabled = !canContinue;
      $('submitBtn').disabled = !canContinue;
      return;
    }
    const answer = meaningAnswerValue(idx);
    $('questionArea').innerHTML = `
      <div class="question-card meaning-review-card">
        <div class="question-type-badge type4">CN 释义回忆</div>
        <div class="question-text meaning-review-word">${escapeHtml(q.word || '')}</div>
        <label class="meaning-answer-label" for="meaningAnswerInput">请输入这个单词的中文释义</label>
        <textarea
          class="meaning-answer-input"
          id="meaningAnswerInput"
          rows="4"
          placeholder="例如：晋升；提升"
          oninput="setMeaningAnswer(${idx}, this.value)"
        >${escapeHtml(answer)}</textarea>
      </div>
    `;
    const isLastQuestion = idx === total - 1;
    const canContinue = answer.trim().length > 0;
    $('prevBtn').style.visibility = idx === 0 ? 'hidden' : 'visible';
    $('nextBtn').style.display = isLastQuestion ? 'none' : 'flex';
    $('submitBtn').style.display = isLastQuestion ? 'flex' : 'none';
    $('nextBtn').disabled = !canContinue;
    $('submitBtn').disabled = !canContinue;
    return;
  }
  const types = {1:'\u8bed\u5883\u586b\u7a7a', 2:'\u82f1\u82f1\u91ca\u4e49', 3:'\u4e2d\u6587\u9009\u8bcd'};
  const typeClasses = {1:'type1', 2:'type2', 3:'type3'};
  const typeIcons = {1:'\u25a1', 2:'EN', 3:'CN'};

  const rawQuestionText = q.type === 1 ? normalizeArticleContext(q.context || '') : (q.context || '');
  let questionDisplay = escapeHtml(rawQuestionText);
  // For type 1, show the blank
  if (q.type === 1) {
    questionDisplay = questionDisplay.replace(/_____/g, '<span class="blank">&nbsp;</span>');
  }

  const optsHtml = q.options.map((opt, i) => {
    const letter = String.fromCharCode(65 + i);
    const selected = state.answers[idx] === i ? 'selected' : '';
    const pressed = state.answers[idx] === i ? 'true' : 'false';
    return `<button class="option-btn ${selected}" type="button" aria-pressed="${pressed}" data-option-index="${i}" onclick="selectOption(${idx}, ${i})">
      <span class="letter">${letter}</span>
      <span>${escapeHtml(formatOptionDisplayText(opt.replace(/^[A-D]\.\s*/, ''), q.options, q))}</span>
    </button>`;
  }).join('');

  $('questionArea').innerHTML = `
    <div class="question-card">
      <div class="question-type-badge ${typeClasses[q.type]}">${typeIcons[q.type]} ${types[q.type]}</div>
      <div class="question-text">${questionDisplay}</div>
      <div class="options">${optsHtml}</div>
    </div>
  `;

  const isLastQuestion = idx === total - 1;
  const canContinue = state.answers[idx] !== null;
  $('prevBtn').style.visibility = idx === 0 ? 'hidden' : 'visible';
  $('nextBtn').style.display = isLastQuestion ? 'none' : 'flex';
  $('submitBtn').style.display = isLastQuestion ? 'flex' : 'none';
  $('nextBtn').disabled = !canContinue;
  $('submitBtn').disabled = !canContinue;
}

function setMeaningAnswer(qIdx, value) {
  if (state.submitting || state.quiz?.submissionUnknown) {
    showToast('提交结果尚未确认，原答卷已保留，请重试提交以确认结果。', 'info');
    return;
  }
  state.answers[qIdx] = value;
  saveActiveReview();
  saveQuizDraft();
  scheduleQuizProgressSave();
  const canContinue = String(value || '').trim().length > 0;
  $('nextBtn').disabled = !canContinue;
  $('submitBtn').disabled = !canContinue;
}
function selectOption(qIdx, optIdx) {
  if (state.submitting || state.quiz?.submissionUnknown) {
    showToast('提交结果尚未确认，原答卷已保留，请重试提交以确认结果。', 'info');
    return;
  }
  const restoreFocus = Boolean(document.activeElement?.classList?.contains('option-btn')
    || document.activeElement?.closest?.('.option-btn'));
  state.answers[qIdx] = optIdx;
  saveCurrentSessionProgress();
  renderQuestion(state.currentQuestion);
  if (restoreFocus) {
    document.querySelector(`#questionArea .option-btn[data-option-index="${optIdx}"]`)?.focus();
  }
}

function prevQuestion() {
  if (state.currentQuestion > 0) {
    state.currentQuestion--;
    saveCurrentSessionProgress();
    renderQuestion(state.currentQuestion);
  }
}

function canLeaveCurrentQuestion() {
  const index = state.currentQuestion;
  const question = state.quiz?.questions?.[index];
  if (isSenseChoiceReviewQuestion(question)) return state.answers[index] !== null;
  if (isMeaningReviewQuestion(question)) {
    if (!meaningAnswerValue(index).trim()) {
      showToast('请先输入中文释义', 'info');
      return false;
    }
    return true;
  }
  if (state.answers[index] === null) {
    showToast('请选择一个答案', 'info');
    return false;
  }
  return true;
}

function nextQuestion() {
  if (!canLeaveCurrentQuestion()) return;
  if (state.currentQuestion < state.quiz.questions.length - 1) {
    state.currentQuestion++;
    saveCurrentSessionProgress();
    renderQuestion(state.currentQuestion);
  }
}

async function submitWithTimeoutConfirmation(path, payload) {
  const body = JSON.stringify(payload);
  const request = () => api(path, {
    method: 'POST',
    body
  });
  try {
    return await request();
  } catch (error) {
    if (error?.name === 'AbortError' || !error?.status || error.status >= 500) {
      showLoading('正在确认提交结果...');
      try {
        return await request();
      } catch (confirmationError) {
        const describeFailure = err => {
          if (err?.name === 'AbortError' || err?.code === 'REQUEST_TIMEOUT') return '请求超时';
          if (Number(err?.status) >= 500) return `HTTP ${Number(err.status)}`;
          if (Number(err?.status) >= 400) return `HTTP ${Number(err.status)}`;
          if (err?.code === 'RESPONSE_UNREADABLE') return '响应异常';
          if (err?.code === 'SERVICE_UNAVAILABLE') return '服务暂不可用';
          return '网络中断';
        };
        confirmationError.initialFailure = describeFailure(error);
        confirmationError.confirmationFailure = describeFailure(confirmationError);
        confirmationError.originalCode = confirmationError.code || '';
        confirmationError.code = 'SUBMISSION_RESULT_UNKNOWN';
        throw confirmationError;
      }
    }
    throw error;
  }
}

async function submitQuizToBackend(payload) {
  return submitWithTimeoutConfirmation('/api/submit', payload);
}

async function submitReviewToBackend(reviewId, payload) {
  return submitWithTimeoutConfirmation(`/api/reviews/${encodeURIComponent(reviewId)}/submit`, payload);
}

async function submitQuiz() {
  if (!state.quiz) return;
  if (state.submitting) return;
  if (!canLeaveCurrentQuestion()) return;
  const unanswered = state.quiz.questions.findIndex((question, index) => isSenseChoiceReviewQuestion(question) ? state.answers[index] === null : isMeaningReviewQuestion(question) ? !meaningAnswerValue(index).trim() : state.answers[index] === null);
  if (unanswered !== -1) {
    showToast(`还有第 ${unanswered + 1} 题未作答`, 'info');
    state.currentQuestion = unanswered;
    renderQuestion(unanswered);
    return;
  }

  state.submitting = true;
  $('submitBtn').disabled = true;
  showLoading('正在提交...');
  try {
    let data;
    if (DEMO_MODE) {
      const questions = state.quiz.questions || [];
      const letters = ['A','B','C','D'];
      let correct = 0;
      const results = questions.map((q, i) => {
        const answer = state.answers[i];
        if (isMeaningReviewQuestion(q)) {
          const yourText = String(answer ?? '').trim();
          const expected = q.correctMeaning || '';
          const normalizedYour = yourText.replace(/[\s，,。；;、\/\\|]/g, '');
          const normalizedExpected = expected.replace(/[\s，,。；;、\/\\|]/g, '');
          const expectedParts = expected.split(/[\s，,。；;、\/\\|]+/).map(part => part.trim()).filter(Boolean);
          const isCorrect = Boolean(normalizedYour) && (
            normalizedYour.includes(normalizedExpected) ||
            normalizedExpected.includes(normalizedYour) ||
            expectedParts.some(part => {
              const normalizedPart = part.replace(/[\s，,。；;、\/\\|]/g, '');
              return normalizedPart.length >= 2 && (normalizedYour.includes(normalizedPart) || normalizedPart.includes(normalizedYour));
            })
          );
          if (isCorrect) correct++;
          return {
            q: i+1,
            word: q.word,
            meaningId: q.meaningId,
            your: yourText,
            answer: expected,
            correct: isCorrect
          };
        }
        const yourIdx = answer;
        const yourLetter = yourIdx !== null && yourIdx !== undefined ? letters[yourIdx] : null;
        const isCorrect = yourLetter === q.answer;
        if (isCorrect) correct++;
        return {
          q: i+1,
          word: q.word,
          meaningId: q.meaningId,
          your: yourLetter,
          answer: q.answer,
          correct: isCorrect
        };
      });
      const total = results.length;
      data = {
        mode: state.mode,
        results,
        correct,
        total,
        accuracy: `${((correct/total)*100).toFixed(1)}%`,
        masteredWords: [],
        gameReward: calculateDemoGameReward(correct, total, state.mode),
        stats: { total: 42, mastered: 18, pending: 24 }
      };
    } else if (state.session.kind === 'review') {
      const payload = state.quiz.submissionUnknown && state.quiz.submissionPayload ? state.quiz.submissionPayload : {
        user: state.user,
        answers: state.answers.map((answer, i) => isSenseChoiceReviewQuestion(state.quiz.questions[i])
          ? { text: String.fromCharCode(65 + answer) }
          : isMeaningReviewQuestion(state.quiz.questions[i])
          ? { text: String(answer ?? '').trim() }
          : { option: answer })
      };
      if (!state.quiz.submissionUnknown || !state.quiz.submissionPayload) {
        state.quiz.submissionPayload = JSON.parse(JSON.stringify(payload));
        state.quiz.submissionAnswers = JSON.parse(JSON.stringify(state.answers));
      }
      data = await submitReviewToBackend(state.session.reviewId, payload);
    } else {
      const payload = state.quiz.submissionUnknown && state.quiz.submissionPayload ? state.quiz.submissionPayload : {
        user: state.user,
        testId: state.quiz.testId,
        answers: state.answers.map((answer, i) => isSenseChoiceReviewQuestion(state.quiz.questions[i])
          ? { option: answer }
          : isMeaningReviewQuestion(state.quiz.questions[i])
          ? { text: String(answer ?? '').trim() }
          : { option: answer })
      };
      if (!state.quiz.submissionUnknown || !state.quiz.submissionPayload) {
        state.quiz.submissionPayload = JSON.parse(JSON.stringify(payload));
        state.quiz.submissionAnswers = JSON.parse(JSON.stringify(state.answers));
      }
      data = await submitQuizToBackend(payload);
    }
    if (state.session.kind === 'quiz' && data.code === 'FORMAL_QUESTION_REPLACED') {
      await resumeFormalQuestionReplacement(data);
      return;
    }
    if (state.session.kind === 'quiz' && (data.code === 'FORMAL_REPLACEMENT_NOT_READY' || data.replacementRequired)) {
      showToast('这道题发现了问题，正在准备替换题，请稍后再提交。', 'info');
      return;
    }
    state.quiz.result = data;
    if (state.session.kind === 'review' && state.quiz.submissionUnknown) {
      if (state.quiz.submissionAnswers) state.answers = JSON.parse(JSON.stringify(state.quiz.submissionAnswers));
      state.quiz.submissionUnknown = false;
    }

    if (state.session.kind === 'quiz') {
      if (state.quiz.submissionUnknown) {
        if (state.quiz.submissionAnswers) state.answers = JSON.parse(JSON.stringify(state.quiz.submissionAnswers));
        const backupKey = 'wordbot_unsynced_quiz_' + state.user + '_' + state.quiz.testId;
        try {
          const backup = JSON.parse(localStorage.getItem(backupKey) || 'null');
          if (backup?.quiz?.submissionUnknown && backup.quiz.testId === state.quiz.testId) localStorage.removeItem(backupKey);
        } catch { /* An unrelated or unreadable backup is kept. */ }
        state.quiz.submissionUnknown = false;
      }
      clearQuizDraft(state.mode);
      if (DEMO_MODE) addGameRewardToBank(data.gameReward, state.user, state.quiz?.testId || data.testId);
      else if (data.gameState) applyServerGameState(data.gameState, state.user);
      else if (data.gameReward?.eligible !== false) await syncGameStateFromServer(state.user);
    }
    const remaining = (data.results || [])
      .filter(result => !result.correct)
      .map(result => result.recordId || result.word)
      .filter(Boolean);
    state.session.remainingRecordIds = data.remainingRecordIds || remaining;
    if (state.session.kind === 'quiz') {
      state.session.sourceTestId = state.quiz.testId;
      state.session.firstResult = data;
      state.session.analysisViewed = false;
    } else {
      state.session.reviewRounds.push(data);
      state.session.analysisViewed = true;
      saveCurrentSessionProgress();
    }
    navigateTo('results');
    renderResults(data);
  } catch(e) {
    if (e.code === 'SUBMISSION_RESULT_UNKNOWN') {
      if (state.quiz) state.quiz.submissionUnknown = true;
      if (state.session.kind === 'quiz') saveQuizDraft();
      else saveCurrentSessionProgress();
      const firstReason = e.initialFailure || '';
      const retryReason = e.confirmationFailure || '';
      const reasonText = firstReason && retryReason
        ? (firstReason === retryReason ? firstReason : `${firstReason} / ${retryReason}`)
        : (retryReason || firstReason);
      if (typeof console !== 'undefined' && console.warn) {
        console.warn('[submit] submission result unknown', {
          kind: state.session?.kind || '',
          testId: state.quiz?.testId || '',
          reviewId: state.session?.reviewId || '',
          initialFailure: firstReason,
          confirmationFailure: retryReason,
          status: e.status || null,
          originalCode: e.originalCode || '',
          message: e.message || '',
        });
      }
      const suffix = reasonText ? `（原因：${reasonText}）` : '';
      showToast(`提交结果尚未确认，后端可能已经保存；原答卷已保留。重试会核对原提交答案，或可查看考核历史。${suffix}`, 'error');
    } else {
      showToast('提交失败: ' + normalizeApiError(e).message, 'error');
    }
  } finally {
    state.submitting = false;
    $('submitBtn').disabled = false;
    hideLoading();
  }
}

async function resumeFormalQuestionReplacement(data) {
  const replacements = Array.isArray(data?.replacementQuestions) ? data.replacementQuestions : [];
  const replacementIndexes = replacements
    .map(replacement => Number(replacement?.questionIndex))
    .filter(index => Number.isInteger(index) && index >= 0 && index < state.quiz.questions.length);
  if (!replacementIndexes.length) {
    throw new Error('FORMAL_REPLACEMENT_PAYLOAD_INVALID');
  }
  const replacementByIndex = new Map(replacements.map(replacement => [Number(replacement.questionIndex), replacement]));
  state.quiz.questions = state.quiz.questions.map((question, index) => {
    const replacement = replacementByIndex.get(index);
    return replacement ? { ...replacement, testId: state.quiz.testId } : question;
  });
  state.answers = state.answers.map((answer, index) => replacementByIndex.has(index) ? null : answer);
  state.currentQuestion = replacementIndexes[0];
  saveCurrentSessionProgress();
  renderQuestion(state.currentQuestion);
  showToast('有一道题发现了问题，已换成新题，请继续作答。', 'info');
}

// ========== Results ==========
const ENCOURAGE = {
  perfect: ['满分！你就是单词大师！', '全部答对，太厉害了！', '完美通关，学习状态很好！'],
  great: ['表现很棒，继续加油！', '掌握得不错，再接再厉！', '优秀！离满分不远了！'],
  good: ['还不错，继续努力！', '已经及格了，下次会更好！', '稳住，再复习一下就能全对！'],
  poor: ['还需要多复习哦！', '别灰心，多练几次就好了！', '加油！每一次都是进步！'],
};
function getEncourage(correct, total) {
  const r = correct / total;
  if (r >= 1) return ENCOURAGE.perfect[Math.floor(Math.random() * ENCOURAGE.perfect.length)];
  if (r >= 0.8) return ENCOURAGE.great[Math.floor(Math.random() * ENCOURAGE.great.length)];
  if (r >= 0.6) return ENCOURAGE.good[Math.floor(Math.random() * ENCOURAGE.good.length)];
  return ENCOURAGE.poor[Math.floor(Math.random() * ENCOURAGE.poor.length)];
}

let _showAnalysis = false;

function buildAnimalGardenRewardHtml(rewardSummary) {
  if (!rewardSummary || state.session.kind !== 'quiz') return '';
  const items = Array.isArray(rewardSummary.rewards) ? rewardSummary.rewards : [];
  const milestones = Array.isArray(rewardSummary.milestones) ? rewardSummary.milestones : [];
  const progress = rewardSummary.progress || {};
  const nextMilestone = progress.nextMilestone || rewardSummary.nextMilestone || 10;
  const masteredMeanings = progress.masteredMeanings ?? rewardSummary.masteredMeanings ?? 0;
  const rewardItems = items.slice(0, 4).map(item => `
    <span class="animal-reward-pill">${escapeHtml(item.label || item.name || item.type || '花园奖励')}</span>
  `).join('');
  const milestoneHtml = milestones.length
    ? `<div class="animal-garden-line">达成 ${milestones.map(item => escapeHtml(item.label || item.name || ((item.size || '') + ' milestone'))).join('、')}</div>`
    : '';
  return `
    <div class="animal-garden-card">
      <div class="animal-garden-icon">🌱</div>
      <div class="animal-garden-body">
        <div class="animal-garden-title">动物花园奖励</div>
        <div class="animal-garden-line">已掌握释义 ${escapeHtml(masteredMeanings)} 个；下一个 milestone：${escapeHtml(nextMilestone)} 个释义。</div>
        ${milestoneHtml}
        ${rewardItems ? `<div class="animal-reward-list">${rewardItems}</div>` : '<div class="animal-garden-line">继续答对可获得小动物、装备和花园材料。</div>'}
      </div>
    </div>
  `;
}

function renderResults(data) {
  const { correct, total, accuracy, masteredWords } = data;
  const fullyMasteredWords = Array.isArray(masteredWords)
    ? masteredWords.map(item => typeof item === 'string' ? item : String(item?.word || '')).filter(Boolean)
    : [];
  const hasMeaningFeedback = Array.isArray(data.newlyMasteredMeanings);
  const newlyMasteredMeanings = hasMeaningFeedback ? data.newlyMasteredMeanings : [];
  const masteryFeedbackHtml = hasMeaningFeedback
    ? (newlyMasteredMeanings.length || fullyMasteredWords.length
      ? `<div class="mastered-tag" style="background:#E8F5E9;color:var(--green);margin-top:8px;">
          ${newlyMasteredMeanings.length && !data.progressSummary ? `✓ 本次新掌握 ${newlyMasteredMeanings.length} 个词义` : ''}
          ${newlyMasteredMeanings.length ? `<ul style="margin:6px 0 0;padding-left:22px;text-align:left;">${newlyMasteredMeanings.map(item => `<li><strong>${escapeHtml(item?.word || '')}</strong>：${escapeHtml(item?.meaningZh || '')}</li>`).join('')}</ul>` : ''}
          ${fullyMasteredWords.length ? `<div style="margin-top:6px;">其中 ${fullyMasteredWords.length} 个单词已全部掌握：${fullyMasteredWords.map(escapeHtml).join('、')}</div>` : ''}
        </div>`
      : '')
    : (fullyMasteredWords.length
      ? `<div class="mastered-tag" style="background:#E8F5E9;color:var(--green);margin-top:8px;">✓ 新掌握 ${fullyMasteredWords.length} 个单词</div>`
      : '');
  const pass = correct / total >= 0.6;
  const pct = Math.round(correct/total*100);
  const encourage = getEncourage(correct, total);
  _showAnalysis = state.session.kind === 'review';
  state.session.analysisViewed = _showAnalysis;
  const reward = data.gameReward;
  const animalGardenHtml = buildAnimalGardenRewardHtml(data.rewardSummary);
  const rewardHtml = reward?.eligible && total >= 10 && state.session.kind === 'quiz'
    ? `<div class="game-reward-card">
        <div class="game-reward-icon">🎮</div>
        <div>
          <div class="game-reward-title">${reward.tier === 'penalty' ? `本次扣除小游戏时间 ${escapeHtml(Math.abs(Number(reward.minutes) || 0))} 分钟` : `获得小游戏时间 ${escapeHtml(reward.minutes)} 分钟`}</div>
          <div class="game-reward-sub">${reward.tier === 'perfect' ? '10 题全对奖励' : reward.tier === 'penalty' ? '错 5 题或以上，本次扣除游戏时间。' : '答对 9 题奖励'}。</div>
        </div>
      </div>`
    : '';

  let detailsHtml = '';
  if (data.results) {
    const questions = state.quiz?.questions || [];
    data.results.forEach((r, i) => {
      const resultMeaningId = String(r?.meaningId || '').trim();
      const matchedQuestion = resultMeaningId
        ? questions.find(question => String(question?.meaningId || '').trim() === resultMeaningId)
        : undefined;
      const questionData = mergeResultQuestionSnapshot(matchedQuestion, r);
      const q = questionData;
      const typeNames = {1:'语境填空', 2:'英英释义', 3:'中文选词', 4:'中文释义回忆'};
      const isMeaningReview = isMeaningReviewQuestion(q);
      const isSenseChoice = isMeaningReview && q?.options?.length === 4;

      // 构建完整题干展示
      let contextDisplay = '';
      let explanationHtml = '';

      if (isMeaningReview) {
        contextDisplay = isSenseChoice ? '请选择这个单词对应的中文释义' : '请写出这个单词的中文释义';
        explanationHtml = buildMeaningReviewExplanation(q, r, escapeHtml);
      } else if (q?.type === 1 && (q?.context || q?.question)) {
        // Type 1: 显示上下文，空白处用 ___ 占位
        contextDisplay = escapeHtml(normalizeArticleContext(q.context || q.question)).replace(/_____/g, '<span class="inline-blank">&nbsp;</span>');
      } else if (q?.type === 2 && (q?.context || q?.question)) {
        contextDisplay = '📘 ' + escapeHtml(q.context || q.question);
      } else if (q?.type === 3 && (q?.context || q?.question)) {
        contextDisplay = '🌐 ' + escapeHtml(q.context || q.question);
      }

      // 构建选项列表
      let optionsHtml = '';
      const optionMeaningsHtml = !isMeaningReview
        ? buildOptionMeaningsExplanation(q, escapeHtml)
        : '';
      const translationHtml = !isMeaningReview
        ? buildContextTranslationHtml(q, escapeHtml)
        : '';
      if (isMeaningReview && !isSenseChoice) {
        optionsHtml = `<div class="detail-line"><strong>你的答案：</strong>${escapeHtml(r.your || '（未作答）')}</div>
          <div class="detail-line"><strong>参考释义：</strong>${escapeHtml(r.answer || q?.correctMeaning || '暂无参考释义')}</div>`;
      } else if (questionData?.options && questionData.options.length > 0) {
        optionsHtml = q.options.map((opt, index) => {
          const letter = isSenseChoice ? 'ABCD'[index] : opt[0];
          const isCorrect = letter === q.answer;
          const isUserChoice = letter === r.your;
          let cls = 'opt-item';
          if (isCorrect) cls += ' opt-correct';
          if (isUserChoice && !r.correct) cls += ' opt-wrong';
          let tag = '';
          if (isCorrect && isUserChoice) tag = '<span class="opt-tag tag-correct">✓ 正确答案</span>';
          else if (isCorrect) tag = '<span class="opt-tag tag-correct">✓ 正确答案</span>';
          else if (isUserChoice) tag = '<span class="opt-tag tag-wrong">你的选择</span>';
          const rawWord = String(opt).replace(/^[A-D]\.\s*/, '');
          const displayWord = formatOptionDisplayText(rawWord, questionData.options, questionData);
          return `<div class="${cls}"><strong>${escapeHtml(letter)}.</strong> ${escapeHtml(displayWord)} ${tag}</div>`;
        }).join('');
      } else {
        optionsHtml = `<div style="color:#999;font-size:13px;padding:8px 0;">选项未保存（历史记录）</div>`;
      }

      detailsHtml += `
        <div class="result-analysis-card ${r.correct ? 'correct' : 'wrong'}">
          <div class="row">
            <span class="word">${escapeHtml(r.word)}</span>
            <span class="status-badge ${r.correct ? 'correct' : 'wrong'}">${r.correct ? '✓ 正确' : '× 错误'}</span>
          </div>
          <div class="row" style="font-size:13px;color:var(--text-secondary);margin-top:4px;">
            <span>${isSenseChoice ? '中文释义选择' : typeNames[q?.type] || ''} · 第 ${i+1} 题</span>
            <span>${isMeaningReview ? isSenseChoice ? '中文释义选择' : '中文释义回忆' : '选择题作答'}</span>
          </div>

          <div class="ctx-box">
            <div class="ctx-label">题干：</div>
            <div class="ctx-text">${contextDisplay}</div>
          </div>

          <div class="opts-box">
            <div class="opts-label">${isMeaningReview && !isSenseChoice ? '答案：' : '选项：'}</div>
            ${optionsHtml}
            ${optionMeaningsHtml}
            ${translationHtml}
          </div>

          ${q?.type === 1 ? `<div class="explain-box"><div class="explain-label">教学解析：</div>${buildTeachingAnalysisHtml(q,escapeHtml)}</div>` : ''}

          ${isMeaningReview ? `<div class="explain-box">
            <div class="explain-label">解析：</div>
            ${explanationHtml}
          </div>` : ''}
        </div>
      `;
    });
  }

  $('resultContent').innerHTML = `
    <div class="result-hero">
      <div class="big-score ${pass ? 'pass' : 'fail'}"><strong>${correct}</strong><span style="font-size:28px;color:var(--text-secondary);font-weight:400;">/${total}</span></div>
      <div style="font-size:16px;color:var(--text-secondary);margin-top:4px;">正确率 ${escapeHtml(accuracy)}</div>
      ${state.session.kind === 'quiz' && data.mode !== 'practice' && data.mode !== 'test' && data.progressSummary ? `<div class="mastered-tag" style="margin-top:8px;">本次新掌握 ${escapeHtml(data.progressSummary.newlyMastered)} 个词义 · 巩固中 ${escapeHtml(Number(data.progressSummary.consolidating || 0) + Number(data.progressSummary.recognized || 0))} 个词义</div>` : ''}
      <div style="font-size:18px;font-weight:600;margin-top:12px;color:${pass ? 'var(--orange)' : 'var(--text-secondary)'};">${encourage}</div>
      ${data.mode === 'test' ? '<div class="mastered-tag" style="background:#FFF3E0;color:#E65100;margin-top:8px;">测试模式：不计入正式统计</div>' : ''}
      ${data.mode === 'practice' ? '<div class="mastered-tag" style="background:#FFF3E0;color:#E65100;margin-top:8px;">自选练习：不计掌握、不增减游戏时间，不影响正式冷却。</div>' : ''}
      ${masteryFeedbackHtml}
      ${rewardHtml}
      ${animalGardenHtml}
    </div>

    <div id="analysisArea" style="display:${_showAnalysis ? 'block' : 'none'};margin-bottom:20px;">
      <div class="section-title">逐题回顾</div>
      ${detailsHtml}
    </div>

    <div id="resultActionPanel" class="review-action-panel"></div>
    <div id="animalGardenMount"></div>

  `;
  updateResultActions();

  // Confetti if passed
  if (pass) {
    launchConfetti();
  }
}

function toggleAnalysis() {
  _showAnalysis = !_showAnalysis;
  const area = $('analysisArea');
  area.style.display = _showAnalysis ? 'block' : 'none';
  state.session.analysisViewed = state.session.analysisViewed || _showAnalysis;
  updateResultActions();
}

function updateResultActions() {
  const panel = $('resultActionPanel');
  if (!panel) return;
  const actions = getResultActions({
    sessionKind: state.session.kind,
    analysisViewed: state.session.analysisViewed,
    remainingRecordIds: state.session.remainingRecordIds,
  });
  if (actions.primary === 'show-analysis') {
    panel.innerHTML = '<button class="btn btn-primary" onclick="toggleAnalysis()">查看答案解析</button>';
  } else if (actions.primary === 'start-review') {
    panel.innerHTML = `<button class="btn btn-primary" onclick="startWrongAnswerReview()">开始错题复习（${state.session.remainingRecordIds.length} 个词）</button>`;
  } else if (actions.primary === 'continue-review') {
    panel.innerHTML = `
      <button class="btn btn-primary" onclick="continueWrongAnswerReview()">继续复习</button>
      <button class="btn btn-secondary" onclick="deferWrongAnswerReview()">下次复习</button>`;
  } else {
    panel.innerHTML = '<button class="btn btn-primary" onclick="showFinalReviewSummary()">完成测验</button>';
  }
  if (_showAnalysis) {
    panel.innerHTML += '<button class="btn btn-secondary" onclick="toggleAnalysis()">收起答案解析</button>';
  }
}

function generateDemoReviewQuiz() {
  const wrongWords = new Set(state.session.remainingRecordIds);
  const sourceQuestions = state.quiz.questions.filter(question =>
    wrongWords.has(question.word) || wrongWords.has(question.recordId)
  );
  const ordered = shuffle(sourceQuestions);
  if (ordered.length > 1 && ordered.every((question, index) => question === sourceQuestions[index])) ordered.push(ordered.shift());
  const questions = ordered.map(source => {
    const info = DEMO_WORDS.find(word => word.word === source.word) || {};
    return {
      type: 4,
      answerMode: 'cn_meaning',
      word: source.word,
      recordId: source.recordId || source.word,
      context: '',
      options: [],
      correctMeaning: info.cn || '',
    };
  });
  return {
    reviewId: `demo-review-${Date.now()}`,
    sourceTestId: state.session.sourceTestId,
    parentReviewId: state.session.reviewId || '',
    round: state.session.round + 1,
    mode: state.mode,
    questions,
  };
}

async function startWrongAnswerReview(parentReviewId = '') {
  showLoading('正在生成错题复习...');
  try {
    const data = DEMO_MODE
      ? generateDemoReviewQuiz()
      : await api('/api/reviews', {
          method: 'POST',
          timeoutMs: 30000,
          body: JSON.stringify({
            user: state.user,
            sourceTestId: state.session.sourceTestId,
            parentReviewId,
          })
        });
    if (data.complete || !data.questions?.length) {
      clearActiveReview();
      showToast(data.reason === 'archived_words' ? '可复习的词义已归档，原成绩保留。' : '本次错题复习已完成，原成绩保留。','info');
      showFinalReviewSummary();
      return;
    }
    state.session.kind = 'review';
    state.session.reviewId = data.reviewId;
    state.session.parentReviewId = data.parentReviewId || '';
    state.session.round = data.round || state.session.round + 1;
    state.session.analysisViewed = false;
    state.quiz = {
      testId: data.reviewId,
      mode: data.mode,
      questions: data.questions,
    };
    state.currentQuestion = 0;
    state.answers = new Array(data.questions.length).fill(null);
    saveCurrentSessionProgress();
    navigateTo('quiz');
    renderQuestion(0);
  } catch (error) {
    showToast('生成错题复习失败: ' + normalizeApiError(error).message, 'error');
  } finally {
    hideLoading();
  }
}

function continueWrongAnswerReview() {
  return startWrongAnswerReview(state.session.reviewId);
}

async function deferWrongAnswerReview() {
  showLoading('正在保存下次复习...');
  try {
    if (!DEMO_MODE) {
      await api(`/api/reviews/${encodeURIComponent(state.session.reviewId)}/defer`, {
        method: 'POST',
        body: JSON.stringify({ user: state.user })
      });
    }
    state.session.deferredRecordIds = [...state.session.remainingRecordIds];
    clearActiveReview();
    showFinalReviewSummary();
  } catch (error) {
    showToast('保存下次复习失败: ' + error.message, 'error');
  } finally {
    hideLoading();
  }
}

function showFinalReviewSummary() {
  clearActiveReview();
  const summary = buildReviewSummary({
    firstResult: state.session.firstResult,
    reviewRounds: state.session.reviewRounds,
    deferredRecordIds: state.session.deferredRecordIds,
  });
  $('resultContent').innerHTML = `
    <div class="result-hero">
      <div class="section-title">学习完成</div>
      <div class="review-summary-grid">
        <div><strong>${summary.firstCorrect}/${summary.firstTotal}</strong><span>首次成绩</span></div>
        <div><strong>${summary.reviewed}</strong><span>复习词数</span></div>
        <div><strong>${summary.corrected}</strong><span>复习后答对</span></div>
        <div><strong>${summary.deferredRecordIds.length}</strong><span>下次优先复习</span></div>
      </div>
    </div>
    ${renderGameTimePrompt()}
    <div class="actions">
      <button class="btn btn-primary" onclick="navigateTo('home')">返回首页</button>
      <button class="btn btn-secondary" onclick="navigateTo('history')">查看历史</button>
    </div>`;
}

function launchConfetti() {
  const container = $('confettiContainer');
  container.innerHTML = '';
  const colors = ['#FF6B00','#FF8C38','#FFB347','#34C759','#007AFF','#AF52DE','#FF3B30'];
  for (let i = 0; i < 40; i++) {
    const el = document.createElement('div');
    el.className = 'confetti';
    el.style.left = Math.random() * 100 + '%';
    el.style.top = Math.random() * 50 + 30 + '%';
    el.style.background = colors[Math.floor(Math.random() * colors.length)];
    el.style.width = (6 + Math.random() * 8) + 'px';
    el.style.height = (6 + Math.random() * 8) + 'px';
    el.style.borderRadius = Math.random() > 0.5 ? '50%' : '2px';
    el.style.animationDelay = (Math.random() * 0.8) + 's';
    el.style.animationDuration = (1 + Math.random() * 0.5) + 's';
    container.appendChild(el);
  }
  setTimeout(() => container.innerHTML = '', 2500);
}

// ========== History ==========
function renderHistoryList(list) {
  const content = $('historyContent');
  content.replaceChildren();
  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'history-empty';
    const message = document.createElement('p');
    message.textContent = state.historyMode === 'test'
      ? '还没有测试模式记录'
      : state.historyMode === 'practice' ? '还没有自选练习记录' : '还没有正式考核记录';
    empty.appendChild(message);
    content.appendChild(empty);
    return;
  }

  const container = document.createElement('div');
  container.className = 'history-list';
  list.forEach(item => {
    const pass = item.correct / item.total >= 0.6;
    const pct = item.total > 0 ? Math.round(item.correct / item.total * 100) : 0;
    const card = document.createElement('div');
    card.className = 'history-item';
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', `查看 ${formatDate(item.time)} 的考核详情，答对 ${item.correct}/${item.total}`);
    card.addEventListener('click', () => {
      card.focus();
      openHistoryDetail(item);
    });
    card.addEventListener('keydown', event => {
      if (event.target !== card) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        card.click();
      }
    });

    const top = document.createElement('div');
    top.className = 'top';
    const date = document.createElement('span');
    date.className = 'date';
    date.textContent = formatDate(item.time);
    const score = document.createElement('span');
    score.className = `score ${pass ? 'pass' : 'fail'}`;
    score.textContent = `${item.correct}/${item.total}`;
    top.append(date, score);

    const bottom = document.createElement('div');
    bottom.className = 'bottom';
    const bar = document.createElement('div');
    bar.className = 'bar';
    const fill = document.createElement('div');
    fill.className = `fill ${pass ? 'pass' : 'fail'}`;
    fill.style.width = `${pct}%`;
    bar.appendChild(fill);
    const accuracy = document.createElement('span');
    accuracy.className = 'accuracy';
    accuracy.textContent = `${pct}%`;
    bottom.append(bar, accuracy);

    const detailHint = document.createElement('div');
    detailHint.className = 'history-detail-hint';
    detailHint.textContent = (item.mode === 'practice' ? '自选练习 · 不计掌握或游戏时间 · ' : '查看题目 · ') + (item.questions?.length || item.total || 0) + ' 题';
    card.append(top, bottom, detailHint);
    const review = document.createElement('button');
    review.type = 'button';
    review.className = 'btn btn-secondary btn-small';
    review.textContent = item.correct === item.total ? '本次没有错题' : '复习这次错题';
    review.disabled = item.correct === item.total;
    review.addEventListener('click',event=>{event.stopPropagation();void startHistoryReview(item,review);});
    card.appendChild(review);
    container.appendChild(card);
  });
  content.appendChild(container);
}

async function startHistoryReview(item, button = null) {
  if (button?.disabled) return;
  if (button) { button.disabled = true; button.textContent = '正在准备错题复习…'; }
  showLoading('正在准备错题复习…');
  try {
    const sourceTestId = item.sourceTestId || item.testId;
    const data = await api('/api/reviews',{method:'POST',timeoutMs:30000,body:JSON.stringify({user:state.user,sourceTestId})});
    if (data.complete || !data.questions?.length) {
      const message = data.reason === 'archived_words' ? '可复习的词义已归档，原成绩保留。'
        : data.reason === 'no_wrong_answers' ? '本次没有错题。' : '本次错题复习已完成，原成绩保留。';
      if (button) button.textContent = message;
      showToast(message,'info');
      return;
    }
    closeHistoryDetail();
    state.mode = data.mode || item.mode || 'real';
    state.session = {kind:'review',sourceTestId,reviewId:data.reviewId,parentReviewId:data.parentReviewId || '',round:data.round || 1,
      firstResult:item.firstResult || {correct:item.correct,total:item.total},reviewRounds:[],remainingRecordIds:[],deferredRecordIds:[],analysisViewed:false};
    state.quiz = {testId:data.reviewId,mode:state.mode,questions:data.questions};
    state.currentQuestion = 0;
    state.answers = new Array(data.questions.length).fill(null);
    saveCurrentSessionProgress();
    navigateTo('quiz'); renderQuestion(0);
  } catch (error) {
    if (button) { button.disabled = false; button.textContent = '准备失败，点击重试'; }
    showToast('错题复习暂未准备好：'+normalizeApiError(error).message,'error');
  } finally { hideLoading(); }
}

function historyTypeLabel(type, senseChoice = false) {
  if (type === 1) return '语境填空';
  if (type === 2) return '英英释义';
  if (type === 3) return '中文选词';
  if (type === 4) return senseChoice ? '中文释义选择' : '中文释义回忆';
  return '题目';
}

function optionLetter(value) {
  return String(value || '').trim().charAt(0).toUpperCase();
}

function optionTextByLetter(options, letter) {
  if (!options?.length) return String(letter || '未作答');
  const wanted = optionLetter(letter);
  if (!wanted) return '未作答';
  return optionWord({options}, wanted) || String(letter || '未作答');
}

let historyDetailOpener = null;

function openHistoryDetail(item) {
  historyDetailOpener = document.activeElement && document.activeElement !== document.body
    ? document.activeElement
    : null;
  const pass = item.correct / item.total >= 0.6;
  const pct = item.total > 0 ? Math.round(item.correct / item.total * 100) : 0;
  $('hdDate').textContent = formatDate(item.time);
  const scoreEl = $('hdScore');
  scoreEl.textContent = item.correct + '/' + item.total + '  ' + pct + '%';
  scoreEl.className = 'hd-score ' + (pass ? 'pass' : 'fail');

  const body = $('hdBody');
  body.replaceChildren();
  const questions = item.questions || [];
  if (!questions.length) {
    const empty = document.createElement('div');
    empty.className = 'history-empty';
    empty.textContent = '这次考核暂时没有保存题目明细';
    body.appendChild(empty);
  }
  questions.forEach((q, i) => {
    const card = document.createElement('div');
    card.className = 'hd-q';
    const legacyIncomplete = q.contentState === 'legacy_incomplete';
    const senseChoice = Number(q.type) === 4 && q.options?.length === 4;
    const meaningRecall = Number(q.type) === 4 && !q.options?.length;
    const incompleteMessage = '这是一条早期考核记录，当时没有保存完整题目。答题结果仍然保留。';
    const stemText = (legacyIncomplete && !q.question) ? incompleteMessage : (q.question || q.word || '');
    const rawStem = escapeHtml(q.type === 1 ? normalizeArticleContext(stemText) : stemText);
    const stemHtml = q.type === 1
      ? rawStem.replace(/_____/g, '<span class="blank"></span>')
      : rawStem;
    const optsHtml = (q.options || []).length ? (q.options || []).map((opt, index) => {
      const letter = senseChoice ? 'ABCD'[index] : optionLetter(opt);
      const word = String(opt).replace(/^[A-D]\.\s*/, '');
      const meaning = String(q?.optionMeanings?.[index] || '').trim();
      let cls = 'hd-opt';
      if (letter === optionLetter(q.correctAnswer)) cls += ' correct';
      else if (letter === optionLetter(q.yourAnswer) && !q.isCorrect) cls += ' wrong';
      return '<div class="' + cls + '"><strong>' + escapeHtml(letter) + '.</strong> ' + escapeHtml(word) +
        (meaning ? '<div class="hd-option-meaning">' + escapeHtml(meaning) + '</div>' : '') +
      '</div>';
    }).join('') : '';
    const contextTranslation = String(q.contextCN || '').trim();
    const contextTranslationHtml = contextTranslation
      ? '<div class="hd-context-translation">整句翻译：' + escapeHtml(contextTranslation) + '</div>'
      : '';
    const answerSummary =
      '<div class="hd-answer-row">' +
        '<span>孩子答案：' + escapeHtml(optionTextByLetter(q.options, q.yourAnswer)) + '</span>' +
        '<span>正确答案：' + escapeHtml(optionTextByLetter(q.options, q.correctAnswer)) + '</span>' +
      '</div>';
    card.innerHTML =
      '<div class="hd-q-head">' +
        '<span class="hd-q-num">第 ' + (i + 1) + ' 题</span>' +
        '<span class="hd-q-type">' + historyTypeLabel(q.type, senseChoice) + '</span>' +
        '<span class="hd-q-result ' + (q.isCorrect ? 'pass' : 'fail') + '">' + (q.isCorrect ? '答对' : '答错') + '</span>' +
      '</div>' +
      '<div class="hd-q-word">' + escapeHtml(q.word || '') + '</div>' +
      '<div class="hd-q-stem">' + stemHtml + '</div>' +
      '<div class="hd-opts">' + (optsHtml || (meaningRecall && !legacyIncomplete ? '' : '<div class="hd-opt muted">历史题目细节不完整</div>')) + '</div>' +
      contextTranslationHtml +
      (q.type === 1 ? buildTeachingAnalysisHtml({...q,context:q.question,answer:q.correctAnswer},escapeHtml) : '') +
      answerSummary;
    body.appendChild(card);
  });
  const action = document.createElement('button');
  action.type = 'button'; action.className = 'btn btn-primary btn-small';
  action.textContent = item.correct === item.total ? '本次没有错题' : '复习这次错题';
  action.disabled = item.correct === item.total;
  action.onclick = ()=>startHistoryReview(item,action);
  body.appendChild(action);
  const note=document.createElement('p');note.className='parent-help';note.textContent='复习保留原首次成绩，不增减游戏时间。已归档词义不再纳入复习。';body.appendChild(note);
  $('hdBackdrop').classList.add('active');
  $('hdSheet').inert = false;
  $('hdSheet').classList.add('active');
  document.body.style.overflow = 'hidden';
  $('hdClose')?.focus();
}

function closeHistoryDetail() {
  $('hdBackdrop').classList.remove('active');
  $('hdSheet').classList.remove('active');
  $('hdSheet').inert = true;
  document.body.style.overflow = '';
  const opener = historyDetailOpener;
  historyDetailOpener = null;
  if (opener?.isConnected !== false) opener?.focus?.();
}

function handleHistoryDetailKeydown(event) {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closeHistoryDetail();
    return;
  }
  if (event.key !== 'Tab') return;
  const controls = Array.from($('hdSheet').querySelectorAll('button, a[href], input, select, textarea, [tabindex]'))
    .filter(control => !control.disabled && !control.hidden && control.tabIndex !== -1);
  const first = controls[0];
  const last = controls[controls.length - 1];
  if (!first) { event.preventDefault(); return; }
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

async function loadHistory() {
  if (!state.user) { showToast('请先选择用户', 'error'); return; }
  showLoading('加载历史记录...');
  try {
    const data = DEMO_MODE
      ? generateDemoHistory(state.user)
      : await api(
          '/api/history/' + encodeURIComponent(state.user) +
          '?mode=' + encodeURIComponent(state.historyMode)
        );
    renderHistoryList(data.history || []);
  } catch(e) {
    showToast('加载历史失败: ' + e.message, 'error');
  }
  hideLoading();
}

function startDemoGamePreviewSession() {
  state.user = 'yusi';
  state.users = ['yusi'];
  state.level = loadUserDifficulty(state.user);
  state.mode = 'real';
  state.historyMode = 'real';
  setSessionUser(state.user);
  showAppPage();
  applyEnvironmentControls();
  renderUsers(state.users);
  updateLevelButtons();
  loadStats(state.user);
  setBankedGameMinutes(Math.max(getBankedGameMinutes(), 12));
  setTimeout(startGamePreview, 250);
}

function initApp() {
  updateAuthMode('login');
  initializeAppHistory();
  if (GAME_PREVIEW_MODE) {
    startDemoGamePreviewSession();
    return;
  }
  applyEnvironmentControls();
  const savedUser = getSessionUser();
  if (savedUser) {
    state.user = savedUser;
    state.users = [savedUser];
    state.level = loadUserDifficulty(savedUser);
    ensureParentPage();
    resetParentConsole();
    activatePage('parent');
    applyEnvironmentControls();
    renderUsers(state.users);
    updateLevelButtons();
    return exitParentMode('home', { replace: true, startup: true });
  }
  showLoginPage();
}

// ========== Init ==========
initApp();
