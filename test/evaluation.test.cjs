const assert = require('node:assert/strict');
const test = require('node:test');
const {
  route, itemKey, scoreOf, templateKeys, resolveTemplate, genericComment, commentForField,
  checkProgress, readList, readQuestions, start,
} = require('../ucas-evaluation-assistant.user.js');

const base = 'https://jwxk.ucas.ac.cn/evaluate/';
const teacherList = route('/evaluate/teacher/101');
const courseList = route('/evaluate/course/101');
const teacher = route('/evaluate/evaluateTeacher/101/200/300/0');
const item = itemKey(teacher);

function listFixture(headings, entries) {
  const cell = (textContent, nodes = []) => ({ textContent, querySelectorAll: () => nodes });
  const link = ([textContent, href]) => ({
    tagName: 'A', textContent, matches: () => true, getAttribute: () => href,
  });
  const rows = [
    { cells: headings.map(text => cell(text)) },
    ...entries.map(({ cells, action }) => ({
      cells: [...cells.map(text => cell(text)), cell('', action ? [link(action)] : [])],
    })),
  ];
  return { querySelectorAll: () => [{ rows }] };
}

function questionFixture(total, headers, options = {}) {
  const cell = textContent => ({ textContent });
  const header = { cells: ['序号', '评估内容', ...headers].map(cell) };
  const radioGroups = Array.from({ length: total }, (_, index) => {
    const cells = [cell(String(index + 1)), cell('题目 ' + (index + 1)), ...headers.map(() => cell(''))];
    const radios = cells.slice(2).map((column, offset) => ({
      name: 'item_' + index,
      value: String(offset * 10),
      closest: () => column,
      matches: () => Boolean(options.disabled && index === 0 && offset === 0),
    }));
    return { cells, radios, querySelectorAll: () => radios };
  });
  const scored = {
    rows: [header, { cells: [cell('主题')], querySelectorAll: () => [] }, ...radioGroups],
    querySelectorAll: () => radioGroups.flatMap(group => group.radios),
  };
  header.querySelectorAll = () => [];
  const extra = {
    rows: [{ cells: ['教室舒适度'].map(cell), querySelectorAll: () => [{}] }],
  };
  const form = { querySelectorAll: selector => {
    assert.equal(selector, 'table');
    return options.extra ? [extra, scored] : [scored];
  } };
  return { form, radioGroups };
}

const headers = ['非常符合/\n非常满意', '符合/满意', '一般', '较不符合/较不满意', '不符合/不满意'];

test('已核对的教师和课程路径能定位同一评价，修改标志不影响匹配', () => {
  assert.equal(item, itemKey(route('/evaluate/evaluateTeacher/101/200/300/1')));
  assert.equal(itemKey(route('/evaluate/evaluateCourse/101/200/0')), 'course/101/200/');
  assert.equal(route('/evaluate/saveTeacherEval/101/200/300'), null);
});

test('教师列表识别状态，相同课程下区分教师，拒绝站外评价链接', () => {
  const document = listFixture(['课程名称', '主讲教师', '操作区'], [
    { cells: ['测试课程', '教师甲'], action: ['评估', '/evaluate/evaluateTeacher/101/200/300/0'] },
    { cells: ['测试课程', '教师乙'], action: ['修改评估', '/evaluate/evaluateTeacher/101/200/301/0'] },
    { cells: ['测试课程', '教师丙'] },
    { cells: ['测试课程', '教师丁'], action: ['评估', 'https://example.org/evaluate/evaluateTeacher/101/200/302/0'] },
  ]);
  const rows = readList(document, teacherList, base);
  assert.deepEqual(rows.map(row => row.status), ['pending', 'done', 'unavailable', 'pending']);
  assert.equal(rows[0].teacher, '教师甲');
  assert.equal(rows[0].target.key, item);
  assert.notEqual(rows[1].target.key, item);
  assert.equal(rows[3].target, null);
});

test('课程列表允许缺少教师列', () => {
  const document = listFixture(['课程名称', '操作区'], [
    { cells: ['测试课程'], action: ['修改评估', '/evaluate/evaluateCourse/101/200/0'] },
  ]);
  const [row] = readList(document, courseList, base);
  assert.equal(row.status, 'done');
  assert.equal(row.target.key, 'course/101/200/');
});

test('教师评分按列标题识别 21 项，单选值的编号不用于判断分数', () => {
  const { form, radioGroups } = questionFixture(21, headers);
  const questions = readQuestions(form);
  assert.equal(questions.length, 21);
  assert.equal(questions[0].options.get(5), radioGroups[0].radios[0]);
  assert.equal(questions[0].options.get(1), radioGroups[0].radios[4]);
  assert.equal(scoreOf('符合／满意'), 4);
});

