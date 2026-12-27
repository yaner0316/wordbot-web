const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const context = {};
vm.createContext(context);
vm.runInContext(
    fs.readFileSync(path.join(__dirname, '..', 'src', 'quiz-logic.js'), 'utf8'),
    context
);

const {
    adaptDemoContextByLevel,
    buildOptionMeaningsExplanation,
    buildQuestionExplanation,
    buildMeaningReviewExplanation,
    formatOptionDisplayText,
    inspectQuizContentForBlockingIssue,
    inspectFormalQuizResponse,
    normalizeQuestionMeaningIdentity,
    normalizeArticleContext,
    optionWord,
} = context.WordBotQuizLogic;

const escapeHtml = value => String(value);
test('teaching reasons follow word identity after option letters change and legacy stays transparent',()=>{
    const q={type:1,context:'We borrowed books from the _____ yesterday.',options:['A. cafeteria','B. library','C. gymnasium','D. auditorium'],answer:'B',teachingAnalysis:{schemaVersion:1,clue:'borrowed books',clueReason:'借阅图书是关键线索。',correctWord:'library',correctReason:'图书馆提供图书借阅。',options:[
      {word:'library',fits:true,meaning:'图书馆',reason:'图书馆可以借阅图书。'},
      {word:'gymnasium',fits:false,meaning:'体育馆',reason:'体育馆提供运动场地，未提供借书线索。'},
      {word:'auditorium',fits:false,meaning:'礼堂',reason:'礼堂主要用于演出和集会，不能满足借书用途。'},
      {word:'cafeteria',fits:false,meaning:'食堂',reason:'食堂提供就餐服务，不能满足借书用途。'},
    ]}};
    const html=buildQuestionExplanation(q,{your:'D',correct:false},escapeHtml);
    assert.match(html,/句中线索/);
    assert.match(html,/A\. cafeteria[^]*食堂提供就餐服务/);
    assert.match(html,/D\. auditorium[^]*礼堂主要用于/);
    assert.match(buildQuestionExplanation({...q,teachingAnalysis:null},{your:'D',correct:false},escapeHtml),/当时未保存完整教学解析/);
});

function makeFormalQuiz(overrides = {}) {
    const questions = Array.from({ length: 10 }, (_, index) => ({
        type: 1,
        word: index < 2 ? 'bank' : `word-${index}`,
        context: `Question ${index + 1} uses _____.`,
        options: ['A. answer', 'B. option', 'C. choice', 'D. other'],
        answer: 'A',
        meaningId: 'meaning-' + index,
    }));
    return {
        source: 'question_cache',
        diagnostics: { fallbackUsed: false },
        questions,
        ...overrides,
    };
}

test('normalizes a or an before a fill-in blank', () => {
    assert.equal(
        normalizeArticleContext('This is a _____ example.'),
        'This is a(n) _____ example.'
    );
    assert.equal(
        normalizeArticleContext('It was an _____ opportunity.'),
        'It was a(n) _____ opportunity.'
    );
});

test('adapts demo contexts without changing the tested word', () => {
    const word = {
        word: 'significant',
        meaning: 'important or meaningful',
        cn: '重要的',
        context: 'There was a significant increase.',
    };

    assert.match(adaptDemoContextByLevel(word, 1, '小学'), /significant/);
    assert.match(adaptDemoContextByLevel(word, 1, 'CET4_6_TOEFL'), /significant/);
    assert.equal(adaptDemoContextByLevel(word, 3, '小学'), '重要的');
});

test('high-school demo fill-in contexts do not add meta explanation tails', () => {
    const word = {
        word: 'compelling',
        meaning: 'very convincing or interesting',
        cn: '令人信服的',
        context: 'The detective found compelling evidence at the scene.',
    };

    const context = adaptDemoContextByLevel(word, 1, '楂樹腑');
    assert.equal(context, word.context);
    assert.doesNotMatch(context, /which clearly illustrates/i);
    assert.doesNotMatch(context, /how the word .* is used/i);
});

test('finds the option word by answer letter', () => {
    const question = { options: ['A. abandon', 'B. resilient'] };
    assert.equal(optionWord(question, 'B'), 'resilient');
});

