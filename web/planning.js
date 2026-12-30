import { createInitialState, parsePersistedState, handleAction, buildView, weeklyOf, nextHandoverAt } from './planning-engine.js';
import { libraryView } from './planning-sources.js';

/* ------------------------------------------------------------------ */
/* Library, constants and UI state                                     */
/* ------------------------------------------------------------------ */

const LIB = libraryView();
const byId = list => Object.fromEntries(list.map(item => [item.id, item]));
const DIRECTION_BY_ID = byId(LIB.directions);
const ROLE_BY_ID = byId(LIB.roles);
const LEVEL_BY_ID = byId(LIB.levels);
const STYLE_BY_ID = byId(LIB.styles);
const KIND_BY_ID = byId(LIB.kinds);
const SOURCE_BY_ID = byId(LIB.sources);
const NEWS_BY_ID = byId(LIB.news);
const RULE_BY_ID = byId(LIB.rules);
const RUBRIC_BY_ID = byId(LIB.rubric);
const CATEGORY_BY_ID = byId(LIB.categories);
const STORE_KEY = 'aur_planning_state_v1';
const MENTOR_READ_KEY = 'aur_mentor_read_v1';
const MENTOR_OPEN_KEY = 'aur_mentor_open_v1';
const WORK_TAGS = { handover: true, checkin: true, pressure: true, demo: true };
const TABS = [
  { id: 'today', label: '带教台', mark: '談' },
  { id: 'tasks', label: '任务与工作台', mark: '案' },
  { id: 'news', label: '动态与选题', mark: '訊' },
  { id: 'rules', label: '规则与随堂测', mark: '則' },
  { id: 'defense', label: '答辩与评审', mark: '辯' },
  { id: 'growth', label: '成长与作品', mark: '長' },
  { id: 'rhythm', label: '训练节奏', mark: '律' },
];
const KIND_LABEL = { launch: '发行企划', campaign: '整合宣伝', topic: '选题速练' };
const ROLE_LABEL = { boss: '老板', client: '客户', reviewer: '评审' };
const STATUS_LABEL = { active: '进行中', defense: '待答辩', passed: '已通过' };
const QUICK_CHAT = [
  ['下一步先做什么', '下一步先做什么'],
  ['汇报一下进度', '汇报一下当前进度'],
  ['请前辈示范', '这个地方没思路，先示范一下'],
  ['现在有新交接吗', '现在有新交接吗？'],
  ['想申请改期', 'DDL 来不及了，我想申请改期'],
];
const MESSAGE_TAG_LABELS = {
  handover: '工作交接', checkin: '进度确认', pressure: '临时变更', demo: '示范',
  task: '任务', review: '评审', progress: '进度', material: '资料', knowledge: '规则', welcome: '入职', boundary: '边界',
  firstweek: '新人周', interview: '模拟面试',
};
const PACE_LABEL = { calm: '低频', standard: '标准', busy: '高频' };
const DECISION_LABELS = {
  accept: '按新时间交，先保首发',
  compromise: '折中：争取一个中间时间',
  refuse: '带着理由回绝提前',
};
const PACE_DESC = {
  calm: '约 1–3 天一次，压力较少',
  standard: '约 6–72 小时一次，偶尔有临时变化',
  busy: '约 3–24 小时一次，变化更密',
};

const ui = {
  tab: 'today',
  taskId: null,
  stage: 'research',
  newsDir: 'all',
  ruleCat: 'all',
  quizCardId: null,
  quizChoice: null,
  quizResult: null,
  quizScroll: false,
  profileOpen: false,
  negOpen: false,
  chatDraft: '',
  aiBusy: 0,
  exportMonth: '',
  sync: 'local',
  localError: false,
  scrollChat: false,
  unread: false,
  lastActionNote: '',
  loading: false,
  fatal: '',
  focusProfile: false,
  focusMessageId: '',
  menteeOpen: false,
};

let DATA = null;
let rootEl = null;
let notify = () => {};
let initialized = false;
let initPromise = null;
let windowBound = false;
let state = null;
let view = null;
let serverMode = false;
let aiEnabled = false;
let syncTimer = null;
let syncInFlight = false;
let syncQueued = false;
let syncRevision = 0;
let workDraft = null;
let workTimer = null;
let mountToken = 0;
let simulationTimer = null;
let pendingFocusId = '';

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
function attr(value) { return esc(value).replace(/\s+/g, ' '); }
function safeHttp(value) { const text = String(value || '').trim(); return /^https?:\/\//i.test(text) ? text : ''; }
function pad2(n) { return n < 10 ? '0' + n : String(n); }
function localDateKey(date) { const d = date instanceof Date ? date : new Date(date); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function localMonthKey(date) { return localDateKey(date).slice(0, 7); }
function fmtStamp(iso, withYear) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return (withYear ? d.getFullYear() + '-' : '') + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}
function fmtDay(iso) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '—';
  return d.getFullYear() + '.' + pad2(d.getMonth() + 1) + '.' + pad2(d.getDate());
}
function fmtDuration(minutes) {
  const n = Math.max(0, Math.round(Number(minutes) || 0));
  if (n < 60) return n + ' 分钟';
  const h = Math.floor(n / 60), m = n % 60;
  return h + ' 小时' + (m ? ' ' + m + ' 分钟' : '');
}
function toLocalInput(iso) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}
function fromLocalInput(value) {
  if (!value) return '';
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d.toISOString() : '';
}
function directionOf(id) { return DIRECTION_BY_ID[id] || { label: '未设置', desc: '' }; }
function roleOf(id) { return ROLE_BY_ID[id] || { label: '未设置', desc: '' }; }
function levelOf(id) { return LEVEL_BY_ID[id] || LIB.levels[0]; }
function styleOf(id) { return STYLE_BY_ID[id] || LIB.styles[0]; }
function labelFor(list, id, fallback) { const item = byId(list)[id]; return item ? item.label : (fallback || id || '—'); }
function newsOfId(id) { return NEWS_BY_ID[id] || null; }
function topicSnapshot(topic) {
  return topic.newsSnapshot || (NEWS_BY_ID[topic.newsId] ? snapshotFromLib(NEWS_BY_ID[topic.newsId]) : null);
}
function snapshotFromLib(news) {
  const source = SOURCE_BY_ID[news.sourceId];
  return {
    id: news.id, title: news.title, date: news.date, summary: news.summary, impact: news.impact, actions: news.actions || [],
    url: (source && source.url) || '', sourceName: (source && source.name) || '',
    directionId: news.directionId, suggestedKind: news.suggestedKind,
  };
}
function sourceForTask(task) {
  if (task.sourceSnapshot) {
    const liveSource = SOURCE_BY_ID[task.sourceSnapshot.sourceId];
    return Object.assign({}, task.sourceSnapshot, {
      url: task.sourceSnapshot.url || (liveSource && liveSource.url) || '',
      sourceName: task.sourceSnapshot.sourceName || (liveSource && liveSource.name) || '',
    });
  }
  const news = NEWS_BY_ID[task.sourceNewsId];
  return news ? snapshotFromLib(news) : null;
}
function sourceLinkHtml(source, label) {
  if (!source) return '';
  const name = source.sourceName || '公开来源';
  const text = label || name;
  const url = safeHttp(source.url);
  if (url) return '<a class="ps-source-link" href="' + attr(url) + '" target="_blank" rel="noopener">' + esc(text) + ' <span aria-hidden="true">↗</span></a>';
  return '<span class="ps-source-link is-disabled">' + esc(text) + '（未收录链接）</span>';
}
function sourceLinksForIds(ids) {
  if (!Array.isArray(ids) || !ids.length) return '';
  const links = ids.map(id => SOURCE_BY_ID[id]).filter(Boolean).map(src => {
    const url = safeHttp(src.url);
    if (!url) return '<span class="ps-source-chip">' + esc(src.name) + '</span>';
    return '<a class="ps-source-chip" href="' + attr(url) + '" target="_blank" rel="noopener">' + esc(src.name) + ' ↗</a>';
  }).join('');
  return links ? '<div class="ps-source-row">' + links + '</div>' : '';
}
function webSourcesHtml(sources) {
  if (!Array.isArray(sources) || !sources.length) return '';
  const valid = sources.filter(source => source && safeHttp(source.url)).slice(0, 4);
  if (!valid.length) return '';
  let retrieved = '';
  for (const source of valid) { if (source.retrievedAt) { retrieved = source.retrievedAt; break; } }
  const links = valid.map(source => '<a class="ps-source-chip ps-web-chip" href="' + attr(safeHttp(source.url)) + '" target="_blank" rel="noopener">' + esc(source.title || source.url) + ' ↗</a>').join('');
  return '<div class="ps-web-sources"><span class="ps-web-label">公开网络来源' + (retrieved ? ' · ' + esc(retrieved) + ' 检索' : '') + '</span>' + links + '</div>';
}

/* ------------------------------------------------------------------ */
/* Task and derived helpers                                            */
/* ------------------------------------------------------------------ */

function activeTasks() {
  return state.tasks.filter(task => task.status !== 'passed').sort((a, b) => {
    const rank = task => (task.status === 'defense' ? 0 : 1);
    return rank(a) - rank(b) || Date.parse(a.dueAt) - Date.parse(b.dueAt);
  });
}
function allReviews() {
  const rows = [];
  for (const task of state.tasks) {
    for (const review of task.reviews) rows.push({ task, review });
  }
  return rows.sort((a, b) => Date.parse(b.review.at) - Date.parse(a.review.at));
}
function selectedTask() {
  let task = state.tasks.find(item => item.id === ui.taskId) || null;
  if (!task) task = activeTasks()[0] || state.tasks.slice().sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0] || null;
  if (task) ui.taskId = task.id;
  return task;
}
function defenseTask() {
  const pending = state.tasks.filter(item => item.status === 'defense');
  if (!pending.length) return null;
  const preferred = pending.find(item => item.id === ui.taskId);
  if (preferred) return preferred;
  ui.taskId = pending[0].id;
  return pending[0];
}
function taskProgress(task) {
  if (!task.todos.length) return 0;
  return Math.round(task.todos.filter(todo => todo.done).length / task.todos.length * 100);
}
function remainingMinutes(task) {
  return Math.max(10, Math.round(task.estimatedMinutes * (1 - taskProgress(task) / 100)));
}
function dueInfo(task) {
  if (task.status === 'passed') return { text: '已通过', tone: 'ok', overdue: false, soon: false };
  const due = Date.parse(task.dueAt);
  const left = due - Date.now();
  if (!Number.isFinite(due)) return { text: 'DDL 未设置', tone: 'muted', overdue: false, soon: false };
  if (left < 0) return { text: '已逾期 ' + fmtDuration(-left / 60000), tone: 'bad', overdue: true, soon: false };
  if (left <= 48 * 3600 * 1000) return { text: '48 小时内到期', tone: 'warn', overdue: false, soon: true };
  return { text: '还有 ' + Math.max(1, Math.ceil(left / 86400000)) + ' 天', tone: 'muted', overdue: false, soon: false };
}
function duePill(task) {
  const info = dueInfo(task);
  return '<span class="ps-pill ps-tone-' + info.tone + '">' + esc(info.text) + '</span>';
}
function statusPill(task) {
  const cls = task.status === 'passed' ? 'ok' : (task.status === 'defense' ? 'warn' : 'accent');
  return '<span class="ps-pill ps-tone-' + cls + '">' + esc(STATUS_LABEL[task.status] || task.status) + '</span>';
}
function progressBarHtml(pct, extraClass) {
  return '<span class="ps-progress ' + (extraClass || '') + '" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.max(0, Math.min(100, pct)) + '"><i style="width:' + Math.max(0, Math.min(100, pct)) + '%"></i></span>';
}
function nextTodo(task) {
  return task.todos.find(todo => !todo.done) || null;
}
function currentStageMin(task) {
  return levelOf(task.levelId).minStageChars || 20;
}
function workbenchComplete(task) {
  const min = currentStageMin(task);
  return LIB.stages.every(stage => (task.workbench[stage.id] || '').trim().length >= min);
}
function quizDueCount() {
  return view && view.reviewQueue ? view.reviewQueue.filter(item => item.due).length : 0;
}

/* ------------------------------------------------------------------ */
/* Persistence, sync and loading                                       */
/* ------------------------------------------------------------------ */

function readLocal() {
  try { const raw = localStorage.getItem(STORE_KEY); return raw ? JSON.parse(raw) : null; } catch (err) { return null; }
}
function safeState(raw) {
  if (!raw) return null;
  try { return parsePersistedState(raw); } catch (err) { return null; }
}
function workMessages() {
  if (!state || !Array.isArray(state.conversation)) return [];
  // Only proactive handover events belong in the inbox; user-requested chat
  // replies stay in the conversation but do not create notification noise.
  return state.conversation.slice(-80).filter(msg => msg && msg.role === 'mentor' && WORK_TAGS[msg.tag] && msg.event === true);
}
function publishMentorInbox() {
  const api = window.AurMentorInbox;
  if (!api || typeof api.publish !== 'function' || !state) return;
  try {
    api.publish(workMessages().map(msg => ({ id: msg.id, tag: msg.tag, at: msg.at, text: msg.text, ai: msg.ai === true })));
  } catch (err) { /* the inbox is best-effort and must never block the studio */ }
}
function markMentorInboxRead(ids) {
  const list = Array.isArray(ids) ? ids : [];
  if (!list.length) return;
  const api = window.AurMentorInbox;
  if (api && typeof api.markRead === 'function') {
    try { api.markRead(list); return; } catch (err) { /* fall through to local markers */ }
  }
  try {
    const raw = localStorage.getItem(MENTOR_READ_KEY);
    const map = raw ? JSON.parse(raw) : {};
    if (!map || typeof map !== 'object' || Array.isArray(map)) return;
    const now = new Date().toISOString();
    let changed = false;
    list.forEach(id => { if (id && !map[id]) { map[id] = now; changed = true; } });
    if (changed) localStorage.setItem(MENTOR_READ_KEY, JSON.stringify(map));
  } catch (err) { /* ignore */ }
}
function markVisibleMentorRead() {
  if (!state || !state.profile || ui.tab !== 'today' || !rootEl || !rootEl.isConnected) return;
  const ids = workMessages().map(msg => msg.id);
  if (ids.length) markMentorInboxRead(ids);
}
function clearMentorOpenTarget() {
  try { sessionStorage.removeItem(MENTOR_OPEN_KEY); } catch (err) { /* ignore */ }
}
function consumeMentorOpenTarget() {
  let id = pendingFocusId || '';
  pendingFocusId = '';
  try {
    const raw = sessionStorage.getItem(MENTOR_OPEN_KEY);
    if (raw) {
      sessionStorage.removeItem(MENTOR_OPEN_KEY);
      const data = JSON.parse(raw);
      if (data && typeof data.messageId === 'string') id = id || data.messageId;
    }
  } catch (err) { /* ignore */ }
  return id;
}
function focusMentorMessage(id) {
  if (!id) return;
  if (!state || !state.profile || !rootEl || !rootEl.isConnected) { pendingFocusId = id; return; }
  clearMentorOpenTarget();
  ui.tab = 'today';
  ui.unread = false;
  ui.focusMessageId = id;
  render();
}
window.addEventListener('aur:mentor-focus', function (event) {
  const id = event && event.detail && typeof event.detail.messageId === 'string' ? event.detail.messageId : '';
  focusMentorMessage(id);
});
function syncLabel() {
  if (ui.localError) return '本机存储失败 · 请先导出';
  if (!serverMode) return '仅保存在本浏览器';
  if (ui.sync === 'dirty' || ui.sync === 'syncing') return '保存中…';
  if (ui.sync === 'error') return '已存本机 · 训练档案待重试';
  return '已保存 · 同步到训练档案';
}
function updateSyncIndicator() {
  if (!rootEl || !rootEl.isConnected) return;
  rootEl.querySelectorAll('[data-ps-sync]').forEach(el => { el.textContent = syncLabel(); el.setAttribute('data-state', ui.sync); });
}
function updateAiIndicator() {
  if (!rootEl || !rootEl.isConnected) return;
  rootEl.querySelectorAll('[data-ps-ai-state]').forEach(el => { el.textContent = ui.aiBusy > 0 ? '前辈正在组织语言…' : aiModeLabel(); });
}
function aiModeLabel() {
  if (serverMode && aiEnabled) return 'AI 优先措辞 · 离线自动回退模板';
  if (serverMode) return '本地模板 · 服务端未启用 AI';
  return '离线模板 · 不调用大模型';
}
function persistLocal(skipSync) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
    ui.localError = false;
  } catch (err) {
    ui.localError = true;
  }
  ui.sync = serverMode ? 'dirty' : 'local';
  updateSyncIndicator();
  if (serverMode && !skipSync) scheduleServerSync(650);
}
function scheduleServerSync(delay) {
  if (!serverMode || !state) return;
  if (syncInFlight) { syncQueued = true; return; }
  clearTimeout(syncTimer);
  syncTimer = setTimeout(flushServerSync, delay == null ? 650 : delay);
}
function requestJson(path, body) {
  return fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify(body),
  }).then(res => res.json().catch(() => null).then(data => {
    if (!res.ok || !data) throw new Error((data && data.error) || ('HTTP ' + res.status));
    return data;
  }));
}
async function flushServerSync() {
  if (!serverMode || !state) return;
  if (syncInFlight) { syncQueued = true; return; }
  syncInFlight = true;
  clearTimeout(syncTimer);
  syncTimer = null;
  const snapshot = state;
  ui.sync = 'syncing';
  updateSyncIndicator();
  try {
    const data = await requestJson('/api/planning', { state: snapshot });
    if (data && data.ok) {
      if (data.ai_enabled !== undefined) aiEnabled = !!data.ai_enabled;
      if (state.meta.revision === snapshot.meta.revision) ui.sync = 'saved';
      else ui.sync = 'dirty';
    }
  } catch (err) {
    ui.sync = 'error';
  }
  syncInFlight = false;
  updateSyncIndicator();
  if (syncQueued) {
    syncQueued = false;
    scheduleServerSync(400);
  } else if (ui.sync === 'dirty' && state.meta.revision !== snapshot.meta.revision) {
    scheduleServerSync(600);
  }
}
function beaconState() {
  if (!serverMode || !state || !navigator.sendBeacon) return;
  try {
    const blob = new Blob([JSON.stringify({ state: state })], { type: 'application/json' });
    navigator.sendBeacon('/api/planning', blob);
  } catch (err) { /* best effort */ }
}
async function loadInitial() {
  ui.loading = true;
  ui.fatal = '';
  const localRaw = readLocal();
  const localState = safeState(localRaw);
  let remoteState = null;
  let remoteOk = false;
  let remoteAi = false;
  const publicMode = !!(DATA && DATA.meta && DATA.meta.public_mode);
  if (!publicMode) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3500);
      const res = await fetch('/api/planning', { cache: 'no-store', headers: { 'Accept': 'application/json' }, signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data && data.ok) {
          remoteOk = true;
          remoteState = safeState(data.state);
          remoteAi = !!data.ai_enabled;
        }
      }
    } catch (err) { remoteOk = false; }
  }
  serverMode = remoteOk;
  aiEnabled = remoteAi;
  let useRemote = false;
  if (remoteState && (!localState || Date.parse(remoteState.meta.updatedAt || 0) > Date.parse(localState.meta.updatedAt || 0))) useRemote = true;
  state = useRemote ? remoteState : (localState || createInitialState(Date.now()));
  view = buildView(state, Date.now());
  ui.exportMonth = ui.exportMonth || localMonthKey(new Date());
  initialized = true;
  ui.loading = false;
  if (useRemote) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); ui.sync = 'saved'; } catch (err) { ui.localError = true; }
  } else if (localState) {
    ui.sync = serverMode ? 'dirty' : 'local';
    if (serverMode) scheduleServerSync(300);
  } else {
    ui.sync = serverMode ? 'dirty' : 'local';
    if (serverMode) scheduleServerSync(300);
  }
  publishMentorInbox();
}

/* ------------------------------------------------------------------ */
/* State actions and workbench draft autosave                          */
/* ------------------------------------------------------------------ */