test('课程识别 22 项评分，忽略评分表外的附加选择题', () => {
  const { form } = questionFixture(22, [...headers].reverse(), { extra: true });
  const questions = readQuestions(form);
  assert.equal(questions.length, 22);
  assert.equal(questions[0].options.get(5).value, '40');
});

test('列标题不明或评分控件禁用时停止识别', () => {
  assert.equal(readQuestions(questionFixture(21, ['未知', ...headers.slice(1)]).form), null);
  assert.equal(readQuestions(questionFixture(21, headers, { disabled: true }).form), null);
});

test('模板逐题覆盖，课程和教师问卷的模板独立', () => {
  assert.deepEqual(templateKeys(teacher), [
    'template/teacher', 'template/teacher/101/200', 'template/teacher/101/200/300',
  ]);
  assert.deepEqual(templateKeys(route('/evaluate/evaluateCourse/101/200/0')), [
    'template/course', 'template/course/101/200',
  ]);
  const result = resolveTemplate([
    { scores: [['题一', 3], ['题二', 4]] },
    { comments: [['建议', '我希望增加课程讨论时间。']] },
    { scores: [['题一', 2]] },
  ]);
  assert.deepEqual([...result.scores], [['题一', 2], ['题二', 4]]);
  assert.equal(result.comments.get('建议'), '我希望增加课程讨论时间。');
  assert.equal(resolveTemplate([]).scores.size, 0);
});

test('教师与课程的通用评语至少 15 个汉字，事实题保持手填', () => {
  const prompts = ['这位老师的教学，你最喜欢什么？', '您对老师有哪些意见和建议？',
    '1.这门课程我最喜欢什么？', '2.您对本课程有什么意见和建议？'];
  for (const prompt of prompts) assert.ok((genericComment(prompt).match(/\p{Script=Han}/gu) ?? []).length >= 15);
  assert.notEqual(genericComment(prompts[0]), genericComment(prompts[1]));
  assert.equal(genericComment('每周花多少小时？'), '');
});

test('通用评语需要启用，用户文本优先，超长或过短的文本不填入', () => {
  const preset = genericComment('最喜欢什么？');
  const custom = '我希望将课堂练习安排在每个知识点讲解之后。';
  assert.equal(commentForField(undefined, preset, false, 15, 200), '');
  assert.equal(commentForField(undefined, preset, true, 15, 200), preset);
  assert.equal(commentForField(custom, preset, true, 15, 200), custom);
  assert.equal(commentForField('太短', preset, true, 15, 200), '');
  assert.equal(commentForField(undefined, preset, true, 15, 20), '');
});

test('只有同类同学期评价从待评价变成已评价后才可跳下一项', () => {
  const attempt = { kind: 'teacher', term: '101', key: item, wasPending: true, time: Date.now() };
  const next = { key: 'teacher/101/200/301', href: base + 'evaluateTeacher/101/200/301/0' };
  const saved = { status: 'done', target: { key: item } };
  const rows = [saved, { status: 'unavailable' }, { status: 'pending', target: next }];
  assert.deepEqual(checkProgress(rows, attempt, teacherList), { confirmed: true, next, pending: true });
  assert.deepEqual(checkProgress(rows, { ...attempt, wasPending: false }, teacherList), { confirmed: false });
  assert.deepEqual(checkProgress(rows, { ...attempt, time: 0 }, teacherList), { confirmed: false });
  assert.deepEqual(checkProgress([{ ...saved, status: 'pending' }], attempt, teacherList), { confirmed: false });
  assert.deepEqual(checkProgress([saved, saved], attempt, teacherList), { confirmed: false });
  assert.deepEqual(checkProgress([saved], attempt, teacherList), { confirmed: true, next: null, pending: false });
  assert.equal(checkProgress(rows, attempt, courseList), null);
});

