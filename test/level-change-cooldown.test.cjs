const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../src/app.js'), 'utf8');

function extractFn(name) {
  const asyncMarker = `async function ${name}(`;
  const syncMarker = `function ${name}(`;
  let start = source.indexOf(asyncMarker);
  if (start < 0) start = source.indexOf(syncMarker);
  assert.ok(start >= 0, `expected function ${name} to exist in src/app.js`);
  const rest = source.slice(start);
  const next = /\n(?:async )?function \w+\(/.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

function createFakeDom() {
  const listeners = new Map();
  const bodyChildren = [];
  const elementsById = new Map();

  function makeElement(tagName, id = '') {
    const elListeners = new Map();
    const el = {
      tagName: String(tagName || 'div').toUpperCase(),
      id,
      className: '',
      innerHTML: '',
      dataset: {},
      style: {},
      focused: false,
      focus() { el.focused = true; },
      addEventListener(type, handler, opts) {
        if (!elListeners.has(type)) elListeners.set(type, []);
        elListeners.get(type).push({ handler, opts });
      },
      removeEventListener(type, handler) {
        if (!elListeners.has(type)) return;
        elListeners.set(type, elListeners.get(type).filter(item => item.handler !== handler));
      },
      dispatch(type, eventInit = {}) {
        const list = [...(elListeners.get(type) || [])];
        for (const { handler } of list) handler(eventInit);
      },
      querySelector(selector) {
        if (selector === '[data-action="cancel"]') return el._cancelBtn || null;
        if (selector === '[data-action="confirm"]') return el._confirmBtn || null;
        return null;
      },
      remove() {
        const idx = bodyChildren.indexOf(el);
        if (idx >= 0) bodyChildren.splice(idx, 1);
        if (el.id && elementsById.get(el.id) === el) elementsById.delete(el.id);
      },
    };
    el._cancelBtn = {
      tagName: 'BUTTON',
      dataset: { action: 'cancel' },
      focused: false,
      focus() { this.focused = true; },
      closest(sel) { return sel === 'button[data-action]' ? this : null; },
    };
    el._confirmBtn = {
      tagName: 'BUTTON',
      dataset: { action: 'confirm' },
      focused: false,
      focus() { this.focused = true; },
      closest(sel) { return sel === 'button[data-action]' ? this : null; },
    };
    return el;
  }

  const document = {
    activeElement: makeElement('button', 'saveTriggerBtn'),
    body: {
      children: bodyChildren,
      appendChild(el) {
        bodyChildren.push(el);
        if (el.id) elementsById.set(el.id, el);
        return el;
      },
    },
    createElement(tag) {
      return makeElement(tag);
    },
    getElementById(id) {
      return elementsById.get(id) || null;
    },
    addEventListener(type, handler, opts) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push({ handler, opts });
    },
    removeEventListener(type, handler) {
      if (!listeners.has(type)) return;
      listeners.set(type, listeners.get(type).filter(item => item.handler !== handler));
    },
    dispatchKeydown(key) {
      let defaultPrevented = false;
      let propagationStopped = false;
      const event = {
        key,
        target: document.activeElement,
        preventDefault() { defaultPrevented = true; },
        stopPropagation() { propagationStopped = true; },
        stopImmediatePropagation() { propagationStopped = true; },
      };
      const list = [...(listeners.get('keydown') || [])];
      for (const { handler } of list) {
        handler(event);
        if (propagationStopped) break;
      }
      return { defaultPrevented, propagationStopped };
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length;
    },
  };

  return { document, elementsById, bodyChildren, makeElement };
}

test('formatNextLevelChangeMonthDay formats timestamps in Asia/Shanghai as M月D号', () => {
  const ctx = { Intl, Date, Number };
  vm.createContext(ctx);
  vm.runInContext(extractFn('formatNextLevelChangeMonthDay'), ctx);

  // 2026-12-30 12:00 Asia/Shanghai
  assert.equal(ctx.formatNextLevelChangeMonthDay(Date.parse('2026-12-30T12:00:00+08:00')), '12月30号');
  // 2026-12-31 16:30 UTC === 2027-01-01 00:30 Asia/Shanghai (verifies +08:00 timezone and no leading zeros)
  assert.equal(ctx.formatNextLevelChangeMonthDay(Date.parse('2026-12-31T16:30:00Z')), '1月1号');
  assert.equal(ctx.formatNextLevelChangeMonthDay(null), '');
  assert.equal(ctx.formatNextLevelChangeMonthDay(NaN), '');
  assert.equal(ctx.formatNextLevelChangeMonthDay(0), '');
});

test('loadParentLearningSettings displays 7-day notice, syncs state.learningSettings, and sets data-current-level', async () => {
  const content = { innerHTML: '' };
  const serverSettings = {
    learningLevel: '高中',
    canChangeLevel: false,
    nextLevelChangeAt: Date.parse('2026-12-30T01:30:00+08:00'),
    questionCacheStatus: 'ready',
  };
  const ctx = {
    Intl, Date, Number,
    DEMO_MODE: false,
    DEFAULT_LEVEL: '中学',
    state: { user: 'yusi', level: '中学', learningSettings: { learningLevel: '中学' } },
    $: id => (id === 'parentSettingsContent' ? content : null),
    api: async url => {
      if (url.startsWith('/api/admin/userSettings')) return { settings: serverSettings };
      return { status: { status: 'ready', totalQuestions: 20 } };
    },
    getLevelCacheStatus: () => ({ total: 20 }),
    getLevelCacheReadyCount: () => 12,
    formatLearningLevel: lvl => (lvl === '中学' ? '初中' : lvl),
    renderQuizDiagnosticsPanel: () => '',
    escapeHtml: s => String(s),
    normalizeApiError: e => e,
  };
  vm.createContext(ctx);
  vm.runInContext(extractFn('loadParentLearningSettings'), ctx);

  await ctx.loadParentLearningSettings();

  assert.match(content.innerHTML, /难度每 7 天可调整一次/);
  assert.doesNotMatch(content.innerHTML, /30 天/);
  assert.match(content.innerHTML, /data-current-level="高中"/);
  assert.equal(ctx.state.learningSettings.learningLevel, '高中');
});

test('confirmParentLearningLevelChange renders dialog with next date and handles confirm, cancel, backdrop, Escape, Backspace, and re-entrancy', async () => {
  const { document, elementsById, bodyChildren } = createFakeDom();
  const ctx = {
    Intl, Date, Number, Promise,
    LEVEL_CHANGE_COOLDOWN_MS: 7 * 24 * 60 * 60 * 1000,
    document,
    $: id => elementsById.get(id) || null,
    formatLearningLevel: lvl => (lvl === '中学' ? '初中' : lvl),
    escapeHtml: s => String(s),
  };
  vm.createContext(ctx);
  vm.runInContext(
    [
      'const LEVEL_CHANGE_COOLDOWN_DAYS = 7;',
      'let activeLevelChangeDialogCleanup = null;',
      extractFn('formatNextLevelChangeMonthDay'),
      extractFn('closeLevelChangeConfirmDialog'),
      extractFn('confirmParentLearningLevelChange'),
    ].join('\n'),
    ctx
  );

  const baseNow = Date.parse('2026-12-23T20:00:00+08:00');

  // 1. Confirm flow
  const p1 = ctx.confirmParentLearningLevelChange({ nextLevel: '高中', nowMs: baseNow });
  const dialog1 = elementsById.get('levelChangeConfirmDialog');
  assert.ok(dialog1, 'dialog should be mounted');
  assert.match(dialog1.innerHTML, /role="dialog"/);
  assert.match(dialog1.innerHTML, /aria-modal="true"/);
  assert.match(dialog1.innerHTML, /确定将难度调整为「高中」吗/);
  assert.match(dialog1.innerHTML, /下次可调整难度的时间是 12月30号/);
  dialog1.dispatch('click', { target: dialog1._confirmBtn });
  assert.equal(await p1, true);
  assert.equal(bodyChildren.length, 0);
  assert.equal(document.listenerCount('keydown'), 0);

  // 2. Backspace blocked + Escape cancels
  const p2 = ctx.confirmParentLearningLevelChange({ nextLevel: '小学', nowMs: baseNow });
  const bs = document.dispatchKeydown('Backspace');
  assert.equal(bs.defaultPrevented, true);
  assert.equal(bs.propagationStopped, true);
  assert.equal(bodyChildren.length, 1);

  const esc = document.dispatchKeydown('Escape');
  assert.equal(esc.defaultPrevented, true);
  assert.equal(esc.propagationStopped, true);
  assert.equal(await p2, false);
  assert.equal(bodyChildren.length, 0);

  // 3. Re-entrancy resolves first dialog false and leaves one dialog; backdrop click cancels second
  const p3 = ctx.confirmParentLearningLevelChange({ nextLevel: '高中', nowMs: baseNow });
  const p4 = ctx.confirmParentLearningLevelChange({ nextLevel: 'CET4_6_TOEFL', nowMs: baseNow });
  assert.equal(await p3, false);
  assert.equal(bodyChildren.length, 1);
  const dialog4 = elementsById.get('levelChangeConfirmDialog');
  dialog4.dispatch('click', { target: dialog4 });
  assert.equal(await p4, false);
  assert.equal(bodyChildren.length, 0);
});

test('saveParentLearningSettings intercepts level change with confirmation dialog, skips PUT on cancel, and includes server date on confirm and 409 cooldown', async () => {
  const putCalls = [];
  const toasts = [];
  let loadingCount = 0;
  let dialogDecision = false;
  let dialogCalls = 0;
  let shouldThrowCooldown = false;

  const selectEl = { value: '高中', dataset: { currentLevel: '中学' } };
  const serverNextAt = Date.parse('2026-12-30T21:00:00+08:00');

  const ctx = {
    Intl, Date, Number, Promise, JSON,
    DEMO_MODE: false,
    DEFAULT_LEVEL: '中学',
    state: { user: 'qiuqiu', level: '中学', learningSettings: { learningLevel: '中学' } },
    $: id => (id === 'parentLearningLevel' ? selectEl : null),
    confirmParentLearningLevelChange: async ({ nextLevel }) => {
      dialogCalls++;
      assert.equal(nextLevel, '高中');
      return dialogDecision;
    },
    showLoading: () => { loadingCount++; },
    hideLoading: () => {},
    api: async (url, opts) => {
      putCalls.push({ url, opts });
      if (shouldThrowCooldown) {
        const err = new Error('cooldown');
        err.status = 409;
        err.payload = { success: false, error: 'cooldown', settings: { nextLevelChangeAt: serverNextAt } };
        throw err;
      }
      return {
        settings: {
          userId: 'qiuqiu',
          learningLevel: selectEl.value,
          nextLevelChangeAt: serverNextAt,
          canChangeLevel: false,
          questionCacheStatus: selectEl.value === '中学' ? 'ready' : 'building',
        },
      };
    },
    saveUserDifficulty: () => {},
    updateLevelButtons: () => {},
    requestQuestionCacheRebuild: async () => {},
    loadQuizCacheReadiness: async () => {},
    loadParentLearningSettings: async () => {},
    showToast: (msg, type) => { toasts.push({ msg, type }); },
    normalizeApiError: e => e,
  };
  vm.createContext(ctx);
  vm.runInContext(
    [
      extractFn('formatNextLevelChangeMonthDay'),
      extractFn('saveParentLearningSettings'),
    ].join('\n'),
    ctx
  );

  // Case 1: User cancels confirmation dialog -> zero API calls, zero loading spinner
  dialogDecision = false;
  await ctx.saveParentLearningSettings();
  assert.equal(dialogCalls, 1);
  assert.equal(putCalls.length, 0);
  assert.equal(loadingCount, 0);
  assert.equal(ctx.state.level, '中学');

  // Case 2: Unchanged level -> no dialog shown, PUT executes normally
  selectEl.value = '中学';
  await ctx.saveParentLearningSettings();
  assert.equal(dialogCalls, 1, 'unchanged level must not trigger confirmation dialog');
  assert.equal(putCalls.length, 1);
  assert.equal(toasts.at(-1).msg, '学习设置已保存');

  // Case 3: User confirms level change -> PUT executes and Toast includes server nextLevelChangeAt date
  selectEl.value = '高中';
  selectEl.dataset.currentLevel = '中学';
  ctx.state.level = '中学';
  ctx.state.learningSettings = { learningLevel: '中学' };
  dialogDecision = true;
  await ctx.saveParentLearningSettings();
  assert.equal(dialogCalls, 2);
  assert.equal(putCalls.length, 2);
  assert.equal(ctx.state.level, '高中');
  assert.match(toasts.at(-1).msg, /12月30号/);

  // Case 4: Backend returns 409 cooldown -> friendly Chinese message with next date
  selectEl.value = '高中';
  selectEl.dataset.currentLevel = '中学';
  ctx.state.level = '中学';
  ctx.state.learningSettings = { learningLevel: '中学' };
  shouldThrowCooldown = true;
  await ctx.saveParentLearningSettings();
  assert.equal(toasts.at(-1).type, 'error');
  assert.match(toasts.at(-1).msg, /7 天/);
  assert.match(toasts.at(-1).msg, /12月30号/);
});