function setWorkStatus(text) {
  if (!rootEl || !rootEl.isConnected) return;
  rootEl.querySelectorAll('[data-ps-work-state]').forEach(el => { el.textContent = text; });
}
function syncWorkbenchDom() {
  if (!rootEl || !rootEl.isConnected || !state) return;
  const task = selectedTask();
  const detail = rootEl.querySelector('.ps-task-detail');
  if (!task || !detail) return;
  const min = currentStageMin(task);
  detail.querySelectorAll('.ps-stage').forEach(button => {
    const stage = button.getAttribute('data-stage');
    const length = (task.workbench[stage] || '').trim().length;
    const done = length >= min;
    button.classList.toggle('is-done', done);
    const meta = button.querySelector('.ps-stage-name em');
    if (meta) meta.textContent = length + ' 字' + (done ? ' · 达标' : '');
  });
  const form = detail.querySelector('form[data-ps-form="submit-work"]');
  if (!form) return;
  const complete = workbenchComplete(task);
  const missing = LIB.stages.filter(stage => (task.workbench[stage.id] || '').trim().length < min)
    .map(stage => stage.label + '（' + (task.workbench[stage.id] || '').trim().length + '/' + min + ' 字）');
  const copy = form.querySelector('.ps-submit-copy span');
  if (copy) copy.textContent = complete ? '下一步要面对追问与答辩，不只是交一篇稿。' : '还差：' + missing.join('、');
  const submit = form.querySelector('button[type="submit"]');
  if (submit) submit.disabled = !complete;
}
function flushWorkDraft(options) {
  if (workTimer) { clearTimeout(workTimer); workTimer = null; }
  if (!workDraft || !workDraft.taskId) return true;
  const draft = workDraft;
  workDraft = null;
  try {
    const result = handleAction(state, { op: 'saveWorkbench', taskId: draft.taskId, workbench: draft.values }, Date.now());
    state = result.state;
    view = buildView(state, Date.now());
  } catch (err) {
    workDraft = draft;
    if (!options || !options.silent) notify((err && err.message) || '草稿保存失败');
    setWorkStatus('草稿保存失败，请压缩内容');
    return false;
  }
  persistLocal();
  setWorkStatus('草稿已保存');
  syncWorkbenchDom();
  return true;
}
function queueWorkDraft(taskId, stage, value) {
  if (workDraft && workDraft.taskId !== taskId) {
    if (!flushWorkDraft({ silent: false })) return;
  }
  if (!workDraft) {
    const task = state.tasks.find(item => item.id === taskId);
    if (!task) return;
    workDraft = { taskId: task.id, values: Object.assign({}, task.workbench) };
  }
  workDraft.values[stage] = value;
  setWorkStatus('正在保存…');
  if (workTimer) clearTimeout(workTimer);
  workTimer = setTimeout(() => { workTimer = null; flushWorkDraft({ silent: true }); }, 800);
}
function doAction(op, payload, options) {
  options = options || {};
  if (op !== 'saveWorkbench' && !flushWorkDraft({ silent: true })) return null;
  let result;
  try {
    result = handleAction(state, Object.assign({ op: op }, payload || {}), Date.now());
  } catch (err) {
    if (!options.quiet) notify((err && err.message) || '操作没有成功');
    return null;
  }
  state = result.state;
  view = buildView(state, Date.now());
  persistLocal();
  publishMentorInbox();
  if (options.message) notify(options.message);
  if (options.render !== false && rootEl && rootEl.isConnected) render();
  return result.result;
}
function aiContext() {
  const profile = state.profile || {};
  const tasks = activeTasks().slice(0, 4).map(task => {
    const todo = nextTodo(task);
    return {
      title: task.title, kind: KIND_LABEL[task.kind] || task.kind, status: STATUS_LABEL[task.status] || task.status,
      dueAt: task.dueAt, estimatedMinutes: task.estimatedMinutes, focus: (LIB.focus[task.focusDimension] || {}).label || '',
      nextTodo: todo ? todo.text : '', todosDone: task.todos.filter(item => item.done).length, todosTotal: task.todos.length,
    };
  });
  const reviews = allReviews().slice(0, 3).map(item => ({
    task: item.task.title, total: item.review.total, threshold: item.review.threshold, passed: item.review.passed,
    strengths: item.review.strengths.slice(0, 2), improvements: item.review.improvements.slice(0, 2),
  }));
  const capability = view.capability || { strengths: [], weaknesses: [], quizAccuracy: null, hasData: false };
  return {
    today: localDateKey(new Date()),
    profile: {
      direction: directionOf(profile.directionId).label, role: roleOf(profile.roleId).label,
      level: levelOf(profile.levelId).label, weeklyHours: profile.weeklyHours, style: styleOf(state.mentorStyle).label,
    },
    capability: {
      strengths: capability.strengths.map(item => item.label + '（' + item.value + '）'),
      weaknesses: capability.weaknesses.map(item => item.label + '（' + item.value + '）'),
      quizAccuracy: capability.quizAccuracy, hasData: capability.hasData,
    },
    mentee: {
      why: (state.mentee && state.mentee.why) || '', background: (state.mentee && state.mentee.background) || '',
      interest: (state.mentee && state.mentee.interest) || '', focus: (state.mentee && state.mentee.focus) || '',
      notes: state.mentee && Array.isArray(state.mentee.notes) ? state.mentee.notes.slice(-3).map(note => note.text) : [],
    },
    firstWeek: state.firstWeek ? {
      active: !!state.firstWeek.active, shadow: state.firstWeek.shadow && state.firstWeek.shadow.status,
      shadowAnswer: (state.firstWeek.shadow && state.firstWeek.shadow.answer) || '', mini: state.firstWeek.mini && state.firstWeek.mini.status,
    } : null,
    taskDecisions: state.tasks.flatMap(task => (task.decisions || []).slice(-2).map(decision => ({
      task: task.title, at: decision.at, by: decision.by, text: decision.text, status: decision.status,
      chosen: decision.chosen || null, reason: decision.reason || '', beforeDueAt: decision.beforeDueAt, proposedDueAt: decision.proposedDueAt,
    }))).slice(-4),
    activeTasks: tasks, recentReviews: reviews,
    simulation: {
      enabled: !!(state.simulation && state.simulation.enabled), pace: (state.simulation && state.simulation.pace) || 'standard',
      lastKind: (state.simulation && state.simulation.lastKind) || null,
    },
    lastActionNote: ui.lastActionNote || undefined,
    taskChanges: state.tasks.flatMap(task => (task.changes || []).slice(-2).map(change => ({ task: task.title, at: change.at, by: change.by, text: change.text }))).slice(-4),
    dueReviewTitles: view.reviewQueue.filter(item => item.due).slice(0, 5).map(item => item.title),
    recentNews: LIB.news.slice(0, 6).map(item => ({
      title: item.title, date: item.date, direction: directionOf(item.directionId).label,
      impact: item.impact, source: (SOURCE_BY_ID[item.sourceId] || {}).name || '', url: (SOURCE_BY_ID[item.sourceId] || {}).url || '',
    })),
    recentConversation: state.conversation.slice(-8).map(item => Object.assign({ role: item.role, sender: item.sender || undefined, tag: item.tag || null, text: item.text.slice(0, 500) }, (item.webSources && item.webSources.length) ? { webSources: item.webSources.slice(0, 3).map(source => ({ title: source.title, url: source.url })) } : {})),
    boundary: '只依据上下文中的站内素材与数据回答；没有依据时明确说明，不编造索尼内部信息。',
  };
}
function handoverNotice(kind, pressureKind) {
  if (kind === 'handover') return '澪前辈临时交接了一个新任务，已经放进任务与工作台。';
  if (kind === 'pressure') {
    if (pressureKind === 'tradeoff') return '客户来问能不能提前，澪前辈等你在任务里做个取舍。';
    return '客户或同事有临时变更，澪前辈已经更新了安排。';
  }
  if (kind === 'demo') return '澪前辈给你搭了一个示范骨架，去带教台看看。';
  return '澪前辈来问进度了。';
}
function naturalizeEvent(messageId, draft, kind) {
  if (!messageId || !draft || !serverMode || !aiEnabled) return;
  ui.aiBusy += 1;
  updateAiIndicator();
  requestJson('/api/planning/chat', { mode: 'event', draft: draft, context: aiContext(), eventKind: kind || '' }).then(data => {
    ui.aiBusy = Math.max(0, ui.aiBusy - 1);
    updateAiIndicator();
    if (data && data.reply) {
      doAction('replaceMentorReply', { messageId: messageId, text: data.reply, ai: data.used_ai === true, webSources: data.sources || [] }, { quiet: true, render: false });
      if (rootEl && rootEl.isConnected) render();
    }
  }).catch(() => {
    ui.aiBusy = Math.max(0, ui.aiBusy - 1);
    updateAiIndicator();
  });
}
function afterHandoverEvent(result) {
  if (!result || !result.ran) return;
  const onPlanning = !!(rootEl && rootEl.isConnected);
  const visibleToday = onPlanning && ui.tab === 'today';
  if (onPlanning) {
    view = buildView(state, Date.now());
    if (visibleToday) { ui.unread = false; ui.scrollChat = true; } else { ui.unread = true; }
    render();
  } else {
    ui.unread = true;
  }
  if (!visibleToday) notify(handoverNotice(result.kind, result.pressureKind));
  const messageId = result.mentorMessage && result.mentorMessage.id;
  const draft = result.mentorMessage ? result.mentorMessage.text : result.text;
  if (messageId && draft) naturalizeEvent(messageId, draft, result.kind);
}
function simulationCheck() {
  if (!initialized || !state || !state.profile) return;
  if (state.firstWeek && state.firstWeek.active) {
    const started = Date.parse(state.firstWeek.startedAt || 0);
    if (!started || Date.now() - started < 7 * 86400000) return;
    const ended = doAction('skipFirstWeek', { auto: true }, { quiet: true, render: false });
    if (ended) {
      const onChat = !!(rootEl && rootEl.isConnected && ui.tab === 'today');
      if (!onChat) ui.unread = true;
      if (rootEl && rootEl.isConnected) render();
      else notify('新人第一周先告一段落，接下来按正常节奏来。');
    }
  }
  if (!state.simulation || !state.simulation.enabled) return;
  const due = nextHandoverAt(state);
  if (due === null || Date.now() < due) return;
  const result = doAction('simulationTick', { manual: false }, { quiet: true, render: false });
  if (result && result.ran) afterHandoverEvent(result);
}
function ensureSimulationTimer() {
  if (simulationTimer) return;
  simulationTimer = setInterval(function () {
    try { simulationCheck(); } catch (err) { /* keep the timer alive; next load will retry */ }
  }, 60000);
}
function sendChat(text) {
  const message = String(text || '').trim().slice(0, 800);
  if (!message || !state.profile) return;
  ui.chatDraft = '';
  ui.scrollChat = true;
  ui.unread = false;
  const result = doAction('chat', { text: message }, { render: true });
  if (!result) return;
  ui.lastActionNote = result.actionNote || '';
  const mentorId = result.mentorMessage && result.mentorMessage.id;
  if (!mentorId || !serverMode || !aiEnabled) return;
  if (result.handover && result.mentorMessage) {
    naturalizeEvent(mentorId, result.mentorMessage.text, result.handover.kind);
    return;
  }
  ui.aiBusy += 1;
  updateAiIndicator();
  requestJson('/api/planning/chat', { message: message, context: aiContext() }).then(data => {
    ui.aiBusy = Math.max(0, ui.aiBusy - 1);
    updateAiIndicator();
    if (data && data.reply) {
      doAction('replaceMentorReply', { messageId: mentorId, text: data.reply, ai: data.used_ai === true, webSources: data.sources || [] }, { quiet: true });
    }
  }).catch(() => {
    ui.aiBusy = Math.max(0, ui.aiBusy - 1);
    updateAiIndicator();
  });
}

/* ------------------------------------------------------------------ */
/* Mount / boot                                                        */
/* ------------------------------------------------------------------ */