test('blocks a quiz set with known dirty placeholder content before rendering', () => {
    const blocked = inspectQuizContentForBlockingIssue({
        questions: [
            {
                type: 1,
                context: 'The student wrote _____ in the sentence.',
                options: ['A. genaine', 'B. resilient', 'C. bomb', 'D. crowded'],
            },
            {
                type: 1,
                context: 'The road ahead was _____ for miles.',
                options: ['A. genaine', 'B. careful', 'C. bomb', 'D. crowded'],
            },
        ],
    });

    assert.equal(blocked.blocked, true);
    assert.equal(blocked.message, '题库正在修复，请稍后再试或换一套');
});

test('allows ordinary quiz content through the frontend smoke guard', () => {
    const result = inspectQuizContentForBlockingIssue({
        questions: [
            {
                type: 1,
                context: 'Children are remarkably _____ in the face of adversity.',
                options: ['A. fragile', 'B. resilient', 'C. careful', 'D. noisy'],
            },
            {
                type: 2,
                context: 'real and sincere',
                options: ['A. genuine', 'B. formal', 'C. distant', 'D. active'],
            },
        ],
    });

    assert.equal(result.blocked, false);
});

test('allows exactly ten cache questions with meaning-level identifiers', () => {
    const result = inspectFormalQuizResponse(makeFormalQuiz());

    assert.equal(result.blocked, false);
});

test('allows a complete resumed formal challenge whose questions were created from the cache', () => {
    const result = inspectFormalQuizResponse(makeFormalQuiz({
        source: 'formal_quiz_challenge',
        diagnostics: {
            fallbackUsed: false,
            resumed: true,
            requiredCount: 10,
            readyCount: 10,
        },
    }));

    assert.equal(result.blocked, false);
});

test('blocks a formal challenge with a missing options snapshot before the answer page renders', () => {
    const quiz = makeFormalQuiz({ source: 'formal_quiz_challenge' });
    delete quiz.questions[0].options;

    const result = inspectFormalQuizResponse(quiz);

    assert.equal(result.blocked, true);
    assert.equal(result.code, 'FORMAL_QUIZ_RENDERABLE_REQUIRED');
});

test('blocks an explicitly marked partial cache challenge with one to nine questions', () => {
    for (const questionCount of [1, 9]) {
        const quiz = makeFormalQuiz({
            partialFormalChallenge: true,
            diagnostics: {
                fallbackUsed: false,
                readyCount: questionCount,
                requiredCount: 10,
            },
        });
        quiz.questions = quiz.questions.slice(0, questionCount);

        const result = inspectFormalQuizResponse(quiz);

        assert.equal(result.blocked, true, 'expected ' + questionCount + ' questions to be blocked');
        assert.equal(result.code, 'FORMAL_QUIZ_REQUIRES_TEN');
    }
});

test('still rejects an empty explicitly marked partial cache challenge', () => {
    const result = inspectFormalQuizResponse(makeFormalQuiz({
        partialFormalChallenge: true,
        questions: [],
    }));

    assert.equal(result.blocked, true);
    assert.equal(result.code, 'FORMAL_QUIZ_REQUIRES_TEN');
});

test('allows the current record_id API alias without deduplicating equal spellings', () => {
    const questions = makeFormalQuiz().questions.map((question, index) => ({
        ...question, word: 'bank', record_id: `bank-meaning-${index}`,
    }));
    const result = inspectFormalQuizResponse(makeFormalQuiz({ questions: questions.map(normalizeQuestionMeaningIdentity) }));

    assert.equal(result.blocked, false);
});

test('allows sourceRecordId as the formal meaning identity', () => {
    const questions = makeFormalQuiz().questions.map((question, index) => ({
        ...question, word: 'bank', sourceRecordId: `bank-meaning-${index}`,
    }));
    const result = inspectFormalQuizResponse(makeFormalQuiz({ questions: questions.map(normalizeQuestionMeaningIdentity) }));

    assert.equal(result.blocked, false);
});

