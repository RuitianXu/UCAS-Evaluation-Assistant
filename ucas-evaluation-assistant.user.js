// ==UserScript==
// @name         国科大评教助手
// @namespace    UCAS-Evaluation-Assistant
// @version      0.3.0
// @description  辅助填写个人评价模板，保留教务系统原生保存流程
// @match        https://jwxk.ucas.ac.cn/evaluate/*
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-idle
// @noframes
// ==/UserScript==

(() => {
  'use strict';

  const origin = 'https://jwxk.ucas.ac.cn';
  const attemptKey = 'ucas-evaluation-save-attempt';
  const confirmedNextKey = 'ucas-evaluation-confirmed-next';
  const radioSelector = 'input[type="radio"]';
  const actionSelector = 'a,button,input[type="button"],input[type="submit"]';
  const normalize = value => (value ?? '').replace(/\s+/g, '').replace(/／/g, '/');
  const label = node => (node?.textContent ?? '').trim().replace(/\s+/g, ' ');
  const actionLabel = node => normalize(node?.tagName === 'INPUT' ? node.value : node?.textContent);

  function route(path) {
    const list = path.match(/^\/evaluate\/(teacher|course)\/(\d+)\/?$/);
    if (list) return { page: 'list', kind: list[1], term: list[2] };
    const teacher = path.match(/^\/evaluate\/evaluateTeacher\/(\d+)\/(\d+)\/(\d+)(?:\/[01])?\/?$/);
    if (teacher) return { page: 'form', kind: 'teacher', term: teacher[1], course: teacher[2], teacher: teacher[3] };
    const course = path.match(/^\/evaluate\/evaluateCourse\/(\d+)\/(\d+)(?:\/[01])?\/?$/);
    return course ? { page: 'form', kind: 'course', term: course[1], course: course[2], teacher: null } : null;
  }

  function itemKey(item) {
    return [item.kind, item.term, item.course, item.teacher].join('/');
  }

  function targetFor(link, base) {
    if (!link?.matches('a[href]')) return null;
    let href;
    try { href = new URL(link.getAttribute('href'), base); }
    catch { return null; }
    if (href.origin !== origin || href.username || href.password) return null;
    const item = route(href.pathname);
    return item?.page === 'form' ? { key: itemKey(item), href: href.href, item } : null;
  }

  function readList(document, current, base) {
    for (const table of document.querySelectorAll('table')) {
      const rows = [...table.rows];
      const header = rows.findIndex(row => [...row.cells].some(cell => normalize(label(cell)) === '课程名称'));
      if (header < 0) continue;
      const headings = [...rows[header].cells].map(cell => normalize(label(cell)));
      const course = headings.indexOf('课程名称');
      const teacher = headings.findIndex(text => /^(主讲教师|授课教师|教师)$/.test(text));
      const operation = headings.findIndex(text => /^(操作区|操作|评价状态|评估状态)$/.test(text));
      if (operation < 0 || (current.kind === 'teacher' && teacher < 0)) continue;
      return rows.slice(header + 1).flatMap(row => {
        if (!label(row.cells[course]) || !row.cells[operation] || row.cells.length !== headings.length) return [];
        const cell = row.cells[operation];
        const control = [...cell.querySelectorAll(actionSelector)].find(node =>
          /^(评[价估]|待评[价估]|修改评[价估]|已评[价估])$/.test(actionLabel(node)));
        const status = actionLabel(control) || normalize(label(cell));
        const target = targetFor(control, base);
        return [{
          course: label(row.cells[course]),
          teacher: label(row.cells[teacher]),
          status: /^(修改|已)评[估价]$/.test(status) ? 'done'
            : /^(待)?评[估价]$/.test(status) ? 'pending' : 'unavailable',
          target: target?.item.kind === current.kind && target.item.term === current.term ? target : null,
        }];
      });
    }
    return null;
  }

  function scoreOf(text) {
    const names = [
      /^(不符合(?:\/不满意)?|不满意)$/,
      /^(较不符合(?:\/较不满意)?|较不满意)$/,
      /^一般$/,
      /^(符合(?:\/满意)?|满意)$/,
      /^(非常符合(?:\/非常满意)?|非常满意)$/,
    ];
    const index = names.findIndex(pattern => pattern.test(normalize(text)));
    return index < 0 ? null : index + 1;
  }

  function readQuestions(form) {
    const tables = [...form.querySelectorAll('table')].filter(table => [...table.rows].some(row =>
      [...row.cells].filter(cell => scoreOf(label(cell)) !== null).length === 5));
    if (tables.length !== 1) return null;
    const table = tables[0];
    const questions = [];
    const names = new Set();
    const keys = new Set();
    for (const row of table.rows) {
      const radios = [...row.querySelectorAll(radioSelector)];
      if (!radios.length) continue;
      const columns = [...row.cells];
      const header = [...table.rows].find(candidate =>
        candidate.cells.length === columns.length &&
        [...candidate.cells].filter(cell => scoreOf(label(cell)) !== null).length === 5);
      const firstOption = columns.indexOf(radios[0].closest('td,th'));
      const question = columns.slice(0, firstOption).map(label).join(' ').trim();
      const key = normalize(question);
      const name = radios[0].name;
      if (!header || !key || keys.has(key) || !name || names.has(name) ||
          radios.length !== 5 || radios.some(radio => radio.name !== name || radio.matches(':disabled'))) return null;
      const options = new Map(radios.map(radio => [
        scoreOf(label(header.cells[columns.indexOf(radio.closest('td,th'))])), radio,
      ]));
      if (options.has(null) || options.size !== 5) return null;
      names.add(name);
      keys.add(key);
      questions.push({ key, question, options });
    }
    return questions.length && questions.length * 5 === table.querySelectorAll(radioSelector).length
      ? questions : null;
  }

  function templateKeys(current) {
    const global = 'template/' + current.kind;
    const course = [global, current.term, current.course].join('/');
    return current.teacher ? [global, course, course + '/' + current.teacher] : [global, course];
  }

  function resolveTemplate(templates) {
    const scores = new Map();
    const comments = new Map();
    for (const template of templates) {
      for (const [key, value] of template?.scores ?? []) scores.set(key, value);
      for (const [key, value] of template?.comments ?? []) comments.set(key, value);
    }
    return { scores, comments };
  }

  function genericComment(prompt) {
    const question = normalize(prompt);
    if (/(意见|建议)/.test(question)) {
      return '建议提供更清晰的学习提纲，并安排一些时间讨论重点和难点。';
    }
    if (/(最喜欢|最满意|最欣赏)/.test(question)) {
      return '我比较看重清晰的讲解和具体的例子，它们有助于理解重点和回顾知识。';
    }
    return '';
  }

  function commentForField(custom, preset, useGeneric, minLength, maxLength) {
    const text = custom || (useGeneric ? preset : '');
    return text && !commentIssue(text, minLength, maxLength) ? text : '';
  }

  function commentIssue(text, minLength, maxLength) {
    if (!text.trim()) return '尚未填写';
    if (text.trim().length < minLength) return '至少需要 ' + minLength + ' 字';
    if (maxLength >= 0 && text.length > maxLength) return '最多可填 ' + maxLength + ' 字';
    return '';
  }

  function formProgress(questions, comments, extraGroups, texts) {
    const missing = [];
    let scores = 0;
    let written = 0;
    for (const { question, key, options } of questions) {
      if ([...options.values()].some(option => option.checked)) scores++;
      else missing.push({ kind: 'score', key, title: question, reason: '尚未评分' });
    }
    for (const { node, key, title } of comments) {
      const minimum = node.minLength;
      const maximum = node.maxLength;
      const issue = commentIssue(node.value, minimum, maximum);
      if (!issue) {
        written++;
        continue;
      }
      const draftIssue = !node.value && texts.get(key) && commentIssue(texts.get(key), minimum, maximum);
      missing.push({ kind: 'comment', key, title, reason: draftIssue ? '模板评语' + draftIssue : issue });
    }
    for (const [index, group] of extraGroups.entries()) {
      if (group.some(input => input.checked)) continue;
      const [input] = group;
      const description = input.type === 'checkbox' ? '附加多选题' : '附加单选题';
      missing.push({ kind: 'extra', key: input.name, title: description + ' ' + (index + 1), reason: '请在原表单核对并填写' });
    }
    return { scores, written, missing };
  }

  function saveError(message) {
    const text = message.trim();
    if (!text || text.length > 200) return '';
    const error = /错误|不正确|无效|失败|过期|不能为空|尚未|未填写|请填写|请输入|请先|请选择|至少|不得|不足/;
    return error.test(text) && /验证码|验证问题|主观题|评语|评分|题目|提交失败|保存失败/.test(text) ? text : '';
  }

  function checkProgress(rows, attempt, current) {
    if (!attempt || attempt.kind !== current.kind || attempt.term !== current.term) return null;
    if (Date.now() - attempt.time > 30 * 60_000) return { confirmed: false };
    const matches = rows.filter(row => row.target?.key === attempt.key);
    if (matches.length !== 1 || matches[0].status !== 'done') return { confirmed: false };
    // An already evaluated row cannot prove that an edit was saved.
    if (!attempt.wasPending) return { confirmed: false };
    const index = rows.indexOf(matches[0]);
    const pending = [...rows.slice(index + 1), ...rows.slice(0, index)].find(row => row.status === 'pending');
    return { confirmed: true, next: pending?.target ?? null, pending: Boolean(pending) };
  }

  function panel(document, title, current) {
    const host = document.createElement('div');
    host.id = 'ucas-evaluation-assistant';
    Object.assign(host.dataset, { apiVersion: '1', page: current.page, kind: current.kind, term: current.term });
    host.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:10000;width:min(420px,calc(100vw - 32px));';
    const root = host.attachShadow({ mode: 'open' });
    const add = (parent, tag, text = '', action) => {
      const element = document.createElement(tag);
      element.textContent = text;
      if (action) element.dataset.ucasAction = action;
      parent.append(element);
      return element;
    };
    add(root, 'style', [
      ':host{font:14px/1.5 system-ui,sans-serif;color:#172b3f}',
      'details{background:#fff;border:1px solid #809ab0;border-radius:10px;box-shadow:0 4px 16px #142d4826;max-height:65vh;overflow:auto}',
      'summary{padding:10px 14px;background:#edf5fb;cursor:pointer;font-weight:700;position:sticky;top:0}',
      'section{padding:0 14px 12px}label{display:block;margin:8px 0}',
      'button,select,textarea{font:inherit;margin:4px 6px 4px 0}textarea{display:block;width:95%}',
      'button{cursor:pointer;padding:4px 8px}button:disabled{cursor:default}',
      'ul{padding-left:20px}a{color:#005b9a}',
    ].join(''));
    const details = add(root, 'details');
    details.open = true;
    add(details, 'summary', title);
    const content = add(details, 'section');
    const status = add(content, 'p', '', 'status');
    status.setAttribute('role', 'status');
    document.body.append(host);
    return { add, content, status, host };
  }

  function storedAttempt(storage) {
    try { return JSON.parse(storage.getItem(attemptKey)); }
    catch { return null; }
  }

  function showList(window, current, rows) {
    const { document, sessionStorage } = window;
    const { add, content, status, host } = panel(document, '国科大评教助手', current);
    const pending = rows.filter(row => row.status === 'pending');
    const done = rows.filter(row => row.status === 'done').length;
    Object.assign(host.dataset, { pending: pending.length, done, unavailable: rows.length - pending.length - done });
    status.textContent = '待评价 ' + pending.length + ' · 已评价 ' + done + ' · 不可评价 ' + (rows.length - pending.length - done);
    const contextKey = 'ucas-evaluation-list/' + current.kind + '/' + current.term;
    sessionStorage.setItem(contextKey, JSON.stringify(rows.filter(row => row.target).map(row =>
      ({ key: row.target.key, status: row.status, course: row.course, teacher: row.teacher }))));
    const progress = checkProgress(rows, storedAttempt(sessionStorage), current);
    if (progress) {
      host.dataset.previousSave = progress.confirmed ? 'confirmed' : 'unconfirmed';
      sessionStorage.removeItem(attemptKey);
      if (progress.confirmed && progress.next) {
        sessionStorage.setItem(confirmedNextKey, progress.next.key);
        window.location.assign(progress.next.href);
        return;
      }
      add(content, 'p', progress.confirmed
        ? (progress.pending ? '已确认保存。请在原列表打开下一项。' : '已确认保存。本列表没有待评价项。')
        : '当前列表无法确认本次保存结果，请核对对应条目的状态。');
    }
    const list = add(content, 'ul');
    for (const row of rows) {
      const entry = add(list, 'li');
      Object.assign(entry.dataset, { ucasEntry: row.status, course: row.course, teacher: row.teacher });
      const text = [row.course, row.teacher, { pending: '待评价', done: '已评价', unavailable: '不可评价' }[row.status]]
        .filter(Boolean).join(' · ');
      if (row.status === 'pending' && row.target) {
        add(entry, 'a', text, 'open-pending').href = row.target.href;
      } else {
        entry.textContent = text;
      }
    }
  }

  function showForm(window, current, store) {
    const { document, sessionStorage } = window;
    const form = document.querySelector('form#regfrm');
    const questions = form && readQuestions(form);
    const { add, content, status, host } = panel(document,
      '国科大评教助手 · ' + (current.teacher ? '教师评价' : '课程评价'), current);
    const listPath = '/evaluate/' + current.kind + '/' + current.term;
    const returnLink = add(content, 'a', '返回评价列表核对状态', 'return-list');
    returnLink.href = listPath;
    const key = itemKey(current);
    host.dataset.item = key;
    host.dataset.state = questions ? 'ready' : 'unsupported';
    if (sessionStorage.getItem(confirmedNextKey) === key) {
      sessionStorage.removeItem(confirmedNextKey);
      host.dataset.previousSave = 'confirmed';
      add(content, 'p', '上一项已确认保存。');
    }
    const contextKey = 'ucas-evaluation-list/' + current.kind + '/' + current.term;
    const context = JSON.parse(sessionStorage.getItem(contextKey) ?? '[]').find(row => row.key === key);
    if (context) add(content, 'p', [context.course, context.teacher].filter(Boolean).join(' · '));
    if (!questions) {
      status.textContent = '助手无法识别此页的评分表，请使用原表单填写。';
      return;
    }

    const comments = [...form.querySelectorAll('textarea:not(:disabled):not([readonly])')]
      .map(node => ({
        node,
        key: node.name,
        title: label(node.labels?.[0]) || label(node.previousElementSibling) ||
          label(node.parentElement.previousElementSibling) || '主观评语 ' + node.name,
      }))
      .filter(({ key }, _index, fields) => key && fields.filter(field => field.key === key).length === 1);
    const keys = templateKeys(current);
    const presets = new Map(comments.map(({ key, title }) => [key, genericComment(title)]).filter(([, text]) => text));
    const genericKey = 'generic-comments/' + current.kind;
    const scoreNames = new Set(questions.map(({ options }) => options.get(1).name));
    const extraGroups = new Map();
    for (const input of form.querySelectorAll('input:is([type="radio"],[type="checkbox"])[name]:not(:disabled)')) {
      if (scoreNames.has(input.name) || input.hidden || !input.getClientRects().length) continue;
      if (!extraGroups.has(input.name)) extraGroups.set(input.name, []);
      extraGroups.get(input.name).push(input);
    }
    const levels = ['不符合／不满意', '较不符合／较不满意', '一般', '符合／满意', '非常符合／非常满意'];
    function addScores(select, emptyLabel) {
      add(select, 'option', emptyLabel).value = '';
      for (const [index, name] of levels.entries()) add(select, 'option', name).value = String(index + 1);
    }

    const fill = add(content, 'button', '填充模板', 'fill-template');
    const quick = add(content, 'details');
    const quickTitle = add(quick, 'summary', '快速配置当前评价', 'open-quick-setup');
    const quickFields = add(quick, 'section');
    const quickScore = add(add(quickFields, 'label', '统一评分 '), 'select', '', 'quick-score');
    addScores(quickScore, '请选择');
    const quickComments = comments.map(({ key: fieldKey, title, node }) => {
      const area = add(add(quickFields, 'label', title), 'textarea', '', 'quick-comment');
      area.dataset.question = fieldKey;
      if (node.minLength > 0) area.placeholder = '至少 ' + node.minLength + ' 字';
      return [fieldKey, area];
    });
    let quickGeneric;
    if (presets.size) {
      const generic = add(quickFields, 'details');
      add(generic, 'summary', '预览通用评语', 'preview-generic');
      const options = add(generic, 'section');
      for (const { key, title } of comments) {
        if (presets.has(key)) add(options, 'p', title + ' ' + presets.get(key));
      }
      quickGeneric = add(add(options, 'label', '本次应用时使用通用评语补足空白 '), 'input', '', 'quick-generic');
      quickGeneric.type = 'checkbox';
      const toggle = add(add(options, 'label', '每次填充模板时使用通用评语补足空白 '), 'input', '', 'use-generic');
      toggle.type = 'checkbox';
      toggle.checked = store.get(genericKey) === true;
      toggle.addEventListener('change', () => {
        store.set(genericKey, toggle.checked);
        updateSetup();
      });
    }
    const quickScope = add(add(quickFields, 'label', '复用范围 '), 'select', '', 'quick-scope');
    add(quickScope, 'option', '仅当前表单').value = '';
    add(quickScope, 'option', '记住供本课程复用').value = '1';
    add(quickScope, 'option', '记住供所有同类问卷复用').value = '0';
    const quickApply = add(quickFields, 'button', '应用到当前表单', 'apply-current');
    const quickStatus = add(quickFields, 'p', '', 'quick-status');
    quickStatus.setAttribute('role', 'status');

    const progressDetails = add(content, 'details');
    const progressTitle = add(progressDetails, 'summary', '', 'progress');
    const missingList = add(progressDetails, 'ul');
    let appliedTexts = new Map();
    function updateProgress() {
      const { scores, written, missing } = formProgress(questions, comments, [...extraGroups.values()], appliedTexts);
      progressTitle.textContent = '评分 ' + scores + '/' + questions.length + ' · 评语 ' + written + '/' + comments.length;
      const extra = missing.filter(entry => entry.kind === 'extra').length;
      if (extraGroups.size) progressTitle.textContent += ' · 附加题 ' + (extraGroups.size - extra) + '/' + extraGroups.size;
      missingList.replaceChildren();
      for (const { kind, key: fieldKey, title, reason } of missing) {
        const row = add(missingList, 'li', title + ' · ' + reason);
        Object.assign(row.dataset, { ucasMissing: kind, question: fieldKey, reason });
      }
      Object.assign(host.dataset, { scoresComplete: scores, scoresTotal: questions.length,
        commentsComplete: written, commentsTotal: comments.length, missing: missing.length });
      return missing.length;
    }

    function updateSetup() {
      const { scores, comments: texts } = resolveTemplate(keys.map(id => store.get(id)));
      const hasMatch = questions.some(({ key: fieldKey }) => scores.has(fieldKey)) ||
        comments.some(({ key: fieldKey }) => texts.has(fieldKey)) || (presets.size && store.get(genericKey) === true);
      fill.textContent = hasMatch ? '填充模板' : '配置第一份评价';
      quickTitle.textContent = hasMatch ? '快速配置当前评价' : '配置评分与评语';
      if (!hasMatch) quick.open = true;
      return hasMatch;
    }

    const scope = add(add(content, 'label', '模板范围 '), 'select', '', 'scope');
    for (const [index, name] of ['全局', '本课程', '本课程的当前教师'].slice(0, keys.length).entries()) {
      add(scope, 'option', name).value = String(index);
    }
    scope.value = String(keys.length - 1);
    const editor = add(content, 'details');
    add(editor, 'summary', '编辑评分和评语模板', 'open-template');
    const fields = add(editor, 'section');
    const bulk = add(add(fields, 'label', '批量设置编辑器评分 '), 'select', '', 'bulk-score');
    addScores(bulk, '请选择');
    const applyBulk = add(fields, 'button', '设置全部评分', 'apply-bulk-score');
    const scoreFields = questions.map(({ key: questionKey, question }) => {
      const select = add(add(fields, 'label', question + ' '), 'select', '', 'score-field');
      select.dataset.question = questionKey;
      addScores(select, '使用上一级或手填');
      return [questionKey, select];
    });
    const commentFields = comments.map(({ key: fieldKey, title }) => {
      const area = add(add(fields, 'label', title), 'textarea', '', 'comment-field');
      area.dataset.question = fieldKey;
      return [fieldKey, area];
    });
    applyBulk.addEventListener('click', () => {
      if (bulk.value) for (const [, field] of scoreFields) field.value = bulk.value;
    });

    const drafts = new Map();
    const editorFields = [bulk, ...[...scoreFields, ...commentFields].map(([, field]) => field)];
    const editorValues = () => editorFields.map(field => field.value);
    let loadedValues;
    let selectedScope = scope.value;
    const editorChanged = () => editorFields.some((field, index) => field.value !== loadedValues[index]);
    function loadEditor() {
      const template = resolveTemplate([store.get(keys[Number(selectedScope)])]);
      bulk.value = '';
      for (const [id, field] of scoreFields) field.value = template.scores.get(id) ?? '';
      for (const [id, field] of commentFields) field.value = template.comments.get(id) ?? '';
      loadedValues = editorValues();
      const draft = drafts.get(selectedScope);
      if (draft) {
        for (const [index, field] of editorFields.entries()) field.value = draft[index];
      }
    }

    scope.addEventListener('change', () => {
      if (editorChanged()) drafts.set(selectedScope, editorValues());
      else drafts.delete(selectedScope);
      selectedScope = scope.value;
      loadEditor();
    });
    loadEditor();
    const save = add(fields, 'button', '保存此范围的模板', 'save-template');
    save.addEventListener('click', () => {
      const id = keys[Number(scope.value)];
      const { scores, comments: texts } = resolveTemplate([store.get(id)]);
      for (const [questionKey, field] of scoreFields) {
        if (field.value) scores.set(questionKey, Number(field.value));
        else scores.delete(questionKey);
      }
      for (const [fieldKey, field] of commentFields) {
        if (field.value.trim()) texts.set(fieldKey, field.value);
        else texts.delete(fieldKey);
      }
      store.set(id, { scores: [...scores], comments: [...texts] });
      drafts.delete(selectedScope);
      loadedValues = editorValues();
      updateSetup();
      status.textContent = '模板已保存。点击“填充模板”应用到当前表单。';
    });

    function applyTemplate({ scores, comments: texts }, useGeneric) {
      const fresh = readQuestions(form);
      if (!fresh || fresh.length !== questions.length || fresh.some((question, index) => question.key !== questions[index].key)) {
        host.dataset.state = 'unsupported';
        status.textContent = '评分表结构已变化，请刷新后重新核对。';
        return false;
      }
      let scoreCount = 0;
      let commentCount = 0;
      for (const { key: questionKey, options } of fresh) {
        const radio = options.get(scores.get(questionKey));
        if (!radio || [...options.values()].some(option => option.checked)) continue;
        radio.click();
        if (radio.checked) scoreCount++;
      }
      for (const { key: fieldKey, node } of comments) {
        const text = commentForField(texts.get(fieldKey), presets.get(fieldKey), useGeneric, node.minLength, node.maxLength);
        if (!text || node.value || node.disabled || node.readOnly || !form.contains(node)) continue;
        node.value = text;
        node.dispatchEvent(new window.Event('input', { bubbles: true }));
        node.dispatchEvent(new window.Event('change', { bubbles: true }));
        commentCount++;
      }
      appliedTexts = texts;
      const missing = updateProgress();
      progressDetails.open = missing > 0;
      Object.assign(host.dataset, { state: missing ? 'incomplete' : 'review', filledScores: scoreCount, filledComments: commentCount });
      status.textContent = missing
        ? '还有 ' + missing + ' 项待处理。请查看完成度下的明细。'
        : '请核对原表单，输入验证码后点击网页的“保存”。';
      return true;
    }

    fill.addEventListener('click', () => {
      if (!updateSetup()) {
        quickScore.focus();
        return;
      }
      applyTemplate(resolveTemplate(keys.map(id => store.get(id))), store.get(genericKey) === true);
    });

    quickApply.addEventListener('click', () => {
      const entered = new Map(quickComments.map(([fieldKey, field]) => [fieldKey, field.value.trim()]));
      const quickTexts = new Map();
      quickStatus.textContent = '';
      for (const { key: fieldKey, title, node } of comments) {
        const text = entered.get(fieldKey) || (quickGeneric?.checked ? presets.get(fieldKey) : '');
        if (!text) continue;
        const issue = commentIssue(text, node.minLength, node.maxLength);
        if (issue) {
          quickStatus.textContent = title + ' · ' + issue;
          quickComments.find(([id]) => id === fieldKey)[1].focus();
          return;
        }
        quickTexts.set(fieldKey, text);
      }
      const quickScores = quickScore.value ? questions.map(({ key: fieldKey }) => [fieldKey, Number(quickScore.value)]) : [];
      if (!quickScores.length && !quickTexts.size) {
        quickStatus.textContent = '请至少选择评分或填写一条评语。';
        return;
      }
      const answers = { scores: quickScores, comments: quickTexts };
      const template = resolveTemplate([...keys.map(id => store.get(id)), answers]);
      if (!applyTemplate(template, store.get(genericKey) === true)) return;
      if (quickScope.value) {
        const id = keys[Number(quickScope.value)];
        const saved = resolveTemplate([store.get(id), answers]);
        store.set(id, { scores: [...saved.scores], comments: [...saved.comments] });
        if (scope.value === quickScope.value && !editorChanged()) loadEditor();
      }
      updateSetup();
      quick.open = false;
      progressTitle.focus();
    });

    const note = '先配置评分与评语，或在原表单填写。';
    const waiting = storedAttempt(sessionStorage)?.key === key;
    if (waiting) host.dataset.state = 'save-pending';
    status.textContent = waiting
      ? '上次保存尚未确认。请查看教务系统提示或返回列表核对状态。' : note;
    const remaining = updateProgress();
    if (!updateSetup() && !waiting && remaining) host.dataset.state = 'setup';
    if (!waiting && !remaining) {
      host.dataset.state = 'review';
      status.textContent = '请核对原表单，输入验证码后点击网页的“保存”。';
    }
    form.addEventListener('input', event => {
      if (!event.isTrusted || !event.target.matches('textarea,input:is([type="radio"],[type="checkbox"])')) return;
      const missing = updateProgress();
      if (!['ready', 'setup', 'incomplete', 'review'].includes(host.dataset.state)) return;
      host.dataset.state = missing ? 'incomplete' : 'review';
      status.textContent = missing ? '还有 ' + missing + ' 项待处理。请查看完成度下的明细。'
        : '请核对原表单，输入验证码后点击网页的“保存”。';
    });

    let saveTimeout;
    const errorSelector = '[role="alert"],[role="alertdialog"],.alert-danger,.invalid-feedback,.layer-msg,.layui-layer-content,label.error,.field-error';
    function visibleErrors() {
      return new Set([...document.querySelectorAll(errorSelector)].filter(node =>
        node.getClientRects().length && window.getComputedStyle(node).visibility !== 'hidden')
        .map(node => saveError(label(node))).filter(Boolean));
    }
    let previousErrors = visibleErrors();

    function showSaveError(message) {
      window.clearTimeout(saveTimeout);
      if (storedAttempt(sessionStorage)?.key === key) sessionStorage.removeItem(attemptKey);
      host.dataset.state = 'save-error';
      status.textContent = '请修正后重新保存。' + message;
    }

    const observer = new window.MutationObserver(() => {
      if (!['save-pending', 'save-unconfirmed'].includes(host.dataset.state)) return;
      const errors = visibleErrors();
      const message = [...errors].find(error => !previousErrors.has(error));
      previousErrors = errors;
      if (message) showSaveError(message);
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'role'] });
    form.addEventListener('invalid', event => {
      if (host.dataset.state !== 'save-pending') return;
      const field = event.target.labels?.[0];
      showSaveError([label(field), event.target.validationMessage].filter(Boolean).join(' ') || '请检查网页标出的字段。');
    }, true);

    function trackSave(event) {
      if (!event.isTrusted) return;
      try {
        if (event.type === 'click' || host.dataset.state !== 'save-pending') previousErrors = visibleErrors();
        sessionStorage.setItem(attemptKey, JSON.stringify({
          kind: current.kind, term: current.term, key, wasPending: context?.status === 'pending', time: Date.now(),
        }));
        host.dataset.state = 'save-pending';
        status.textContent = '已尝试保存，等待教务系统结果。';
        window.clearTimeout(saveTimeout);
        saveTimeout = window.setTimeout(() => {
          if (host.dataset.state !== 'save-pending') return;
          host.dataset.state = 'save-unconfirmed';
          status.textContent = '仍在当前表单。请查看教务系统提示。若已保存，可返回列表核对。';
        }, 8_000);
      } catch {
        status.textContent = '无法记录保存进度，请以教务系统显示为准。';
      }
    }

    form.addEventListener('submit', trackSave, true);
    form.addEventListener('click', event => {
      const control = event.target.closest(actionSelector);
      if (/^(保存|提交)$/.test(actionLabel(control))) trackSave(event);
    }, true);
  }

  function start(window, store) {
    if (window.location.origin !== origin) return;
    const current = route(window.location.pathname);
    if (current?.page === 'form') showForm(window, current, store);
    if (current?.page === 'list') {
      const rows = readList(window.document, current, window.location.href);
      if (rows) showList(window, current, rows);
      else {
        const { host, status } = panel(window.document, '国科大评教助手', current);
        host.dataset.state = 'unsupported';
        status.textContent = '助手无法识别此页的评价列表。请刷新页面，或使用教务系统原列表。';
      }
    }
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { route, itemKey, scoreOf, templateKeys, resolveTemplate, genericComment, commentForField, formProgress, saveError,
      checkProgress, readList, readQuestions, start };
  } else {
    start(window, { get: key => GM_getValue(key, null), set: (key, value) => GM_setValue(key, value) });
  }
})();
