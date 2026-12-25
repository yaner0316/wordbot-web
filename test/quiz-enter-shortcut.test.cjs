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

function makeButton({ id = '', className = '', optionIndex = undefined } = {}) {
  const classes = new Set(className.split(/\s+/).filter(Boolean));
  const btn = {
    id,
    tagName: 'BUTTON',
    dataset: optionIndex !== undefined ? { optionIndex: String(optionIndex) } : {},
    classList: {
      contains: name => classes.has(name),
    },
    closest(selector) {
      if (selector.includes('button')) return btn;
      return null;
    },
  };
  return btn;
}

function createHarness({ currentQuestion = 0, answers = [1, null], questions = null, currentPage = 'quiz' } = {}) {
  let nextCalls = 0;
  let submitCalls = 0;
  const domById = new Map();
  domById.set('loadingOverlay', { classList: { contains: () => false } });
  domById.set('hdSheet', { inert: true });

  const quizQuestions = questions || [
    { type: 1, context: 'Q1 _____', options: ['A. a', 'B. b', 'C. c', 'D. d'] },
    { type: 1, context: 'Q2 _____', options: ['A. a', 'B. b', 'C. c', 'D. d'] },
  ];

  const ctx = {
    Number,
    String,
    Boolean,
    state: {
      currentPage,
      currentQuestion,
      answers,
      submitting: false,
      quiz: {
        questions: quizQuestions,
        result: null,
        submissionUnknown: false,
      },
    },
    $: id => domById.get(id) || null,
    closeVocabularyProgressDefinitions() {},
    handleInAppBack() {},
    nextQuestion() { nextCalls += 1; },
    submitQuiz() { submitCalls += 1; },
  };

  vm.createContext(ctx);
  vm.runInContext(
    [
      extractFn('isEditableTarget'),
      extractFn('handleQuizEnterKeydown'),
      extractFn('handleGlobalKeydown'),
    ].join('\n'),
    ctx
  );

  function pressEnter(overrides = {}) {
    let defaultPrevented = false;
    const event = {
      key: 'Enter',
      keyCode: 13,
      repeat: false,
      isComposing: false,
      shiftKey: false,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      target: { tagName: 'BODY', closest: () => null },
      preventDefault() { defaultPrevented = true; },
      ...overrides,
    };
    ctx.handleGlobalKeydown(event);
    return { defaultPrevented };
  }

  return {
    ctx,
    domById,
    pressEnter,
    get nextCalls() { return nextCalls; },
    get submitCalls() { return submitCalls; },
  };
}

test('Enter on non-final quiz question calls nextQuestion when body or already-selected option has focus', () => {
  const h = createHarness({ currentQuestion: 0, answers: [1, null] });

  // Focus on body
  const r1 = h.pressEnter();
  assert.equal(r1.defaultPrevented, true);
  assert.equal(h.nextCalls, 1);
  assert.equal(h.submitCalls, 0);

  // Focus on the ALREADY selected option button (index 1 === state.answers[0])
  const selectedOptBtn = makeButton({ className: 'option-btn selected', optionIndex: 1 });
  const r2 = h.pressEnter({ target: selectedOptBtn });
  assert.equal(r2.defaultPrevented, true);
  assert.equal(h.nextCalls, 2);
  assert.equal(h.submitCalls, 0);
});

test('Enter on final quiz question calls submitQuiz', () => {
  const h = createHarness({ currentQuestion: 1, answers: [1, 2] });

  const r = h.pressEnter();
  assert.equal(r.defaultPrevented, true);
  assert.equal(h.nextCalls, 0);
  assert.equal(h.submitCalls, 1);
});

test('Enter leaves native button behavior intact when focus is on unselected option, prevBtn, or home button', () => {
  const h = createHarness({ currentQuestion: 0, answers: [1, null] });

  // Unselected option button (index 2 !== state.answers[0])
  const unselectedOptBtn = makeButton({ className: 'option-btn', optionIndex: 2 });
  const r1 = h.pressEnter({ target: unselectedOptBtn });
  assert.equal(r1.defaultPrevented, false);
  assert.equal(h.nextCalls, 0);

  // prevBtn
  const prevBtn = makeButton({ id: 'prevBtn', className: 'btn btn-secondary' });
  const r2 = h.pressEnter({ target: prevBtn });
  assert.equal(r2.defaultPrevented, false);
  assert.equal(h.nextCalls, 0);

  // home button
  const homeBtn = makeButton({ className: 'quiz-home-btn' });
  const r3 = h.pressEnter({ target: homeBtn });
  assert.equal(r3.defaultPrevented, false);
  assert.equal(h.nextCalls, 0);
});

test('Enter inside #meaningAnswerInput advances unless Shift+Enter or IME composing', () => {
  const h = createHarness({
    currentQuestion: 0,
    answers: ['晋升', ''],
    questions: [
      { type: 4, answerMode: 'cn_meaning', word: 'promote' },
      { type: 4, answerMode: 'cn_meaning', word: 'advance' },
    ],
  });
  const textarea = {
    id: 'meaningAnswerInput',
    tagName: 'TEXTAREA',
    closest: () => null,
  };

  // IME composing must be ignored
  const rIme = h.pressEnter({ target: textarea, isComposing: true });
  assert.equal(rIme.defaultPrevented, false);
  assert.equal(h.nextCalls, 0);

  const rIme229 = h.pressEnter({ target: textarea, keyCode: 229 });
  assert.equal(rIme229.defaultPrevented, false);
  assert.equal(h.nextCalls, 0);

  // Shift+Enter allows newline
  const rShift = h.pressEnter({ target: textarea, shiftKey: true });
  assert.equal(rShift.defaultPrevented, false);
  assert.equal(h.nextCalls, 0);

  // Plain Enter prevents newline and advances
  const rPlain = h.pressEnter({ target: textarea });
  assert.equal(rPlain.defaultPrevented, true);
  assert.equal(h.nextCalls, 1);
});

test('Enter is ignored when repeat, submitting, non-quiz page, or modal/loading overlay is active', () => {
  const h = createHarness({ currentQuestion: 0, answers: [1, null] });

  // Key repeat
  assert.equal(h.pressEnter({ repeat: true }).defaultPrevented, false);
  assert.equal(h.nextCalls, 0);

  // Submitting
  h.ctx.state.submitting = true;
  assert.equal(h.pressEnter().defaultPrevented, false);
  assert.equal(h.nextCalls, 0);
  h.ctx.state.submitting = false;

  // Loading overlay active
  h.domById.set('loadingOverlay', { classList: { contains: name => name === 'active' } });
  assert.equal(h.pressEnter().defaultPrevented, false);
  assert.equal(h.nextCalls, 0);
  h.domById.set('loadingOverlay', { classList: { contains: () => false } });

  // Non-quiz page
  h.ctx.state.currentPage = 'home';
  assert.equal(h.pressEnter().defaultPrevented, false);
  assert.equal(h.nextCalls, 0);
});