test('accepts the real active-session DTO and wordRecordId meaning identity', () => {
    const questions = makeFormalQuiz().questions.map((question, index) => ({
        ...question,
        word: index < 2 ? 'bank' : `word-${index}`,
        wordRecordId: `meaning-${index}`,
        cacheRecordId: `cache-${index}`,
    }));
    const activeSessionDto = {
        active: true,
        testId: 'real-student',
        source: 'question_cache',
        mode: 'real',
        diagnostics: {
            fallbackUsed: false,
            resumed: true,
            requiredCount: 10,
            readyCount: questions.length,
        },
        questions,
        progress: { currentQuestion: 3, answers: ['A'] },
    };

    const result = inspectFormalQuizResponse({
        ...activeSessionDto,
        questions: activeSessionDto.questions.map(normalizeQuestionMeaningIdentity),
    });
    assert.equal(result.blocked, false);
    assert.equal(result.code, '');
    assert.equal(result.message, '');
});
test('rejects unsupported meaning identity aliases in a formal quiz', () => {
    const questions = makeFormalQuiz().questions.map((question, index) => ({
        ...question,
        word: `word-${index}`,
        sourceWordRecordId: `legacy-meaning-${index}`,
        meaningId: '',
    }));
    const result = inspectFormalQuizResponse(makeFormalQuiz({ questions }));

    assert.equal(result.blocked, true);
    assert.equal(result.code, 'FORMAL_QUIZ_MEANING_ID_REQUIRED');
});

test('blocks duplicate meaning ids even when the formal quiz has ten questions', () => {
    const quiz = makeFormalQuiz();
    quiz.questions[9].meaningId = quiz.questions[0].meaningId;
    const result = inspectFormalQuizResponse(quiz);

    assert.equal(result.blocked, true);
    assert.equal(result.code, 'FORMAL_QUIZ_MEANING_IDS_MUST_BE_UNIQUE');
    assert.match(result.message, /\u8bcd\u4e49/);
});

test('blocks live fallback formal quiz responses with actionable recovery', () => {
    const result = inspectFormalQuizResponse(makeFormalQuiz({ source: 'live_fallback' }));

    assert.equal(result.blocked, true);
    assert.equal(result.code, 'FORMAL_QUIZ_CACHE_REQUIRED');
    assert.match(result.message, /\u8fd4\u56de\u9996\u9875/);
    assert.match(result.message, /\u5bb6\u957f/);
});

test('blocks diagnostics-marked fallback even when the top-level source says cache', () => {
    const result = inspectFormalQuizResponse(makeFormalQuiz({ diagnostics: { fallbackUsed: true } }));

    assert.equal(result.blocked, true);
    assert.equal(result.code, 'FORMAL_QUIZ_CACHE_REQUIRED');
});

test('blocks a formal cache response when diagnostics are missing', () => {
    const result = inspectFormalQuizResponse(makeFormalQuiz({ diagnostics: undefined }));

    assert.equal(result.blocked, true);
    assert.equal(result.code, 'FORMAL_QUIZ_CACHE_REQUIRED');
});

test('blocks a nine-question formal set with actionable recovery', () => {
    const quiz = makeFormalQuiz();
    quiz.questions = quiz.questions.slice(0, 9);
    const result = inspectFormalQuizResponse(quiz);

    assert.equal(result.blocked, true);
    assert.equal(result.code, 'FORMAL_QUIZ_REQUIRES_TEN');
    assert.match(result.message, /10/);
    assert.match(result.message, /\u7a0d\u540e\u91cd\u8bd5/);
});

test('blocks a formal set when any question lacks meaning identity metadata', () => {
    const quiz = makeFormalQuiz();
    delete quiz.questions[4].meaningId;
    const result = inspectFormalQuizResponse(quiz);

    assert.equal(result.blocked, true);
    assert.equal(result.code, 'FORMAL_QUIZ_MEANING_ID_REQUIRED');
    assert.match(result.message, /\u8bcd\u4e49\u6807\u8bc6/);
    assert.match(result.message, /\u91cd\u5efa\u9898\u5e93/);
});
test('formats month options as proper nouns when the option set is calendar-based', () => {
    const options = ['A. march', 'B. january', 'C. october', 'D. september'];

    assert.equal(formatOptionDisplayText('march', options), 'March');
    assert.equal(formatOptionDisplayText('january', options), 'January');
    assert.equal(formatOptionDisplayText('october', options), 'October');
    assert.equal(formatOptionDisplayText('september', options), 'September');
});