function onPageHide() {
  if (!initialized || !state) return;
  flushWorkDraft({ silent: true });
  if (serverMode) beaconState();
}
function onStorage(event) {
  if (!initialized || event.key !== STORE_KEY || !event.newValue) return;
  if (workDraft) return;
  let raw = null;
  try { raw = JSON.parse(event.newValue); } catch (err) { return; }
  const incoming = safeState(raw);
  if (!incoming) return;
  if (Date.parse(incoming.meta.updatedAt || 0) > Date.parse(state.meta.updatedAt || 0)) {
    state = incoming;
    view = buildView(state, Date.now());
    publishMentorInbox();
    if (rootEl && rootEl.isConnected) render();
  }
}
function bindWindow() {
  if (windowBound) return;
  windowBound = true;
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('storage', onStorage);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') {
      try { simulationCheck(); } catch (err) { /* the next timer tick retries */ }
    }
  });
}
function configure(options) {
  options = options || {};
  if (options.data) DATA = options.data;
  if (!DATA) DATA = window.__SITE_DATA__ || {};
  if (typeof options.toast === 'function') notify = options.toast;
}
function maybeAutoOnboarding() {
  // One-time migration for an existing profile that still only has the old
  // single welcome line. People with real tasks or chat history are untouched.
  if (!state || !state.profile || state.meta.onboardingAt) return;
  if (state.tasks.length || state.topics.length || state.quiz.attempts.length || state.standups.length || state.weeklyReviews.length) return;
  const history = Array.isArray(state.conversation) ? state.conversation : [];
  if (history.some(message => !(message && message.role === 'mentor' && message.tag === 'welcome'))) return;
  const result = doAction('onboardingIntro', {}, { quiet: true, render: false });
  if (!result || result.skipped) return;
  const chatVisible = !!(rootEl && rootEl.isConnected && ui.tab === 'today');
  if (chatVisible) { render(); return; }
  ui.unread = true;
  if (rootEl && rootEl.isConnected) render();
  notify('澪前辈给你留了几条入职介绍，去带教台看看。');
}
function ensureInit() {
  if (initialized) return Promise.resolve();
  if (!initPromise) {
    initPromise = loadInitial().then(function () {
      ensureSimulationTimer();
      try { maybeAutoOnboarding(); } catch (err) { /* onboarding must never block the page */ }
      try { simulationCheck(); } catch (err) { /* simulation must never block the page */ }
    }).catch(function (err) {
      ui.fatal = (err && err.message) || '带教台初始化失败';
      ui.loading = false;
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}
/** Let the site open check for due work handovers even before the mentor page is visited. */
export function bootstrap(options) {
  configure(options);
  bindWindow();
  return ensureInit().catch(function () { return null; });
}
export function mount(root, options) {
  configure(options);
  rootEl = root;
  bindWindow();
  mountToken += 1;
  const token = mountToken;
  if (!initialized) {
    root.innerHTML = '<div class="ps-loading"><span class="ps-loading-seal">澪</span><strong>正在请澪前辈过来…</strong><span>读取训练档案</span></div>';
    ensureInit().then(function () {
      if (token !== mountToken || rootEl !== root || !root.isConnected) return;
      bindRoot(root);
      const pending = consumeMentorOpenTarget();
      if (pending) { ui.tab = 'today'; ui.focusMessageId = pending; }
      if (ui.tab === 'today') ui.unread = false;
      render();
    }).catch(function () {
      if (token !== mountToken || rootEl !== root || !root.isConnected) return;
      root.innerHTML = '<div class="ps-fatal"><strong>带教台暂时没有加载成功</strong><p>' + esc(ui.fatal) + '</p><button type="button" class="btn btn-ghost" id="ps-retry">重新加载页面</button></div>';
      const btn = root.querySelector('#ps-retry');
      if (btn) btn.addEventListener('click', function () { location.reload(); });
    });
    return;
  }
  bindRoot(root);
  const pending = consumeMentorOpenTarget();
  if (pending) { ui.tab = 'today'; ui.focusMessageId = pending; }
  if (ui.tab === 'today') ui.unread = false;
  render();
  try { simulationCheck(); } catch (err) { /* ignore; timer retries */ }
}
function bindRoot(root) {
  if (root.__psBound) return;
  root.__psBound = true;
  root.addEventListener('click', onRootClick);
  root.addEventListener('submit', onRootSubmit);
  root.addEventListener('input', onRootInput);
  root.addEventListener('change', onRootChange);
  root.addEventListener('keydown', onRootKeydown);
}


/* ------------------------------------------------------------------ */
/* Render shell, hero, tabs                                            */
/* ------------------------------------------------------------------ */

function render() {
  if (!state || !rootEl || !rootEl.isConnected) return;
  view = buildView(state, Date.now());
  if (!state.profile) ui.tab = 'today';
  const tab = TABS.find(item => item.id === ui.tab) ? ui.tab : 'today';
  ui.tab = tab;
  if (ui.quizResult && !RULE_BY_ID[ui.quizResult.cardId]) ui.quizResult = null;
  ui.exportMonth = ui.exportMonth || localMonthKey(new Date());
  let body = '';
  if (!state.profile) {
    body = onboardingHtml();
  } else {
    body = profileBarHtml() + alertsHtml() + tabsHtml() +
      '<section class="ps-tabpanel" id="ps-panel" role="tabpanel" aria-label="' + attr((TABS.find(item => item.id === tab) || TABS[0]).label) + '">' + tabBodyHtml() + '</section>';
  }
  rootEl.innerHTML = '<div class="page ps-page">' + heroHtml() + body + modalHtml() + '</div>';
  afterRenderUi();
}

function tabBodyHtml() {
  switch (ui.tab) {
    case 'tasks': return tasksTab();
    case 'news': return newsTab();
    case 'rules': return rulesTab();
    case 'defense': return defenseTab();
    case 'growth': return growthTab();
    case 'rhythm': return rhythmTab();
    default: return todayTab();
  }
}

function afterRenderUi() {
  if (!rootEl) return;
  const chatLog = rootEl.querySelector('[data-ps-chat-log]');
  if (chatLog) chatLog.scrollTop = chatLog.scrollHeight;
  if (ui.scrollChat) ui.scrollChat = false;
  if (ui.focusMessageId) {
    const targetId = ui.focusMessageId;
    ui.focusMessageId = '';
    const node = chatLog ? Array.from(chatLog.querySelectorAll('.ps-msg[data-ps-msg-id]')).find(item => item.getAttribute('data-ps-msg-id') === targetId) : null;
    if (node && chatLog) {
      const delta = node.getBoundingClientRect().top - chatLog.getBoundingClientRect().top;
      chatLog.scrollTop = Math.max(0, chatLog.scrollTop + delta - 14);
      node.classList.add('is-focus');
      window.setTimeout(function () { if (node.isConnected) node.classList.remove('is-focus'); }, 2600);
    }
  }
  if (chatLog) markVisibleMentorRead();
  if (ui.profileOpen && ui.focusProfile) {
    const first = rootEl.querySelector('.ps-modal input[type="radio"]:checked, .ps-modal input, .ps-modal select');
    if (first) first.focus({ preventScroll: true });
    ui.focusProfile = false;
  }
  if (ui.quizScroll) {
    const quiz = rootEl.querySelector('.ps-quiz');
    if (quiz) quiz.scrollIntoView({ behavior: 'smooth', block: 'start' });
    ui.quizScroll = false;
  }
}

function heroHtml() {
  const profile = state.profile;
  const tasks = activeTasks();
  const next = tasks[0];
  const avg = view.weekly.avgScore;
  const quizDue = quizDueCount();
  return '<section class="page-head ps-hero" data-ghost="師">' +
    '<div class="ps-hero-grid">' +
      '<div class="page-head-inner">' +
        '<div class="eyebrow">MENTOR STUDIO · 前辈带教</div>' +
        '<h1>澪前辈的<br>企划带教台</h1>' +
        '<p>一位做过多年 A&amp;R、宣伝与艺人企划的女性前辈，在这里带你把站内最新的索尼音乐动向，练成能拿得出手的企划判断与交付物。</p>' +
        '<div class="ph-meta">' +
          '<span class="pill">女性 · 虚拟企划前辈</span>' +
          '<span class="pill">对话 · 出题 · 追问 · 评审</span>' +
          '<span class="pill">依据公开来源</span>' +
        '</div>' +
        '<div class="ps-hero-actions">' +
          '<button type="button" class="btn btn-light" data-ps-action="open-profile">' + (profile ? '调整训练目标' : '花 30 秒开始设置') + '</button>' +
          (profile ? '<a class="btn btn-outline-light" href="#/planning" data-ps-tab="today">打开带教台</a>' : '') +
        '</div>' +
      '</div>' +
      '<aside class="ps-mentor-card" aria-label="澪前辈">' +
        '<div class="ps-mentor-head">' +
          '<div class="ps-avatar ps-avatar-big" aria-hidden="true">澪</div>' +
          '<div><strong>澪前辈</strong><span>资深 A&amp;R / 宣伝企划 · 虚拟导师</span></div>' +
        '</div>' +
        '<p class="ps-mentor-quote">「先把事实和来源摆清楚，再谈洞察。别急着写金句——先想清楚这首歌是为谁、在什么时候被听见的。」</p>' +
        '<div class="ps-hero-stats">' +
          '<div><span>在练任务</span><strong>' + (profile ? tasks.length : '—') + '</strong></div>' +
          '<div><span>下一项 DDL</span><strong class="is-small">' + (next ? fmtStamp(next.dueAt) : '—') + '</strong></div>' +
          '<div><span>本周均分</span><strong>' + (avg == null ? '—' : avg) + '</strong></div>' +
          '<div><span>到期错题</span><strong>' + (profile ? quizDue : '—') + '</strong></div>' +
        '</div>' +
        '<p class="ps-boundary">女性虚拟人设，非索尼音乐娱乐官方代表或在职员工；只引用站内公开来源，不掌握也不编造内部信息。</p>' +
      '</aside>' +
    '</div>' +
  '</section>';
}

function profileBarHtml() {
  const profile = state.profile;
  const style = styleOf(state.mentorStyle);
  return '<div class="ps-contextbar">' +
    '<div class="ps-context-pills">' +
      '<span class="ps-context-pill"><em>方向</em>' + esc(directionOf(profile.directionId).label) + '</span>' +
      '<span class="ps-context-pill"><em>岗位</em>' + esc(roleOf(profile.roleId).label) + '</span>' +
      '<span class="ps-context-pill"><em>水平</em>' + esc(levelOf(profile.levelId).label) + '</span>' +
      '<span class="ps-context-pill"><em>每周</em>' + esc(profile.weeklyHours) + ' 小时</span>' +
      '<span class="ps-context-pill"><em>风格</em>' + esc(style.label) + '</span>' +
      '<span class="ps-context-pill"><em>交接</em>' + (state.simulation && state.simulation.enabled ? '不定时 · ' + esc(PACE_LABEL[state.simulation.pace] || '标准') : '已暂停') + '</span>' +
    '</div>' +
    '<div class="ps-context-actions">' +
      '<span class="ps-sync" data-ps-sync data-state="' + attr(ui.sync) + '">' + esc(syncLabel()) + '</span>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-ps-action="open-profile">训练设置</button>' +
    '</div>' +
  '</div>';
}

function alertsHtml() {
  const alerts = view.alerts || [];
  if (!alerts.length) return '';
  return '<div class="ps-alertbar" role="status">' + alerts.map(item => {
    const tab = item.type === 'review' ? 'rules' : (item.type === 'overload' ? 'rhythm' : 'tasks');
    const tone = item.type === 'overdue' ? ' is-danger' : (item.type === 'review' ? ' is-ok' : '');
    return '<button type="button" class="ps-alert-btn' + tone + '" data-ps-tab="' + tab + '"><span class="ps-alert-dot" aria-hidden="true"></span>' + esc(item.text) + '</button>';
  }).join('') + '</div>';
}

function tabsHtml() {
  const defenseCount = state.tasks.filter(task => task.status === 'defense').length;
  const openTopics = state.topics.filter(topic => !topic.convertedTaskId).length;
  const badges = { today: ui.unread ? '新' : '', tasks: activeTasks().length, rules: quizDueCount(), defense: defenseCount, news: openTopics };
  return '<div class="ps-tabs" role="tablist" aria-label="前辈带教功能">' + TABS.map(tab => {
    const on = ui.tab === tab.id;
    const badge = badges[tab.id] ? '<span class="ps-tab-badge">' + badges[tab.id] + '</span>' : '';
    return '<button type="button" role="tab" id="ps-tab-' + tab.id + '" class="ps-tab' + (on ? ' is-active' : '') + '" aria-selected="' + (on ? 'true' : 'false') + '" aria-controls="ps-panel" tabindex="' + (on ? '0' : '-1') + '" data-ps-tab="' + tab.id + '">' +
      '<span class="ps-tab-mark" aria-hidden="true">' + tab.mark + '</span><span>' + esc(tab.label) + '</span>' + badge + '</button>';
  }).join('') + '</div>';
}

function onboardingHtml() {
  const steps = [
    ['01', '先认识你', '设置目标方向、岗位、当前水平和每周能拿出的时间；带教风格随时可换。'],
    ['02', '再一起做题', '澪前辈从站内最近的索尼音乐动态里出题，把任务拆成可勾选的待办和阶段 DDL。'],
    ['03', '交作品，也交判断', '在四阶段工作台写作、提交，再接受老板 / 客户 / 评审的追问与答辩。'],
    ['04', '把练习留下', '规则随堂测、间隔复习、站会、周复盘、能力地图和作品版本都会累积在本机。'],
  ];
  return '<section class="card ps-onboarding">' +
    '<div class="ps-onboarding-copy">' +
      '<div class="eyebrow">FIRST SETUP</div>' +
      '<h2>先花 30 秒，让前辈认识你</h2>' +
      '<p>她不会一上来丢给你一份空泛的“写个企划”。你先告诉她要去哪里，她再结合你的水平、每周容量和练习记录，决定第一道题有多难、多长、补哪一处。</p>' +
      '<button type="button" class="btn btn-accent" data-ps-action="open-profile">开始训练设置</button>' +
      '<span class="ps-onboarding-note">无需注册 · 数据先存本机；接入本地服务时同步到 SQLite</span>' +
    '</div>' +
    '<div class="ps-onboarding-steps">' + steps.map(step => '<div class="ps-onboarding-step"><span>' + step[0] + '</span><div><strong>' + esc(step[1]) + '</strong><p>' + esc(step[2]) + '</p></div></div>').join('') + '</div>' +
  '</section>';
}


function menteeModalHtml() {
  const mentee = state.mentee || { why: '', background: '', interest: '', focus: '', notes: [] };
  const fields = [
    ['why', '为什么想做企划', '哪首歌、哪次宣伝，或者哪段经历让你开始在意这件事？'],
    ['background', '之前做过什么', '社团、实习、项目、转行……和企划有关的经验都算。'],
    ['interest', '最近觉得有意思的', '最近哪首歌、哪次宣伝或哪个案例让你觉得“这个企划有意思”？'],
    ['focus', '现在最想补的', '你觉得自己先补哪一块？说不清也可以写“还没想好”。'],
  ];
  const notes = (mentee.notes || []).slice().reverse().map(note =>
    '<div class="ps-memory-note"><div><span>' + (note.source === 'onboarding' ? '从入职对话里记下' : '从对话里记下') + ' · ' + esc(fmtStamp(note.at)) + '</span>' +
    '<button type="button" class="ps-textlink" data-ps-action="remove-mentee-note" data-note-id="' + attr(note.id) + '">删除</button></div>' +
    '<p>“' + esc(note.text) + '”</p></div>').join('');
  const hasAny = fields.some(field => mentee[field[0]]) || notes;
  return '<div class="ps-modal" role="presentation">' +
    '<div class="ps-modal-backdrop" data-ps-modal-backdrop></div>' +
    '<section class="ps-modal-card" role="dialog" aria-modal="true" aria-labelledby="ps-mentee-title">' +
      '<button type="button" class="ps-modal-close" data-ps-action="close-mentee" aria-label="关闭小档案">×</button>' +
      '<div class="ps-modal-head"><div class="eyebrow">WHAT SHE REMEMBERS</div><h2 id="ps-mentee-title">前辈记得的你</h2><p>这些会进入前辈之后的对话：只来自你亲口说的和这里填写的内容，不会自动编造。你可以随时改，也可以删除；她不会替你写成一个漂亮的人设。</p></div>' +
      '<form class="ps-profile-form" data-ps-form="mentee">' +
        fields.map(field =>
          '<fieldset><label for="ps-mentee-' + field[0] + '"><strong>' + esc(field[1]) + '</strong></label>' +
          '<textarea id="ps-mentee-' + field[0] + '" name="' + field[0] + '" rows="2" maxlength="600" placeholder="' + attr(field[2]) + '">' + esc(mentee[field[0]] || '') + '</textarea></fieldset>').join('') +
        (notes ? '<fieldset><legend>从对话里记下的</legend>' + notes + '</fieldset>' : '') +
        '<div class="ps-modal-actions">' +
          (hasAny ? '<button type="button" class="btn btn-ghost" data-ps-action="clear-mentee">清空整份</button>' : '') +
          '<button type="button" class="btn btn-ghost" data-ps-action="close-mentee">取消</button>' +
          '<button type="submit" class="btn btn-accent">保存小档案</button>' +
        '</div>' +
      '</form>' +
    '</section>' +
  '</div>';
}

function modalHtml() {
  if (ui.menteeOpen) return menteeModalHtml();
  if (!ui.profileOpen) return '';

  const profile = state.profile || {};
  const selected = {
    directionId: profile.directionId || LIB.directions[0].id,
    roleId: profile.roleId || LIB.roles[0].id,
    levelId: profile.levelId || 'starter',
    weeklyHours: profile.weeklyHours || 5,
    styleId: state.mentorStyle || 'coach',
    simulationPace: (state.simulation && PACE_LABEL[state.simulation.pace]) ? state.simulation.pace : 'standard',
    simulationEnabled: !state.simulation || state.simulation.enabled !== false,
  };
  const dirs = LIB.directions.map(item => '<label class="ps-choice"><input type="radio" name="directionId" value="' + attr(item.id) + '"' + (item.id === selected.directionId ? ' checked' : '') + '><span><strong>' + esc(item.label) + '</strong><em>' + esc(item.desc) + '</em></span></label>').join('');
  const roles = LIB.roles.map(item => '<label class="ps-choice"><input type="radio" name="roleId" value="' + attr(item.id) + '"' + (item.id === selected.roleId ? ' checked' : '') + '><span><strong>' + esc(item.label) + '</strong><em>' + esc(item.desc) + '</em></span></label>').join('');
  const levels = LIB.levels.map(item => '<label class="ps-choice ps-choice-compact"><input type="radio" name="levelId" value="' + attr(item.id) + '"' + (item.id === selected.levelId ? ' checked' : '') + '><span><strong>' + esc(item.label) + '</strong><em>' + esc(item.years) + '</em></span></label>').join('');
  const styles = LIB.styles.map(item => '<label class="ps-choice"><input type="radio" name="styleId" value="' + attr(item.id) + '"' + (item.id === selected.styleId ? ' checked' : '') + '><span><strong>' + esc(item.label) + '</strong><em>' + esc(item.desc) + '</em></span></label>').join('');
  const paces = ['calm', 'standard', 'busy'].map(item => '<label class="ps-choice ps-choice-compact"><input type="radio" name="simulationPace" value="' + item + '"' + (item === selected.simulationPace ? ' checked' : '') + '><span><strong>' + PACE_LABEL[item] + '</strong><em>' + PACE_DESC[item] + '</em></span></label>').join('');
  return '<div class="ps-modal" role="presentation">' +
    '<div class="ps-modal-backdrop" data-ps-modal-backdrop></div>' +
    '<section class="ps-modal-card" role="dialog" aria-modal="true" aria-labelledby="ps-profile-title">' +
      '<button type="button" class="ps-modal-close" data-ps-action="close-profile" aria-label="关闭训练设置">×</button>' +
      '<div class="ps-modal-head"><div class="eyebrow">TRAINING SETUP</div><h2 id="ps-profile-title">' + (state.profile ? '调整训练目标' : '让澪前辈认识你') + '</h2><p>修改目标只影响之后布置的任务与难度；已经写下的作品和评审会保留。</p></div>' +
      '<form class="ps-profile-form" data-ps-form="profile">' +
        '<fieldset><legend>主攻方向</legend><div class="ps-choice-grid">' + dirs + '</div></fieldset>' +
        '<fieldset><legend>目标岗位</legend><div class="ps-choice-grid ps-choice-grid-2">' + roles + '</div></fieldset>' +
        '<div class="ps-form-row">' +
          '<fieldset><legend>当前水平</legend><div class="ps-choice-grid ps-choice-grid-3">' + levels + '</div></fieldset>' +
          '<fieldset class="ps-hours-field"><legend>每周可投入 <output data-ps-hours-out>' + esc(selected.weeklyHours) + '</output> 小时</legend>' +
            '<input type="range" name="weeklyHours" min="1" max="20" step="0.5" value="' + attr(selected.weeklyHours) + '" data-ps-hours aria-label="每周可投入小时数">' +
            '<div class="ps-hours-scale"><span>1 小时</span><span>10 小时</span><span>20 小时</span></div>' +
          '</fieldset>' +
        '</div>' +
        '<fieldset><legend>带教风格</legend><div class="ps-choice-grid ps-choice-grid-3">' + styles + '</div></fieldset>' +
        '<fieldset><legend>工作交接节奏</legend><div class="ps-choice-grid ps-choice-grid-3">' + paces + '</div>' +
          '<label class="ps-toggle"><input type="checkbox" name="simulationEnabled" value="1"' + (selected.simulationEnabled ? ' checked' : '') + '><span><strong>让前辈主动来安排</strong><em>不定时交接新任务、问进度，偶尔带客户或同事的临时变更来；只在站内出现，不推送。</em></span></label>' +
        '</fieldset>' +
        '<div class="ps-modal-actions"><button type="button" class="btn btn-ghost" data-ps-action="close-profile">取消</button><button type="submit" class="btn btn-accent">保存目标，开始训练</button></div>' +
      '</form>' +
    '</section>' +
  '</div>';
}

/* ------------------------------------------------------------------ */
/* Tab: mentor desk and chat                                           */
/* ------------------------------------------------------------------ */


function menteeCardHtml() {
  const mentee = state.mentee || { why: '', background: '', interest: '', focus: '', notes: [] };
  const items = [];
  if (mentee.why) items.push(['为什么想做企划', mentee.why]);
  if (mentee.background) items.push(['之前做过', mentee.background]);
  if (mentee.interest) items.push(['觉得有意思的', mentee.interest]);
  if (mentee.focus) items.push(['想先补的', mentee.focus]);
  const notes = (mentee.notes || []).slice(-2).reverse();
  const has = items.length || notes.length;
  const preview = has
    ? '<div class="ps-memory-list">' + items.slice(0, 3).map(pair => '<div class="ps-memory-row"><span>' + esc(pair[0]) + '</span><p>' + esc(pair[1]) + '</p></div>').join('')
      + notes.map(note => '<div class="ps-memory-note"><span>从对话里记下</span><p>“' + esc(note.text) + '”</p></div>').join('') + '</div>'
    : '<p class="ps-memory-empty">她刚来，还没来得及记住你。回她一句“为什么想做企划”，或者自己写进小档案。</p>';
  return '<section class="card ps-memory-card">' +
    '<div class="ps-cardhead"><div><div class="eyebrow">WHAT SHE REMEMBERS</div><h3>前辈记得的你</h3></div><button type="button" class="ps-textlink" data-ps-action="open-mentee">' + (has ? '查看 / 修改' : '写小档案') + '</button></div>' +
    preview + '<p class="ps-memory-foot">只来自你亲口说的和这里填写的内容；她会在之后的对话里记得，不会编造。</p></section>';
}

function firstWeekHtml() {
  const week = state.firstWeek;
  if (!week || !week.active) return '';
  const shadow = week.shadow || { status: 'todo' };
  const mini = week.mini || { status: 'todo' };
  const miniTask = mini.taskId ? state.tasks.find(task => task.id === mini.taskId) : null;
  let shadowBody = '给她一条公开动态，写 3 条事实、1 句判断、1 个想核实的问题。不计分。';
  let shadowAction = '<button type="button" class="btn btn-accent btn-sm" data-ps-action="start-shadow">开始影子练习</button>';
  if (shadow.status === 'issued') {
    shadowBody = '练习已经发在对话里了。直接在聊天框里回我三样东西。';
    shadowAction = '<button type="button" class="btn btn-ghost btn-sm" data-ps-action="focus-chat">去对话回答 →</button>';
  } else if (shadow.status === 'done') {
    shadowBody = '已交。前辈记下了你的回答。';
    shadowAction = '';
  }
  let miniBody = shadow.status === 'done'
    ? '一个「选题速练」，先写角度、提纲和分发动作。'
    : '先完成影子练习，再来领第一个小交付。';
  let miniAction = shadow.status === 'done' && mini.status === 'todo'
    ? '<button type="button" class="btn btn-accent btn-sm" data-ps-action="first-week-task">领第一个小交付</button>'
    : '';
  if (mini.status === 'issued') {
    miniBody = miniTask
      ? '《' + miniTask.title + '》进行中' + (miniTask.status === 'defense' ? '，先去答辩' : '，去工作台继续写')
      : '小任务已经发放。';
    miniAction = miniTask
      ? '<button type="button" class="btn btn-ghost btn-sm" data-ps-action="select-task" data-id="' + attr(miniTask.id) + '" data-tab="tasks">打开工作台 →</button>'
      : '';
  } else if (mini.status === 'passed') {
    miniBody = '已通过评审。';
    miniAction = '';
  }
  const cls = (done, current) => done ? ' is-done' : (current ? ' is-current' : '');
  return '<section class="card ps-firstweek-card" id="ps-firstweek">' +
    '<div class="ps-cardhead"><div><div class="eyebrow">FIRST WEEK</div><h3>新人第一周</h3></div><button type="button" class="ps-textlink" data-ps-action="skip-first-week">跳过，直接上工</button></div>' +
    '<p class="ps-firstweek-lead">这周先不急着领大题：先学会把事实和判断分开，再把一个小交付做完。新人周期间自动交接会轻一点。</p>' +
    '<ol class="ps-fw-steps">' +
      '<li class="ps-fw-step is-done"><b>01</b><div><strong>入职寒暄</strong><span>认识前辈，回她一句“为什么想做企划”。</span></div></li>' +
      '<li class="ps-fw-step' + cls(shadow.status === 'done', shadow.status === 'issued') + '"><b>02</b><div><strong>影子练习</strong><span>' + esc(shadowBody) + '</span>' + shadowAction + '</div></li>' +
      '<li class="ps-fw-step' + cls(mini.status === 'passed', mini.status === 'issued') + '"><b>03</b><div><strong>第一个小交付</strong><span>' + esc(miniBody) + '</span>' + miniAction + '</div></li>' +
      '<li class="ps-fw-step"><b>04</b><div><strong>新人周小结</strong><span>小交付通过后，前辈会给你一份周小结，然后回到正常节奏。</span></div></li>' +
    '</ol></section>';
}

function todayTab() {

  const tasks = activeTasks();
  const task = tasks[0];
  let focus = '';
  if (!task) {
    const weekActive = !!(state.firstWeek && state.firstWeek.active);
    focus = weekActive
      ? '<section class="card ps-focus-card is-empty">' +
        '<div class="ps-card-ribbon">新人周</div>' +
        '<div class="eyebrow">NO RUSH</div>' +
        '<h2>先做两件小事，不急着领大题。</h2>' +
        '<p>影子练习和第一个小交付都在下面。做完之后，前辈会按正常节奏给你更完整的任务；想直接上工也可以跳过新人周。</p>' +
      '</section>'
      : '<section class="card ps-focus-card is-empty">' +
        '<div class="ps-card-ribbon">今日先做</div>' +
        '<div class="eyebrow">NO ACTIVE TASK</div>' +
        '<h2>还没有在练的题。让前辈先给你一道。</h2>' +
        '<p>她会从站内最近的索尼音乐动态里选题，再按你的方向、岗位、水平和周投入决定难度与 DDL。</p>' +
        '<div class="ps-inline-actions"><button type="button" class="btn btn-accent" data-ps-action="assign" data-kind="launch">领一道发行企划</button><button type="button" class="btn btn-ghost" data-ps-action="assign" data-kind="campaign">领一道整合宣伝</button></div>' +
      '</section>';
  } else {
    const todo = nextTodo(task);
    const pct = taskProgress(task);
    focus = '<section class="card ps-focus-card">' +
      '<div class="ps-card-ribbon">今日先做</div>' +
      '<div class="ps-focus-flags">' + statusPill(task) + duePill(task) + (task.review ? '<span class="ps-pill ps-tone-muted">上次评审 ' + esc(task.review.total) + '/100</span>' : '') + '</div>' +
      '<h2>' + esc(task.title) + '</h2>' +
      '<p class="ps-focus-next">' + (todo ? '下一项待办：' + esc(todo.text) : '待办已全部勾选。检查四阶段内容，准备提交评审。') + '</p>' +
      progressBarHtml(pct) +
      '<div class="ps-focus-meta">' +
        '<span>DDL <b>' + esc(fmtStamp(task.dueAt, true)) + '</b></span>' +
        '<span>预计还需 <b>' + esc(fmtDuration(remainingMinutes(task))) + '</b></span>' +
        '<span>完成度 <b>' + pct + '%</b></span>' +
      '</div>' +
      '<div class="ps-inline-actions">' +
        '<button type="button" class="btn btn-accent" data-ps-action="select-task" data-id="' + attr(task.id) + '" data-tab="tasks">打开工作台 →</button>' +
        (task.status === 'defense' ? '<button type="button" class="btn btn-ghost" data-ps-tab="defense">去答辩</button>' : '') +
        '<button type="button" class="btn btn-ghost" data-ps-tab="rhythm">今日站会</button>' +
        (quizDueCount() ? '<button type="button" class="btn btn-ghost" data-ps-tab="rules">复习到期错题（' + quizDueCount() + '）</button>' : '') +
      '</div>' +
    '</section>';
  }
  const recent = state.tasks.slice().sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 4);
  const recentHtml = recent.length ? '<section class="card ps-recent-card">' +
    '<div class="ps-cardhead"><div><div class="eyebrow">RECENT WORK</div><h3>最近任务</h3></div><button type="button" class="ps-textlink" data-ps-tab="tasks">全部任务 →</button></div>' +
    '<div class="ps-recent-list">' + recent.map(item => '<button type="button" class="ps-recent-item" data-ps-action="select-task" data-id="' + attr(item.id) + '" data-tab="tasks">' +
      '<span class="ps-recent-title">' + esc(item.title) + '</span>' +
      '<span class="ps-recent-meta">' + statusPill(item) + duePill(item) + '</span>' +
    '</button>').join('') + '</div>' +
  '</section>' : '';
  return '<div class="ps-two-col ps-today-layout">' +
    '<div class="ps-stack">' + focus + firstWeekHtml() + menteeCardHtml() + recentHtml + '</div>' +
    chatCardHtml() +
  '</div>';
}

function chatCardHtml() {
  const messages = state.conversation.slice(-80);
  const items = messages.length ? messages : [{ id: 'placeholder', role: 'mentor', text: LIB.mentor.welcome, at: new Date().toISOString(), tag: 'welcome', sourceIds: [] }];
  const log = items.map(msg => {
    const mine = msg.role === 'user';
    const colleague = msg.role === 'colleague';
    const isMentor = msg.role === 'mentor';
    const ai = isMentor && (msg.ai === true || /^本轮由 AI 前辈补充/.test(msg.text || ''));
    const tagLabel = !mine ? (MESSAGE_TAG_LABELS[msg.tag] || '') : '';
    const body = esc(msg.text || '');
    const senderName = colleague ? String(msg.sender || '同事') : '澪前辈';
    const senderChars = Array.from(String(msg.sender || '同'));
    const avatarText = colleague ? (senderChars[senderChars.length - 1] || '同') : '澪';
    return '<div class="ps-msg' + (mine ? ' is-user' : (colleague ? ' is-colleague' : ' is-mentor')) + '" data-ps-msg-id="' + attr(msg.id) + '">' +
      (!mine ? '<div class="ps-avatar ps-avatar-sm' + (colleague ? ' ps-avatar-colleague' : '') + '" aria-hidden="true">' + esc(avatarText) + '</div>' : '') +
      '<div class="ps-msg-body">' +
        (!mine ? '<div class="ps-msg-by">' + esc(senderName) + (tagLabel ? '<span class="ps-msg-tag">' + tagLabel + '</span>' : '') + (ai ? '<span class="ps-ai-tag">AI 措辞</span>' : '') + '</div>' : '') +
        '<div class="ps-msg-text">' + body + '</div>' +
        (!mine ? sourceLinksForIds(msg.sourceIds) : '') +
        (!mine ? webSourcesHtml(msg.webSources) : '') +
      '</div>' +
    '</div>';
  }).join('');
  const quick = QUICK_CHAT.map(pair => '<button type="button" class="ps-quick-prompt" data-ps-action="chat-quick" data-text="' + attr(pair[1]) + '">' + esc(pair[0]) + '</button>').join('');
  return '<section class="card ps-chat" aria-label="和澪前辈对话">' +
    '<div class="ps-chat-head">' +
      '<div class="ps-mentor-head"><div class="ps-avatar" aria-hidden="true">澪</div><div><strong>和澪前辈对接</strong><span data-ps-ai-state>' + esc(aiModeLabel()) + '</span></div></div>' +
      '<div class="ps-chat-badges"><span class="ps-pill ps-tone-accent">女性 · 虚拟前辈</span>' + (state.simulation && state.simulation.enabled ? '<span class="ps-pill ps-tone-muted" title="只在站内触发，不推送">不定时交接</span>' : '<span class="ps-pill ps-tone-muted">交接已暂停</span>') + '</div>' +
    '</div>' +
    '<div class="ps-chat-log" data-ps-chat-log role="log" aria-live="polite" aria-label="与澪前辈的对话">' + log + '</div>' +
    '<div class="ps-chat-quick" aria-label="快捷提问">' + quick + '</div>' +
    '<form class="ps-chat-form" data-ps-form="chat">' +
      '<label class="ps-sr" for="ps-chat-input">对澪前辈说的话</label>' +
      '<input id="ps-chat-input" name="message" data-ps-chat-input type="text" maxlength="800" autocomplete="off" placeholder="回进度、要示范、申请改期，或问“现在有新交接吗”" value="' + attr(ui.chatDraft) + '">' +
      '<button type="submit" class="btn btn-accent btn-sm">发送</button>' +
    '</form>' +
    '<p class="ps-chat-foot">她会不定时来交接、问进度或带来临时变更；任务与 DDL 以系统记录为准。AI 负责自然措辞；站内没有素材时，她会自动补查公开网络并标出来源，仍查不到会直接说不确定。离线时回退本地模板，不掌握索尼内部信息。</p>' +
  '</section>';
}


/* ------------------------------------------------------------------ */
/* Tab: tasks and virtual workbench                                    */
/* ------------------------------------------------------------------ */

function kindOptions(selected) {
  return LIB.kinds.map(kind => '<option value="' + attr(kind.id) + '"' + (kind.id === selected ? ' selected' : '') + '>' + esc(kind.label) + '</option>').join('');
}
function defaultDueInput(task) {
  const base = new Date(Math.max(Date.now() + 86400000, Date.parse(task.dueAt) + 86400000));
  base.setHours(21, 0, 0, 0);
  return toLocalInput(base.toISOString());
}
function taskSort(a, b) {
  const rank = task => (task.status === 'active' ? 0 : (task.status === 'defense' ? 1 : 2));
  return rank(a) - rank(b) || (a.status === 'passed' ? Date.parse(b.updatedAt) - Date.parse(a.updatedAt) : Date.parse(a.dueAt) - Date.parse(b.dueAt));
}
function tasksTab() {
  const tasks = state.tasks.slice().sort(taskSort);
  const task = selectedTask();
  return '<div class="ps-tabhead">' +
      '<div><div class="eyebrow">TASK ROOM</div><h2>任务与虚拟执行工作台</h2><p>一道题从公开动态开始，经过调研、洞察、方案、交付物，最后走到评审与答辩。</p></div>' +
      '<div class="ps-tabhead-actions"><button type="button" class="btn btn-accent btn-sm" data-ps-action="assign" data-kind="launch">+ 发行企划</button><button type="button" class="btn btn-ghost btn-sm" data-ps-action="assign" data-kind="campaign">+ 整合宣伝</button></div>' +
    '</div>' +
    '<div class="ps-task-layout">' +
      '<aside class="ps-task-list" aria-label="任务列表">' +
        (tasks.length ? tasks.map(item => '<button type="button" class="ps-task-item' + (task && task.id === item.id ? ' is-active' : '') + '" data-ps-action="select-task" data-id="' + attr(item.id) + '" data-tab="tasks">' +
          '<span class="ps-task-item-top"><span class="ps-task-seq">#' + esc(item.seq) + '</span>' + statusPill(item) + duePill(item) + '</span>' +
          '<strong>' + esc(item.title) + '</strong>' +
          '<span class="ps-task-item-meta">' + esc(KIND_LABEL[item.kind] || item.kind) + ' · 预计 ' + esc(fmtDuration(item.estimatedMinutes)) + '</span>' +
          progressBarHtml(taskProgress(item)) +
        '</button>').join('') : '<div class="ps-side-empty">还没有任务。点右上角「+ 发行企划」或「+ 整合宣伝」，让澪前辈出一题。</div>') +
      '</aside>' +
      '<div class="ps-task-main">' + (task ? taskDetailHtml(task) : '<div class="empty-box">还没有任务。请上面任选一种任务类型，让澪前辈根据站内动态给你出题。</div>') + '</div>' +
    '</div>';
}
function taskDetailHtml(task) {
  const source = sourceForTask(task);
  const focusLabel = (LIB.focus[task.focusDimension] || {}).label || '';
  const level = levelOf(task.levelId);
  const kindLabel = KIND_LABEL[task.kind] || task.kind;
  const active = task.status === 'active';
  const passed = task.status === 'passed';
  return '<article class="card ps-task-detail" aria-label="任务详情">' +
    '<header class="ps-task-head">' +
      '<div><div class="eyebrow">TASK #' + esc(task.seq) + ' · ' + esc(kindLabel) + ' · ' + esc(directionOf(task.directionId).label) + '</div><h2>' + esc(task.title) + '</h2></div>' +
      '<div class="ps-task-flags">' + statusPill(task) + duePill(task) + '</div>' +
    '</header>' +
    '<div class="ps-task-meta">' +
      '<span class="ps-meta-pill">岗位 ' + esc(roleOf(state.profile.roleId).label) + '</span>' +
      '<span class="ps-meta-pill">水平 ' + esc(level.label) + '</span>' +
      '<span class="ps-meta-pill">预计 ' + esc(fmtDuration(task.estimatedMinutes)) + '</span>' +
      '<span class="ps-meta-pill">补强 · ' + esc(focusLabel) + '</span>' +
      (task.review ? '<span class="ps-meta-pill">评审 ' + esc(task.review.total) + '/100</span>' : '') +
    '</div>' +
    '<div class="ps-mentor-note"><span class="ps-avatar ps-avatar-sm" aria-hidden="true">澪</span><div><strong>澪前辈的布置</strong><p>' + esc(task.assignmentNote) + '</p></div></div>' +
    (source ? '<div class="ps-task-source"><span class="ps-source-date">公开动态 · ' + esc(fmtDay(source.date || task.createdAt)) + '</span>' + sourceLinkHtml(source, source.sourceName) + '</div>' : '') +
    '<div class="ps-brief-row">' +
      '<details class="ps-brief"><summary>完整任务书</summary><pre class="ps-pre">' + esc(task.brief) + '</pre></details>' +
      '<details class="ps-brief"><summary>验收标准（' + task.acceptance.length + '）</summary><ul class="ps-bullets">' + task.acceptance.map(item => '<li>' + esc(item) + '</li>').join('') + '</ul></details>' +
    '</div>' +
    (task.status === 'defense' ? '<div class="ps-banner is-warn"><div><strong>已提交，等待答辩</strong><span>先完成 ' + esc(task.pending ? task.pending.questions.length : 3) + ' 个追问，再进入评分与复盘。</span></div><button type="button" class="btn btn-accent btn-sm" data-ps-tab="defense">进入答辩 →</button></div>' : '') +
    '<div class="ps-work-layout">' +
      '<div class="ps-stack">' + workbenchHtml(task) + (passed ? '<div class="ps-passed-note">这道题已经通过评审。你仍可以继续打磨并再次提交；旧版本与评分会保留在答辩与评审里。</div>' : '') + '</div>' +
      '<aside class="ps-stack">' + ddlCardHtml(task) + todosCardHtml(task) + '</aside>' +
    '</div>' +
  '</article>';
}
function workbenchHtml(task) {
  if (!LIB.stages.some(stage => stage.id === ui.stage)) ui.stage = 'research';
  const stageDef = LIB.stages.find(stage => stage.id === ui.stage) || LIB.stages[0];
  const min = currentStageMin(task);
  const value = task.workbench[ui.stage] || '';
  const complete = workbenchComplete(task);
  const missing = LIB.stages.filter(stage => (task.workbench[stage.id] || '').trim().length < min).map(stage => stage.label + '（' + (task.workbench[stage.id] || '').trim().length + '/' + min + ' 字）');
  const stages = LIB.stages.map((stage, index) => {
    const length = (task.workbench[stage.id] || '').trim().length;
    const done = length >= min;
    return '<button type="button" class="ps-stage' + (stage.id === ui.stage ? ' is-active' : '') + (done ? ' is-done' : '') + '" data-ps-action="stage" data-stage="' + attr(stage.id) + '" aria-pressed="' + (stage.id === ui.stage ? 'true' : 'false') + '">' +
      '<span class="ps-stage-no">' + (index + 1) + '</span><span class="ps-stage-name">' + esc(stage.label) + '<em>' + length + ' 字' + (done ? ' · 达标' : '') + '</em></span></button>';
  }).join('');
  const submitBlock = task.status === 'defense' ? '' :
    '<form class="ps-submit-form" data-ps-form="submit-work" data-task-id="' + attr(task.id) + '">' +
      '<div class="ps-submit-copy"><strong>' + (task.status === 'passed' ? '打磨后再次提交' : '四阶段都达到门槛后，提交评审') + '</strong><span>' + (complete ? '下一步要面对追问与答辩，不只是交一篇稿。' : '还差：' + esc(missing.join('、'))) + '</span></div>' +
      '<div class="ps-submit-actions"><label class="ps-sr" for="ps-role-' + attr(task.id) + '">评审角色</label><select id="ps-role-' + attr(task.id) + '" name="role"><option value="reviewer">评审</option><option value="boss">老板</option><option value="client">客户</option></select><button type="submit" class="btn btn-accent btn-sm"' + (complete ? '' : ' disabled') + '>提交评审 →</button></div>' +
    '</form>';
  return '<section class="card ps-workbench" aria-label="虚拟执行工作台">' +
    '<div class="ps-cardhead"><div><div class="eyebrow">EXECUTION WORKBENCH</div><h3>虚拟执行工作台</h3></div><span class="ps-work-state" data-ps-work-state>草稿会自动保存</span></div>' +
    '<div class="ps-stage-tabs" role="group" aria-label="工作台阶段">' + stages + '</div>' +
    '<div class="ps-editor" data-ps-editor>' +
      '<h4>' + esc(stageDef.label) + '</h4>' +
      '<p class="ps-editor-hint">' + esc(stageDef.hint) + '</p>' +
      '<textarea data-ps-workstage="' + attr(stageDef.id) + '" maxlength="8000" placeholder="' + attr('在这里写' + stageDef.label + '……') + '" aria-label="' + attr(stageDef.label + '阶段内容') + '">' + esc(value) + '</textarea>' +
      '<div class="ps-editor-foot"><ul class="ps-editor-prompts">' + stageDef.prompts.map(prompt => '<li>' + esc(prompt) + '</li>').join('') + '</ul><span class="ps-char-count" data-ps-count>' + value.length + ' 字 · 门槛 ' + min + ' 字</span></div>' +
    '</div>' +
    '<div class="ps-workbench-actions"><span class="ps-work-tip">' + esc(styleOf(state.mentorStyle).label) + '：' + esc(styleOf(state.mentorStyle).prefix) + '</span><button type="button" class="btn btn-ghost btn-sm" data-ps-action="save-work">保存草稿</button></div>' +
    submitBlock +
    (task.reviews.length ? '<div class="ps-workbench-history">历史评审 ' + task.reviews.length + ' 次 · 版本 ' + task.versions.length + ' 个 · <button type="button" class="ps-textlink" data-ps-tab="defense">去答辩与评审查看 →</button></div>' : '') +
  '</section>';
}
function ddlCardHtml(task) {
  const history = (task.negotiation || []).slice().reverse().map(entry => {
    const tone = entry.status === 'accepted' ? 'ok' : (entry.status === 'countered' ? 'warn' : 'muted');
    const label = entry.status === 'accepted' ? '已同意' : (entry.status === 'countered' ? '反提议' : '已拒绝');
    return '<div class="ps-negotiation">' +
      '<div class="ps-negotiation-head"><span class="ps-pill ps-tone-' + tone + '">' + label + '</span><span>' + esc(fmtStamp(entry.at)) + '</span></div>' +
      '<p class="ps-negotiation-req">申请改到 <b>' + esc(fmtStamp(entry.requestedDueAt, true)) + '</b> · ' + esc(entry.reason) + '</p>' +
      '<p class="ps-negotiation-reply">' + esc(entry.response) + '</p>' +
      (entry.status === 'countered' && entry.counterDueAt ? '<button type="button" class="btn btn-ghost btn-sm" data-ps-action="accept-counter" data-task-id="' + attr(task.id) + '" data-neg-id="' + attr(entry.id) + '">接受 ' + esc(fmtStamp(entry.counterDueAt, true)) + '</button>' : '') +
    '</div>';
  }).join('');
  const changes = (task.changes || []).slice().reverse().map(change => {
    const dueLine = change.afterDueAt && change.afterDueAt !== change.beforeDueAt
      ? '<p class="ps-negotiation-req">DDL：<b>' + esc(fmtStamp(change.beforeDueAt, true)) + '</b> → <b>' + esc(fmtStamp(change.afterDueAt, true)) + '</b></p>'
      : '';
    return '<div class="ps-negotiation ps-change">' +
      '<div class="ps-negotiation-head"><span class="ps-pill ps-tone-bad">临时变更</span><span>' + esc(fmtStamp(change.at)) + ' · ' + esc(change.by || '') + '</span></div>' +
      '<p class="ps-negotiation-req">' + esc(change.text) + '</p>' + dueLine +
    '</div>';
  }).join('');
  const decisions = (task.decisions || []).slice().reverse().map(decision => {
    if (decision.status === 'open') {
      const options = ['accept', 'compromise', 'refuse'].map(id => {
        let hint = '';
        if (id === 'accept') hint = 'DDL 改为 ' + fmtStamp(decision.proposedDueAt, true);
        else if (id === 'compromise') hint = 'DDL 改为 ' + fmtStamp(decision.compromiseDueAt, true);
        else hint = 'DDL 维持 ' + fmtStamp(task.dueAt, true);
        return '<label class="ps-decision-option"><input type="radio" name="option" value="' + id + '"><span><strong>' + esc(DECISION_LABELS[id]) + '</strong><em>' + esc(hint) + '</em></span></label>';
      }).join('');
      return '<div class="ps-decision is-open">' +
        '<div class="ps-negotiation-head"><span class="ps-pill ps-tone-warn">等你取舍</span><span>' + esc(fmtStamp(decision.at)) + ' · ' + esc(decision.by) + '</span></div>' +
        '<p class="ps-negotiation-req">' + esc(decision.text) + '</p>' +
        '<form class="ps-decision-form" data-ps-form="decision" data-task-id="' + attr(task.id) + '" data-decision-id="' + attr(decision.id) + '">' +
          '<div class="ps-decision-options">' + options + '</div>' +
          '<label>理由（至少 6 个字）</label>' +
          '<textarea name="reason" rows="2" maxlength="400" placeholder="你保了什么、放弃了什么，为什么？"></textarea>' +
          '<button type="submit" class="btn btn-accent btn-sm">确认取舍</button>' +
        '</form>' +
      '</div>';
    }
    let effect = 'DDL 维持 ' + fmtStamp(decision.chosen === 'accept' ? decision.proposedDueAt : (decision.chosen === 'compromise' ? decision.compromiseDueAt : task.dueAt), true);
    if (decision.chosen === 'accept' || decision.chosen === 'compromise') {
      effect = 'DDL：' + fmtStamp(decision.beforeDueAt, true) + ' → ' + fmtStamp(decision.chosen === 'accept' ? decision.proposedDueAt : decision.compromiseDueAt, true);
    }
    return '<div class="ps-decision is-resolved">' +
      '<div class="ps-negotiation-head"><span class="ps-pill ps-tone-ok">已取舍</span><span>' + esc(fmtStamp(decision.chosenAt)) + ' · ' + esc(decision.by) + '</span></div>' +
      '<p class="ps-negotiation-req">' + esc(decision.text) + '</p>' +
      '<p class="ps-negotiation-reply">你的选择：<b>' + esc(DECISION_LABELS[decision.chosen] || decision.chosen) + '</b>。理由：' + esc(decision.reason) + '</p>' +
      '<p class="ps-decision-effect">' + esc(effect) + '</p>' +
    '</div>';
  }).join('');
  const form = ui.negOpen && task.status !== 'passed' ? '<form class="ps-inline-form" data-ps-form="negotiate" data-task-id="' + attr(task.id) + '">' +
      '<label for="ps-due-' + attr(task.id) + '">希望的新 DDL</label>' +
      '<input id="ps-due-' + attr(task.id) + '" type="datetime-local" name="due" required value="' + attr(defaultDueInput(task)) + '">' +
      '<label for="ps-reason-' + attr(task.id) + '">理由（至少 6 个字）</label>' +
      '<textarea id="ps-reason-' + attr(task.id) + '" name="reason" rows="2" maxlength="400" placeholder="例如：需要多两天核对公开来源，并和设计同事确认物料排期。"></textarea>' +
      '<div class="ps-inline-form-actions"><button type="submit" class="btn btn-accent btn-sm">提交协商</button><button type="button" class="btn btn-ghost btn-sm" data-ps-action="toggle-neg">先不提了</button></div>' +
    '</form>' : '';
  return '<section class="card ps-side-card ps-ddl-card">' +
    '<div class="ps-cardhead"><div><div class="eyebrow">DEADLINE</div><h3>DDL 与协商</h3></div>' + duePill(task) + '</div>' +
    '<div class="ps-ddl-value"><span>当前 DDL</span><strong>' + esc(fmtStamp(task.dueAt, true)) + '</strong></div>' +
    '<p class="ps-side-note">预计还需约 ' + esc(fmtDuration(remainingMinutes(task))) + '。若这周确实排不开，和前辈说清理由与新的完成时间，而不是默默拖到逾期。</p>' +
    (task.status !== 'passed' ? '<button type="button" class="btn btn-ghost btn-sm" data-ps-action="toggle-neg">' + (ui.negOpen ? '收起改期申请' : '协商 DDL') + '</button>' : '') +
    form +
    (history ? '<div class="ps-negotiation-list">' + history + '</div>' : '') +
    (decisions ? '<div class="ps-decision-list">' + decisions + '</div>' : '') +
    (changes ? '<div class="ps-negotiation-list">' + changes + '</div>' : '') +
  '</section>';
}
function todosCardHtml(task) {
  const done = task.todos.filter(todo => todo.done).length;
  const items = task.todos.map(todo => {
    const extra = todo.minutes ? esc(fmtDuration(todo.minutes)) + (todo.dueAt ? ' · 子 DDL ' + esc(fmtStamp(todo.dueAt)) : '') : '';
    return '<label class="ps-todo' + (todo.done ? ' is-done' : '') + '">' +
      '<input type="checkbox" data-ps-todo data-task-id="' + attr(task.id) + '" data-todo-id="' + attr(todo.id) + '"' + (todo.done ? ' checked' : '') + '>' +
      '<span><strong>' + esc(todo.text) + '</strong>' + (extra ? '<em>' + extra + '</em>' : '') + '</span>' +
    '</label>';
  }).join('');
  return '<section class="card ps-side-card ps-todo-card">' +
    '<div class="ps-cardhead"><div><div class="eyebrow">TO-DO</div><h3>待办清单</h3></div><span class="ps-todo-count">' + done + ' / ' + task.todos.length + '</span></div>' +
    progressBarHtml(taskProgress(task)) +
    '<div class="ps-todo-list">' + (items || '<p class="ps-side-note">还没有待办，先添加第一条。</p>') + '</div>' +
    '<form class="ps-todo-form" data-ps-form="todo" data-task-id="' + attr(task.id) + '">' +
      '<label class="ps-sr" for="ps-todo-input-' + attr(task.id) + '">新增待办</label>' +
      '<input id="ps-todo-input-' + attr(task.id) + '" name="text" type="text" maxlength="200" autocomplete="off" placeholder="添加一条自己的待办…"><button type="submit" class="btn btn-ghost btn-sm">添加</button>' +
    '</form>' +
    (task.splitAt ? '<p class="ps-side-note">已拆成带时间预算的阶段子任务。完成原待办与新增待办都会保留。</p>' : '<button type="button" class="btn btn-ghost btn-sm ps-split-btn" data-ps-action="split" data-task-id="' + attr(task.id) + '">按阶段拆分待办（带时间预算）</button>') +
  '</section>';
}

/* ------------------------------------------------------------------ */
/* Tab: news radar and topic pool                                      */
/* ------------------------------------------------------------------ */

function newsTab() {
  const list = LIB.news.filter(item => ui.newsDir === 'all' || item.directionId === ui.newsDir);
  const counts = {};
  LIB.news.forEach(item => { counts[item.directionId] = (counts[item.directionId] || 0) + 1; });
  const filters = '<button type="button" class="ps-filter' + (ui.newsDir === 'all' ? ' is-active' : '') + '" data-ps-action="filter-news" data-dir="all">全部 ' + LIB.news.length + '</button>' +
    LIB.directions.map(item => '<button type="button" class="ps-filter' + (ui.newsDir === item.id ? ' is-active' : '') + '" data-ps-action="filter-news" data-dir="' + attr(item.id) + '">' + esc(item.label) + ' ' + (counts[item.id] || 0) + '</button>').join('');
  return '<div class="ps-tabhead">' +
      '<div><div class="eyebrow">TREND RADAR</div><h2>动态与选题</h2><p>不是新闻搬运。每条动态都标了来源、日期、相关度、影响与可执行动作；你可以直接让前辈把它变成一道题。</p></div>' +
    '</div>' +
    '<div class="ps-radar-note">' + esc(LIB.seedNote) + ' 当前共有 ' + LIB.news.length + ' 条线索。</div>' +
    topicPoolHtml() +
    '<div class="ps-filterbar" role="group" aria-label="动态方向筛选">' + filters + '</div>' +
    '<div class="ps-news-list">' + (list.length ? list.map((item, index) => newsCardHtml(item, index === 0)).join('') : '<div class="empty-box">这个方向暂时没有公开动态。切到其他方向，或先运行一次站内日报更新。</div>') + '</div>';
}
function kindSelectOptions(selected) {
  return LIB.kinds.map(kind => '<option value="' + attr(kind.id) + '"' + (kind.id === selected ? ' selected' : '') + '>' + esc(kind.label) + '</option>').join('');
}
function newsCardHtml(item, open) {
  const source = SOURCE_BY_ID[item.sourceId] || { name: '公开来源', url: '' };
  const desiredKind = item.suggestedKind || 'campaign';
  return '<details class="ps-news-card"' + (open ? ' open' : '') + '>' +
    '<summary>' +
      '<span class="ps-news-date">' + esc(fmtDay(item.date)) + '</span>' +
      '<span class="ps-news-dir">' + esc(directionOf(item.directionId).label) + '</span>' +
      '<span class="ps-news-title">' + esc(item.title) + '</span>' +
      '<span class="ps-news-score">' + esc(item.impactLevel || '中') + '影响 · 相关度 ' + esc(item.relevance) + '</span>' +
    '</summary>' +
    '<div class="ps-news-body">' +
      '<p class="ps-news-summary">' + esc(item.summary) + '</p>' +
      '<div class="ps-news-impact"><span class="eyebrow">WHY IT MATTERS</span><p>' + esc(item.impact) + '</p></div>' +
      '<div class="ps-news-actions-wrap"><span class="eyebrow">CAN DO</span><ul class="ps-bullets">' + (item.actions || []).map(action => '<li>' + esc(action) + '</li>').join('') + '</ul></div>' +
      '<div class="ps-news-foot">' +
        '<div class="ps-news-source"><span>' + esc(item.date) + ' · ' + esc(source.name) + '</span>' + (safeHttp(source.url) ? '<a href="' + attr(source.url) + '" target="_blank" rel="noopener">查看原始来源 ↗</a>' : '') + '</div>' +
        '<div class="ps-news-cta">' +
          '<label class="ps-sr" for="ps-news-kind-' + attr(item.id) + '">任务类型</label>' +
          '<select id="ps-news-kind-' + attr(item.id) + '" data-ps-news-kind>' + kindSelectOptions(desiredKind) + '</select>' +
          '<button type="button" class="btn btn-accent btn-sm" data-ps-action="news-to-task" data-id="' + attr(item.id) + '">转为任务</button>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-ps-action="topic-add" data-id="' + attr(item.id) + '">存入选题池</button>' +
        '</div>' +
      '</div>' +
    '</div>' +
  '</details>';
}
function topicPoolHtml() {
  const topics = state.topics.slice().reverse();
  if (!topics.length) return '';
  return '<section class="card ps-topics-card">' +
    '<div class="ps-cardhead"><div><div class="eyebrow">TOPIC POOL</div><h3>选题池</h3></div><span class="ps-todo-count">' + topics.filter(topic => !topic.convertedTaskId).length + ' 条待用</span></div>' +
    '<div class="ps-topic-list">' + topics.map(topic => {
      const snap = topicSnapshot(topic);
      const task = topic.convertedTaskId ? state.tasks.find(item => item.id === topic.convertedTaskId) : null;
      if (!snap) return '';
      return '<div class="ps-topic-item">' +
        '<div class="ps-topic-main"><strong>' + esc(snap.title) + '</strong><span>' + esc(fmtDay(snap.date)) + ' · ' + esc(directionOf(snap.directionId).label) + (topic.note ? ' · ' + esc(topic.note) : '') + '</span></div>' +
        (task ? '<button type="button" class="ps-textlink" data-ps-action="select-task" data-id="' + attr(task.id) + '" data-tab="tasks">已转任务：' + esc(task.title.slice(0, 24)) + ' →</button>' :
          '<div class="ps-topic-actions">' +
            '<label class="ps-sr" for="ps-topic-kind-' + attr(topic.id) + '">任务类型</label><select id="ps-topic-kind-' + attr(topic.id) + '" data-ps-topic-kind>' + kindSelectOptions(snap.suggestedKind || 'campaign') + '</select>' +
            '<button type="button" class="btn btn-accent btn-sm" data-ps-action="topic-to-task" data-topic-id="' + attr(topic.id) + '">转为任务</button>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-ps-action="topic-remove" data-topic-id="' + attr(topic.id) + '">移除</button>' +
          '</div>') +
      '</div>';
    }).join('') + '</div>' +
  '</section>';
}


/* ------------------------------------------------------------------ */
/* Tab: rules, quiz and spaced review                                  */
/* ------------------------------------------------------------------ */

function rulesTab() {
  const list = LIB.rules.filter(rule => ui.ruleCat === 'all' || rule.category === ui.ruleCat);
  const dueQueue = (view.reviewQueue || []).filter(item => item.due);
  const allQueue = view.reviewQueue || [];
  const counts = {};
  LIB.rules.forEach(rule => { counts[rule.category] = (counts[rule.category] || 0) + 1; });
  const filters = '<button type="button" class="ps-filter' + (ui.ruleCat === 'all' ? ' is-active' : '') + '" data-ps-action="filter-rules" data-cat="all">全部 ' + LIB.rules.length + '</button>' +
    LIB.categories.map(cat => '<button type="button" class="ps-filter' + (ui.ruleCat === cat.id ? ' is-active' : '') + '" data-ps-action="filter-rules" data-cat="' + attr(cat.id) + '">' + esc(cat.label) + ' ' + (counts[cat.id] || 0) + '</button>').join('');
  const queueHtml = allQueue.length ?
    '<div class="ps-review-queue"><span class="ps-queue-title">错题复习队列 ' + allQueue.length + ' 张</span>' + allQueue.slice(0, 8).map(item => '<button type="button" class="ps-queue-chip' + (item.due ? ' is-due' : '') + '" data-ps-action="open-quiz" data-id="' + attr(item.cardId) + '">' + esc(item.title.slice(0, 18)) + ' · ' + (item.due ? '到期' : fmtStamp(item.dueAt)) + '</button>').join('') + '</div>' :
    '<div class="ps-review-queue"><span class="ps-queue-title">错题复习队列</span><span class="ps-queue-empty">还没有错题。答错的规则卡会在 1 / 3 / 7 / 14 天后回来找你；连续答对 4 次移出队列。</span></div>';
  return '<div class="ps-tabhead">' +
      '<div><div class="eyebrow">RULES &amp; DRILLS</div><h2>规则与随堂测</h2><p>把音乐行业的术语、平台规则、合规约束与常见指标先练熟，再让它们在你自己的任务里出现。</p></div>' +
      '<div class="ps-tabhead-stat"><strong>' + (view.capability.quizAccuracy == null ? '—' : view.capability.quizAccuracy + '%') + '</strong><span>累计答题正确率</span></div>' +
    '</div>' +
    queueHtml +
    (dueQueue.length ? '<div class="ps-banner is-ok"><div><strong>今天有 ' + dueQueue.length + ' 张错题到期</strong><span>先花 10 分钟做间隔复习，再回去写方案。</span></div><button type="button" class="btn btn-accent btn-sm" data-ps-action="open-quiz" data-id="' + attr(dueQueue[0].cardId) + '">复习第一张 →</button></div>' : '') +
    quizPanelHtml() +
    '<div class="ps-filterbar" role="group" aria-label="规则分类筛选">' + filters + '</div>' +
    '<div class="ps-rule-grid">' + list.map(rule => ruleCardHtml(rule)).join('') + '</div>';
}
function quizPanelHtml() {
  if (!ui.quizCardId) return '';
  const rule = RULE_BY_ID[ui.quizCardId];
  if (!rule) { ui.quizCardId = null; return ''; }
  const result = ui.quizResult && ui.quizResult.cardId === rule.id ? ui.quizResult : null;
  const wrong = state.quiz.wrong[rule.id];
  const options = rule.quiz.options.map((option, index) => {
    const checked = ui.quizChoice === index;
    let cls = '';
    if (result) {
      if (index === result.answer) cls = ' is-correct';
      else if (checked) cls = ' is-wrong';
    }
    return '<label class="ps-quiz-option' + cls + '"><input type="radio" name="option" value="' + index + '"' + (checked ? ' checked' : '') + (result ? ' disabled' : '') + '><span>' + esc(option) + '</span></label>';
  }).join('');
  let feedback = '';
  if (result) {
    let nextText = '';
    if (result.mastered) nextText = '连续复习通过，这张卡已移出错题队列。';
    else if (!result.correct) nextText = '已放入间隔复习，下一次约在 ' + fmtStamp(result.dueAt, true) + '。';
    else if (result.dueAt) nextText = '答对。下一次间隔复习约在 ' + fmtStamp(result.dueAt, true) + '。';
    else nextText = '答对。这张卡目前不在错题队列里。';
    feedback = '<div class="ps-quiz-result ' + (result.correct ? 'is-ok' : 'is-bad') + '" role="status">' +
      '<strong>' + (result.correct ? '答对了' : '答错了') + '</strong>' +
      '<p>正确答案：' + esc(rule.quiz.options[result.answer]) + '</p>' +
      '<p>' + esc(result.explanation) + '</p>' +
      '<span>' + esc(nextText) + '</span>' +
    '</div>';
  }
  return '<section class="ps-quiz card" aria-label="随堂测">' +
    '<div class="ps-quiz-head"><div><div class="eyebrow">QUIZ · ' + esc((CATEGORY_BY_ID[rule.category] || {}).label || rule.category) + '</div><h3>' + esc(rule.title) + '</h3></div><button type="button" class="ps-textlink" data-ps-action="close-quiz">收起</button></div>' +
    '<p class="ps-quiz-question">' + esc(rule.quiz.question) + '</p>' +
    '<form data-ps-form="quiz" data-card-id="' + attr(rule.id) + '">' +
      '<div class="ps-quiz-options" role="radiogroup" aria-label="选项">' + options + '</div>' +
      (!result ? '<div class="ps-quiz-actions"><button type="submit" class="btn btn-accent btn-sm">提交答案</button><span class="ps-quiz-meta">' + (wrong ? '这是复习题：连续答对可推进复习间隔。' : '答错会进入间隔复习。') + '</span></div>' : '') +
    '</form>' +
    feedback +
  '</section>';
}
function ruleCardHtml(rule) {
  const wrong = state.quiz.wrong[rule.id];
  const attempts = state.quiz.attempts.filter(item => item.cardId === rule.id);
  const mastered = !wrong && attempts.some(item => item.correct);
  const status = wrong ? '错题复习中 · 下次 ' + fmtStamp(new Date(wrong.dueAt).toISOString()) : (mastered ? '已掌握' : '未练');
  const tone = wrong ? 'warn' : (mastered ? 'ok' : 'muted');
  return '<article class="card ps-rule-card' + (ui.quizCardId === rule.id ? ' is-current' : '') + '">' +
    '<div class="ps-rule-top"><span class="ps-rule-cat">' + esc((CATEGORY_BY_ID[rule.category] || {}).label || rule.category) + '</span><span class="ps-pill ps-tone-' + tone + '">' + esc(status) + '</span></div>' +
    '<h3>' + esc(rule.title) + '</h3>' +
    '<p>' + esc(rule.summary) + '</p>' +
    '<ul class="ps-rule-points">' + rule.points.map(point => '<li>' + esc(point) + '</li>').join('') + '</ul>' +
    '<div class="ps-rule-foot">' + sourceLinksForIds(rule.sourceIds) + '<button type="button" class="btn btn-ghost btn-sm" data-ps-action="open-quiz" data-id="' + attr(rule.id) + '">' + (wrong ? '做复习题' : '做随堂测') + '</button></div>' +
  '</article>';
}

/* ------------------------------------------------------------------ */
/* Tab: defense, reviews and versions                                  */
/* ------------------------------------------------------------------ */


function decisionsRecapHtml(task) {
  const decisions = (task.decisions || []).slice().reverse();
  if (!decisions.length) return '';
  return '<div class="ps-decision-list ps-decision-recap">' + decisions.map(decision => {
    if (decision.status === 'open') {
      return '<div class="ps-decision is-open"><div class="ps-negotiation-head"><span class="ps-pill ps-tone-warn">待你取舍</span><span>' + esc(fmtStamp(decision.at)) + ' · ' + esc(decision.by) + '</span></div>' +
        '<p class="ps-negotiation-req">' + esc(decision.text) + '</p>' +
        '<p class="ps-negotiation-reply">去「任务与工作台」的 DDL 卡里做出选择并写理由；答辩时这里会保留你的取舍。</p></div>';
    }
    let effect = 'DDL 维持 ' + fmtStamp(decision.chosen === 'accept' ? decision.proposedDueAt : (decision.chosen === 'compromise' ? decision.compromiseDueAt : decision.beforeDueAt), true);
    if (decision.chosen === 'accept' || decision.chosen === 'compromise') {
      effect = 'DDL ' + fmtStamp(decision.beforeDueAt, true) + ' → ' + fmtStamp(decision.chosen === 'accept' ? decision.proposedDueAt : decision.compromiseDueAt, true);
    }
    return '<div class="ps-decision is-resolved"><div class="ps-negotiation-head"><span class="ps-pill ps-tone-ok">已取舍</span><span>' + esc(fmtStamp(decision.chosenAt)) + ' · ' + esc(decision.by) + '</span></div>' +
      '<p class="ps-negotiation-req">' + esc(decision.text) + '</p>' +
      '<p class="ps-negotiation-reply">你的选择：<b>' + esc(DECISION_LABELS[decision.chosen] || decision.chosen) + '</b>。理由：' + esc(decision.reason) + '</p>' +
      '<p class="ps-decision-effect">' + esc(effect) + '</p></div>';
  }).join('') + '</div>';
}

function defenseTab() {
  const pendingList = state.tasks.filter(task => task.status === 'defense');
  const pending = defenseTask();
  const head = '<div class="ps-tabhead"><div><div class="eyebrow">DEFENSE &amp; REVIEW</div><h2>答辩与评审</h2><p>交稿只是开始。先回答追问，再拿评分与改进项；每次作答都会成为一个带分数的版本。</p></div></div>';
  if (pending) {
    const selector = pendingList.length > 1 ? '<div class="ps-filterbar" role="group" aria-label="待答辩任务">' + pendingList.map(item => '<button type="button" class="ps-filter' + (item.id === pending.id ? ' is-active' : '') + '" data-ps-action="select-task" data-id="' + attr(item.id) + '" data-tab="defense">' + esc(item.title.slice(0, 24)) + '</button>').join('') + '</div>' : '';
    const snapshot = pending.pending.workbenchSnapshot;
    const role = pending.pending.role;
    const questions = pending.pending.questions.map((question, index) => '<div class="ps-defense-question"><label for="ps-answer-' + index + '"><span class="ps-q-no">Q' + (index + 1) + '</span>' + esc(question.q) + '</label><textarea id="ps-answer-' + index + '" name="answer" maxlength="8000" rows="4" placeholder="用结论—依据—取舍—验证来回答，至少 8 个字。"></textarea></div>').join('');
    const snapshotHtml = '<details class="ps-brief"><summary>查看我提交的方案快照</summary>' + LIB.stages.map(stage => '<div class="ps-snapshot-stage"><h4>' + esc(stage.label) + '</h4><pre class="ps-pre">' + esc(snapshot[stage.id] || '（未填写）') + '</pre></div>').join('') + '</details>';
    return head + selector +
      '<div class="ps-defense-layout">' +
        '<section class="card ps-defense-card">' +
          '<div class="ps-defense-head"><div><span class="ps-pill ps-tone-warn">待答辩</span><h3>' + esc(pending.title) + '</h3></div><span class="ps-defense-role">评审角色：' + esc(ROLE_LABEL[role] || '评审') + '</span></div>' +
          '<p class="ps-defense-hint">澪前辈请了另一位角色来追问你。每答至少 8 个字；答辩与书面稿会一起计分。</p>' +
          '<form data-ps-form="defense" data-task-id="' + attr(pending.id) + '"><div class="ps-defense-questions">' + questions + '</div><div class="ps-defense-actions"><button type="submit" class="btn btn-accent">提交答辩，查看评审 →</button><button type="button" class="btn btn-ghost" data-ps-tab="tasks">先回工作台</button></div></form>' +
        '</section>' +
        '<aside class="card ps-defense-side">' + snapshotHtml + decisionsRecapHtml(pending) + '<div class="ps-side-note">书面稿是答辩前保存的快照；之后即使继续编辑工作台，这一版也不会被改动。</div></aside>' +
      '</div>';
  }
  const withReview = state.tasks.filter(task => task.reviews.length);
  if (!withReview.length) {
    return head + '<div class="empty-box">还没有评审记录。先在「任务与工作台」写完四阶段并提交，再回来答辩。</div>';
  }
  let task = withReview.find(item => item.id === ui.taskId);
  if (!task) {
    task = withReview.slice().sort((a, b) => Date.parse(b.reviews[b.reviews.length - 1].at) - Date.parse(a.reviews[a.reviews.length - 1].at))[0];
    ui.taskId = task.id;
  }
  const reviews = task.reviews.slice().reverse();
  const others = allReviews().filter(item => item.task.id !== task.id).slice(0, 10);
  const history = others.length ? '<section class="card ps-review-history"><div class="ps-cardhead"><div><div class="eyebrow">ARCHIVE</div><h3>其他评审记录</h3></div></div><div class="ps-review-history-list">' +
    others.map(item => '<button type="button" class="ps-history-item" data-ps-action="select-task" data-id="' + attr(item.task.id) + '" data-tab="defense"><span><strong>' + esc(item.task.title) + '</strong><em>' + esc(fmtStamp(item.review.at, true)) + ' · ' + esc(ROLE_LABEL[item.review.role] || '评审') + '</em></span><span class="ps-pill ps-tone-' + (item.review.passed ? 'ok' : 'warn') + '">' + esc(item.review.total) + '/100</span></button>').join('') +
    '</div></section>' : '';
  return head +
    '<section class="ps-review-subject card"><div><div class="eyebrow">REVIEW SUBJECT</div><h2>' + esc(task.title) + '</h2></div><div class="ps-task-flags">' + statusPill(task) + '<span class="ps-pill ps-tone-accent">版本 ' + task.versions.length + '</span></div></section>' +
    '<div class="ps-review-layout">' +
      '<div class="ps-stack">' + reviews.map((review, index) => reviewHtml(review, reviewIndexLabel(task, review))).join('') + '</div>' +
      '<aside class="ps-stack">' +
        (decisionsRecapHtml(task) ? '<section class="card ps-side-card"><div class="ps-cardhead"><div><div class="eyebrow">TRADEOFFS</div><h3>取舍记录</h3></div></div>' + decisionsRecapHtml(task) + '</section>' : '') +
        '<section class="card ps-side-card"><div class="ps-cardhead"><div><div class="eyebrow">REFLECTION</div><h3>复盘反思</h3></div></div>' +
          '<form class="ps-inline-form" data-ps-form="reflection" data-task-id="' + attr(task.id) + '"><label for="ps-reflection">这次版本，你真正学到的一处判断是什么？下次会先改哪里？</label><textarea id="ps-reflection" name="text" rows="5" maxlength="4000" placeholder="例如：我先写了金句，后来才发现没有回答‘为什么现在听’……">' + esc(task.reflection || '') + '</textarea><button type="submit" class="btn btn-ghost btn-sm">保存复盘</button></form>' +
        '</section>' +
        '<section class="card ps-side-card"><div class="ps-cardhead"><div><div class="eyebrow">VERSIONS</div><h3>方案版本（' + task.versions.length + '）</h3></div></div>' + versionsHtml(task) + '</section>' +
      '</aside>' +
    '</div>' + history;
}
function reviewIndexLabel(task, review) {
  const idx = task.reviews.findIndex(item => item.id === review.id);
  return '第 ' + (idx + 1) + ' 轮 · ' + (ROLE_LABEL[review.role] || '评审');
}
function reviewHtml(review, roundLabel) {
  const dims = review.dimensions.map(dim => {
    const label = (RUBRIC_BY_ID[dim.id] || {}).label || (LIB.focus[dim.id] || {}).label || dim.id;
    const pct = Math.round(dim.score / (dim.max || 20) * 100);
    return '<div class="ps-review-dim"><div><span>' + esc(label) + '</span><b>' + esc(dim.score) + '/20</b></div>' + progressBarHtml(pct) + '</div>';
  }).join('');
  return '<article class="card ps-review ' + (review.passed ? 'is-pass' : 'is-rework') + '">' +
    '<div class="ps-review-head">' +
      '<div><div class="eyebrow">REVIEW · ' + esc(roundLabel || ('第 ' + review.round + ' 轮')) + ' · ' + esc(fmtStamp(review.at, true)) + '</div><h3>' + (review.passed ? '通过' : '需要再打磨一版') + '</h3></div>' +
      '<div class="ps-score"><strong>' + esc(review.total) + '</strong><span>/100</span><em>通过线 ' + esc(review.threshold) + '</em></div>' +
    '</div>' +
    '<div class="ps-review-dims">' + dims + '</div>' +
    '<div class="ps-review-lists">' +
      '<div><h4>做得好的地方</h4><ul class="ps-bullets">' + review.strengths.map(item => '<li>' + esc(item) + '</li>').join('') + '</ul></div>' +
      '<div><h4>下一步怎么改</h4><ul class="ps-bullets">' + review.improvements.map(item => '<li>' + esc(item) + '</li>').join('') + '</ul></div>' +
    '</div>' +
    '<details class="ps-brief" open><summary>答辩逐题回看（' + review.answers.length + '）</summary>' + review.answers.map((item, index) => '<div class="ps-answer-review"><div class="ps-q-no">Q' + (index + 1) + '</div><div><strong>' + esc(item.question) + '</strong><p>' + esc(item.answer) + '</p><span>' + esc(item.comment) + '</span></div></div>').join('') + '</details>' +
  '</article>';
}
function versionsHtml(task) {
  if (!task.versions.length) return '<p class="ps-side-note">还没有历史版本。提交答辩后，每一轮都会保留一份完整的方案快照与评分。</p>';
  return '<div class="ps-version-list">' + task.versions.slice().reverse().map(version => {
    return '<details class="ps-version"><summary><span>' + esc(version.label) + '</span><span class="ps-pill ps-tone-' + (version.total >= 60 ? 'ok' : 'warn') + '">' + esc(version.total) + ' 分</span><em>' + esc(fmtStamp(version.at, true)) + '</em></summary>' +
      '<div class="ps-version-body"><p class="ps-version-role">评审角色：' + esc(ROLE_LABEL[version.role] || '评审') + '</p>' +
      LIB.stages.map(stage => '<div class="ps-snapshot-stage"><h4>' + esc(stage.label) + '</h4><pre class="ps-pre">' + esc(version.workbench[stage.id] || '（未填写）') + '</pre></div>').join('') +
      version.answers.map((item, index) => '<div class="ps-answer-review"><div class="ps-q-no">Q' + (index + 1) + '</div><div><strong>' + esc(item.question) + '</strong><p>' + esc(item.answer) + '</p></div></div>').join('') +
      '</div></details>';
  }).join('') + '</div>';
}

/* ------------------------------------------------------------------ */
/* Tab: growth, capability map and exports                             */
/* ------------------------------------------------------------------ */

function radarSvg(capability) {
  const dims = capability.dims || [];
  const n = Math.max(1, dims.length);
  const cx = 160, cy = 144, radius = 88;
  const point = (index, r) => {
    const angle = -Math.PI / 2 + (Math.PI * 2 * index) / n;
    return [cx + Math.cos(angle) * r, cy + Math.sin(angle) * r];
  };
  const ring = ratio => dims.map((_, i) => point(i, radius * ratio).map(v => v.toFixed(1)).join(',')).join(' ');
  const grid = [0.25, 0.5, 0.75, 1].map(ratio => '<polygon points="' + ring(ratio) + '" fill="none" stroke="var(--line)" stroke-width="1"/>').join('');
  const axes = dims.map((_, i) => { const p = point(i, radius); return '<line x1="' + cx + '" y1="' + cy + '" x2="' + p[0].toFixed(1) + '" y2="' + p[1].toFixed(1) + '" stroke="var(--line)" stroke-width="1"/>'; }).join('');
  const values = dims.map((dim, i) => { const value = dim.value == null ? 0 : Math.max(0, Math.min(100, dim.value)); const p = point(i, radius * value / 100); return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ');
  const hasData = dims.some(dim => dim.value != null);
  const labels = dims.map((dim, i) => {
    const p = point(i, radius + 28);
    const anchor = Math.abs(p[0] - cx) < 16 ? 'middle' : (p[0] > cx ? 'start' : 'end');
    return '<g><text x="' + p[0].toFixed(1) + '" y="' + (p[1] + 3).toFixed(1) + '" text-anchor="' + anchor + '" font-size="10.5" fill="var(--ink-2)" font-weight="600">' + esc(dim.short || dim.label) + '</text><text x="' + p[0].toFixed(1) + '" y="' + (p[1] + 16).toFixed(1) + '" text-anchor="' + anchor + '" font-size="10" fill="var(--muted)">' + (dim.value == null ? '—' : dim.value) + '</text></g>';
  }).join('');
  return '<svg class="ps-radar-svg" viewBox="0 0 320 300" role="img" aria-label="六维能力地图' + (hasData ? '' : '，暂无数据') + '">' + grid + axes + (hasData ? '<polygon points="' + values + '" fill="var(--accent)" fill-opacity="0.2" stroke="var(--accent)" stroke-width="2.2" stroke-linejoin="round"/>' : '') + labels + '</svg>';
}

function passedReviewOf(task) {
  return task.reviews.filter(review => review.passed).slice(-1)[0] || null;
}

function interviewPanelHtml() {
  const interview = state.interview;
  if (!interview || !interview.questions || !interview.questions.length) return '';
  const task = interview.taskId ? state.tasks.find(item => item.id === interview.taskId) : null;
  if (interview.active) {
    const current = interview.questions[interview.index] || '';
    const answered = interview.answers.map((answer, i) =>
      '<div class="ps-interview-qa"><strong>Q' + (i + 1) + '：' + esc(interview.questions[i] || '') + '</strong><p>' + esc(answer) + '</p></div>').join('');
    return '<div class="ps-interview is-active">' +
      '<div class="ps-interview-head"><span class="ps-pill ps-tone-accent">模拟面试</span><span>第 ' + (interview.index + 1) + ' / ' + interview.questions.length + ' 题' + (task ? ' · 《' + esc(task.title) + '》' : '') + '</span></div>' +
      '<p class="ps-interview-question">' + esc(current) + '</p>' +
      '<form class="ps-inline-form" data-ps-form="interview">' +
        '<label for="ps-interview-answer">你的回答</label>' +
        '<textarea id="ps-interview-answer" name="answer" rows="4" maxlength="2000" placeholder="先给结论，再给依据。这里是练习，不用背答案。"></textarea>' +
        '<div class="ps-inline-form-actions"><button type="submit" class="btn btn-accent btn-sm">提交回答</button><button type="button" class="btn btn-ghost btn-sm" data-ps-action="cancel-interview">先退出</button></div>' +
      '</form>' +
      (answered ? '<details class="ps-brief"><summary>已回答（' + interview.answers.length + ' / ' + interview.questions.length + '）</summary>' + answered + '</details>' : '') +
    '</div>';
  }
  if (interview.finishedAt && interview.questions.length) {
    const recap = interview.questions.map((question, i) =>
      '<div class="ps-interview-qa"><strong>Q' + (i + 1) + '：' + esc(question) + '</strong><p>' + esc(interview.answers[i] || '（未答）') + '</p></div>').join('');
    return '<div class="ps-interview is-done">' +
      '<div class="ps-interview-head"><span class="ps-pill ps-tone-ok">模拟面试 · 复盘</span><span>' + esc(task ? task.title : '作品') + '</span></div>' +
      '<p class="ps-interview-feedback">' + esc(interview.feedback || '') + '</p>' +
      '<details class="ps-brief"><summary>回看 5 题问答</summary>' + recap + '</details>' +
    '</div>';
  }
  return '';
}

function portfolioCardHtml() {
  const busy = !!(state.interview && state.interview.active);
  const tasks = state.tasks.filter(task => passedReviewOf(task)).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 8);
  const rows = tasks.length ? tasks.map(task => {
    const passed = passedReviewOf(task);
    const versions = task.versions.length;
    return '<div class="ps-portfolio-row">' +
      '<div><strong>' + esc(task.title) + '</strong><span>' + esc(passed.total) + '/100 · ' + esc(KIND_LABEL[task.kind] || task.kind) + ' · ' + versions + ' 个版本</span></div>' +
      '<div class="ps-portfolio-actions">' +
        '<button type="button" class="btn btn-ghost btn-sm" data-ps-action="export-one-pager" data-task-id="' + attr(task.id) + '">投递 one-pager</button>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-ps-action="start-interview" data-task-id="' + attr(task.id) + '"' + (busy ? ' disabled' : '') + '>模拟面试</button>' +
      '</div>' +
    '</div>';
  }).join('') : '<p class="ps-side-note">先通过一次评审，才能把作品做成投递用 one-pager，并参加模拟面试。</p>';
  return '<section class="card ps-portfolio-card">' +
    '<div class="ps-cardhead"><div><div class="eyebrow">JOB-READY</div><h3>投递与面试</h3></div></div>' +
    interviewPanelHtml() +
    '<div class="ps-portfolio-list">' + rows + '</div>' +
    '<p class="ps-side-note">one-pager 是浏览器里生成的独立 HTML，可打开后直接打印成 PDF；模拟面试按 5 题进行，不编造招聘结果。</p>' +
  '</section>';
}

function onePagerHtmlFor(task) {
  const passed = passedReviewOf(task);
  if (!passed) return '';
  const version = passed.versionId ? task.versions.find(item => item.id === passed.versionId) : null;
  const workbench = version ? version.workbench : task.workbench;
  const source = sourceForTask(task);
  const reviewer = (ROLE_LABEL && ROLE_LABEL[passed.role]) || passed.role || '评审';
  const decisionHtml = (task.decisions || []).filter(item => item.status === 'resolved').map(item => {
    const label = DECISION_LABELS[item.chosen] || item.chosen;
    const effect = item.chosen === 'accept'
      ? 'DDL ' + fmtStamp(item.beforeDueAt, true) + ' → ' + fmtStamp(item.proposedDueAt, true)
      : (item.chosen === 'compromise' ? 'DDL ' + fmtStamp(item.beforeDueAt, true) + ' → ' + fmtStamp(item.compromiseDueAt, true) : 'DDL 维持 ' + fmtStamp(task.dueAt, true));
    return '<li><strong>' + esc(label) + '</strong>：' + esc(item.reason) + ' <span class="muted">（' + esc(effect) + '）</span></li>';
  }).join('');
  const section = (title, value) => '<section><h2>' + esc(title) + '</h2><p>' + (String(value || '').trim() ? esc(value).replace(/\n/g, '<br>') : '<span class="muted">—</span>') + '</p></section>';
  const sourceLine = source
    ? esc(source.title) + '（' + esc(source.date) + '，' + esc(source.sourceName || '公开来源') + '）' + (source.url ? ' · ' + esc(source.url) : '')
    : '—';
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' + esc(task.title) + ' · 投递 One-pager</title>' +
    '<style>' +
    '*{box-sizing:border-box}body{margin:0;background:#f2f6f4;color:#102220;font-family:"Noto Serif SC","Songti SC","STSong",serif;line-height:1.8}.sheet{max-width:860px;margin:28px auto;background:#fff;padding:48px 56px;border:1px solid #d4e4de;border-radius:14px}.top{display:flex;justify-content:space-between;gap:20px;align-items:flex-start;border-bottom:3px solid #0d846e;padding-bottom:20px}.eyebrow{font:700 11px/1.4 "IBM Plex Mono",Consolas,monospace;letter-spacing:.14em;color:#0d846e}.print{border:1px solid #a8cbc2;background:#f4fbf8;border-radius:999px;padding:7px 14px;cursor:pointer}h1{font-size:30px;line-height:1.35;margin:8px 0 4px;letter-spacing:-.01em}.sub{color:#567c75;font-size:12px;margin:0}.meta{display:flex;flex-wrap:wrap;gap:8px 18px;margin:16px 0 0;color:#567c75;font-size:12px}.meta b{color:#102220;font-weight:650}.source{background:#f4fbf8;border:1px solid #d4e4de;border-radius:10px;padding:11px 14px;margin:22px 0;font-size:12.5px}section{margin:20px 0}section h2{font-size:13px;letter-spacing:.08em;margin:0 0 7px;color:#0d846e}section p{margin:0;font-size:13.5px;white-space:normal}.muted{color:#7d9690}.twocol{display:grid;grid-template-columns:1fr 1fr;gap:22px}.score{font:700 22px/1 "IBM Plex Mono",Consolas,monospace;color:#0a5b4c}ul{margin:0;padding-left:20px;font-size:13px}li{margin:5px 0}.foot{border-top:1px solid #d4e4de;margin-top:30px;padding-top:14px;color:#7d9690;font-size:11px}@media print{body{background:#fff}.sheet{margin:0;max-width:none;border:0;border-radius:0;padding:0}.print{display:none}@page{size:A4;margin:16mm}}@media(max-width:700px){.sheet{padding:26px 20px}.twocol{grid-template-columns:1fr}h1{font-size:24px}}' +
    '</style></head><body><main class="sheet">' +
    '<div class="top"><div><div class="eyebrow">企划训练场 · ONE-PAGER</div><h1>' + esc(task.title) + '</h1><p class="sub">' + esc(directionOf(task.directionId).label) + ' / ' + esc(roleOf(task.roleId).label) + ' · ' + esc(KIND_LABEL[task.kind] || task.kind) + '</p></div><button class="print" onclick="window.print()">打印 / 存为 PDF</button></div>' +
    '<div class="meta"><span>评审 <b>' + esc(passed.total) + '/100</b></span><span>角色 <b>' + esc(reviewer) + '</b></span><span>风格 <b>' + esc(styleOf(state.mentorStyle).label) + '</b></span><span>导出 <b>' + esc(localDateKey(new Date())) + '</b></span></div>' +
    '<div class="source"><b>公开来源</b> ' + sourceLine + '</div>' +
    '<div class="twocol"><div>' + section('调研 · 事实与出处', workbench.research) + section('洞察 · 听众与场景', workbench.insight) + '</div><div>' + section('方案 · 策略与创意', workbench.proposal) + section('交付 · 执行与验收', workbench.deliverable) + '</div></div>' +
    (decisionHtml ? '<section><h2>取舍记录</h2><ul>' + decisionHtml + '</ul></section>' : '') +
    '<div class="twocol"><div><section><h2>评审亮点</h2><ul>' + (passed.strengths || []).slice(0, 3).map(item => '<li>' + esc(item) + '</li>').join('') + '</ul></section></div><div><section><h2>下一步只改一处</h2><p>' + esc((passed.improvements || [])[0] || '—') + '</p></section></div></div>' +
    section('复盘', task.reflection) +
    '<p class="foot">由企划训练场生成；前辈「澪」是虚拟人设，非索尼音乐娱乐的官方代表或在职员工。动态与事实来自站内最近一次公开来源采集，投递前请自行核对原始来源。参考模式：' + esc(styleOf(state.mentorStyle).label) + '。</p>' +
    '</main></body></html>';
}

function handleOnePager(taskId) {
  const task = state.tasks.find(item => item.id === taskId);
  if (!task) { notify('找不到这个任务。'); return; }
  if (!passedReviewOf(task)) { notify('先通过一次评审，才能生成投递用 one-pager。'); return; }
  const html = onePagerHtmlFor(task);
  if (!html) return;
  const filename = '企划训练场_OnePager_' + (task.seq || 'task') + '_' + localDateKey(new Date()) + '.html';
  downloadFile(filename, html, 'text/html;charset=utf-8');
  notify('已下载投递用 one-pager（HTML），打开后可打印为 PDF。');
}

function growthTab() {
  const capability = view.capability || { dims: [], strengths: [], weaknesses: [], hasData: false, reviewCount: 0, quizAccuracy: null };
  const week = view.weekly || {};
  const prev = weeklyOf(state, Date.now(), -1);
  const dims = LIB.rubric.map(dim => {
    const found = capability.dims.find(item => item.id === dim.id) || { value: null };
    return { id: dim.id, label: dim.label, short: dim.short, value: found.value };
  });
  const radarData = { dims: dims };
  const strengthHtml = capability.hasData ? capability.strengths.map(item => '<span class="ps-strength">' + esc(item.label) + ' <b>' + esc(item.value) + '</b></span>').join('') : '<span class="ps-muted">完成一次答辩后生成。</span>';
  const weakHtml = capability.hasData ? capability.weaknesses.map(item => '<span class="ps-weak">' + esc(item.label) + ' <b>' + esc(item.value) + '</b></span>').join('') : '<span class="ps-muted">样本还不够，先把第一版做出来。</span>';
  const bars = dims.map(dim => '<div class="ps-cap-row"><div><span>' + esc(dim.label) + '</span><b>' + (dim.value == null ? '—' : dim.value) + '</b></div>' + progressBarHtml(dim.value || 0) + '</div>').join('');
  const metricCards = [
    ['完成任务', week.completed || 0, prev.completed, '项', false],
    ['提交评审', week.submissions || 0, prev.submissions, '次', false],
    ['平均分', week.avgScore == null ? '—' : week.avgScore, prev.avgScore, '', false],
    ['学习时长', fmtDuration(week.studyMinutes || 0), prev.studyMinutes == null ? null : fmtDuration(prev.studyMinutes), '', false],
    ['答题正确率', week.quizAccuracy == null ? '—' : week.quizAccuracy + '%', prev.quizAccuracy == null ? null : prev.quizAccuracy + '%', '', false],
  ];
  const metricHtml = metricCards.map(item => '<div class="ps-metric"><span>' + esc(item[0]) + '</span><strong>' + esc(item[1]) + (item[3] ? ' <small>' + esc(item[3]) + '</small>' : '') + '</strong><em>上周 ' + esc(item[2] == null ? '—' : item[2]) + '</em></div>').join('');
  const month = ui.exportMonth || localMonthKey(new Date());
  const counts = exportCounts(month);
  const versionRows = state.tasks.filter(task => task.versions.length).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const versionHtml = versionRows.length ? versionRows.map(task => '<button type="button" class="ps-history-item" data-ps-action="select-task" data-id="' + attr(task.id) + '" data-tab="defense"><span><strong>' + esc(task.title) + '</strong><em>' + task.versions.length + ' 个版本 · 最近评分 ' + Math.max.apply(null, task.versions.map(version => version.total)) + '/100</em></span><span class="ps-textlink">查看 →</span></button>').join('') : '<p class="ps-side-note">还没有版本。提交答辩后会保留每一轮方案快照与评分。</p>';
  return '<div class="ps-tabhead">' +
      '<div><div class="eyebrow">GROWTH &amp; ARCHIVE</div><h2>成长与作品</h2><p>能力地图不是给自己贴标签，而是决定下一道题该补哪一处；作品版本则帮你看见自己是怎么改出来的。</p></div>' +
    '</div>' +
    '<div class="ps-growth-layout">' +
      '<section class="card ps-capability-card">' +
        '<div class="ps-cardhead"><div><div class="eyebrow">CAPABILITY MAP</div><h3>六维能力地图</h3></div><span class="ps-meta-pill">基于 ' + esc(capability.reviewCount || 0) + ' 轮评审</span></div>' +
        '<div class="ps-capability-body"><div class="ps-radar-wrap">' + radarSvg(radarData) + '</div><div class="ps-cap-list">' + bars + '</div></div>' +
        '<div class="ps-cap-summary"><div><span>当前强项</span><p>' + strengthHtml + '</p></div><div><span>待补强</span><p>' + weakHtml + '</p></div></div>' +
        '<p class="ps-side-note">当前最该补强：' + esc((LIB.focus[view.focusId] || LIB.focus.insight).label) + '。新任务会优先围绕这一项设计验收标准。</p>' +
      '</section>' +
      '<div class="ps-stack">' +
        '<section class="card ps-week-card"><div class="ps-cardhead"><div><div class="eyebrow">WEEKLY REPORT</div><h3>本周成长报告</h3></div><span class="ps-meta-pill">' + esc(fmtStamp(week.startAt || new Date().toISOString())) + ' 起</span></div><div class="ps-metrics">' + metricHtml + '</div><p class="ps-side-note">学习时长按通过任务的预计投入估算；错题复习与答辩都会被记录。每周复盘在「训练节奏」里写。</p></section>' +
        portfolioCardHtml() +
        '<section class="card ps-export-card"><div class="ps-cardhead"><div><div class="eyebrow">EXPORT</div><h3>按月导出</h3></div></div>' +
          '<div class="ps-export-controls"><label for="ps-export-month">月份</label><input id="ps-export-month" type="month" data-ps-export-month value="' + attr(month) + '"><span class="ps-export-summary">该月：企划案 ' + counts.plan + ' 份 · 评审报告 ' + counts.review + ' 份 · 作品集 ' + counts.portfolio + ' 份</span></div>' +
          '<div class="ps-export-buttons"><button type="button" class="btn btn-accent btn-sm" data-ps-action="export" data-kind="plan"' + (counts.plan ? '' : ' disabled') + '>导出企划案（Markdown）</button><button type="button" class="btn btn-ghost btn-sm" data-ps-action="export" data-kind="review"' + (counts.review ? '' : ' disabled') + '>导出评审报告</button><button type="button" class="btn btn-ghost btn-sm" data-ps-action="export" data-kind="portfolio"' + (counts.portfolio ? '' : ' disabled') + '>导出作品集</button></div>' +
          '<p class="ps-side-note">文件在浏览器内生成并下载，不经过外部服务；只包含所选月份内有活动记录的任务。</p>' +
        '</section>' +
        '<section class="card ps-version-card"><div class="ps-cardhead"><div><div class="eyebrow">PORTFOLIO VERSIONS</div><h3>作品与版本</h3></div></div><div class="ps-review-history-list">' + versionHtml + '</div></section>' +
      '</div>' +
    '</div>';
}

/* ------------------------------------------------------------------ */
/* Tab: rhythm, capacity, standup and weekly review                    */
/* ------------------------------------------------------------------ */

function rhythmTab() {
  const capacity = view.capacity;
  const weeks = capacity.weeks.map(week => {
    const pct = week.capacityMin ? Math.min(100, Math.round(week.plannedMin / week.capacityMin * 100)) : 0;
    return '<div class="ps-cap-week' + (week.overloaded ? ' is-over' : '') + '">' +
      '<div class="ps-cap-week-head"><strong>' + esc(week.label) + '</strong><span>' + esc(fmtDuration(week.plannedMin)) + ' / ' + esc(fmtDuration(week.capacityMin)) + '</span></div>' +
      progressBarHtml(pct) +
      '<div class="ps-cap-week-meta">' + (week.overloaded ? '<span class="ps-tone-bad">超载 ' + esc(fmtDuration(week.plannedMin - week.capacityMin)) + '</span>' : '<span class="ps-tone-ok">剩余 ' + esc(fmtDuration(Math.max(0, week.capacityMin - week.plannedMin))) + '</span>') + (week.tasks.length ? '<span class="ps-cap-task-list">' + week.tasks.map(item => esc(item.title.slice(0, 22)) + ' · ' + item.minutes + ' 分钟').join('；') + '</span>' : '') + '</div>' +
    '</div>';
  }).join('');
  const suggestions = capacity.suggestions.map(item => '<li class="ps-suggestion is-' + esc(item.type) + '">' + esc(item.text) + '</li>').join('');
  const standup = view.todayStandup;
  const standups = state.standups.slice().reverse().slice(0, 4);
  const weekly = view.weekly;
  const savedWeekly = view.weeklySaved;
  const weeklyHistory = (view.weeklyHistory || []).slice(0, 4);
  return '<div class="ps-tabhead">' +
      '<div><div class="eyebrow">RHYTHM &amp; CAPACITY</div><h2>训练节奏</h2><p>把「想做」变成这周真的做得到：先看容量，再决定要不要接新题、要不要协商 DDL。</p></div>' +
      '<div class="ps-tabhead-stat"><strong>' + esc(capacity.weeklyHours) + 'h</strong><span>每周可投入</span></div>' +
    '</div>' +
    '<div class="ps-rhythm-layout">' +
      '<div class="ps-stack">' +
        '<section class="card ps-capacity-card"><div class="ps-cardhead"><div><div class="eyebrow">CAPACITY</div><h3>未来三周容量</h3></div><span class="ps-meta-pill">' + (capacity.overdueCount ? '有 ' + capacity.overdueCount + ' 项逾期' : '没有逾期') + '</span></div><div class="ps-cap-weeks">' + weeks + '</div><ul class="ps-suggestions">' + suggestions + '</ul></section>' +
        '<section class="card ps-standup-card"><div class="ps-cardhead"><div><div class="eyebrow">DAILY STANDUP</div><h3>今日站会</h3></div><span class="ps-meta-pill">' + esc(localDateKey(new Date())) + '</span></div>' +
          '<form class="ps-inline-form" data-ps-form="standup">' +
            '<label for="ps-su-yesterday">昨天推进了什么</label><textarea id="ps-su-yesterday" name="yesterday" rows="2" maxlength="1200" placeholder="例如：读完了来源，整理了 3 条事实。">' + esc(standup ? standup.yesterday : '') + '</textarea>' +
            '<label for="ps-su-today">今天准备做什么（至少 2 个字）</label><textarea id="ps-su-today" name="today" rows="2" maxlength="1200" placeholder="今天只盯一个动作，例如：写完洞察段的第一版。">' + esc(standup ? standup.today : '') + '</textarea>' +
            '<label for="ps-su-blockers">卡在哪里，需要前辈怎么帮你</label><textarea id="ps-su-blockers" name="blockers" rows="2" maxlength="1200" placeholder="没有阻碍也可以写“无”。">' + esc(standup ? standup.blockers : '') + '</textarea>' +
            '<div class="ps-inline-form-actions"><button type="submit" class="btn btn-accent btn-sm">提交今日站会</button><button type="button" class="btn btn-ghost btn-sm" data-ps-tab="tasks">回工作台</button></div>' +
          '</form>' +
          (standup ? '<div class="ps-mentor-reply"><span class="ps-avatar ps-avatar-sm" aria-hidden="true">澪</span><div><strong>澪前辈的回应</strong><p>' + esc(standup.reply) + '</p></div></div>' : '') +
          (standups.length ? '<details class="ps-brief"><summary>最近站会（' + standups.length + '）</summary>' + standups.map(item => '<div class="ps-history-note"><strong>' + esc(item.dateKey) + '</strong><p>' + esc(item.today) + '</p><span>' + esc(item.reply) + '</span></div>').join('') + '</details>' : '') +
        '</section>' +
      '</div>' +
      '<div class="ps-stack">' +
        '<section class="card ps-weekly-card"><div class="ps-cardhead"><div><div class="eyebrow">WEEKLY REVIEW</div><h3>每周复盘</h3></div><span class="ps-meta-pill">' + esc(weekly.key || '') + '</span></div>' +
          '<div class="ps-weekly-metrics"><span>新任务 <b>' + esc(weekly.tasksCreated || 0) + '</b></span><span>完成 <b>' + esc(weekly.completed || 0) + '</b></span><span>提交 <b>' + esc(weekly.submissions || 0) + '</b></span><span>均分 <b>' + (weekly.avgScore == null ? '—' : esc(weekly.avgScore)) + '</b></span><span>答题 <b>' + (weekly.quizAccuracy == null ? '—' : esc(weekly.quizAccuracy) + '%') + '</b></span></div>' +
          '<form class="ps-inline-form" data-ps-form="weekly">' +
            '<label for="ps-wr-wins">这周做成了什么</label><textarea id="ps-wr-wins" name="wins" rows="2" maxlength="1200" placeholder="哪怕只是完成一次答辩，也写下来。">' + esc(savedWeekly ? savedWeekly.wins : '') + '</textarea>' +
            '<label for="ps-wr-blockers">卡在哪里</label><textarea id="ps-wr-blockers" name="blockers" rows="2" maxlength="1200" placeholder="是资料不够、时间太散，还是不知道下一步？">' + esc(savedWeekly ? savedWeekly.blockers : '') + '</textarea>' +
            '<label for="ps-wr-next">下周的一个重点</label><textarea id="ps-wr-next" name="nextWeek" rows="2" maxlength="1200" placeholder="只定一个能验收的重点。">' + esc(savedWeekly ? savedWeekly.nextWeek : '') + '</textarea>' +
            '<button type="submit" class="btn btn-accent btn-sm">保存本周复盘</button>' +
          '</form>' +
        '</section>' +
        (weeklyHistory.length ? '<section class="card ps-weekly-history"><div class="ps-cardhead"><div><div class="eyebrow">PAST WEEKS</div><h3>历史周复盘</h3></div></div>' + weeklyHistory.map(item => '<details class="ps-brief"><summary>' + esc(item.weekKey) + ' · 完成 ' + esc(item.metrics.completed || 0) + ' · 均分 ' + (item.metrics.avgScore == null ? '—' : esc(item.metrics.avgScore)) + '</summary><div class="ps-history-note"><strong>做成</strong><p>' + esc(item.wins || '—') + '</p><strong>卡点</strong><p>' + esc(item.blockers || '—') + '</p><strong>下周重点</strong><p>' + esc(item.nextWeek || '—') + '</p></div></details>').join('') + '</section>' : '') +
      '</div>' +
    '</div>';
}

/* ------------------------------------------------------------------ */
/* Export helpers                                                      */
/* ------------------------------------------------------------------ */

function taskActivityInMonth(task, month) {
  const stamps = [task.createdAt, task.updatedAt];
  task.reviews.forEach(review => stamps.push(review.at));
  task.versions.forEach(version => stamps.push(version.at));
  task.negotiation.forEach(entry => stamps.push(entry.at));
  return stamps.some(stamp => stamp && localMonthKey(stamp) === month);
}
function exportCounts(month) {
  const plan = state.tasks.filter(task => taskActivityInMonth(task, month)).length;
  const review = state.tasks.reduce((sum, task) => sum + task.reviews.filter(item => localMonthKey(item.at) === month).length, 0);
  const portfolio = state.tasks.filter(task => task.reviews.some(item => item.passed && localMonthKey(item.at) === month)).length;
  return { plan: plan, review: review, portfolio: portfolio };
}
function profileLine() {
  const profile = state.profile || {};
  return '方向：' + directionOf(profile.directionId).label + '；岗位：' + roleOf(profile.roleId).label + '；水平：' + levelOf(profile.levelId).label + '；每周投入：' + (profile.weeklyHours || '—') + ' 小时；带教风格：' + styleOf(state.mentorStyle).label;
}
function exportMarkdown(kind, month) {
  const lines = [];
  const generated = new Date();
  const titleMap = { plan: '企划案', review: '评审报告', portfolio: '作品集' };
  lines.push('# 企划训练场 · 前辈带教 · ' + titleMap[kind]);
  lines.push('');
  lines.push('- 导出月份：' + month);
  lines.push('- 导出时间：' + localDateKey(generated) + ' ' + pad2(generated.getHours()) + ':' + pad2(generated.getMinutes()));
  lines.push('- 训练档案：' + profileLine());
  lines.push('- 说明：虚拟前辈「澪」为本地规则与可选 AI 驱动的训练人设，非索尼官方代表；站内动态来自最近一次公开来源采集，引用前请回到原始来源核对。');
  lines.push('');
  if (kind === 'plan') {
    const tasks = state.tasks.filter(task => taskActivityInMonth(task, month));
    if (!tasks.length) lines.push('本月暂无记录。');
    tasks.forEach(task => {
      const source = sourceForTask(task);
      lines.push('## ' + task.title);
      lines.push('');
      lines.push('- 类型：' + (KIND_LABEL[task.kind] || task.kind) + '；状态：' + (STATUS_LABEL[task.status] || task.status));
      lines.push('- DDL：' + fmtStamp(task.dueAt, true) + '；预计投入：' + fmtDuration(task.estimatedMinutes));
      if (source) lines.push('- 动态与来源：' + source.title + '（' + source.date + '，' + source.sourceName + '）' + (source.url ? ' ' + source.url : ''));
      lines.push('- 补强重点：' + ((LIB.focus[task.focusDimension] || {}).label || ''));
      lines.push('');
      lines.push('### 任务说明');
      lines.push('');
      lines.push(task.brief || '（无）');
      lines.push('');
      lines.push('### 工作台');
      LIB.stages.forEach(stage => {
        lines.push('');
        lines.push('#### ' + stage.label);
        lines.push('');
        lines.push(task.workbench[stage.id] || '（未填写）');
      });
      lines.push('');
      lines.push('### 待办');
      lines.push('');
      task.todos.forEach(todo => lines.push('- [' + (todo.done ? 'x' : ' ') + '] ' + todo.text));
      lines.push('');
      lines.push('### 反思');
      lines.push('');
      lines.push(task.reflection || '（未写）');
      lines.push('');
      lines.push('---');
      lines.push('');
    });
  } else if (kind === 'review') {
    let count = 0;
    state.tasks.forEach(task => {
      const reviews = task.reviews.filter(review => localMonthKey(review.at) === month);
      if (!reviews.length) return;
      lines.push('## ' + task.title);
      lines.push('');
      reviews.forEach(review => {
        count += 1;
        lines.push('### 第 ' + review.round + ' 轮 · ' + fmtStamp(review.at, true) + ' · ' + (ROLE_LABEL[review.role] || '评审'));
        lines.push('');
        lines.push('- 结果：' + (review.passed ? '通过' : '需要再打磨一版') + '；总分 ' + review.total + '/100；通过线 ' + review.threshold);
        lines.push('- 维度：' + review.dimensions.map(dim => ((RUBRIC_BY_ID[dim.id] || {}).label || dim.id) + ' ' + dim.score + '/20').join('；'));
        lines.push('- 做得好：' + review.strengths.join('；'));
        lines.push('- 下一步：' + review.improvements.join('；'));
        lines.push('');
        review.answers.forEach((item, index) => {
          lines.push('**Q' + (index + 1) + '：' + item.question + '**');
          lines.push('');
          lines.push('> ' + item.answer.replace(/\n/g, '\n> '));
          lines.push('');
          lines.push('点评：' + item.comment);
          lines.push('');
        });
        lines.push('复盘反思：' + (task.reflection || '（未写）'));
        lines.push('');
      });
      lines.push('---');
      lines.push('');
    });
    if (!count) lines.push('本月暂无评审记录。');
  } else {
    const tasks = state.tasks.filter(task => task.reviews.some(review => review.passed && localMonthKey(review.at) === month));
    if (!tasks.length) lines.push('本月暂无通过评审的作品。');
    tasks.forEach(task => {
      const source = sourceForTask(task);
      const passed = task.reviews.filter(review => review.passed).slice(-1)[0];
      const version = passed ? task.versions.find(item => item.id === passed.versionId) : null;
      lines.push('## ' + task.title);
      lines.push('');
      lines.push('- 类型：' + (KIND_LABEL[task.kind] || task.kind) + '；通过评审：' + (passed ? fmtStamp(passed.at, true) + '，' + passed.total + '/100' : '—') + '；角色：' + (passed ? (ROLE_LABEL[passed.role] || '评审') : '—'));
      if (source) lines.push('- 动态与来源：' + source.title + '（' + source.date + '，' + source.sourceName + '）' + (source.url ? ' ' + source.url : ''));
      lines.push('');
      lines.push('### 方案概览');
      lines.push('');
      const snapshot = version ? version.workbench : task.workbench;
      LIB.stages.forEach(stage => {
        lines.push('#### ' + stage.label);
        lines.push('');
        lines.push(snapshot[stage.id] || '（未填写）');
        lines.push('');
      });
      if (version) {
        lines.push('### 答辩摘录');
        lines.push('');
        version.answers.forEach((item, index) => { lines.push('**Q' + (index + 1) + '：' + item.question + '**'); lines.push(''); lines.push('> ' + item.answer.replace(/\n/g, '\n> ')); lines.push(''); });
      }
      lines.push('### 复盘');
      lines.push('');
      lines.push(task.reflection || '（未写）');
      lines.push('');
      lines.push('---');
      lines.push('');
    });
  }
  return lines.join('\n');
}
function downloadFile(filename, text, mime) {
  const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
function downloadMarkdown(filename, text) {
  downloadFile(filename, text, 'text/markdown;charset=utf-8');
}


/* ------------------------------------------------------------------ */
/* Event handling                                                      */
/* ------------------------------------------------------------------ */

function scrollToPanel() {
  if (!rootEl || !rootEl.isConnected) return;
  const panel = rootEl.querySelector('.ps-tabs');
  if (!panel) return;
  const top = panel.getBoundingClientRect().top + window.scrollY - 96;
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: Math.max(0, top), behavior: reduce ? 'auto' : 'smooth' });
}
function setTab(tab) {
  if (!TABS.some(item => item.id === tab)) return;
  if (tab !== ui.tab && !flushWorkDraft({ silent: true })) return;
  const changed = tab !== ui.tab;
  ui.tab = tab;
  if (tab === 'today') ui.unread = false;
  render();
  if (changed) requestAnimationFrame(scrollToPanel);
}
function selectTask(id, tab) {
  const task = state.tasks.find(item => item.id === id);
  if (!task) return;
  if (!flushWorkDraft({ silent: true })) return;
  ui.taskId = task.id;
  ui.stage = 'research';
  ui.negOpen = false;
  if (tab) ui.tab = tab;
  render();
  if (tab) requestAnimationFrame(scrollToPanel);
}
function assignTask(kind) {
  const payload = kind ? { kind: kind } : {};
  const result = doAction('assignTask', payload, { render: false });
  if (!result) return;
  ui.taskId = result.taskId;
  ui.stage = 'research';
  ui.negOpen = false;
  ui.tab = 'tasks';
  render();
  notify('新任务已经放到工作台，先读完来源再动笔。');
  requestAnimationFrame(scrollToPanel);
}
function openProfile() {
  if (!flushWorkDraft({ silent: true })) return;
  ui.menteeOpen = false;
  ui.profileOpen = true;
  ui.focusProfile = true;
  render();
}
function handleClickAction(action, trigger) {
  if (action === 'open-profile') { openProfile(); return; }
  if (action === 'close-profile') { ui.profileOpen = false; render(); return; }
  if (action === 'assign') { assignTask(trigger.getAttribute('data-kind') || ''); return; }
  if (action === 'select-task') { selectTask(trigger.getAttribute('data-id'), trigger.getAttribute('data-tab') || ''); return; }
  if (action === 'chat-quick') { sendChat(trigger.getAttribute('data-text') || ''); return; }
  if (action === 'stage') { if (!flushWorkDraft({ silent: true })) return; ui.stage = trigger.getAttribute('data-stage') || 'research'; render(); return; }
  if (action === 'save-work') { if (flushWorkDraft({ silent: false })) { setWorkStatus('草稿已保存'); notify('草稿已保存。'); } return; }
  if (action === 'split') { const taskId = trigger.getAttribute('data-task-id'); doAction('splitTask', { taskId: taskId }, { message: '已拆成带时间预算与子 DDL 的阶段待办。' }); return; }
  if (action === 'toggle-neg') { ui.negOpen = !ui.negOpen; render(); return; }
  if (action === 'accept-counter') {
    const taskId = trigger.getAttribute('data-task-id');
    const negotiationId = trigger.getAttribute('data-neg-id');
    ui.negOpen = false;
    doAction('acceptCounter', { taskId: taskId, negotiationId: negotiationId }, { message: '已接受前辈给出的新 DDL。' });
    return;
  }
  if (action === 'filter-news') { ui.newsDir = trigger.getAttribute('data-dir') || 'all'; render(); return; }
  if (action === 'filter-rules') { ui.ruleCat = trigger.getAttribute('data-cat') || 'all'; render(); return; }
  if (action === 'open-quiz') {
    const id = trigger.getAttribute('data-id');
    if (!RULE_BY_ID[id]) return;
    ui.quizCardId = id;
    ui.quizChoice = null;
    ui.quizResult = null;
    ui.quizScroll = true;
    render();
    return;
  }
  if (action === 'close-quiz') { ui.quizCardId = null; ui.quizResult = null; ui.quizChoice = null; render(); return; }
  if (action === 'news-to-task') {
    const id = trigger.getAttribute('data-id');
    const card = trigger.closest('.ps-news-card');
    const select = card ? card.querySelector('[data-ps-news-kind]') : null;
    const kind = select ? select.value : 'campaign';
    const result = doAction('newsToTask', { newsId: id, kind: kind }, { render: false });
    if (!result) return;
    ui.taskId = result.taskId; ui.stage = 'research'; ui.negOpen = false; ui.tab = 'tasks';
    render();
    notify('已把这条动态转成任务，放到工作台了。');
    requestAnimationFrame(scrollToPanel);
    return;
  }
  if (action === 'topic-add') { doAction('addTopic', { newsId: trigger.getAttribute('data-id') }, { message: '已存入选题池，之后可以再决定要不要做。' }); return; }
  if (action === 'topic-remove') { doAction('removeTopic', { topicId: trigger.getAttribute('data-topic-id') }, { message: '已移出选题池。' }); return; }
  if (action === 'topic-to-task') {
    const topicId = trigger.getAttribute('data-topic-id');
    const item = trigger.closest('.ps-topic-item');
    const select = item ? item.querySelector('[data-ps-topic-kind]') : null;
    const kind = select ? select.value : 'campaign';
    const result = doAction('topicToTask', { topicId: topicId, kind: kind }, { render: false });
    if (!result) return;
    ui.taskId = result.taskId; ui.stage = 'research'; ui.negOpen = false; ui.tab = 'tasks';
    render();
    notify('选题已经变成任务，去工作台开工吧。');
    requestAnimationFrame(scrollToPanel);
    return;
  }

  if (action === 'open-mentee') {
    if (!flushWorkDraft({ silent: true })) return;
    ui.profileOpen = false;
    ui.menteeOpen = true;
    render();
    return;
  }
  if (action === 'close-mentee') { ui.menteeOpen = false; render(); return; }
  if (action === 'remove-mentee-note') {
    doAction('removeMenteeNote', { noteId: trigger.getAttribute('data-note-id') || '' }, { message: '已从前辈的记忆里删掉这条。' });
    return;
  }
  if (action === 'clear-mentee') {
    if (!window.confirm('清空整份小档案？前辈之后就不会再记得这些内容。')) return;
    doAction('clearMentee', {}, { message: '小档案已清空。' });
    return;
  }
  if (action === 'start-shadow') {
    const result = doAction('startShadow', {}, { render: false });
    if (!result) return;
    ui.tab = 'today';
    ui.scrollChat = true;
    render();
    notify('影子练习发到对话里了，直接在聊天框回答。');
    const chat = rootEl ? rootEl.querySelector('.ps-chat') : null;
    if (chat) requestAnimationFrame(() => chat.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    return;
  }
  if (action === 'first-week-task') {
    const result = doAction('firstWeekTask', {}, { render: false });
    if (!result) return;
    ui.taskId = result.taskId;
    ui.stage = 'research';
    ui.negOpen = false;
    ui.tab = 'tasks';
    render();
    notify('第一个小交付放到工作台了。先写清选题角度和提纲。');
    requestAnimationFrame(scrollToPanel);
    return;
  }
  if (action === 'skip-first-week') {
    const result = doAction('skipFirstWeek', {}, { render: false });
    if (!result || result.skipped === false) return;
    ui.tab = 'today';
    ui.scrollChat = true;
    render();
    notify('已跳过新人周，接下来按正常节奏来。');
    return;
  }
  if (action === 'focus-chat') {
    const input = rootEl ? rootEl.querySelector('[data-ps-chat-input]') : null;
    const chat = rootEl ? rootEl.querySelector('.ps-chat') : null;
    if (chat) chat.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (input) setTimeout(() => { try { input.focus({ preventScroll: true }); } catch (err) { input.focus(); } }, 200);
    return;
  }
  if (action === 'start-interview') {
    const result = doAction('startInterview', { taskId: trigger.getAttribute('data-task-id') || '' }, { render: false });
    if (!result) return;
    ui.tab = 'growth';
    render();
    notify('模拟面试开始：按顺序回答，答完 5 题前辈会给你复盘。');
    requestAnimationFrame(scrollToPanel);
    return;
  }
  if (action === 'cancel-interview') { doAction('cancelInterview', {}, { message: '已退出这场模拟面试。' }); return; }
  if (action === 'export-one-pager') { handleOnePager(trigger.getAttribute('data-task-id') || ''); return; }
  if (action === 'export') { handleExport(trigger.getAttribute('data-kind') || 'plan'); return; }
}
function handleExport(kind) {
  const input = rootEl ? rootEl.querySelector('[data-ps-export-month]') : null;
  const month = (input && input.value) || ui.exportMonth;
  if (!/^\d{4}-\d{2}$/.test(month || '')) { notify('请先选择有效的导出月份。'); return; }
  ui.exportMonth = month;
  const counts = exportCounts(month);
  if (!counts[kind]) { notify('这个月还没有可导出的记录。'); return; }
  const titleMap = { plan: '企划案', review: '评审报告', portfolio: '作品集' };
  const text = exportMarkdown(kind, month);
  downloadMarkdown('企划训练场_' + titleMap[kind] + '_' + month + '.md', text);
  notify('已生成并下载「' + titleMap[kind] + '」（' + month + '）。');
}
function onRootClick(event) {
  if (!event.target || !event.target.closest) return;
  if (event.target.closest('[data-ps-modal-backdrop]')) { ui.profileOpen = false; ui.menteeOpen = false; render(); return; }
  const trigger = event.target.closest('[data-ps-action], [data-ps-tab]');
  if (!trigger) return;
  const action = trigger.getAttribute('data-ps-action');
  if (action) {
    event.preventDefault();
    handleClickAction(action, trigger);
    return;
  }
  const tab = trigger.getAttribute('data-ps-tab');
  if (tab) {
    event.preventDefault();
    setTab(tab);
  }
}
function onRootInput(event) {
  const target = event.target;
  if (!target || !target.matches) return;
  if (target.matches('[data-ps-chat-input]')) { ui.chatDraft = target.value; return; }
  if (target.matches('[data-ps-hours]')) {
    const out = rootEl.querySelector('[data-ps-hours-out]');
    if (out) out.textContent = target.value;
    return;
  }
  if (target.matches('[data-ps-workstage]')) {
    const task = selectedTask();
    if (!task) return;
    const stage = target.getAttribute('data-ps-workstage');
    const editor = target.closest('[data-ps-editor]');
    const count = editor ? editor.querySelector('[data-ps-count]') : null;
    if (count) count.textContent = target.value.length + ' 字 · 门槛 ' + currentStageMin(task) + ' 字';
    queueWorkDraft(task.id, stage, target.value);
  }
}
function onRootChange(event) {
  const target = event.target;
  if (!target || !target.matches) return;
  if (target.matches('[data-ps-todo]')) {
    const taskId = target.getAttribute('data-task-id');
    const todoId = target.getAttribute('data-todo-id');
    doAction('toggleTodo', { taskId: taskId, todoId: todoId, done: target.checked });
    return;
  }
  if (target.matches('[data-ps-export-month]')) {
    if (/^\d{4}-\d{2}$/.test(target.value || '')) {
      ui.exportMonth = target.value;
      render();
    }
  }
}
function onRootKeydown(event) {
  if (event.key === 'Escape') {
    if (ui.profileOpen) { ui.profileOpen = false; render(); return; }
    if (ui.menteeOpen) { ui.menteeOpen = false; render(); return; }
    if (ui.quizCardId) { ui.quizCardId = null; ui.quizResult = null; ui.quizChoice = null; render(); }
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && event.target && event.target.matches && event.target.matches('[data-ps-workstage]')) {
    event.preventDefault();
    if (flushWorkDraft({ silent: false })) { setWorkStatus('草稿已保存'); notify('草稿已保存。'); }
  }
}
function onRootSubmit(event) {
  const form = event.target && event.target.closest ? event.target.closest('[data-ps-form]') : null;
  if (!form) return;
  event.preventDefault();
  const kind = form.getAttribute('data-ps-form');
  if (kind === 'profile') {
    const fd = new FormData(form);
    const profile = {
      directionId: String(fd.get('directionId') || ''),
      roleId: String(fd.get('roleId') || ''),
      levelId: String(fd.get('levelId') || ''),
      weeklyHours: Number(fd.get('weeklyHours')),
    };
    const styleId = String(fd.get('styleId') || 'coach');
    if (!profile.directionId || !profile.roleId || !profile.levelId || !Number.isFinite(profile.weeklyHours)) {
      notify('请完整选择方向、岗位、水平和每周投入。');
      return;
    }
    const hadProfile = !!state.profile;
    const saved = doAction('saveProfile', { profile: profile }, { render: false });
    if (!saved) return;
    if (styleId !== state.mentorStyle) {
      const styled = doAction('setStyle', { styleId: styleId }, { render: false });
      if (!styled) return;
    }
    const simulationEnabled = String(fd.get('simulationEnabled') || '') === '1';
    const simulationPace = String(fd.get('simulationPace') || 'standard');
    const simulated = doAction('setSimulation', { enabled: simulationEnabled, pace: simulationPace }, { render: false });
    if (!simulated) return;
    ui.profileOpen = false;
    ui.focusProfile = false;
    if (!hadProfile) ui.tab = 'today';
    render();
    notify(hadProfile ? '训练目标已更新；之后新布置的任务会使用新目标。' : '训练目标已保存，澪前辈已经来打招呼了。');
    return;
  }
  if (kind === 'chat') {
    const input = form.querySelector('[data-ps-chat-input]');
    const message = input ? input.value.trim() : '';
    if (!message) { notify('先写点想对前辈说的话。'); if (input) input.focus(); return; }
    sendChat(message);
    return;
  }

  if (kind === 'mentee') {
    const fd = new FormData(form);
    const mentee = {
      why: String(fd.get('why') || ''), background: String(fd.get('background') || ''),
      interest: String(fd.get('interest') || ''), focus: String(fd.get('focus') || ''),
    };
    const saved = doAction('saveMentee', { mentee: mentee }, { render: false });
    if (!saved) return;
    ui.menteeOpen = false;
    render();
    notify('小档案已保存。之后前辈会记得这些，你也可以随时改。');
    return;
  }
  if (kind === 'decision') {
    const taskId = form.getAttribute('data-task-id');
    const decisionId = form.getAttribute('data-decision-id');
    const chosen = form.querySelector('input[name="option"]:checked');
    const reasonInput = form.querySelector('textarea[name="reason"]');
    const reason = reasonInput ? reasonInput.value.trim() : '';
    if (!chosen) { notify('先选一个取舍方案。'); return; }
    if (reason.length < 6) { notify('写下至少 6 个字的理由，前辈才知道你为什么这么选。'); if (reasonInput) reasonInput.focus(); return; }
    const result = doAction('decideTradeoff', { taskId: taskId, decisionId: decisionId, optionId: chosen.value, reason: reason }, { render: false });
    if (!result) return;
    render();
    notify('取舍已记录，DDL 已按你的选择处理。');
    return;
  }
  if (kind === 'interview') {
    const answerInput = form.querySelector('textarea[name="answer"]');
    const answer = answerInput ? answerInput.value.trim() : '';
    if (answer.length < 4) { notify('至少写 4 个字，把想法说出来。'); if (answerInput) answerInput.focus(); return; }
    const result = doAction('answerInterview', { answer: answer }, { render: false });
    if (!result) return;
    render();
    notify(result.done ? '模拟面试答完了，复盘已经放在对话里。' : '回答已记录，继续下一题。');
    const input = rootEl ? rootEl.querySelector('.ps-interview textarea') : null;
    if (input) input.focus();
    return;
  }
  if (kind === 'todo') {
    const taskId = form.getAttribute('data-task-id');
    const input = form.querySelector('input[name="text"]');
    const text = input ? input.value.trim() : '';
    if (text.length < 2) { notify('待办内容至少写 2 个字。'); if (input) input.focus(); return; }
    doAction('addTodo', { taskId: taskId, text: text }, { message: '已添加一条自己的待办。' });
    return;
  }
  if (kind === 'negotiate') {
    const taskId = form.getAttribute('data-task-id');
    const dueInput = form.querySelector('input[name="due"]');
    const reasonInput = form.querySelector('textarea[name="reason"]');
    const dueAt = fromLocalInput(dueInput ? dueInput.value : '');
    const reason = reasonInput ? reasonInput.value.trim() : '';
    if (!dueAt) { notify('请选择希望的新 DDL。'); return; }
    if (reason.length < 6) { notify('理由至少写 6 个字，前辈才能判断。'); if (reasonInput) reasonInput.focus(); return; }
    const result = doAction('negotiateDue', { taskId: taskId, dueAt: dueAt, reason: reason }, { render: false });
    if (!result) return;
    ui.negOpen = false;
    render();
    notify(result.negotiation && result.negotiation.accepted ? '前辈同意了新的 DDL，记得同步调整你的排期。' : '前辈给出了反提议日期，你可以决定是否接受。');
    return;
  }
  if (kind === 'submit-work') {
    const taskId = form.getAttribute('data-task-id');
    const roleSelect = form.querySelector('select[name="role"]');
    const role = roleSelect ? roleSelect.value : 'reviewer';
    const result = doAction('submitWork', { taskId: taskId, role: role }, { render: false });
    if (!result) return;
    ui.taskId = taskId;
    ui.tab = 'defense';
    render();
    notify('书面稿已提交。先别改稿，去回答 ' + (result.pending ? result.pending.questions.length : 3) + ' 个追问。');
    requestAnimationFrame(scrollToPanel);
    return;
  }
  if (kind === 'defense') {
    const taskId = form.getAttribute('data-task-id');
    const fields = Array.prototype.slice.call(form.querySelectorAll('textarea[name="answer"]'));
    const answers = fields.map(field => field.value);
    const short = answers.findIndex(answer => answer.trim().length < 8);
    if (short >= 0) {
      notify('第 ' + (short + 1) + ' 题回答太短了，至少写 8 个字，把判断和依据说清楚。');
      if (fields[short]) fields[short].focus();
      return;
    }
    const result = doAction('defendWork', { taskId: taskId, answers: answers }, { render: false });
    if (!result) return;
    ui.taskId = taskId;
    render();
    notify(result.passed ? '评审通过。记得把这次真正学到的一处判断写进复盘。' : '评审完成：这版还需要再打磨。先看下一步，再改一版。');
    return;
  }
  if (kind === 'quiz') {
    const cardId = form.getAttribute('data-card-id');
    const chosen = form.querySelector('input[name="option"]:checked');
    if (!chosen) { notify('先选一个选项，再提交答案。'); return; }
    const option = Number(chosen.value);
    const wasWrong = !!state.quiz.wrong[cardId];
    const result = doAction('quizAnswer', { cardId: cardId, option: option, review: wasWrong }, { render: false });
    if (!result) return;
    ui.quizChoice = option;
    ui.quizResult = Object.assign({ cardId: cardId }, result);
    render();
    return;
  }
  if (kind === 'reflection') {
    const taskId = form.getAttribute('data-task-id');
    const input = form.querySelector('textarea[name="text"]');
    const text = input ? input.value : '';
    doAction('saveReflection', { taskId: taskId, text: text }, { message: '复盘已保存。' });
    return;
  }
  if (kind === 'standup') {
    const yesterday = (form.querySelector('textarea[name="yesterday"]') || {}).value || '';
    const today = (form.querySelector('textarea[name="today"]') || {}).value || '';
    const blockers = (form.querySelector('textarea[name="blockers"]') || {}).value || '';
    if (today.trim().length < 2) { notify('今天准备做什么？至少写 2 个字。'); const field = form.querySelector('textarea[name="today"]'); if (field) field.focus(); return; }
    const result = doAction('standup', { yesterday: yesterday, today: today, blockers: blockers }, { render: false });
    if (!result) return;
    render();
    notify('今日站会已记录，澪前辈给了你一条回应。');
    return;
  }
  if (kind === 'weekly') {
    const wins = (form.querySelector('textarea[name="wins"]') || {}).value || '';
    const blockers = (form.querySelector('textarea[name="blockers"]') || {}).value || '';
    const nextWeek = (form.querySelector('textarea[name="nextWeek"]') || {}).value || '';
    const weekKey = view && view.weekly ? view.weekly.key : undefined;
    const result = doAction('weeklyReview', { weekKey: weekKey, wins: wins, blockers: blockers, nextWeek: nextWeek }, { render: false });
    if (!result) return;
    render();
    notify('本周复盘已保存。');
  }
}