function assistantFixture() {
  const { form, radioGroups } = questionFixture(2, headers);
  const [radios] = radioGroups;
  const tableQuery = form.querySelectorAll;
  for (const group of radioGroups) {
    for (const radio of group.radios) {
      radio.click = () => {
        for (const option of group.radios) option.checked = option === radio;
      };
    }
  }

  const listeners = new Map();
  const comment = {
    name: 'reply', value: '', minLength: 15, maxLength: 200,
    labels: [{ textContent: '您对老师有哪些意见和建议？' }], dispatchEvent() {},
  };
  Object.assign(form, {
    querySelectorAll(selector) {
      if (selector.startsWith('textarea')) return [comment];
      if (selector.startsWith('input')) return [];
      return tableQuery(selector);
    },
    contains: node => node === comment,
    addEventListener: (type, listener) => listeners.set(type, listener),
  });

  const nodes = [];
  function element(tag) {
    const callbacks = new Map();
    const node = {
      tag, dataset: {}, style: {}, value: '', children: [],
      append(child) { this.children.push(child); },
      replaceChildren() { this.children.length = 0; },
      attachShadow() { return element('shadow'); },
      addEventListener: (type, callback) => callbacks.set(type, callback),
      emit: type => callbacks.get(type)(),
      setAttribute() {}, focus() {},
    };
    nodes.push(node);
    return node;
  }

  const settings = new Map();
  const session = new Map();
  let observe;
  let visibleError;
  const window = {
    location: new URL('/evaluate/evaluateTeacher/101/200/300/0', base),
    document: {
      body: element('body'), createElement: element, querySelector: () => form,
      querySelectorAll: () => visibleError ? [{ textContent: visibleError, getClientRects: () => [1] }] : [],
    },
    sessionStorage: { getItem: key => session.get(key), setItem: (key, value) => session.set(key, value),
      removeItem: key => session.delete(key) },
    Event,
    MutationObserver: class { constructor(callback) { observe = callback; } observe() {} },
    getComputedStyle: () => ({ visibility: 'visible' }),
    setTimeout: () => 1, clearTimeout() {},
  };
  start(window, { get: key => settings.get(key), set: (key, value) => settings.set(key, value) });
  return {
    byAction: action => nodes.find(node => node.dataset.ucasAction === action),
    host: nodes.find(node => node.id === 'ucas-evaluation-assistant'),
    comment, settings, session, radios,
    nativeSave: () => listeners.get('submit')({ type: 'submit', isTrusted: true }),
    showError(message) { visibleError = message; observe(); },
  };
}

test('首次使用不会将空表单标为可核对，快速配置只写空白项且默认不存模板', () => {
  const { byAction, host, comment, settings, radios } = assistantFixture();
  assert.equal(host.dataset.state, 'setup');
  assert.equal(byAction('fill-template').textContent, '配置第一份评价');
  byAction('fill-template').emit('click');
  assert.equal(host.dataset.state, 'setup');
  radios.radios[0].click();
  byAction('quick-score').value = '4';
  byAction('quick-comment').value = '太短';
  byAction('apply-current').emit('click');
  assert.match(byAction('quick-status').textContent, /至少需要 15 字/);
  assert.equal(host.dataset.scoresComplete, 0);
  byAction('quick-comment').value = '';
  byAction('apply-current').emit('click');
  assert.equal(host.dataset.state, 'incomplete');
  assert.equal(host.dataset.scoresComplete, 2);
  assert.equal(host.dataset.commentsComplete, 0);
  assert.equal(host.dataset.missing, 1);
  assert.equal(radios.radios[0].checked, true);
  assert.equal(comment.value, '');
  assert.equal(settings.size, 0);
});

test('切换范围保留未保存草稿，快速配置按明确选择复用', () => {
  const { byAction, host, comment, settings } = assistantFixture();
  const scope = byAction('scope');
  const score = byAction('score-field');
  score.value = '2';
  scope.value = '0';
  scope.emit('change');
  assert.equal(score.value, '');
  scope.value = '2';
  scope.emit('change');
  assert.equal(score.value, '2');
  assert.equal(settings.size, 0);
  byAction('quick-score').value = '4';
  byAction('quick-generic').checked = true;
  byAction('quick-scope').value = '0';
  byAction('apply-current').emit('click');
  assert.equal(host.dataset.state, 'review');
  assert.ok(comment.value.length >= 15);
  assert.equal(settings.get('template/teacher').scores[0][1], 4);
});

test('收到明确的保存失败信息后保留正文并允许重新保存', () => {
  const { byAction, host, comment, session, nativeSave, showError } = assistantFixture();
  comment.value = '建议增加课堂案例，帮助同学理解课程的核心内容。';
  nativeSave();
  assert.equal(host.dataset.state, 'save-pending');
  showError('请输入验证码');
  assert.equal(host.dataset.state, 'save-error');
  assert.match(byAction('status').textContent, /验证码/);
  assert.match(comment.value, /课堂案例/);
  assert.equal(session.size, 0);
  nativeSave();
  assert.equal(host.dataset.state, 'save-pending');
  assert.equal(session.size, 1);
});