test('capitalizes type-1 fill-in options only when the blank is sentence-initial', () => {
    const options = ['A. punished', 'B. rewarded', 'C. condemned', 'D. pardoned'];
    const sentenceInitial = { type: 1, context: '_____ people unfairly is wrong.', options };
    const sentenceMiddle = { type: 1, context: 'He was _____ for the mistake.', options };

    assert.equal(formatOptionDisplayText('punished', options, sentenceInitial), 'Punished');
    assert.equal(formatOptionDisplayText('rewarded', options, sentenceMiddle), 'rewarded');
});

test('normalizes ordinary capitalized option words to lowercase', () => {
    const options = ['A. Invigorate', 'B. Refresh', 'C. Tire', 'D. Energize'];

    assert.equal(formatOptionDisplayText('Invigorate', options), 'invigorate');
    assert.equal(formatOptionDisplayText('Refresh', options), 'refresh');
});
test('keeps ordinary lowercase words lowercase in non-calendar option sets', () => {
    const options = ['A. march', 'B. walk', 'C. jump', 'D. clap'];

    assert.equal(formatOptionDisplayText('march', options), 'march');
    assert.equal(formatOptionDisplayText('walk', options), 'walk');
});

test('renders all option meanings before the reasoning', () => {
    const question = {
        type: 2,
        context: 'able to recover quickly',
        answer: 'B',
        options: ['A. abandon', 'B. resilient'],
        optionMeanings: ['放弃', '有韧性的'],
    };
    const result = { your: 'A', correct: false };

    const meanings = buildOptionMeaningsExplanation(question, escapeHtml);
    const reasoning = buildQuestionExplanation(question, result, escapeHtml);

    assert.match(meanings, /A\. abandon：<\/strong>放弃/);
    assert.match(meanings, /B\. resilient：<\/strong>有韧性的/);
    assert.match(reasoning, /正确选项/);
    assert.match(reasoning, /你选择的 "abandon"/);
});

test('definition analysis uses the target meaning instead of an unrelated sentence translation', () => {
    const unrelatedContextCN = '\u5b69\u5b50\u5728\u64cd\u573a\u4e0a\u8dd1\u6b65\u3002';
    const correctMeaning = '\u80fd\u5f88\u5feb\u6062\u590d\u7684\uff1b\u6709\u97e7\u6027\u7684';
    const html = buildQuestionExplanation(
        {
            type: 2,
            context: 'able to recover quickly after something difficult',
            contextCN: unrelatedContextCN,
            correctMeaning,
            answer: 'B',
            options: ['A. fragile', 'B. resilient', 'C. careless', 'D. noisy'],
        },
        { your: 'B', correct: true },
        escapeHtml
    );

    assert.doesNotMatch(html, /\u9898\u5e72\u89e3\u91ca/);
    assert.doesNotMatch(html, /\u5728\u672c\u9898\u4e2d\u7684\u610f\u601d/);
    assert.doesNotMatch(html, new RegExp(unrelatedContextCN));
});
test('translation-choice analysis explains which English word matches the Chinese meaning', () => {
    const html = buildQuestionExplanation(
        {
            type: 3,
            context: '\u80fd\u5f88\u5feb\u6062\u590d\u7684\uff1b\u6709\u97e7\u6027\u7684',
            answer: 'B',
            options: ['A. fragile', 'B. resilient', 'C. careless', 'D. noisy'],
        },
        { your: 'B', correct: true },
        escapeHtml
    );

    assert.match(html, /resilient/);
    assert.doesNotMatch(html, /\u9898\u5e72\u89e3\u91ca/);
});
test('fill-in analysis shows a sentence translation as the question explanation', () => {
    const html = buildQuestionExplanation(
        {
            type: 1,
            context: 'I used bright _____ to draw a happy sun.',
            contextCN: '\u6211\u7528\u660e\u4eae\u7684\u8721\u7b14\u753b\u4e86\u4e00\u4e2a\u5f00\u5fc3\u7684\u592a\u9633\u3002',
            answer: 'A',
            options: ['A. crayons', 'B. pencils', 'C. erasers', 'D. rulers'],
        },
        { your: 'A', correct: true },
        escapeHtml
    );

    assert.doesNotMatch(html, /\u9898\u5e72\u89e3\u91ca/);
    assert.doesNotMatch(html, /\u5728\u672c\u9898\u4e2d\u7684\u610f\u601d/);
    assert.match(html, /\u6211\u7528\u660e\u4eae\u7684\u8721\u7b14\u753b\u4e86\u4e00\u4e2a\u5f00\u5fc3\u7684\u592a\u9633/);
    assert.doesNotMatch(html, /\u9898\u5e72\u7ebf\u7d22/);
    assert.doesNotMatch(html, /\u7a7a\u683c\u5904\u9700\u8981/);
});
test('fill-in analysis shows the completed sentence in Chinese, not English', () => {
    const html = buildQuestionExplanation(
        {
            type: 1,
            context: 'She took a course to _____ her coding skills, and soon landed a better job.',
            contextCN: '\u5979\u53c2\u52a0\u4e86\u4e00\u95e8\u8bfe\u6765\u63d0\u5347\u7f16\u7a0b\u6280\u80fd\uff0c\u5e76\u5f88\u5feb\u627e\u5230\u4e86\u66f4\u597d\u7684\u5de5\u4f5c\u3002',
            answer: 'B',
            options: ['A. restore', 'B. improve', 'C. maintain', 'D. assess'],
        },
        { your: 'B', correct: true },
        escapeHtml
    );

    const completedSentenceLine = html.match(/\u5b8c\u6574\u53e5\u5b50\uff1a<\/strong>(.*?)<\/div>/)?.[1] || '';
    assert.match(completedSentenceLine, /\u63d0\u5347\u7f16\u7a0b\u6280\u80fd/);
    assert.doesNotMatch(completedSentenceLine, /She took a course/);
});

