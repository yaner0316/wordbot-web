const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../src/app.js'), 'utf8');
const start = app.indexOf('function renderResults(data)');
const end = app.indexOf('function toggleAnalysis()', start);
assert.ok(start >= 0 && end > start, 'renderResults must exist');

function render(data) {
  const result = { innerHTML: '' };
  const c = {
    state: { session: { kind: 'quiz', analysisViewed: false, remainingRecordIds: [] }, quiz: { questions: [] } },
    _showAnalysis: false,
    escapeHtml: value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    buildAnimalGardenRewardHtml: () => '',
    getEncourage: () => '继续加油',
    isMeaningReviewQuestion: () => false,
    mergeResultQuestionSnapshot: (_question, item) => item,
    buildOptionMeaningsExplanation: () => '',
    buildContextTranslationHtml: () => '',
    formatOptionDisplayText: value => value,
    buildMeaningReviewExplanation: () => '',
    buildTeachingAnalysisHtml: require('../src/quiz-logic.js').buildTeachingAnalysisHtml,
    normalizeArticleContext: require('../src/quiz-logic.js').normalizeArticleContext,
    updateResultActions() {},
    launchConfetti() {},
    $: id => id === 'resultContent' ? result : null,
  };
  vm.createContext(c);
  vm.runInContext('let _showAnalysis = false;\n' + app.slice(start, end), c);
  c.renderResults(data);
  return result.innerHTML;
}
test('actual result rendering includes stored teaching analysis and transparent legacy missing state',()=>{
 const data={correct:0,total:1,accuracy:'0%',masteredWords:[],results:[{type:1,word:'library',context:'We borrowed books from the _____ yesterday.',options:['A. library','B. cafeteria','C. gymnasium','D. auditorium'],answer:'A',your:'D',correct:false,teachingAnalysis:{schemaVersion:1,clue:'borrowed books',clueReason:'借阅图书是关键线索。',correctWord:'library',correctReason:'图书馆提供图书借阅服务。',options:[
 {word:'library',fits:true,meaning:'图书馆',reason:'图书馆提供借阅图书的服务。'},
 {word:'cafeteria',fits:false,meaning:'食堂',reason:'食堂提供饭菜，没有借书用途。'},
 {word:'gymnasium',fits:false,meaning:'体育馆',reason:'体育馆用于运动，没有借书用途。'},
 {word:'auditorium',fits:false,meaning:'礼堂',reason:'礼堂用于集会，没有借书用途。'},
 ]}}]};
 assert.match(render(data),/句中线索/);assert.match(render(data),/礼堂用于集会/);
 assert.match(render({...data,results:[{...data.results[0],teachingAnalysis:null}]}),/当时未保存完整教学解析/);
});

test('results show newly mastered meanings with escaped meaning text and fully mastered word count', () => {
  const html = render({
    correct: 9, total: 10, accuracy: '90%', masteredWords: ['bright'],
    newlyMasteredMeanings: [
      { meaningId: 'bright-1', recordId: 'bright-1', word: 'bright', meaningZh: '明亮的 <清楚的>' },
      { meaningId: 'bright-2', recordId: 'bright-2', word: 'bright', meaningZh: '聪明的 & 机敏的' },
    ],
    results: [],
  });
  assert.match(html, /本次新掌握\s*2\s*个词义/);
  assert.match(html, /bright/);
  assert.match(html, /明亮的 &lt;清楚的&gt;/);
  assert.match(html, /聪明的 &amp; 机敏的/);
  assert.match(html, /其中\s*1\s*个单词已全部掌握/);
});

test('empty mastery feedback does not invent new mastery and keeps legacy fully mastered words', () => {
  const empty = render({ correct: 7, total: 10, accuracy: '70%', masteredWords: [], newlyMasteredMeanings: [], results: [] });
  assert.doesNotMatch(empty, /本次新掌握|其中.*已全部掌握/);
  const legacy = render({ correct: 8, total: 10, accuracy: '80%', masteredWords: ['steady'], results: [] });
  assert.match(legacy, /新掌握\s*1\s*个单词/);
});

test('formal result combines legacy recognized and consolidating meanings', () => {
  const html = render({ correct: 8, total: 10, accuracy: '80%', mode: 'real', masteredWords: [], newlyMasteredMeanings: [],
    progressSummary: { newlyMastered: 0, consolidating: 5, recognized: 3 }, results: [] });
  assert.match(html, /新掌握\s*0\s*个词义/);
  assert.match(html, /巩固中\s*8\s*个词义/);
  assert.doesNotMatch(html, /已认识/);
  assert.doesNotMatch(render({ correct: 1, total: 1, accuracy: '100%', mode: 'practice', progressSummary: { newlyMastered: 0, consolidating: 1, recognized: 0 }, results: [] }), /巩固中\s*1\s*个词义/);
});