test('fill-in analysis does not repeat the translated sentence as the question explanation', () => {
    const sentenceCN = '\u5c3d\u7ba1\u8fd9\u4e9b\u6307\u63a7\u88ab\u5426\u8ba4\uff0c\u8fd9\u8d77\u4e11\u95fb\u4ecd\u7136\u635f\u5bb3\u4e86\u4ed6\u7684\u58f0\u8a89\u3002';
    const meaningCN = '\u4e11\u95fb';
    const html = buildQuestionExplanation(
        {
            type: 1,
            context: 'Although the accusations were denied, the _____ damaged his reputation.',
            contextCN: sentenceCN,
            correctMeaning: meaningCN,
            answer: 'C',
            options: ['A. soil', 'B. mud', 'C. dirt', 'D. dust'],
        },
        { your: 'C', correct: true },
        escapeHtml
    );

    assert.equal(html.split(sentenceCN).length - 1, 1);
    assert.doesNotMatch(html, /\u9898\u5e72\u89e3\u91ca/);
    assert.match(html, new RegExp(meaningCN));
});
test('renders Chinese meaning review feedback without multiple-choice wording', () => {
    const html = buildMeaningReviewExplanation(
        { type: 4, answerMode: 'cn_meaning', word: 'kitten' },
        { your: '小猫', answer: '小猫；幼猫', correct: true },
        escapeHtml
    );

    assert.match(html, /你的答案/);
    assert.match(html, /参考释义/);
    assert.match(html, /小猫；幼猫/);
    assert.doesNotMatch(html, /正确选项/);
});

test('preserves audited country-name spelling in question and result option displays',()=>{
 const options=['A. Cambodia','B. Laos','C. Tanzania','D. Indonesia'];
 const question={type:1,context:'They travelled to _____.',options,teachingAnalysis:{surface:{policy:'english-surface-v1'}}};
 for(const option of options) assert.equal(formatOptionDisplayText(option,options,question),option.slice(3));
});

test('normalizes indefinite articles before fill-in blanks and preserves sentence-initial case', () => {
    const { normalizeArticleContext } = require('../src/quiz-logic.js');
    assert.equal(normalizeArticleContext('We visited an _____ temple.'), 'We visited a(n) _____ temple.');
    assert.equal(normalizeArticleContext('She saw a _____ bird.'), 'She saw a(n) _____ bird.');
    assert.equal(normalizeArticleContext('An _____ temple stood there.'), 'A(n) _____ temple stood there.');
    assert.equal(normalizeArticleContext('A _____ student arrived.'), 'A(n) _____ student arrived.');
    assert.equal(normalizeArticleContext('We visited an ___ temple.'), 'We visited a(n) ___ temple.');
    assert.equal(normalizeArticleContext('We visited a(n) _____ temple.'), 'We visited a(n) _____ temple.');
    assert.equal(normalizeArticleContext('A student saw the _____.'), 'A student saw the _____.');
});
