/**
 * Pure planning-studio engine: profile, task assignment, capacity planning,
 * workbench review, spaced repetition, standups, weekly reviews, growth and chat.
 * No I/O, timers or network access; the Host entry owns persistence.
 */
import {
  DAY_MS, DIRECTION_BY_ID, FOCUS, INTERVALS, KIND_BY_ID, LEVELS, LEVEL_BY_ID, LIMITS,
  MENTOR, NEWS, NEWS_BY_ID, ROLE_BY_ID, RUBRIC, RULE_BY_ID, RULES, SCHEMA_VERSION,
  SOURCE_BY_ID, STAGES, STYLE_BY_ID, STYLES,
} from './planning-sources.js';

/** A failure with a stable code and a message that is safe to show to the user. */
export class StudioError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'StudioError';
    this.code = code;
  }
}

const iso = ms => new Date(ms).toISOString();
const clone = value => JSON.parse(JSON.stringify(value));
const pad2 = n => String(n).padStart(2, '0');
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const textOf = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const hasAny = (text, words) => words.some(word => text.includes(word));
const hitCount = (text, words) => { let n = 0; for (const word of words) if (text.includes(word)) n += 1; return n; };
const mean = list => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isoOr = (value, fallbackMs) => {
  const parsed = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : iso(fallbackMs);
};
const validRole = value => ['boss', 'client', 'reviewer'].includes(value);
const MESSAGE_TAGS = ['welcome', 'guide', 'review', 'knowledge', 'material', 'progress', 'task', 'boundary', 'handover', 'checkin', 'pressure', 'demo', 'firstweek', 'interview'];
const SIMULATION_PACES = ['calm', 'standard', 'busy'];
const SIMULATION_RANGES = { calm: [24, 72], standard: [6, 72], busy: [3, 24] };
const SIMULATION_PRESSURE = { calm: 0.15, standard: 0.25, busy: 0.38 };
const ABSOLUTE_WORDS = ['最佳', '最高级', '国家级', '顶级', '第一名', '行业第一', '全国第一', '世界第一', '100%', '永久', '绝不', '万能', '唯一', '最先进', '最好', '最优', '史上最', '全网最'];
const SOFTENING_WORDS = ['避免', '不得', '不能', '禁止', '慎用', '合规风险', '绝对化用语', '违规', '不建议', '风险提示'];

export function localDateKey(ms) {
  const d = new Date(ms);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

export function startOfDay(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function startOfWeek(ms) {
  const d = new Date(startOfDay(ms));
  const offset = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - offset);
  return d.getTime();
}

export function weekKeyOf(ms) {
  return localDateKey(startOfWeek(ms));
}

function isDateKey(value) {
  if (typeof value !== 'string' || value.length !== 10) return false;
  for (let i = 0; i < 10; i += 1) {
    if (i === 4 || i === 7) { if (value[i] !== '-') return false; }
    else if (value[i] < '0' || value[i] > '9') return false;
  }
  return true;
}

function dateKeyToMs(key) {
  return new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)), 0, 0, 0, 0).getTime();
}

function fmtDue(ms) {
  const d = new Date(ms);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

function maxSuffix(items, prefix) {
  let max = 0;
  for (const item of items) {
    const value = item && typeof item.id === 'string' ? item.id : '';
    if (value.startsWith(prefix)) {
      const n = Number(value.slice(prefix.length));
      if (Number.isInteger(n) && n > max) max = n;
    }
  }
  return max;
}

function hashSeed(value) {
  const text = String(value == null ? '' : value);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function simulationRng(state, salt) {
  const simulation = state.simulation || {};
  const meta = state.meta || {};
  return seededRandom(hashSeed([meta.createdAt, meta.profileSavedAt, simulation.seq, simulation.lastAt, simulation.pace, salt || ''].join('|')));
}

function simulationIntervalMs(state) {
  const simulation = state.simulation || {};
  const range = SIMULATION_RANGES[simulation.pace] || SIMULATION_RANGES.standard;
  const rng = simulationRng(state, 'interval');
  const hours = range[0] + rng() * (range[1] - range[0]);
  return Math.max(60 * 60000, Math.round(hours * 4) * 15 * 60000);
}

/** When the next in-site work handover is due; null while paused or before setup. */
export function nextHandoverAt(state) {
  const simulation = state && state.simulation;
  const meta = (state && state.meta) || {};
  if (!state || !state.profile || !simulation || !simulation.enabled) return null;
  const base = Date.parse(simulation.lastAt || meta.profileSavedAt || meta.createdAt || '');
  if (!Number.isFinite(base) || base <= 0) return null;
  return base + simulationIntervalMs(state);
}

function normalizeSimulation(raw) {
  const source = isObject(raw) ? raw : {};
  const validTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
  return {
    enabled: source.enabled !== false,
    pace: SIMULATION_PACES.includes(source.pace) ? source.pace : 'standard',
    seq: Number.isInteger(source.seq) && source.seq >= 0 ? source.seq : 0,
    lastAt: validTime(source.lastAt) ? new Date(Date.parse(source.lastAt)).toISOString() : null,
    lastKind: textOf(source.lastKind, 20),
    lastPressureAt: validTime(source.lastPressureAt) ? new Date(Date.parse(source.lastPressureAt)).toISOString() : null,
  };
}

function normalizePendingDue(raw) {
  if (!isObject(raw) || typeof raw.taskId !== 'string' || !raw.taskId) return null;
  return {
    taskId: raw.taskId.slice(0, 60), mode: raw.mode === 'counter' ? 'counter' : 'ask',
    negotiationId: typeof raw.negotiationId === 'string' ? raw.negotiationId.slice(0, 80) : null,
    at: isoOr(raw.at, 0),
  };
}

function normalizeProfileInput(input) {
  if (!isObject(input)) throw new StudioError('invalid_profile', '请填写训练设置后再继续。');
  const direction = DIRECTION_BY_ID[input.directionId];
  const role = ROLE_BY_ID[input.roleId];
  const level = LEVEL_BY_ID[input.levelId];
  if (!direction) throw new StudioError('invalid_profile', '请选择一个目标业务方向。');
  if (!role) throw new StudioError('invalid_profile', '请选择你的目标岗位。');
  if (!level) throw new StudioError('invalid_profile', '请选择你当前的水平。');
  const hours = typeof input.weeklyHours === 'number' ? input.weeklyHours : Number(input.weeklyHours);
  if (!Number.isFinite(hours) || hours < LIMITS.weeklyMin || hours > LIMITS.weeklyMax
    || Math.abs(hours * 2 - Math.round(hours * 2)) > 1e-9) {
    throw new StudioError('invalid_profile', '每周可投入时间需在 ' + LIMITS.weeklyMin + '–' + LIMITS.weeklyMax + ' 小时之间，可按 0.5 小时调整。');
  }
  return { directionId: direction.id, roleId: role.id, levelId: level.id, weeklyHours: Math.round(hours * 2) / 2 };
}

function normalizeStoredProfile(raw) {
  try {
    const profile = normalizeProfileInput(raw);
    return { ...profile, updatedAt: isoOr(raw.updatedAt, 0) };
  } catch {
    return null;
  }
}

function normalizeWorkbench(raw) {
  const source = isObject(raw) ? raw : {};
  const workbench = {};
  for (const stage of STAGES) workbench[stage.id] = typeof source[stage.id] === 'string' ? source[stage.id].slice(0, LIMITS.fieldMax) : '';
  return workbench;
}

function normalizeTodo(raw, index) {
  if (!isObject(raw)) return null;
  const text = textOf(raw.text, LIMITS.todoMax);
  if (text.length === 0) return null;
  const todo = {
    id: typeof raw.id === 'string' && raw.id.length > 0 ? raw.id.slice(0, 60) : 'td-legacy-' + index,
    text, done: raw.done === true, auto: raw.auto === true,
    todoKind: typeof raw.todoKind === 'string' ? raw.todoKind.slice(0, 20) : 'custom',
  };
  if (Number.isFinite(raw.minutes) && raw.minutes > 0) todo.minutes = Math.round(clamp(raw.minutes, 1, 600));
  if (typeof raw.dueAt === 'string' && Number.isFinite(Date.parse(raw.dueAt))) todo.dueAt = new Date(Date.parse(raw.dueAt)).toISOString();
  if (typeof raw.revisitCardId === 'string' && RULE_BY_ID[raw.revisitCardId]) todo.revisitCardId = raw.revisitCardId;
  return todo;
}

function normalizeReview(raw) {
  if (!isObject(raw) || typeof raw.id !== 'string' || raw.id.length === 0) return null;
  const rawDims = Array.isArray(raw.dimensions) ? raw.dimensions : [];
  const dimensions = RUBRIC.map(dim => {
    const found = rawDims.find(item => isObject(item) && item.id === dim.id);
    return { id: dim.id, score: clamp(Math.round(Number(found && found.score) || 0), 0, 20), max: 20 };
  });
  const total = Math.round(dimensions.reduce((sum, d) => sum + d.score, 0) / (RUBRIC.length * 20) * 100);
  const passed = raw.passed === true;
  return {
    id: raw.id.slice(0, 80), at: isoOr(raw.at, 0),
    round: Number.isInteger(raw.round) && raw.round > 0 ? raw.round : 1,
    role: validRole(raw.role) ? raw.role : 'reviewer',
    total, threshold: clamp(Math.round(Number(raw.threshold) || 65), 0, 100), passed,
    verdict: passed ? 'pass' : 'rework', dimensions,
    strengths: Array.isArray(raw.strengths) ? raw.strengths.filter(s => typeof s === 'string').slice(0, 4) : [],
    improvements: Array.isArray(raw.improvements) ? raw.improvements.filter(s => typeof s === 'string').slice(0, 5) : [],
    answers: Array.isArray(raw.answers)
      ? raw.answers.filter(isObject).slice(0, 6).map(a => ({
        question: textOf(a.question, 400), answer: textOf(a.answer, LIMITS.fieldMax), comment: textOf(a.comment, 400),
      }))
      : [],
    versionId: typeof raw.versionId === 'string' ? raw.versionId : null,
  };
}

function normalizeVersion(raw) {
  if (!isObject(raw) || typeof raw.id !== 'string' || raw.id.length === 0) return null;
  return {
    id: raw.id.slice(0, 80), at: isoOr(raw.at, 0),
    round: Number.isInteger(raw.round) && raw.round > 0 ? raw.round : 1,
    role: validRole(raw.role) ? raw.role : 'reviewer',
    label: textOf(raw.label, 40), workbench: normalizeWorkbench(raw.workbench),
    answers: Array.isArray(raw.answers)
      ? raw.answers.filter(isObject).slice(0, 6).map(a => ({ question: textOf(a.question, 400), answer: textOf(a.answer, LIMITS.fieldMax) }))
      : [],
    reviewId: typeof raw.reviewId === 'string' ? raw.reviewId : null,
    total: clamp(Math.round(Number(raw.total) || 0), 0, 100),
  };
}

function normalizePending(raw) {
  if (!isObject(raw) || typeof raw.id !== 'string' || !validRole(raw.role)) return null;
  const questions = Array.isArray(raw.questions) ? raw.questions.filter(isObject) : [];
  if (questions.length === 0) return null;
  return {
    id: raw.id.slice(0, 80), at: isoOr(raw.at, Date.now()), role: raw.role,
    questions: questions.slice(0, 6).map((q, i) => ({ id: typeof q.id === 'string' ? q.id.slice(0, 20) : 'q' + i, q: textOf(q.q, 500) })),
    workbenchSnapshot: normalizeWorkbench(raw.workbenchSnapshot),
  };
}

function normalizeNegotiation(raw) {
  if (!isObject(raw) || typeof raw.id !== 'string') return null;
  return {
    id: raw.id.slice(0, 80), at: isoOr(raw.at, 0), requestedDueAt: isoOr(raw.requestedDueAt, 0),
    reason: textOf(raw.reason, LIMITS.reasonMax), accepted: raw.accepted === true,
    counterDueAt: typeof raw.counterDueAt === 'string' && Number.isFinite(Date.parse(raw.counterDueAt)) ? new Date(Date.parse(raw.counterDueAt)).toISOString() : null,
    response: textOf(raw.response, 600),
    status: ['accepted', 'countered', 'declined'].includes(raw.status) ? raw.status : (raw.accepted === true ? 'accepted' : 'countered'),
  };
}

function normalizeChange(raw) {
  if (!isObject(raw) || typeof raw.id !== 'string') return null;
  const validTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
  return {
    id: raw.id.slice(0, 80), at: isoOr(raw.at, 0),
    kind: ['expedite', 'scope', 'info'].includes(raw.kind) ? raw.kind : 'info',
    by: textOf(raw.by, 60), text: textOf(raw.text, 500),
    beforeDueAt: validTime(raw.beforeDueAt) ? new Date(Date.parse(raw.beforeDueAt)).toISOString() : null,
    afterDueAt: validTime(raw.afterDueAt) ? new Date(Date.parse(raw.afterDueAt)).toISOString() : null,
  };
}


function isoOrNull(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(Date.parse(value)).toISOString() : null;
}

function normalizeDecision(raw) {
  if (!isObject(raw) || typeof raw.id !== 'string') return null;
  const chosen = ['accept', 'compromise', 'refuse'].includes(raw.chosen) ? raw.chosen : null;
  return {
    id: raw.id.slice(0, 80), at: isoOr(raw.at, 0), by: textOf(raw.by, 60),
    text: textOf(raw.text, 600),
    beforeDueAt: isoOrNull(raw.beforeDueAt),
    proposedDueAt: isoOrNull(raw.proposedDueAt),
    compromiseDueAt: isoOrNull(raw.compromiseDueAt),
    status: raw.status === 'resolved' && chosen ? 'resolved' : 'open',
    chosen, reason: textOf(raw.reason, 400), chosenAt: isoOrNull(raw.chosenAt),
  };
}

function normalizeMentee(raw) {
  const source = isObject(raw) ? raw : {};
  const notes = Array.isArray(source.notes) ? source.notes.filter(isObject).map((note, i) => ({
    id: typeof note.id === 'string' && note.id ? note.id.slice(0, 80) : 'mn-' + (i + 1),
    text: textOf(note.text, 600), at: isoOr(note.at, 0),
    source: note.source === 'onboarding' ? 'onboarding' : 'self',
  })).filter(note => note.text).slice(-6) : [];
  return {
    why: textOf(source.why, 600), background: textOf(source.background, 600),
    interest: textOf(source.interest, 600), focus: textOf(source.focus, 400),
    notes, updatedAt: isoOrNull(source.updatedAt),
  };
}

function emptyMentee() {
  return { why: '', background: '', interest: '', focus: '', notes: [], updatedAt: null };
}

function emptyFirstWeek(active, startAt) {
  return {
    active: active === true, startedAt: active === true ? (isoOrNull(startAt) || iso(new Date())) : null,
    finishedAt: null, finishReason: null,
    shadow: { status: 'todo', newsId: null, issuedAt: null, answer: null, doneAt: null },
    mini: { status: 'todo', taskId: null, issuedAt: null, passedAt: null },
  };
}

function normalizeFirstWeek(raw, fallback) {
  if (!isObject(raw)) {
    const active = !!(fallback && fallback.active);
    return emptyFirstWeek(active, fallback && fallback.startAt);
  }
  const shadowRaw = isObject(raw.shadow) ? raw.shadow : {};
  const miniRaw = isObject(raw.mini) ? raw.mini : {};
  return {
    active: raw.active === true,
    startedAt: isoOrNull(raw.startedAt),
    finishedAt: isoOrNull(raw.finishedAt),
    finishReason: ['skip', 'mini', 'week'].includes(raw.finishReason) ? raw.finishReason : null,
    shadow: {
      status: ['todo', 'issued', 'done'].includes(shadowRaw.status) ? shadowRaw.status : 'todo',
      newsId: typeof shadowRaw.newsId === 'string' ? shadowRaw.newsId.slice(0, 80) : null,
      issuedAt: isoOrNull(shadowRaw.issuedAt),
      answer: typeof shadowRaw.answer === 'string' && shadowRaw.answer.trim() ? shadowRaw.answer.slice(0, 2000) : null,
      doneAt: isoOrNull(shadowRaw.doneAt),
    },
    mini: {
      status: ['todo', 'issued', 'passed'].includes(miniRaw.status) ? miniRaw.status : 'todo',
      taskId: typeof miniRaw.taskId === 'string' ? miniRaw.taskId.slice(0, 60) : null,
      issuedAt: isoOrNull(miniRaw.issuedAt), passedAt: isoOrNull(miniRaw.passedAt),
    },
  };
}

function normalizeInterview(raw) {
  const source = isObject(raw) ? raw : {};
  const questions = Array.isArray(source.questions) ? source.questions.filter(q => typeof q === 'string' && q.trim()).slice(0, 6).map(q => q.slice(0, 600)) : [];
  const answers = Array.isArray(source.answers) ? source.answers.slice(0, 6).map(a => textOf(a, 2000)) : [];
  const active = source.active === true && questions.length > 0;
  return {
    active, taskId: typeof source.taskId === 'string' ? source.taskId.slice(0, 60) : null,
    startedAt: isoOrNull(source.startedAt), finishedAt: isoOrNull(source.finishedAt),
    questions, answers: answers.slice(0, questions.length || 6),
    index: clamp(Math.round(Number(source.index) || 0), 0, questions.length),
    feedback: textOf(source.feedback, 1400),
  };
}

function appendTaskChange(task, now, changeKind, by, text, beforeDueAt, afterDueAt) {
  const change = {
    id: 'chg-' + task.id + '-' + (task.changes.length + 1), at: iso(now), kind: changeKind, by,
    text: textOf(text, 500),
    beforeDueAt: beforeDueAt || null, afterDueAt: afterDueAt || null,
  };
  task.changes.push(change);
  if (task.changes.length > 12) task.changes = task.changes.slice(-12);
  task.updatedAt = iso(now);
  return change;
}

function snapshotNews(news) {
  if (!isObject(news)) return null;
  const source = SOURCE_BY_ID[news.sourceId] || null;
  return {
    id: textOf(news.id, 80), date: typeof news.date === 'string' ? news.date.slice(0, 20) : '',
    title: textOf(news.title, 200), summary: textOf(news.summary, 800), impact: textOf(news.impact, 600),
    actions: Array.isArray(news.actions) ? news.actions.slice(0, 3).map(item => textOf(item, 220)) : [],
    sourceId: typeof news.sourceId === 'string' ? news.sourceId.slice(0, 80) : null,
    sourceName: textOf(news.sourceName || (source && source.name) || '', 120),
    url: textOf(news.url || (source && source.url) || '', 500),
    directionId: DIRECTION_BY_ID[news.directionId] ? news.directionId : 'release',
    suggestedKind: KIND_BY_ID[news.suggestedKind] ? news.suggestedKind : 'campaign',
  };
}

function normalizeNewsSnapshot(raw) {
  if (!isObject(raw)) return null;
  const title = textOf(raw.title, 200);
  if (!title) return null;
  return {
    id: textOf(raw.id, 80),
    date: typeof raw.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw.date) ? raw.date.slice(0, 10) : '',
    title, summary: textOf(raw.summary, 800), impact: textOf(raw.impact, 600),
    actions: Array.isArray(raw.actions) ? raw.actions.slice(0, 3).map(item => textOf(item, 220)) : [],
    sourceId: typeof raw.sourceId === 'string' ? raw.sourceId.slice(0, 80) : null,
    sourceName: textOf(raw.sourceName, 120), url: typeof raw.url === 'string' ? raw.url.slice(0, 500) : '',
    directionId: DIRECTION_BY_ID[raw.directionId] ? raw.directionId : 'release',
    suggestedKind: KIND_BY_ID[raw.suggestedKind] ? raw.suggestedKind : 'campaign',
  };
}

function normalizeTask(raw, fallbackSeq) {
  if (!isObject(raw) || typeof raw.id !== 'string' || raw.id.length === 0) return null;
  const nowMs = Date.now();
  const kind = KIND_BY_ID[raw.kind] ? raw.kind : 'campaign';
  const directionId = DIRECTION_BY_ID[raw.directionId] ? raw.directionId : 'release';
  const levelId = LEVEL_BY_ID[raw.levelId] ? raw.levelId : 'starter';
  const focusDimension = FOCUS[raw.focusDimension] ? raw.focusDimension : 'insight';
  const storedSnapshot = normalizeNewsSnapshot(raw.sourceSnapshot);
  const sourceSnapshot = storedSnapshot || (typeof raw.sourceNewsId === 'string' && NEWS_BY_ID[raw.sourceNewsId] ? snapshotNews(NEWS_BY_ID[raw.sourceNewsId]) : null);
  const todos = Array.isArray(raw.todos) ? raw.todos.map(normalizeTodo).filter(Boolean).slice(0, 40) : [];
  const reviews = Array.isArray(raw.reviews) ? raw.reviews.map(normalizeReview).filter(Boolean).slice(-LIMITS.maxTaskReviews) : [];
  const versions = Array.isArray(raw.versions) ? raw.versions.map(normalizeVersion).filter(Boolean).slice(-LIMITS.maxVersions) : [];
  const negotiation = Array.isArray(raw.negotiation) ? raw.negotiation.map(normalizeNegotiation).filter(Boolean).slice(-LIMITS.maxNegotiations) : [];
  const changes = Array.isArray(raw.changes) ? raw.changes.map(normalizeChange).filter(Boolean).slice(-12) : [];
  const decisions = Array.isArray(raw.decisions) ? raw.decisions.map(normalizeDecision).filter(Boolean).slice(-6) : [];
  const pending = normalizePending(raw.pending);
  const latestReview = normalizeReview(raw.review) || (reviews.length ? reviews[reviews.length - 1] : null);
  let status = ['active', 'defense', 'passed'].includes(raw.status) ? raw.status : 'active';
  if (status === 'defense' && !pending) status = 'active';
  return {
    id: raw.id.slice(0, 60), seq: Number.isInteger(raw.seq) && raw.seq > 0 ? raw.seq : fallbackSeq,
    title: textOf(raw.title, LIMITS.titleMax) || '未命名任务',
    brief: textOf(raw.brief, LIMITS.briefMax), kind, directionId, levelId, focusDimension,
    estimatedMinutes: Number.isFinite(raw.estimatedMinutes) ? clamp(Math.round(raw.estimatedMinutes), 5, 600) : 45,
    dueAt: isoOr(raw.dueAt, nowMs + 3 * DAY_MS), createdAt: isoOr(raw.createdAt, nowMs), updatedAt: isoOr(raw.updatedAt, nowMs), status,
    sourceNewsId: typeof raw.sourceNewsId === 'string' && (NEWS_BY_ID[raw.sourceNewsId] || sourceSnapshot) ? raw.sourceNewsId.slice(0, 80) : null,
    sourceSnapshot,
    sourceTopicId: typeof raw.sourceTopicId === 'string' ? raw.sourceTopicId.slice(0, 60) : null,
    assignmentNote: textOf(raw.assignmentNote, 1600),
    acceptance: Array.isArray(raw.acceptance) ? raw.acceptance.filter(s => typeof s === 'string').slice(0, 14).map(s => s.slice(0, 300)) : [],
    todos, workbench: normalizeWorkbench(raw.workbench),
    reviewRole: validRole(raw.reviewRole) ? raw.reviewRole : 'reviewer',
    revisitCardIds: Array.isArray(raw.revisitCardIds) ? [...new Set(raw.revisitCardIds.filter(id => typeof id === 'string' && RULE_BY_ID[id]))].slice(0, 8) : [],
    revisitDone: Array.isArray(raw.revisitDone) ? [...new Set(raw.revisitDone.filter(id => typeof id === 'string' && RULE_BY_ID[id]))].slice(0, 8) : [],
    splitAt: typeof raw.splitAt === 'string' && Number.isFinite(Date.parse(raw.splitAt)) ? new Date(Date.parse(raw.splitAt)).toISOString() : null,
    pending, review: latestReview, reviews, versions, negotiation, changes, decisions,
    reflection: typeof raw.reflection === 'string' ? raw.reflection.slice(0, LIMITS.reflectionMax) : '',
  };
}

function normalizeWebSources(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (!isObject(item)) continue;
    const url = typeof item.url === 'string' ? item.url.trim() : '';
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    out.push({
      title: textOf(item.title, 200) || url,
      url: url.slice(0, 500),
      retrievedAt: /^\d{4}-\d{2}-\d{2}/.test(String(item.retrievedAt || '')) ? String(item.retrievedAt).slice(0, 10) : '',
    });
    if (out.length >= 4) break;
  }
  return out;
}

function normalizeMessage(raw) {
  if (!isObject(raw) || typeof raw.id !== 'string' || typeof raw.text !== 'string') return null;
  const role = raw.role === 'user' ? 'user' : (raw.role === 'colleague' ? 'colleague' : 'mentor');
  return {
    id: raw.id.slice(0, 80), role, text: raw.text.slice(0, 3000), at: isoOr(raw.at, 0),
    tag: (role === 'mentor' || role === 'colleague') && MESSAGE_TAGS.includes(raw.tag) ? raw.tag : null,
    ai: raw.ai === true,
    event: raw.event === true,
    sender: role === 'colleague' ? (textOf(raw.sender, 40) || '同事') : null,
    webSources: role === 'colleague' ? [] : normalizeWebSources(raw.webSources),
    sourceIds: role === 'colleague' ? [] : (Array.isArray(raw.sourceIds) ? [...new Set(raw.sourceIds.filter(id => typeof id === 'string' && SOURCE_BY_ID[id]))].slice(0, 6) : []),
  };
}

function normalizeWrongEntry(raw, nowMs) {
  if (!isObject(raw)) return null;
  return {
    wrongCount: Math.max(0, Math.round(Number(raw.wrongCount) || 0)),
    reviewCount: Math.max(0, Math.round(Number(raw.reviewCount) || 0)),
    intervalIndex: clamp(Math.round(Number(raw.intervalIndex) || 0), 0, INTERVALS.length - 1),
    dueAt: typeof raw.dueAt === 'number' && Number.isFinite(raw.dueAt) ? raw.dueAt : Date.parse(isoOr(raw.dueAt, nowMs + INTERVALS[0] * DAY_MS)),
    lastWrongAt: typeof raw.lastWrongAt === 'string' ? isoOr(raw.lastWrongAt, nowMs) : null,
    lastReviewedAt: typeof raw.lastReviewedAt === 'string' ? isoOr(raw.lastReviewedAt, nowMs) : null,
  };
}

function normalizeQuiz(raw) {
  const source = isObject(raw) ? raw : {};
  const attempts = Array.isArray(source.attempts)
    ? source.attempts.filter(a => isObject(a) && RULE_BY_ID[a.cardId] && Number.isFinite(Date.parse(a.at))).slice(-LIMITS.maxQuizAttempts).map(a => ({
      at: new Date(Date.parse(a.at)).toISOString(), cardId: a.cardId,
      option: clamp(Math.round(Number(a.option) || 0), 0, 3), correct: a.correct === true, review: a.review === true,
    }))
    : [];
  const wrong = {};
  if (isObject(source.wrong)) {
    for (const cardId of Object.keys(source.wrong)) {
      if (!RULE_BY_ID[cardId]) continue;
      const entry = normalizeWrongEntry(source.wrong[cardId], Date.now());
      if (entry) wrong[cardId] = entry;
    }
  }
  return { attempts, wrong };
}

function normalizeTopics(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!isObject(item) || typeof item.id !== 'string' || typeof item.newsId !== 'string') continue;
    const known = NEWS_BY_ID[item.newsId];
    const newsSnapshot = normalizeNewsSnapshot(item.newsSnapshot) || (known ? snapshotNews(known) : null);
    if (!known && !newsSnapshot) continue;
    out.push({
      id: item.id.slice(0, 60), newsId: item.newsId.slice(0, 80), newsSnapshot,
      note: textOf(item.note, LIMITS.noteMax), createdAt: isoOr(item.createdAt, Date.now()),
      convertedTaskId: typeof item.convertedTaskId === 'string' ? item.convertedTaskId.slice(0, 60) : null,
    });
  }
  return out.slice(-LIMITS.maxTopics);
}

function normalizeStandups(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter(item => isObject(item) && typeof item.id === 'string' && isDateKey(item.dateKey)).slice(-LIMITS.maxStandups).map(item => ({
    id: item.id.slice(0, 60), dateKey: item.dateKey, at: isoOr(item.at, Date.now()),
    yesterday: textOf(item.yesterday, LIMITS.messageMax), today: textOf(item.today, LIMITS.messageMax),
    blockers: textOf(item.blockers, LIMITS.messageMax), reply: textOf(item.reply, 1600),
  }));
}

function normalizeWeeklyReviews(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter(item => isObject(item) && typeof item.id === 'string' && isDateKey(item.weekKey)).slice(-LIMITS.maxWeeklyReviews).map(item => ({
    id: item.id.slice(0, 60), weekKey: item.weekKey, at: isoOr(item.at, Date.now()),
    wins: textOf(item.wins, 1200), blockers: textOf(item.blockers, 1200), nextWeek: textOf(item.nextWeek, 1200),
  }));
}

/** Validate and repair a stored studio document; invalid roots reject the storage open. */
export function parsePersistedState(input) {
  if (!isObject(input)) throw new Error('studio state must be an object');
  const raw = clone(input);
  const profile = raw.profile ? normalizeStoredProfile(raw.profile) : null;
  const tasks = Array.isArray(raw.tasks) ? raw.tasks.map((t, i) => normalizeTask(t, i + 1)).filter(Boolean).slice(-LIMITS.maxTasks) : [];
  const conversation = Array.isArray(raw.conversation) ? raw.conversation.map(normalizeMessage).filter(Boolean).slice(-LIMITS.maxConversation) : [];
  const topics = normalizeTopics(raw.topics);
  const quiz = normalizeQuiz(raw.quiz);
  const standups = normalizeStandups(raw.standups);
  const weeklyReviews = normalizeWeeklyReviews(raw.weeklyReviews);
  const meta = isObject(raw.meta) ? raw.meta : {};
  const mentee = normalizeMentee(raw.mentee);
  const onlyWelcome = conversation.length > 0 && conversation.every(message => message.role === 'mentor' && message.tag === 'welcome');
  const onboardingSavedAt = isoOrNull(meta.onboardingAt);
  const firstWeekDefault = { active: !!profile && tasks.length === 0 && !!onboardingSavedAt && onlyWelcome, startAt: onboardingSavedAt || isoOrNull(meta.profileSavedAt) };
  const firstWeek = normalizeFirstWeek(raw.firstWeek, firstWeekDefault);
  const interview = normalizeInterview(raw.interview);
  const allTodos = tasks.flatMap(t => t.todos);
  const allReviews = tasks.flatMap(t => t.reviews);
  const allVersions = tasks.flatMap(t => t.versions);
  const allNegotiations = tasks.flatMap(t => t.negotiation);
  return {
    schemaVersion: SCHEMA_VERSION,
    profile,
    mentorStyle: STYLE_BY_ID[raw.mentorStyle] ? raw.mentorStyle : 'coach',
    tasks, topics, conversation, quiz, standups, weeklyReviews, simulation: normalizeSimulation(raw.simulation),
    pendingDue: normalizePendingDue(raw.pendingDue),
    mentee, firstWeek, interview,
    meta: {
      createdAt: isoOr(meta.createdAt, 0), updatedAt: isoOr(meta.updatedAt, 0),
      profileSavedAt: typeof meta.profileSavedAt === 'string' ? isoOr(meta.profileSavedAt, 0) : null,
      onboardingAt: typeof meta.onboardingAt === 'string' ? isoOr(meta.onboardingAt, 0) : null,
      nextTaskSeq: Math.max(Number.isInteger(meta.nextTaskSeq) ? meta.nextTaskSeq : 1, maxSuffix(tasks, 'task-') + 1, 1),
      nextTopicSeq: Math.max(Number.isInteger(meta.nextTopicSeq) ? meta.nextTopicSeq : 1, maxSuffix(topics, 'tp-') + 1, 1),
      nextMessageSeq: Math.max(Number.isInteger(meta.nextMessageSeq) ? meta.nextMessageSeq : 1, maxSuffix(conversation, 'msg-') + 1, 1),
      nextTodoSeq: Math.max(Number.isInteger(meta.nextTodoSeq) ? meta.nextTodoSeq : 1, maxSuffix(allTodos, 'td-') + 1, 1),
      nextVersionSeq: Math.max(Number.isInteger(meta.nextVersionSeq) ? meta.nextVersionSeq : 1, maxSuffix(allVersions, 'ver-') + 1, 1),
      nextReviewSeq: Math.max(Number.isInteger(meta.nextReviewSeq) ? meta.nextReviewSeq : 1, maxSuffix(allReviews, 'rev-') + 1, 1),
      nextNegotiationSeq: Math.max(Number.isInteger(meta.nextNegotiationSeq) ? meta.nextNegotiationSeq : 1, maxSuffix(allNegotiations, 'ng-') + 1, 1),
      nextStandupSeq: Math.max(Number.isInteger(meta.nextStandupSeq) ? meta.nextStandupSeq : 1, maxSuffix(standups, 'su-') + 1, 1),
      nextWeeklySeq: Math.max(Number.isInteger(meta.nextWeeklySeq) ? meta.nextWeeklySeq : 1, maxSuffix(weeklyReviews, 'wr-') + 1, 1),
      nextMenteeNoteSeq: Math.max(Number.isInteger(meta.nextMenteeNoteSeq) ? meta.nextMenteeNoteSeq : 1, maxSuffix(mentee.notes, 'mn-') + 1, 1),
      revision: Number.isInteger(meta.revision) && meta.revision >= 0 ? meta.revision : 0,
    },
  };
}

export function createDomainSpec() {
  return {
    name: 'sony_plan_training_spp_86b96295',
    version: 1,
    tables: { state: { valueSchema: { parse: parsePersistedState } } },
  };
}

export function createInitialState(now = Date.now()) {
  return {
    schemaVersion: SCHEMA_VERSION,
    profile: null, mentorStyle: 'coach', tasks: [], topics: [], conversation: [],
    quiz: { attempts: [], wrong: {} }, standups: [], weeklyReviews: [],
    simulation: { enabled: true, pace: 'standard', seq: 0, lastAt: null, lastKind: '', lastPressureAt: null },
    pendingDue: null,
    mentee: emptyMentee(), firstWeek: emptyFirstWeek(false), interview: normalizeInterview(null),
    meta: {
      createdAt: iso(now), updatedAt: iso(now), profileSavedAt: null, onboardingAt: null,
      nextTaskSeq: 1, nextTopicSeq: 1, nextMessageSeq: 1, nextTodoSeq: 1,
      nextVersionSeq: 1, nextReviewSeq: 1, nextNegotiationSeq: 1,
      nextStandupSeq: 1, nextWeeklySeq: 1, nextMenteeNoteSeq: 1, revision: 0,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

function requireProfile(state) {
  if (!state.profile) throw new StudioError('profile_required', '请先完成训练设置。');
  return state.profile;
}

function findTask(state, taskId) {
  const task = state.tasks.find(item => item.id === taskId);
  if (!task) throw new StudioError('task_not_found', '找不到这个任务，可能已被移除。');
  return task;
}

function styleOf(state) {
  return STYLE_BY_ID[state.mentorStyle] || STYLES[0];
}

/** Short, human first-day messages. They only use profile fields and never invent company facts. */
function onboardingMessagesFor(state) {
  const profile = state.profile || {};
  const direction = (DIRECTION_BY_ID[profile.directionId] || {}).label || '企划';
  const role = (ROLE_BY_ID[profile.roleId] || {}).label || '企划';
  const hours = Number(profile.weeklyHours) || 0;
  const hoursText = Number.isInteger(hours) ? String(hours) : String(hours);
  return [
    MENTOR.welcome,
    '先简单介绍一下我自己：我在日本厂牌做过 A&R、宣伝和艺人企划，带过新人，也做过一些从零开始的案子。不过我不在索尼的工位上——这里是训练场，我按真实项目的做法带你走一遍，不编内部消息。',
    '你选了「' + direction + '」方向，目标是「' + role + '」，每周大概能拿出 ' + hoursText + ' 小时。这个量我记下了，我会照它给你留活，不会一上来就堆满。',
    '企划这行，写得快不如先想清楚：事实是什么、听众是谁、为什么这么做。之后我会追问你依据，也会直接告诉你哪里能更好。第一版不好看不丢人，说不清才要返工。',
    '先聊聊你吧：为什么想做企划？之前做过什么，或者最近哪首歌、哪次宣伝让你觉得“这个企划有意思”？随便说，不用写成报告。不用急着交东西，先熟悉一下这里就好。',
  ];
}
function pushOnboarding(state, now) {
  const messages = onboardingMessagesFor(state).map(text => pushMessage(state, now, 'mentor', text, 'welcome', []));
  state.meta.onboardingAt = iso(now);
  if (!state.firstWeek || !state.firstWeek.active) state.firstWeek = emptyFirstWeek(true, iso(now));
  return messages;
}

function pushMessage(state, now, role, text, tag, sourceIds, sender) {
  const safeRole = role === 'user' ? 'user' : (role === 'colleague' ? 'colleague' : 'mentor');
  const message = {
    id: 'msg-' + (state.meta.nextMessageSeq++),
    role: safeRole,
    text: String(text).slice(0, 3000),
    at: iso(now),
    tag: (safeRole === 'mentor' || safeRole === 'colleague') && MESSAGE_TAGS.includes(tag) ? tag : null,
    ai: false,
    event: false,
    sender: safeRole === 'colleague' ? (textOf(sender, 40) || '同事') : null,
    webSources: [],
    sourceIds: safeRole === 'colleague' ? [] : (safeRole === 'mentor' && Array.isArray(sourceIds) ? [...new Set(sourceIds.filter(id => SOURCE_BY_ID[id]))].slice(0, 6) : []),
  };
  state.conversation.push(message);
  if (state.conversation.length > LIMITS.maxConversation) state.conversation = state.conversation.slice(-LIMITS.maxConversation);
  return message;
}


const STYLE_VOICE = {
  coach: {
    reaction: '先别急着改，我看完了。',
    question: '下一次你想先补哪一处？只挑一个就够。',
    reviewClosing: '慢慢来，先把一处改对。',
  },
  director: {
    reaction: '结论先放前面：',
    question: '下一版先改哪一处？别铺开，拿结果来。',
    reviewClosing: '按这个重点改，其他先别动。',
  },
  client: {
    reaction: '从投入产出看，我先看结果：',
    question: '如果预算只够保一样，你先保哪样？为什么？',
    reviewClosing: '下次先讲清你保了什么、放弃了什么。',
  },
};

function isOnboardingReply(state, text) {
  const cleaned = String(text || '').trim();
  if (cleaned.length < 4) return false;
  const lastMentor = state.conversation.slice().reverse().find(message => message.role === 'mentor');
  if (!lastMentor || lastMentor.tag !== 'welcome' || activeByUrgency(state).length) return false;
  if (/^(好|好的|收到|嗯|ok|okay|明白|了解|知道了|谢谢)[。.!！~～]*$/i.test(cleaned)) return false;
  if (/[?？]/.test(cleaned) || /^(为什么|怎么|如何|什么|哪|能不能|可以吗)/.test(cleaned)) return false;
  return true;
}

function addMenteeNote(state, now, text, source) {
  const clean = textOf(text, 600);
  if (!clean) return null;
  if (!state.mentee) state.mentee = emptyMentee();
  if (state.mentee.notes.length >= 6) state.mentee.notes.shift();
  const note = {
    id: 'mn-' + (state.meta.nextMenteeNoteSeq || 1), text: clean, at: iso(now),
    source: source === 'onboarding' ? 'onboarding' : 'self',
  };
  state.meta.nextMenteeNoteSeq = (state.meta.nextMenteeNoteSeq || 1) + 1;
  state.mentee.notes.push(note);
  state.mentee.updatedAt = iso(now);
  return note;
}

function isFirstWeekShadowAnswer(state, text) {
  const week = state.firstWeek;
  if (!week || !week.active || !week.shadow || week.shadow.status !== 'issued') return false;
  const cleaned = String(text || '').trim();
  if (cleaned.length < 12) return false;
  if (isHandoverRequest(cleaned)) return false;
  // Short chat commands or clarifying questions are not answers; longer reflections may legitimately mention 新闻/规则 etc.
  const shortCommand = cleaned.length < 80 && /(改期|延期|推迟|来不及|deadline|ddl|下一步|接下来|今天先|先做什么|做什么|汇报一下|进度|示范|没思路|没头绪)/i.test(cleaned);
  const shortQuestion = cleaned.length < 60 && /[?？]$/.test(cleaned) && !/(事实|判断|来源|核实)/.test(cleaned);
  return !shortCommand && !shortQuestion;
}

function finishFirstWeek(state, now, reason) {
  const week = state.firstWeek;
  if (!week) return null;
  week.active = false;
  week.finishedAt = iso(now);
  week.finishReason = reason;
  if (state.simulation) state.simulation.lastAt = iso(now);
  return week;
}

function shadowExerciseText(news) {
  const source = SOURCE_BY_ID[news.sourceId] || {};
  return '新人周的第一个小练习，不用写方案，也不打分。\n\n《' + news.title + '》\n' + news.date + ' · ' + (source.name || news.sourceName || '公开来源') + '\n\n就用这条公开动态，回我三样东西：\n1）三条事实（每条尽量带出处或日期）；\n2）一句你的判断，并说明它依赖哪条事实；\n3）一个你还想核实的问题。\n\n直接在对话里发给我，不用去工作台。';
}

function firstWeekTaskText(state, task) {
  const style = styleOf(state);
  const source = task.sourceSnapshot;
  return style.assignLead + ' 影子练习过了，给你第一个小交付。\n\n《' + task.title + '》\n'
    + (source ? '背景：' + source.title + '（' + source.date + '，' + (source.sourceName || '公开来源') + '）。\n' : '')
    + '这次是「选题速练」，预计 ' + task.estimatedMinutes + ' 分钟，DDL ' + fmtDue(Date.parse(task.dueAt)) + '。\n\n不用当大项目，先把角度、提纲和分发动作写清楚；写完去工作台提交，我按正常评审看。' + style.suffix;
}

function firstWeekRecapText(state, task, review) {
  const voice = STYLE_VOICE[state.mentorStyle] || STYLE_VOICE.coach;
  const shadow = state.firstWeek.shadow.answer ? state.firstWeek.shadow.answer.replace(/\s+/g, ' ').slice(0, 70) : '';
  return '新人第一周就到这里。' + (shadow ? '你影子练习里说的“' + shadow + '”，我记下了。' : '')
    + '第一个小交付《' + task.title + '》拿到 ' + review.total + ' 分，通过。下周开始按正常节奏来：任务会更完整，也可能有客户或同事临时加东西。' + voice.reviewClosing;
}

function shadowFeedbackText(state, text) {
  const voice = STYLE_VOICE[state.mentorStyle] || STYLE_VOICE.coach;
  const cleaned = String(text || '');
  const hasSource = /(来源|日期|官方|新闻|报道|公开|Billboard|Oricon|http)/i.test(cleaned);
  const hasJudgment = /(判断|我认为|我的判断|所以|说明|可能|我会|意味着)/.test(cleaned);
  const hasQuestion = /(核实|确认|疑问|问题|还想知道|想查)/.test(cleaned);
  let feedback = '我先不评分，只看三点：事实有没有出处、判断有没有超出事实、下一步还想核实什么。';
  if (!hasSource) feedback += ' 你这段里没看到具体来源或日期，把出处补到每条事实后面会更有说服力。';
  else feedback += ' 你把来源和日期带上了，这点对。';
  if (!hasJudgment) feedback += ' 判断再明确一点：用一句“所以我认为…”把结论说出来。';
  else feedback += ' 事实和判断分开写，这是好习惯。';
  if (!hasQuestion) feedback += ' 最后再补一个你想核实的问题，别急着把假设当结论。';
  return voice.shadowOpen + ' ' + feedback + ' 影子练习记下了；下一步的「第一个小交付」在卡片里，准备好了就领。';
}

function addTradeoffDecision(task, now, proposedDueAt, compromiseDueAt) {
  const open = task.decisions.some(decision => decision.status === 'open');
  if (open) return null;
  const beforeDueAt = task.dueAt;
  const decision = {
    id: 'dec-' + task.id + '-' + (task.decisions.length + 1), at: iso(now), by: '客户 · 佐藤',
    text: '客户想把首版从 ' + fmtDue(Date.parse(beforeDueAt)) + ' 提前到 ' + fmtDue(proposedDueAt) + '，但预算和工时不变。你只能保一样。',
    beforeDueAt, proposedDueAt: iso(proposedDueAt), compromiseDueAt: iso(compromiseDueAt),
    status: 'open', chosen: null, reason: '', chosenAt: null,
  };
  task.decisions.push(decision);
  if (task.decisions.length > 6) task.decisions = task.decisions.slice(-6);
  task.updatedAt = iso(now);
  return decision;
}

function buildInterviewQuestions(state, task) {
  const review = task.reviews.filter(item => item.passed).slice(-1)[0] || task.review || null;
  const source = task.sourceSnapshot;
  const decision = task.decisions.slice().reverse().find(item => item.status === 'resolved') || null;
  const improvement = review && review.improvements && review.improvements[0] ? review.improvements[0] : null;
  const options = { accept: '按新时间交，先保首发', compromise: '折中，争取中间时间', refuse: '带着理由回绝提前' };
  const third = decision
    ? '当时你选了「' + (options[decision.chosen] || decision.chosen) + '」，理由是什么？如果重来一次，你还会这么选吗？'
    : '这个方案里你做过最难的一个取舍是什么？放弃了什么，为什么？';
  return [
    '先用 60 秒介绍一下《' + task.title + '》：给谁看、为什么是现在、你最想让人记住哪一句？',
    (source ? '你的方案引用了《' + source.title + '》这条公开动态。' : '你的方案里最关键的一条事实或假设是什么？')
      + '如果它不成立，你准备怎么改？',
    third,
    (improvement ? '评审里提到「' + improvement + '」。如果预算或时间砍掉一半，你会先保哪一项、先改哪一处？' : '如果预算或时间砍掉一半，你会先保哪一项、先砍哪一项？为什么？'),
    '反过来，你有什么想问面试官的？',
  ];
}

function interviewFeedbackText(state, task, answers) {
  const voice = STYLE_VOICE[state.mentorStyle] || STYLE_VOICE.coach;
  const short = answers.map((answer, i) => ({ i, n: String(answer || '').trim().length })).filter(item => item.i < 4 && item.n > 0 && item.n < 30);
  const sourceAnswer = answers[1] || '';
  const tradeoffAnswer = answers[2] || '';
  const notes = [];
  if (short.length) notes.push('第 ' + short.slice(0, 3).map(item => item.i + 1).join('、') + ' 题答得偏短；面试官多半会继续追问，下次先给结论再补一条事实。');
  if (!/(来源|日期|事实|假设|公开|新闻|报道)/.test(sourceAnswer)) notes.push('第 2 题可以具体点出公开来源或假设，不要只说“我觉得”。');
  if (!/(取舍|放弃|先保|先砍|优先)/.test(tradeoffAnswer)) notes.push('第 3 题要把你放弃了什么说出来，取舍比漂亮的形容词更有说服力。');
  if (!notes.length) notes.push('几个回答都有了结论、依据和取舍，这个结构继续保持。');
  return '5 题答完了。' + notes.join(' ') + ' ' + voice.question;
}

function nextTodoId(state) {
  return 'td-' + (state.meta.nextTodoSeq++);
}

/* ------------------------------------------------------------------ */
/* Derived views                                                       */
/* ------------------------------------------------------------------ */

export function capabilityOf(state) {
  const reviewCount = state.tasks.reduce((sum, task) => sum + task.reviews.length, 0);
  const dims = RUBRIC.map(dim => {
    const scores = [];
    for (const task of state.tasks) {
      for (const review of task.reviews) {
        const found = review.dimensions.find(item => item.id === dim.id);
        if (found) scores.push(found.score);
      }
    }
    const avg = mean(scores);
    return { id: dim.id, label: dim.label, short: dim.short, value: avg === null ? null : Math.round(avg / 20 * 100), samples: scores.length };
  });
  const ranked = dims.filter(dim => dim.value !== null).sort((a, b) => b.value - a.value);
  const pick = dim => ({ id: dim.id, label: dim.label, short: dim.short, value: dim.value });
  return {
    dims,
    strengths: ranked.slice(0, 2).map(pick),
    weaknesses: ranked.slice(-2).reverse().map(pick),
    hasData: ranked.length > 0,
    reviewCount,
    quizAccuracy: state.quiz.attempts.length
      ? Math.round(state.quiz.attempts.filter(a => a.correct).length / state.quiz.attempts.length * 100)
      : null,
    quizAttempts: state.quiz.attempts.length,
  };
}

function taskProgress(task) {
  if (!task.todos.length) return 0;
  return task.todos.filter(todo => todo.done).length / task.todos.length;
}

function remainingMinutes(task) {
  const progress = taskProgress(task);
  return Math.max(10, Math.round(task.estimatedMinutes * (1 - progress)));
}

export function capacityOf(state, now) {
  const weeklyHours = state.profile ? state.profile.weeklyHours : 5;
  const capMin = Math.round(weeklyHours * 60);
  const weekStart = startOfWeek(now);
  const weekMs = 7 * DAY_MS;
  const weeks = [0, 1, 2].map(index => {
    const startMs = weekStart + index * weekMs;
    return {
      index, key: weekKeyOf(startMs), startMs, endMs: startMs + weekMs,
      startAt: iso(startMs), endAt: iso(startMs + weekMs),
      capacityMin: capMin, plannedMin: 0, tasks: [],
    };
  });
  let overdueMin = 0;
  const overdueTaskIds = [];
  for (const task of state.tasks) {
    if (task.status === 'passed') continue;
    const remaining = remainingMinutes(task);
    const dueMs = Date.parse(task.dueAt);
    if (!Number.isFinite(dueMs)) continue;
    if (dueMs <= now) {
      overdueMin += remaining;
      overdueTaskIds.push(task.id);
      continue;
    }
    const daysTotal = Math.max(1, Math.ceil((dueMs - now) / DAY_MS));
    const perDay = remaining / daysTotal;
    for (const week of weeks) {
      const from = Math.max(now, week.startMs);
      const to = Math.min(dueMs, week.endMs);
      if (to > from) {
        const minutes = Math.round(perDay * ((to - from) / DAY_MS));
        week.plannedMin += minutes;
        week.tasks.push({ id: task.id, title: task.title, minutes });
      }
    }
  }
  const labels = ['本周', '下周', '下下周'];
  for (let i = 0; i < weeks.length; i += 1) {
    const week = weeks[i];
    week.label = labels[i];
    week.ratio = capMin > 0 ? Math.round(week.plannedMin / capMin * 100) : 0;
    week.overloaded = week.plannedMin > capMin;
    delete week.startMs;
    delete week.endMs;
  }
  const suggestions = [];
  for (const week of weeks) {
    if (week.overloaded) {
      suggestions.push({ type: 'overload', weekKey: week.key, text: week.label + '已排 ' + week.plannedMin + ' 分钟，超过容量 ' + (week.plannedMin - week.capacityMin) + ' 分钟。可以对时段紧张的任务发起「DDL 协商」，或先拆分任务、把低优先级内容后移。' });
    }
  }
  if (overdueMin > 0) {
    suggestions.push({ type: 'overdue', text: '有 ' + overdueTaskIds.length + ' 项任务已逾期，约剩 ' + overdueMin + ' 分钟未完成。今天先处理它们，并在站会里说明新的完成时间。' });
  }
  if (!suggestions.length) {
    suggestions.push({ type: 'ok', text: '未来三周的容量安排合理：每周可投入 ' + weeklyHours + ' 小时，当前已排任务没有超载。' });
  }
  return { weeks, overdueMin, overdueTaskIds, overdueCount: overdueTaskIds.length, capMin, weeklyHours, suggestions };
}

function weeklyRange(state, startMs, endMs, now) {
  const inRange = value => {
    const t = typeof value === 'string' ? Date.parse(value) : NaN;
    return Number.isFinite(t) && t >= startMs && t < endMs;
  };
  const tasksCreated = state.tasks.filter(task => inRange(task.createdAt)).length;
  const reviewEntries = [];
  for (const task of state.tasks) for (const review of task.reviews) if (inRange(review.at)) reviewEntries.push({ task, review });
  const passedEntries = reviewEntries.filter(entry => entry.review.passed);
  const completedTaskIds = new Set(passedEntries.map(entry => entry.task.id));
  const completed = completedTaskIds.size;
  const studyMinutes = state.tasks.filter(task => completedTaskIds.has(task.id)).reduce((sum, task) => sum + task.estimatedMinutes, 0);
  const attempts = state.quiz.attempts.filter(a => inRange(a.at));
  const correct = attempts.filter(a => a.correct).length;
  const overdueCount = state.tasks.filter(task => task.status !== 'passed' && Date.parse(task.dueAt) < now).length;
  return {
    key: weekKeyOf(startMs), startAt: iso(startMs), endAt: iso(endMs),
    tasksCreated, submissions: reviewEntries.length, completed, studyMinutes,
    avgScore: reviewEntries.length ? Math.round(mean(reviewEntries.map(e => e.review.total))) : null,
    quizAttempts: attempts.length, quizCorrect: correct,
    quizAccuracy: attempts.length ? Math.round(correct / attempts.length * 100) : null,
    overdueCount,
  };
}

export function weeklyOf(state, now, offset = 0) {
  const startMs = startOfWeek(now) + offset * 7 * DAY_MS;
  return weeklyRange(state, startMs, startMs + 7 * DAY_MS, now);
}

export function reviewQueueOf(state, now) {
  const queue = [];
  for (const cardId of Object.keys(state.quiz.wrong)) {
    const rule = RULE_BY_ID[cardId];
    const entry = state.quiz.wrong[cardId];
    if (!rule || !entry) continue;
    queue.push({
      cardId, title: rule.title, category: rule.category, dueAt: iso(entry.dueAt), due: entry.dueAt <= now,
      reviewCount: entry.reviewCount, wrongCount: entry.wrongCount, intervalIndex: entry.intervalIndex,
    });
  }
  return queue.sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
}

function currentFocusId(state) {
  const capability = capabilityOf(state);
  if (capability.weaknesses.length > 0) return capability.weaknesses[0].id;
  const profile = state.profile;
  const role = profile ? ROLE_BY_ID[profile.roleId] : null;
  return role && FOCUS[role.defaultFocus] ? role.defaultFocus : 'insight';
}

export function buildView(state, now = Date.now()) {
  const capability = capabilityOf(state);
  const capacity = capacityOf(state, now);
  const weekly = weeklyOf(state, now);
  const prev = weeklyOf(state, now, -1);
  weekly.prevAvgScore = prev.avgScore;
  weekly.prevSubmissions = prev.submissions;
  weekly.prevCompleted = prev.completed;
  const overdue = [];
  const dueSoon = [];
  for (const task of state.tasks) {
    if (task.status === 'passed') continue;
    const dueMs = Date.parse(task.dueAt);
    if (dueMs < now) overdue.push({ id: task.id, title: task.title, dueAt: task.dueAt, minutes: remainingMinutes(task) });
    else if (dueMs - now <= 48 * 60 * 60 * 1000) dueSoon.push({ id: task.id, title: task.title, dueAt: task.dueAt, minutes: remainingMinutes(task) });
  }
  overdue.sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
  dueSoon.sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
  const dueReviews = reviewQueueOf(state, now);
  const alerts = [];
  if (overdue.length) alerts.push({ type: 'overdue', count: overdue.length, text: overdue.length + ' 项任务已逾期，今天先处理或协商 DDL。' });
  if (dueSoon.length) alerts.push({ type: 'dueSoon', count: dueSoon.length, text: dueSoon.length + ' 项任务将在 48 小时内到期。' });
  const dueReviewCount = dueReviews.filter(item => item.due).length;
  if (dueReviewCount) alerts.push({ type: 'review', count: dueReviewCount, text: dueReviewCount + ' 条错题到复习时间了，约 10 分钟。' });
  const overloadedWeeks = capacity.weeks.filter(week => week.overloaded);
  if (overloadedWeeks.length) alerts.push({ type: 'overload', count: overloadedWeeks.length, text: overloadedWeeks.map(w => w.label).join('、') + '的容量超载，去「容量规划」看看。' });
  const history = state.weeklyReviews
    .map(entry => {
      const startMs = dateKeyToMs(entry.weekKey);
      return { ...entry, metrics: weeklyRange(state, startMs, startMs + 7 * DAY_MS, now) };
    })
    .sort((a, b) => b.weekKey.localeCompare(a.weekKey))
    .slice(0, 12);
  const todayKey = localDateKey(now);
  return {
    now: iso(now), todayKey, capability, capacity,
    weekly, weeklyHistory: history,
    weeklySaved: state.weeklyReviews.find(entry => entry.weekKey === weekly.key) || null,
    todayStandup: state.standups.find(entry => entry.dateKey === todayKey) || null,
    reviewQueue: dueReviews, dueReviewCount, overdue, dueSoon, alerts,
    counts: {
      activeTasks: state.tasks.filter(t => t.status === 'active').length,
      defenseTasks: state.tasks.filter(t => t.status === 'defense').length,
      passedTasks: state.tasks.filter(t => t.status === 'passed').length,
      openTopics: state.topics.filter(t => !t.convertedTaskId).length,
    },
    focusId: currentFocusId(state),
  };
}

/* ------------------------------------------------------------------ */
/* Task assignment                                                     */
/* ------------------------------------------------------------------ */

function autoPickSource(state, directionId) {
  const used = new Set(state.tasks.map(task => task.sourceNewsId).filter(Boolean));
  const relevant = NEWS.filter(news => news.directionId === directionId);
  const fresh = relevant.filter(news => !used.has(news.id)).sort((a, b) => b.date.localeCompare(a.date) || b.relevance - a.relevance);
  if (fresh.length) return { news: fresh[0], topic: null };
  const openTopic = state.topics.find(topic => !topic.convertedTaskId && NEWS_BY_ID[topic.newsId] && NEWS_BY_ID[topic.newsId].directionId === directionId);
  if (openTopic) return { news: NEWS_BY_ID[openTopic.newsId], topic: openTopic };
  const openAny = state.topics.find(topic => !topic.convertedTaskId && NEWS_BY_ID[topic.newsId]);
  if (openAny) return { news: NEWS_BY_ID[openAny.newsId], topic: openAny };
  const oldest = relevant.sort((a, b) => a.date.localeCompare(b.date))[0] || NEWS[0];
  return { news: oldest, topic: null };
}

function chooseAutoKind(state) {
  const counts = { launch: 0, campaign: 0 };
  for (const task of state.tasks) if (counts[task.kind] !== undefined) counts[task.kind] += 1;
  return counts.launch <= counts.campaign ? 'launch' : 'campaign';
}

function revisitableRules(state, now) {
  const queue = reviewQueueOf(state, now);
  const soon = queue.filter(item => Date.parse(item.dueAt) <= now + DAY_MS);
  const rest = queue.filter(item => Date.parse(item.dueAt) > now + DAY_MS);
  return [...soon, ...rest].slice(0, 2).map(item => RULE_BY_ID[item.cardId]).filter(Boolean);
}

function buildTask(state, { now, kind, news, topic, topicId }) {
  const profile = requireProfile(state);
  const level = LEVEL_BY_ID[profile.levelId] || LEVELS[0];
  const role = ROLE_BY_ID[profile.roleId] || ROLE_BY_ID[0];
  const kindDef = KIND_BY_ID[kind] || KIND_BY_ID.campaign;
  const direction = DIRECTION_BY_ID[news.directionId] || DIRECTION_BY_ID[profile.directionId] || DIRECTION_BY_ID.release;
  const focusId = currentFocusId(state);
  const focusDef = FOCUS[focusId] || FOCUS.insight;
  const style = styleOf(state);
  let estimated = kindDef.minutes[level.depth] || kindDef.minutes.standard;
  if (focusId === 'delivery') estimated = Math.round(estimated * 1.1 / 5) * 5;
  estimated = clamp(estimated, 20, 240);
  const perDay = Math.max(15, profile.weeklyHours * 60 / 7 * 0.6);
  const dueDays = clamp(Math.ceil(estimated / perDay) + 1, 1, 14);
  const dueDate = new Date(now + dueDays * DAY_MS);
  dueDate.setHours(21, 0, 0, 0);
  if (dueDate.getTime() <= now) dueDate.setDate(dueDate.getDate() + 1);
  const dueMs = dueDate.getTime();
  const seq = state.meta.nextTaskSeq++;
  const id = 'task-' + seq;
  const revisitRules = revisitableRules(state, now);
  const revisitCardIds = revisitRules.map(rule => rule.id);
  const source = SOURCE_BY_ID[news.sourceId] || { name: news.sourceName || '公开来源', url: news.url || '' };
  const brief = [
    '训练对象：' + direction.label + ' / ' + role.label + ' / ' + level.label + '（每周可投入 ' + profile.weeklyHours + ' 小时）',
    '任务类型：' + kindDef.label + ' · 预计 ' + estimated + ' 分钟 · DDL ' + fmtDue(dueMs),
    '',
    '公开动态（' + news.date + '）：' + news.title,
    news.summary,
    '影响：' + news.impact,
    '可执行动作参考：' + news.actions.join('；'),
    source ? '公开来源：' + source.name + (source.url ? '（' + source.url + '）' : '') : '',
    '',
    '本次补强重点：' + focusDef.label + '——' + focusDef.todo,
  ].filter(line => line !== '').join('\n');
  const acceptance = [...kindDef.acceptance, focusDef.acceptance, '交付物末尾列出你引用的公开来源（名称、日期、口径）'];
  if (revisitRules.length) acceptance.push('任务中重现错题：' + revisitRules.map(rule => '《' + rule.title + '》').join('、') + '，并在方案中应用其要点');
  const todos = [
    { id: nextTodoId(state), text: '读完来源，在调研栏记下至少 3 条事实与出处', done: false, auto: true, todoKind: 'start' },
    { id: nextTodoId(state), text: '完成四阶段工作台并保存草稿', done: false, auto: true, todoKind: 'start' },
    { id: nextTodoId(state), text: '提交评审并完成答辩', done: false, auto: true, todoKind: 'start' },
  ];
  for (const rule of revisitRules) {
    todos.push({ id: nextTodoId(state), text: '重现错题《' + rule.title + '》：用自己的话说明要点并应用到方案中', done: false, auto: false, todoKind: 'revisit', revisitCardId: rule.id });
  }
  const styleTail = {
    coach: '建议先花 15 分钟读来源、做笔记，再动笔写洞察。',
    director: '不要堆长文。每一段都要有事实或判断，没有依据的话不要写。',
    client: '先想清楚给谁看、对方凭什么支持或购买，再谈创意。',
  }[style.id] || '';
  const note = style.assignLead + ' 这次是「' + kindDef.label + '」，预计 ' + estimated + ' 分钟，DDL 在 ' + fmtDue(dueMs) + '。我会重点看你的「' + focusDef.label + '」：' + focusDef.todo
    + (revisitRules.length ? ' 另外，把之前答错的《' + revisitRules.map(r => r.title).join('》《') + '》带进这次方案里。' : '') + ' ' + styleTail;
  const shortNewsTitle = news.title.length > 46 ? news.title.slice(0, 46) + '…' : news.title;
  const task = {
    id, seq,
    title: kindDef.label + '：' + shortNewsTitle,
    brief, kind: kindDef.id, directionId: direction.id, levelId: level.id, focusDimension: focusId,
    estimatedMinutes: estimated, dueAt: iso(dueMs), createdAt: iso(now), updatedAt: iso(now),
    status: 'active', sourceNewsId: news.id, sourceSnapshot: snapshotNews(news), sourceTopicId: topic ? topic.id : (topicId || null),
    assignmentNote: note, acceptance: [...new Set(acceptance)], todos,
    workbench: { research: '', insight: '', proposal: '', deliverable: '' },
    reviewRole: 'reviewer', revisitCardIds, revisitDone: [], splitAt: null,
    pending: null, review: null, reviews: [], versions: [], negotiation: [], changes: [], decisions: [], reflection: '',
  };
  state.tasks.push(task);
  if (state.tasks.length > LIMITS.maxTasks) state.tasks = state.tasks.slice(-LIMITS.maxTasks);
  if (topic) topic.convertedTaskId = id;
  return task;
}

/* ------------------------------------------------------------------ */
/* Review grading                                                      */
/* ------------------------------------------------------------------ */

const DIM_RULES = {
  insight: {
    field: 'insight',
    words: ['用户', '人群', '需求', '痛点', '场景', '动机', '障碍', '事实', '判断', '证据'],
    answerWords: ['用户', '场景', '痛点', '需求', '动机'],
    bonus: ['来源', '数据', '调研', '假设'],
  },
  strategy: {
    field: 'proposal',
    words: ['目标', '策略', '定位', '取舍', '优先', '预算', '指标', '节奏', '渠道', '商业', '投入', 'ROI', '竞品'],
    answerWords: ['取舍', '优先', '预算', '增量', '指标', '投入', '竞品', '差异'],
    bonus: ['目标', '指标'],
  },
  creative: {
    field: 'proposal',
    words: ['创意', '主题', '主张', '故事', '内容', '体验', '视觉', '互动', '共鸣', '记忆点', 'Big Idea', '活动'],
    answerWords: ['创意', '主张', '差异', '记忆', '故事', '体验'],
    bonus: ['用户', '洞察'],
  },
  delivery: {
    field: 'deliverable',
    words: ['时间表', '排期', '分工', '里程碑', '负责人', '风险', '预算', '资源', '验收', '复盘', '成本', '阶段', '周'],
    answerWords: ['排期', '里程碑', '负责人', '风险', '预算', '资源', '时间'],
    bonus: ['验收', '周', '阶段'],
  },
  compliance: {
    field: 'deliverable',
    words: ['来源', '依据', '公开', '数据', '合规', '版权', '授权', '隐私', '法规', '口径', '日期'],
    answerWords: ['来源', '依据', '授权', '合规', '数据', '口径', '公开'],
    bonus: ['http', '公开', '日期', '来源'],
  },
  defense: {
    field: null,
    words: ['因为', '所以', '验证', '假设', '证据', '判断', '取舍', '对照'],
    answerWords: ['依据', '假设', '验证', '权衡', '风险', '取舍', '指标', '数据'],
    bonus: ['如果', '那么', '验证', '对照'],
  },
};

const FOCUS_QUESTIONS = {
  insight: '你的目标用户是谁？请用一个具体场景说明她的真实痛点，以及这个判断依据哪条事实。',
  strategy: '请说明方案的优先级与取舍：为什么先做这件事？如果预算减半，你会砍掉什么？',
  creative: '你的核心创意主张是什么？它如何回应用户洞察？为什么目标人群会记住它？',
  delivery: '请给出实施排期、负责人和关键里程碑；你认为最大的执行风险是什么，如何应对？',
  compliance: '请指出方案中引用的关键数据来源与口径；有没有需要授权的素材、字体或 IP？',
  defense: '如果评审只记住一句话，你希望是哪一句？请用它重述方案，并给出一个验证方式。',
};

const ROLE_QUESTIONS = {
  boss: [
    '如果预算只能保留一半，你会砍掉哪一项？请说明取舍依据。',
    '这件事对业务的增量是什么？请给出一个可验证的指标和验证方式。',
  ],
  client: [
    '我为什么要选你的方案而不是竞品或别的做法？请用一句话说清差异，并给出证据。',
    '这套方案多久见效、需要我投入多少资源？请给出节奏与衡量方式。',
  ],
  reviewer: [
    '你的核心洞察依据哪条事实？如果这个假设不成立，方案要如何调整？',
    '请指出方案里最大的风险，并说明你的备选方案或止损条件。',
  ],
};

function buildChallenges(task, role) {
  const focusQuestion = FOCUS_QUESTIONS[task.focusDimension] || FOCUS_QUESTIONS.insight;
  const roleList = ROLE_QUESTIONS[role] || ROLE_QUESTIONS.reviewer;
  return [roleList[0], focusQuestion, roleList[1]];
}

function gradeReview(state, task, pending, answers, now) {
  const workbench = pending.workbenchSnapshot;
  const answersText = answers.join('\n');
  const style = styleOf(state);
  const level = LEVEL_BY_ID[task.levelId] || LEVELS[0];
  const proposalAndDeliverable = (workbench.proposal || '') + '\n' + (workbench.deliverable || '');
  const needsSoften = hasAny(proposalAndDeliverable, ABSOLUTE_WORDS) && !hasAny(proposalAndDeliverable, SOFTENING_WORDS);
  const matchedAbsolute = ABSOLUTE_WORDS.find(word => proposalAndDeliverable.includes(word)) || '';
  const undone = task.todos.filter(todo => !todo.done).length;
  const dimensions = [];
  for (const dim of RUBRIC) {
    const rule = DIM_RULES[dim.id];
    const primary = dim.id === 'defense' ? answersText : (workbench[rule.field] || '');
    const scope = dim.id === 'defense' ? answersText : primary + '\n' + answersText;
    let score = 6;
    score += Math.min(5, Math.floor(primary.trim().length / 60));
    score += Math.min(4, hitCount(scope, rule.words));
    score += Math.min(3, hitCount(answersText, rule.answerWords));
    if (hitCount(scope, rule.bonus) > 0) score += 2;
    if (dim.id === 'delivery') {
      if (task.todos.length && undone === 0) score += 1;
      else if (undone > 0) score -= 1;
    }
    if (dim.id === 'compliance' && needsSoften) score -= 4;
    dimensions.push({ id: dim.id, score: clamp(score, 2, 20), max: 20 });
  }
  const rawSum = dimensions.reduce((sum, d) => sum + d.score, 0);
  const total = Math.round(rawSum / (RUBRIC.length * 20) * 100);
  const threshold = clamp(level.passScore + style.passDelta, 50, 85);
  const passed = total >= threshold;
  const ranked = [...dimensions].sort((a, b) => b.score - a.score);
  const labelOf = id => (RUBRIC.find(dim => dim.id === id) || { label: id }).label;
  const strengths = ranked.filter(d => d.score >= 13).slice(0, 2).map(d => labelOf(d.id) + '：' + (FOCUS[d.id] ? FOCUS[d.id].praise : '表现扎实。'));
  if (!strengths.length && passed) strengths.push(labelOf(ranked[0].id) + '：' + (FOCUS[ranked[0].id] ? FOCUS[ranked[0].id].praise : '表现扎实。'));
  const improvements = [];
  for (const dim of [...dimensions].sort((a, b) => a.score - b.score)) {
    if (dim.score < 14) improvements.push(FOCUS[dim.id] ? FOCUS[dim.id].label + '：' + FOCUS[dim.id].improve : labelOf(dim.id) + '还需要加强。');
  }
  if (undone > 0) improvements.push('还有 ' + undone + ' 项待办未完成：下一步补齐执行排期，或说明为什么可以不做。');
  if (needsSoften) improvements.push('方案中出现需要谨慎的绝对化或效果承诺表述（如“' + matchedAbsolute + '”）。无依据时请改写为可验证的事实。');
  if (!hasAny(workbench.research || '', ['来源', 'http', '公开', '日期', '发布', '报告'])) improvements.push('调研还没有标注来源或日期，请补上公开出处，方便评审核对。');
  if (answers.some(answer => answer.trim().length < 40)) improvements.push('答辩回应偏短：下次尝试用“结论—依据—取舍—验证”的结构展开。');
  const uniqueImprovements = [...new Set(improvements)].slice(0, 5);
  if (!uniqueImprovements.length) uniqueImprovements.push('整体已达标。下一版可以把衡量指标、验证方式和备选方案写得更具体。');
  const comments = pending.questions.map((question, index) => {
    const answer = answers[index] || '';
    const hitsAnswer = hitCount(answer, ['依据', '因为', '数据', '来源', '取舍', '优先', '验证', '假设', '风险', '指标', '对照', '如果']);
    const comment = answer.trim().length >= 60 && hitsAnswer >= 2
      ? '回应切中要点，有依据，可以继续追问落地细节。'
      : answer.trim().length >= 30 ? '回应完整，但依据与取舍还可以更具体。' : '回应偏短，建议补充事实依据与取舍。';
    return { question: question.q, answer, comment };
  });
  return {
    id: 'rev-' + (state.meta.nextReviewSeq++),
    at: iso(now), round: task.reviews.length + 1, role: pending.role,
    total, threshold, passed, verdict: passed ? 'pass' : 'rework',
    dimensions, strengths, improvements: uniqueImprovements, answers: comments, versionId: null,
  };
}

/* ------------------------------------------------------------------ */
/* Chat, standup and review helpers                                    */
/* ------------------------------------------------------------------ */

function activeByUrgency(state) {
  return state.tasks.filter(task => task.status !== 'passed').sort((a, b) => {
    const rank = task => (task.status === 'defense' ? 0 : 1);
    return rank(a) - rank(b) || Date.parse(a.dueAt) - Date.parse(b.dueAt);
  });
}

function standupReply(state, now, blockers) {
  const style = styleOf(state);
  const tasks = activeByUrgency(state);
  const parts = [];
  if (!tasks.length) {
    parts.push('目前没有进行中的任务。' + style.assignLead + ' 点“请前辈布置任务”，根据你的方向和最近的公开动态领一道题，从最小的一步开始。');
  } else {
    const defense = tasks.find(task => task.status === 'defense');
    const overdue = tasks.find(task => task.status !== 'passed' && Date.parse(task.dueAt) < now);
    if (overdue) parts.push('先处理已经逾期的《' + overdue.title + '》（原 DDL ' + fmtDue(Date.parse(overdue.dueAt)) + '），今天给它一个明确的完成时间。');
    else if (defense) parts.push('《' + defense.title + '》已提交，今天先完成 ' + defense.pending.questions.length + ' 个答辩问题。');
    else {
      const next = tasks[0];
      const todo = next.todos.find(item => !item.done);
      parts.push('最近要做的是《' + next.title + '》，DDL ' + fmtDue(Date.parse(next.dueAt)) + '，预计还需约 ' + remainingMinutes(next) + ' 分钟'
        + (todo ? '；下一项待办是“' + todo.text + '”。' : '。'));
    }
  }
  const dueReviews = reviewQueueOf(state, now).filter(item => item.due);
  if (dueReviews.length) parts.push('另外，有 ' + dueReviews.length + ' 条错题到期，先去「规则与随堂测」做间隔复习，约 10 分钟。');
  if (blockers) parts.push('你写下的阻碍是“' + blockers.slice(0, 80) + '”。先把它拆成今天 20 分钟内能推进的一步；推进不了就发起 DDL 协商，写清理由和新的时间。');
  else parts.push('今天没有记录阻碍。推进中如果遇到卡点，及时写进站会，不要拖到 DDL 前。');
  return style.prefix + ' ' + parts.join(' ') + ' ' + style.suffix;
}

function chatReply(state, now, text) {
  const style = styleOf(state);
  const profile = state.profile;
  const lower = text.toLowerCase();
  const asks = (...words) => words.some(word => text.includes(word) || lower.includes(word));
  const capability = capabilityOf(state);
  const focusId = currentFocusId(state);
  const focusDef = FOCUS[focusId] || FOCUS.insight;
  const weekly = weeklyOf(state, now);
  if (state.firstWeek && state.firstWeek.active && !activeByUrgency(state).length && text.length <= 40 && asks('下一步', '接下来', '先做什么', '做什么', '汇报', '进度', '做到哪')) {
    const week = state.firstWeek;
    if (week.shadow.status === 'issued') return { text: '影子练习已经发在对话里了。直接把三条事实、一句判断和一个想核实的问题回给我，不用写完整方案。', tag: 'guide', sourceIds: [] };
    if (week.shadow.status === 'done') return { text: '影子练习记下了。下一步是第一个小交付：在左侧「新人第一周」里领一个「选题速练」，先写角度、提纲和分发动作。', tag: 'guide', sourceIds: [] };
    return { text: '新人周先不急着领大题。第一步是影子练习：在左侧「新人第一周」点「开始影子练习」，然后回我三条事实、一句判断和一个想核实的问题。', tag: 'guide', sourceIds: [] };
  }
  if (asks('汇报', '进度', '做到哪', '写到哪', '写完', '完成了')) {
    const progressTasks = activeByUrgency(state);
    if (!progressTasks.length) return { text: '目前没有在做的任务。要我现在交接一件的话，直接说“现在有新交接吗”。', tag: 'progress', sourceIds: [] };
    const lines = progressTasks.slice(0, 3).map((task, index) => {
      const todo = task.todos.find(item => !item.done);
      const due = Date.parse(task.dueAt);
      const done = task.todos.filter(item => item.done).length;
      return (index + 1) + '. 《' + task.title + '》：待办 ' + done + '/' + task.todos.length + '，DDL ' + fmtDue(due) + (due < now ? '（已逾期）' : '') + (task.status === 'defense' ? '，待答辩' : '') + (todo ? '。下一项：' + todo.text : '。待办已清完。');
    });
    return {
      text: '收到，先对一下进度：\n' + lines.join('\n') + '\n\n' + (progressTasks.length > 1 ? '先保最近的那个 DDL，其余往后排。' : '今天先推进下一项待办。') + '有卡点直接说；要我先搭个骨架就回“示范一下”。',
      tag: 'progress', sourceIds: [],
    };
  }
  if (asks('示范', '没思路', '没头绪', '不会写', '不会做', '想不出来', '给个思路', '搭个骨架', '举个例子', '先做一版', '教我一下', '不会下手')) {
    const demoTaskList = activeByUrgency(state);
    if (!demoTaskList.length) return { text: '现在还没有正在做的任务，我先没法对着题目示范。等新任务来了，或者点“请前辈布置任务”，我再给你搭骨架。', tag: 'guide', sourceIds: [] };
    return { text: demoForTask(state, demoTaskList[0]), tag: 'demo', sourceIds: [] };
  }
  if (asks('下一步', '接下来', '今天', '先做', '安排', '做什么', '计划')) {
    const tasks = activeByUrgency(state);
    let bodyText;
    if (!tasks.length) {
      bodyText = '你还没有进行中的任务。点“请前辈布置任务”，我会结合你的目标方向（' + (DIRECTION_BY_ID[profile.directionId] || { label: '' }).label + '）、练习记录与成长档案，出一道难度和时长都匹配的题。';
    } else {
      const task = tasks[0];
      const todo = task.todos.find(item => !item.done);
      if (task.status === 'defense') bodyText = '《' + task.title + '》已提交评审，先完成 ' + task.pending.questions.length + ' 个答辩问题，别急着改方案。';
      else if (Date.parse(task.dueAt) < now) bodyText = '先处理已逾期的《' + task.title + '》，原 DDL 是 ' + fmtDue(Date.parse(task.dueAt)) + '。今天先完成下一项待办' + (todo ? '：“' + todo.text + '”。' : '，并重新安排时间。') + ' 如果这周确实排不开，用「DDL 协商」告诉我理由。';
      else bodyText = '建议先推进《' + task.title + '》：DDL ' + fmtDue(Date.parse(task.dueAt)) + '，预计还需约 ' + remainingMinutes(task) + ' 分钟' + (todo ? '；下一项待办是“' + todo.text + '”。' : '。');
    }
    const dueCount = reviewQueueOf(state, now).filter(item => item.due).length;
    const reviewLine = dueCount ? ' 另外，有 ' + dueCount + ' 条错题到期，先花 10 分钟复习。' : '';
    return { text: style.prefix + ' ' + bodyText + reviewLine + ' ' + style.suffix, tag: 'guide', sourceIds: [] };
  }
  if (asks('动态', '行业', '新闻', '资讯', '新鲜事', '索尼最近')) {
    const relevant = NEWS.filter(news => news.directionId === profile.directionId).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 2);
    const list = relevant.length ? relevant : NEWS.slice(0, 2);
    const lines = list.map((news, i) => {
      const source = SOURCE_BY_ID[news.sourceId];
      return (i + 1) + '.《' + news.title + '》（' + news.date + '，' + (source ? source.name : '公开来源') + '）：' + news.impact + ' 可执行动作：' + news.actions[0] + '。';
    });
    return {
      text: '给你 ' + list.length + ' 条与你方向相关的公开动态，均已标注来源与日期：\n' + lines.join('\n') + '\n完整内容在「动态与选题」，可以一键转为任务或存入选题池。我只引用公开资料，不涉及任何内部信息。',
      tag: 'material', sourceIds: list.map(news => news.sourceId),
    };
  }
  if (asks('规则', '术语', '指标', '合规', '平台', '什么是', '讲解', '复习', '错题')) {
    const queue = reviewQueueOf(state, now);
    const dueQueue = queue.filter(item => item.due);
    let rule = null;
    for (const item of RULES) {
      if (text.includes(item.title.slice(0, 4))) { rule = item; break; }
    }
    if (!rule && dueQueue.length) rule = RULE_BY_ID[dueQueue[0].cardId];
    if (!rule) {
      const category = [
        { id: 'compliance', words: ['合规', '广告法', '隐私', '版权'] },
        { id: 'platform', words: ['平台', '审核', '达人'] },
        { id: 'metric', words: ['指标', 'ROI', 'CVR', 'CTR'] },
        { id: 'term', words: ['术语', 'brief', '品牌'] },
      ].find(item => asks(...item.words));
      rule = RULES.find(item => item.category === (category ? category.id : 'term')) || RULES[0];
    }
    const cite = rule.sourceIds.map(id => SOURCE_BY_ID[id]).filter(Boolean).map(source => source.name).join('、');
    const queueLine = queue.length ? ' 你目前有 ' + queue.length + ' 条错题在间隔复习队列里' + (dueQueue.length ? '，其中 ' + dueQueue.length + ' 条今天到期。' : '。') : '';
    return {
      text: '讲解《' + rule.title + '》：' + rule.summary + '\n要点：' + rule.points.map((p, i) => (i + 1) + ') ' + p).join('；') + '。\n依据：' + cite + '。这些是公开法规、通用方法或平台公开规则，不是索尼内部资料。' + queueLine,
      tag: 'knowledge', sourceIds: rule.sourceIds,
    };
  }
  if (asks('复盘', '成长', '进步', '弱', '强', '能力', '报告')) {
    const dimText = id => (RUBRIC.find(d => d.id === id) || { label: id }).label;
    const capText = capability.hasData
      ? '当前强项：' + (capability.strengths.length ? capability.strengths.map(d => d.label + '（' + d.value + '）').join('、') : '样本还少') + '；待补强：' + (capability.weaknesses.length ? capability.weaknesses.map(d => d.label).join('、') : '样本还少') + '。'
      : '还没有评审记录，完成一次提交与答辩后，我才能给出强项与弱点。';
    const weekText = '本周：完成任务 ' + weekly.completed + ' 项，提交评审 ' + weekly.submissions + ' 次' + (weekly.avgScore === null ? '' : '，平均 ' + weekly.avgScore + ' 分') + '；答题正确率 ' + (weekly.quizAccuracy === null ? '暂无' : weekly.quizAccuracy + '%') + '。';
    return { text: style.prefix + ' ' + capText + weekText + ' 完整的能力地图、每周成长报告和按月导出在「成长与作品」里。' + style.suffix, tag: 'progress', sourceIds: [] };
  }
  if (asks('ddl', '截止', '延期', '来不及', '时间', '协商')) {
    const tasks = activeByUrgency(state);
    const overdue = tasks.filter(task => Date.parse(task.dueAt) < now);
    const soon = tasks.filter(task => Date.parse(task.dueAt) >= now && Date.parse(task.dueAt) - now <= 3 * DAY_MS);
    const parts = [];
    if (overdue.length) parts.push('已逾期：' + overdue.map(task => '《' + task.title + '》（原 DDL ' + fmtDue(Date.parse(task.dueAt)) + '）').join('、') + '。');
    if (soon.length) parts.push('3 天内到期：' + soon.map(task => '《' + task.title + '》（' + fmtDue(Date.parse(task.dueAt)) + '）').join('、') + '。');
    if (!parts.length) parts.push('目前没有逾期或 3 天内到期的任务。');
    parts.push('如果确实排不开，直接回我具体时间，比如“延到周五晚上九点”或“改到 1 月 6 日 21:00”，我当场按协商规则答复；也可以在工作台的 DDL 卡片里改。');
    return { text: style.prefix + ' ' + parts.join(' ') + ' ' + style.suffix, tag: 'guide', sourceIds: [] };
  }
  // A new colleague answering the first-day question: keep the offline reply human
  // instead of jumping straight to a task checklist.
  if (isOnboardingReply(state, text)) {
    return {
      text: '谢谢你愿意说这些。我把你刚才说的先记进小档案了，以后会记得。为什么想做企划，这个念头先留着——之后我们会用具体的题去检验它。先不用急着证明自己；等我看到你的第一次作答，再告诉你先补哪一块更划算。',
      tag: 'guide', sourceIds: [], onboardingReply: true,
    };
  }
  const tasks = activeByUrgency(state);
  const nextTask = tasks[0];
  const suggestion = nextTask
    ? '接着推进《' + nextTask.title + '》：先写 3 条有来源的事实，再写洞察。'
    : '还没有任务的话，点“请前辈布置任务”，我会结合公开动态和你的成长档案出一道匹配的题。';
  return {
    text: style.prefix + ' 你现在的补强重点是「' + focusDef.label + '」。' + focusDef.todo + ' ' + suggestion + ' ' + style.suffix,
    tag: 'guide', sourceIds: [],
  };
}

function reviewMessage(state, task, review) {
  const voice = STYLE_VOICE[state.mentorStyle] || STYLE_VOICE.coach;
  const headline = '评审完成：' + review.total + '/100（通过线 ' + review.threshold + '），' + (review.passed ? '通过。' : '需要再打磨一版。');
  const strength = review.strengths[0] ? ' 亮点：' + review.strengths[0] : '';
  const next = review.improvements[0] ? ' 下一步先只改这一处：' + review.improvements[0] : '';
  return voice.reaction + ' ' + headline + strength + next + ' '
    + (review.passed ? '把这次复盘写下来，再把下一题提上日程。' : '改完后再提交，我会看第二版的变化。') + ' ' + voice.question;
}

function applyReviewOutcome(state, task, pending, answers, now) {
  const review = gradeReview(state, task, pending, answers, now);
  const version = {
    id: 'ver-' + (state.meta.nextVersionSeq++),
    at: iso(now), round: review.round, role: pending.role, label: '第 ' + review.round + ' 版',
    workbench: clone(pending.workbenchSnapshot),
    answers: pending.questions.map((q, i) => ({ question: q.q, answer: answers[i] || '' })),
    reviewId: review.id, total: review.total,
  };
  task.versions.push(version);
  if (task.versions.length > LIMITS.maxVersions) task.versions = task.versions.slice(-LIMITS.maxVersions);
  task.reviews.push(review);
  if (task.reviews.length > LIMITS.maxTaskReviews) task.reviews = task.reviews.slice(-LIMITS.maxTaskReviews);
  task.review = review;
  review.versionId = version.id;
  task.pending = null;
  task.status = review.passed ? 'passed' : 'active';
  task.updatedAt = iso(now);
  if (review.passed) {
    for (const cardId of task.revisitCardIds) {
      const entry = state.quiz.wrong[cardId];
      if (!entry) continue;
      entry.reviewCount += 1;
      entry.intervalIndex += 1;
      if (entry.reviewCount >= INTERVALS.length) delete state.quiz.wrong[cardId];
      else {
        entry.dueAt = now + INTERVALS[Math.min(entry.intervalIndex, INTERVALS.length - 1)] * DAY_MS;
        entry.lastReviewedAt = iso(now);
      }
    }
  }
  pushMessage(state, now, 'mentor', reviewMessage(state, task, review), 'review', []);
  if (review.passed && state.firstWeek && state.firstWeek.active && state.firstWeek.mini.taskId === task.id) {
    state.firstWeek.mini.status = 'passed';
    state.firstWeek.mini.passedAt = iso(now);
    const recap = firstWeekRecapText(state, task, review);
    finishFirstWeek(state, now, 'mini');
    pushMessage(state, now, 'mentor', recap, 'firstweek', []);
  }
  return review;
}

/* ------------------------------------------------------------------ */
/* Natural work handover: scheduling, role relays, pressure changes     */
/* ------------------------------------------------------------------ */

function isHandoverRequest(text) {
  const value = String(text || '');
  return /(有新|有没有新|有什么新|来点新|来(个|点|道)?新|给(我|点|个)).{0,8}(交接|任务|活|安排)/.test(value)
    || /(现在|今天|最近|手头).{0,8}(有什么|有啥|有).{0,8}(交接|安排|新活|新任务)/.test(value)
    || (/(交接|安排工作|分配任务|派活)/.test(value) && /(现在|来吧|给我|有没有|可以|开始|有吗)/.test(value));
}

function parseChineseNumber(raw) {
  if (/^\d+$/.test(raw)) return Number(raw);
  const digits = { '零': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
  if (raw === '十') return 10;
  if (raw.length === 0 || raw.length > 3) return null;
  if (raw.length === 1) return Object.prototype.hasOwnProperty.call(digits, raw) ? digits[raw] : null;
  if (raw[0] === '十') {
    const rest = digits[raw[1]];
    return raw.length === 2 && rest !== undefined ? 10 + rest : null;
  }
  if (raw[1] === '十') {
    const tens = digits[raw[0]];
    const ones = raw[2] ? digits[raw[2]] : 0;
    return tens !== undefined && ones !== undefined ? tens * 10 + ones : null;
  }
  return null;
}

/** Parse a natural-language new DDL ("延到周五晚上九点", "改到 1 月 6 日 21:00"). */
function parseRequestedDue(text, now) {
  const source = String(text || '');
  const todayStart = startOfDay(now);
  let year = null;
  let month = null;
  let day = null;
  let match = source.match(/(20\d{2})\s*[年\/\-.]\s*(\d{1,2})\s*[月\/\-.]\s*(\d{1,2})\s*日?/);
  if (match) {
    year = Number(match[1]); month = Number(match[2]); day = Number(match[3]);
  }
  if (year === null) {
    match = source.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?/);
    if (match) {
      const nowDate = new Date(now);
      year = nowDate.getFullYear(); month = Number(match[1]); day = Number(match[2]);
      const candidate = new Date(year, month - 1, day, 23, 59, 0, 0);
      if (candidate.getTime() < now) year += 1;
    }
  }
  if (year === null) {
    const relative = [['大后天', 3], ['后天', 2], ['明天', 1], ['明晚', 1], ['今天', 0], ['今晚', 0]];
    for (const [word, add] of relative) {
      if (source.includes(word)) {
        const d = new Date(now);
        d.setDate(d.getDate() + add);
        year = d.getFullYear(); month = d.getMonth() + 1; day = d.getDate();
        break;
      }
    }
  }
  if (year === null) {
    const weekMatch = source.match(/(下(?:个)?|本|这)?\s*(?:周|星期)([一二三四五六日天])/);
    if (weekMatch) {
      const map = { '日': 0, '天': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6 };
      const target = map[weekMatch[2]];
      const nextWeek = !!(weekMatch[1] && weekMatch[1].startsWith('下'));
      const base = startOfWeek(now) + (nextWeek ? 7 * DAY_MS : 0);
      let candidate = new Date(base + ((target + 6) % 7) * DAY_MS);
      if (!nextWeek && dateKeyToMs(localDateKey(candidate.getTime())) < todayStart) candidate = new Date(candidate.getTime() + 7 * DAY_MS);
      year = candidate.getFullYear(); month = candidate.getMonth() + 1; day = candidate.getDate();
    }
  }
  if (year === null) return null;
  let hour = 21;
  let minute = 0;
  let timeMatch = source.match(/(\d{1,2})\s*[:：]\s*(\d{2})/);
  if (timeMatch) {
    hour = Number(timeMatch[1]); minute = Number(timeMatch[2]);
  } else {
    timeMatch = source.match(/(上午|早上|中午|下午|晚上|傍晚)?\s*(\d{1,2}|[一二两三四五六七八九十]{1,3})\s*[点时](?:\s*([0-5]?\d|[一二三四五六七八九十]{1,3})\s*分?|\s*半)?/);
    if (timeMatch) {
      const parsedHour = parseChineseNumber(timeMatch[2]);
      if (parsedHour !== null) {
        let parsedMinute = 0;
        if (timeMatch[3] === '半') parsedMinute = 30;
        else if (timeMatch[3]) {
          const maybe = parseChineseNumber(timeMatch[3]);
          if (maybe !== null) parsedMinute = maybe;
        }
        let h = parsedHour;
        const prefix = timeMatch[1] || '';
        if (['下午', '晚上', '傍晚'].includes(prefix) && h < 12) h += 12;
        else if (prefix === '中午' && h < 11) h += 12;
        if (h >= 24) h = h % 24;
        hour = h; minute = parsedMinute;
      }
    }
  }
  const d = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return d.getTime();
}

function negotiateTaskDue(state, task, requested, reason, now) {
  if (task.status === 'passed') throw new StudioError('task_passed', '这个任务已经通过评审，不需要再协商 DDL。');
  if (!Number.isFinite(requested)) throw new StudioError('invalid_due', '请选择有效的新 DDL。');
  const current = Date.parse(task.dueAt);
  if (requested <= Math.max(current, now) + 60 * 60 * 1000) throw new StudioError('invalid_due', '新的 DDL 需要晚于当前时间和当前 DDL。');
  if (requested > now + 62 * DAY_MS) throw new StudioError('invalid_due', '一次协商最多安排到未来 60 天内，先把目标拆小一点。');
  const cleanReason = textOf(reason, LIMITS.reasonMax);
  if (cleanReason.length < 6) throw new StudioError('invalid_reason', '请写下至少 6 个字的理由，方便前辈判断。');
  const extensionDays = Math.max(1, Math.ceil((requested - current) / DAY_MS));
  const styleId = state.mentorStyle;
  const capacity = capacityOf(state, now);
  const overloadedSoon = capacity.weeks.some(week => week.overloaded);
  const businessWords = ['客户', '验收', '质量', '交付', '评审', '调研', '用户', '数据', '节点', '资源'];
  let accept = false;
  let counterMs = null;
  let why = '';
  if (styleId === 'coach') {
    if (extensionDays <= 7 || cleanReason.length >= 16) accept = true;
    else { counterMs = Math.max(current, now) + Math.min(extensionDays, 3) * DAY_MS; why = '这次延期不多，先把理由写得更具体，或先接受一个小幅调整。'; }
  } else if (styleId === 'director') {
    if ((overloadedSoon && extensionDays <= 7) || (extensionDays <= 4 && cleanReason.length >= 12)) accept = true;
    else { counterMs = Math.max(current, now) + Math.min(Math.max(1, Math.floor(extensionDays / 2)), 2) * DAY_MS; why = '延期不是默认选项。先用拆分和取舍解决，我只能给到更小的调整。'; }
  } else {
    if (extensionDays <= 7 && hasAny(cleanReason, businessWords)) accept = true;
    else { counterMs = Math.max(current, now) + Math.min(Math.max(1, Math.floor(extensionDays / 2)), 1) * DAY_MS; why = '我需要看到这对交付质量或业务结果的具体影响，否则只能接受小幅调整。'; }
  }
  const counterAt = accept ? null : Math.max(counterMs, now + DAY_MS);
  const entry = {
    id: 'ng-' + (state.meta.nextNegotiationSeq++),
    at: iso(now), requestedDueAt: iso(requested), reason: cleanReason, accepted: accept,
    counterDueAt: counterAt === null ? null : iso(counterAt),
    response: accept
      ? styleOf(state).prefix + ' 理由成立，DDL 调整到 ' + fmtDue(requested) + '。请同步更新你的排期与拆分。'
      : styleOf(state).prefix + ' ' + why + ' 建议日期：' + fmtDue(counterAt) + '。',
    status: accept ? 'accepted' : 'countered',
  };
  if (accept) task.dueAt = iso(requested);
  task.negotiation.push(entry);
  if (task.negotiation.length > LIMITS.maxNegotiations) task.negotiation = task.negotiation.slice(-LIMITS.maxNegotiations);
  task.updatedAt = iso(now);
  return entry;
}

function pickColleague(rng, focusId) {
  const pools = {
    insight: ['客户 · 佐藤', '企划 · 森'],
    strategy: ['客户 · 佐藤', '营业 · 铃木'],
    creative: ['设计 · 阿岚', '映像 · 江口'],
    delivery: ['宣伝 · 高桥', '制作 · 山本'],
    compliance: ['法务 · 陈', '宣伝 · 高桥'],
    defense: ['评审 · 中村', '客户 · 佐藤'],
  };
  const pool = pools[focusId] || pools.insight;
  return pool[Math.floor(rng() * pool.length) % pool.length];
}

/** A brief, concrete scaffold rather than a finished answer. */
function demoForTask(state, task) {
  const focusId = FOCUS[task.focusDimension] ? task.focusDimension : 'insight';
  const stage = STAGES.slice().sort((a, b) => (task.workbench[a.id] || '').trim().length - (task.workbench[b.id] || '').trim().length)[0] || STAGES[0];
  const examples = {
    insight: '① 人群：别写“年轻人”，只写一个具体场景，比如“下班地铁上，只想听一首熟悉的副歌”。\n② 事实：从调研里挑一条有来源的数字或动作，注明来源与日期。\n③ 洞察句：“在【场景】里，TA 最在意的是【阻碍】；因为【公开事实】，所以这次先提供【一个具体价值】。”',
    strategy: '① 目标：只留一个主目标（例如“首月把收藏率做到 X”）。\n② 约束：预算、人手、时间三条限制，再补一句“所以不能做什么”。\n③ 取舍：写两个可选路径，各写“先做什么 / 放弃什么 / 怎么验证”。',
    creative: '主题句：“把【公开事实或艺人动作】翻译成听众能立刻感知的一个场景。”\n主张句：“让【目标听众】在【具体场景】里，优先【一个行为】。”\n支撑句：“它来自【来源 + 日期】。”\n先把三个【】换成这道题的内容，再压成不超过 30 字的一句话。',
    delivery: '交付物先搭表头：阶段 / 时间 / 负责人或角色 / 产出 / 验收指标。\n填三行就够：预热、发行日、续推期。\n表格下面补三行：预算上限、最大风险及应对、触发止损的条件；日期和指标回到公开来源核对。',
    compliance: '事实：____（谁发布、哪天、什么口径）。\n判断：____（依赖哪条事实，还缺什么证据）。\n合规：____（有没有绝对化表述、素材/版权/隐私风险，需要谁的授权）。\n先把方案里最关键的一条数字填进这三行，写不出来就说明还缺依据。',
    defense: '“我的结论是【一句话】。依据是【公开来源 + 日期】。我放弃【一个选项】，因为【约束或取舍】。如果【反证条件】出现，我会改为【备选动作】，并用【指标】验证。”\n把这三句说顺，再补一句你最大的风险。',
  };
  const focus = FOCUS[focusId] || FOCUS.insight;
  return '我先搭一个骨架，不替你写完；你接着往下做。\n\n针对《' + task.title + '》的「' + focus.label + '」，我先示范到「' + stage.label + '」这一步：\n\n' + (examples[focusId] || examples.insight) + '\n\n写完先自己检查：每一条判断能不能指回一条公开来源？';
}

function handoverMessageFor(state, task, rng) {
  const style = styleOf(state);
  const source = task.sourceSnapshot;
  const next = task.todos.find(todo => !todo.done);
  const leads = ['来，新活。', '临时插一件，我直接交接给你。', '这边有个新任务，你先接住。'];
  return style.assignLead + ' ' + leads[Math.floor(rng() * leads.length)] + '\n\n《' + task.title + '》\n'
    + (source ? '背景：' + source.title + '（' + source.date + '，' + (source.sourceName || '公开来源') + '）。\n' : '')
    + '交付：' + task.acceptance.slice(0, 2).join('；') + '。\nDDL：' + fmtDue(Date.parse(task.dueAt)) + '，预计 ' + task.estimatedMinutes + ' 分钟。\n\n先做：' + (next ? next.text : '通读任务书') + '。排不开就现在回我，别拖到截止前。';
}

function checkinMessageFor(state, task, now, rng) {
  const style = styleOf(state);
  const relay = pickColleague(rng, task.focusDimension);
  const undone = task.todos.filter(todo => !todo.done);
  const todo = undone[0];
  const stage = STAGES.slice().sort((a, b) => (task.workbench[a.id] || '').trim().length - (task.workbench[b.id] || '').trim().length)[0] || STAGES[0];
  return style.prefix + ' ' + relay + '刚来问我《' + task.title + '》的进度。现在 DDL 是 ' + fmtDue(Date.parse(task.dueAt)) + '，你还有 ' + undone.length + ' 项待办没勾'
    + (todo ? '，下一项是“' + todo.text + '”' : '') + '。我先看「' + stage.label + '」这一段。\n\n收工前回我一句：今天能推到哪一步？卡住了就说卡在哪；要我先搭个骨架，直接回我“示范一下”。' + style.suffix;
}

function createHandoverTask(state, now) {
  const picked = autoPickSource(state, state.profile.directionId);
  if (!picked || !picked.news) return null;
  return buildTask(state, { now, kind: chooseAutoKind(state), news: picked.news, topic: picked.topic });
}

/**
 * Run one in-site handover event. Automatic calls require enabled + due;
 * manual calls are always allowed so the user can ask "现在有新交接吗".
 */
function runSimulationEvent(state, now, manual, options) {
  const profile = requireProfile(state);
  const simulation = state.simulation;
  const dueAt = nextHandoverAt(state);
  if (!manual) {
    if (!simulation.enabled) return { ran: false, reason: 'paused' };
    if (dueAt !== null && now < dueAt) return { ran: false, reason: 'not_due', nextAt: iso(dueAt) };
  }
  const rng = simulationRng(state, 'event');
  const tasks = activeByUrgency(state);
  const style = styleOf(state);
  let kind = 'checkin';
  let tag = 'checkin';
  let pressureKind = null;
  let taskId = null;
  let createdTaskId = null;
  let messageText = '';
  let sourceIds = [];
  const beforeMessages = [];
  const addChange = (task, changeKind, by, text, beforeDueAt, afterDueAt) =>
    appendTaskChange(task, now, changeKind, by, text, beforeDueAt, afterDueAt);

  const defenseTask = tasks.find(task => task.status === 'defense');
  const overdueTask = tasks.find(task => Date.parse(task.dueAt) < now);
  if (defenseTask) {
    kind = 'checkin'; tag = 'checkin'; taskId = defenseTask.id;
    messageText = style.prefix + ' 你交上来的《' + defenseTask.title + '》还没有答辩。先别开新坑：今天把 ' + defenseTask.pending.questions.length + ' 个追问答完，答完我再给你下一件。' + style.suffix;
  } else if (overdueTask) {
    kind = 'checkin'; tag = 'checkin'; taskId = overdueTask.id;
    messageText = style.prefix + ' 《' + overdueTask.title + '》的 DDL（' + fmtDue(Date.parse(overdueTask.dueAt)) + '）已经过了，我还没看到更新。先回我一句：今天什么时候能给我一版？如果排不开，直接说新的日期，我们按改期规则来。' + style.suffix;
  } else if (!tasks.length) {
    const created = createHandoverTask(state, now);
    if (created) {
      kind = 'handover'; tag = 'handover'; taskId = created.id; createdTaskId = created.id;
      messageText = handoverMessageFor(state, created, rng);
      sourceIds = created.sourceSnapshot && created.sourceSnapshot.sourceId ? [created.sourceSnapshot.sourceId] : [];
    } else {
      kind = 'checkin'; tag = 'checkin';
      messageText = '我这边暂时没有新的公开动态可以交接；你先把手头的任务往前推一步，我下一次再来。';
    }
  } else if (manual && options && options.preferHandover) {
    const currentActive = tasks.filter(task => task.status === 'active');
    const currentLoad = tasks.reduce((sum, task) => sum + remainingMinutes(task), 0);
    const capacityMin = profile.weeklyHours * 60;
    const canAdd = currentActive.length < 2 && state.tasks.length < LIMITS.maxTasks - 1 && currentLoad < capacityMin * 0.85;
    if (canAdd) {
      const created = createHandoverTask(state, now);
      if (created) {
        kind = 'handover'; tag = 'handover'; taskId = created.id; createdTaskId = created.id;
        messageText = handoverMessageFor(state, created, rng);
        sourceIds = created.sourceSnapshot && created.sourceSnapshot.sourceId ? [created.sourceSnapshot.sourceId] : [];
      } else {
        kind = 'checkin'; tag = 'checkin';
        messageText = checkinMessageFor(state, tasks[0], now, rng); taskId = tasks[0].id;
      }
    } else {
      const target = currentActive[0] || tasks[0];
      kind = 'checkin'; tag = 'checkin'; taskId = target.id;
      messageText = style.prefix + ' 现在手头还有 ' + currentActive.length + ' 件在推，我先不往你桌上堆新活了。把《' + target.title + '》的 DDL（' + fmtDue(Date.parse(target.dueAt)) + '）守住，交掉一版之后我们再加下一件。要我先帮你排优先级，直接说“今天先做什么”。' + style.suffix;
    }
  } else {
    const roll = rng();
    const pressureChance = SIMULATION_PRESSURE[simulation.pace] || 0.25;
    const active = tasks.filter(task => task.status === 'active');
    const activeLoad = tasks.reduce((sum, task) => sum + remainingMinutes(task), 0);
    const weeklyCapacity = profile.weeklyHours * 60;
    const canTake = tasks.length === 1 && activeLoad < weeklyCapacity * 0.6 && state.tasks.length < LIMITS.maxTasks - 1 && active.length > 0;
    const expediteCandidates = active.filter(task => Date.parse(task.dueAt) - now > 36 * 60 * 60 * 1000);
    const pressureCool = !simulation.lastPressureAt || now - Date.parse(simulation.lastPressureAt) > 30 * 60 * 60 * 1000;
    const canPressure = pressureCool && active.length > 0 && (expediteCandidates.length > 0 || active.some(task => task.todos.length < 40));
    if (canPressure && roll < pressureChance) {
      kind = 'pressure'; tag = 'pressure'; pressureKind = 'expedite';
      // Sometimes the client does not change the date behind your back: they ask, and you decide.
      const tradeoffCandidates = expediteCandidates.filter(task => !task.decisions.some(decision => decision.status === 'open'));
      const tradeoffTarget = tradeoffCandidates.length ? tradeoffCandidates[Math.floor(rng() * tradeoffCandidates.length) % tradeoffCandidates.length] : null;
      let handled = false;
      if (tradeoffTarget && rng() < 0.42) {
        const dueMs = Date.parse(tradeoffTarget.dueAt);
        const proposed = Math.max(now + 12 * 60 * 60 * 1000, dueMs - (rng() < 0.5 ? DAY_MS : 1.5 * DAY_MS));
        const compromise = Math.max(now + 12 * 60 * 60 * 1000, Math.round((dueMs + proposed) / 2 / (60 * 60 * 1000)) * 60 * 60 * 1000);
        const decision = addTradeoffDecision(tradeoffTarget, now, proposed, compromise);
        if (decision) {
          pressureKind = 'tradeoff'; handled = true; taskId = tradeoffTarget.id;
          beforeMessages.push({ sender: '客户 · 佐藤', text: '首版能不能提前到 ' + fmtDue(proposed) + '？我们想先看到方向，再决定后面的资源。预算和这边的人手没变。' });
          messageText = '佐藤刚来问首版能不能提前到 ' + fmtDue(proposed) + '。预算和人手都不加，我没有替你答应。\n\n你只能保一样：按新时间交、带上理由回绝提前，或者争取一个中间时间。去《' + tradeoffTarget.title + '》的 DDL 卡里选一个，并写清理由；选完我按你的决定改 DDL。';
        } else {
          pressureKind = 'expedite';
        }
      }
      if (!handled) {
        let target = expediteCandidates.length ? expediteCandidates[Math.floor(rng() * expediteCandidates.length) % expediteCandidates.length] : null;
        let useExpedite = !!target && rng() < 0.6;
        if (useExpedite) {
          const dueMs = Date.parse(target.dueAt);
          const beforeDue = target.dueAt;
          const newDue = Math.max(now + 12 * 60 * 60 * 1000, dueMs - (rng() < 0.5 ? DAY_MS : 1.5 * DAY_MS));
          if (dueMs - newDue < 6 * 60 * 60 * 1000) useExpedite = false;
          if (useExpedite) {
            const relay = '客户 · 佐藤';
            const next = target.todos.find(todo => !todo.done);
            target.dueAt = iso(newDue);
            addChange(target, 'expedite', relay, '客户要求首版提前到 ' + fmtDue(newDue), beforeDue, target.dueAt);
            taskId = target.id;
            beforeMessages.push({ sender: relay, text: '首版想提前到 ' + fmtDue(newDue) + '，想先看到方向再定后续资源。能按这个时间给一版吗？' });
            messageText = '佐藤刚来提了提前，我先按 ' + fmtDue(newDue) + ' 把《' + target.title + '》的 DDL 改了。先保住「' + (next ? next.text : '当前阶段') + '」；如果确实排不开，直接回我理由，我按改期协商的规则处理。';
          }
        }
        if (!useExpedite) {
          pressureKind = 'scope';
          const candidates = active.filter(task => task.todos.length < 40);
          target = candidates.length ? candidates[Math.floor(rng() * candidates.length) % candidates.length] : null;
          if (target) {
            const relay = rng() < 0.5 ? '设计 · 阿岚' : '宣伝 · 高桥';
            const newRequirements = [
              '补一页目标听众与收听场景的一句话说明', '补一页同类案例或竞品对照',
              '补一张首周节奏与渠道分工表', '补一条可验证指标与数据口径', '写一个预算减半的备选方案',
            ];
            const requirement = newRequirements[Math.floor(rng() * newRequirements.length) % newRequirements.length];
            target.todos.push({ id: nextTodoId(state), text: '客户新增：' + requirement, done: false, auto: false, todoKind: 'change' });
            addChange(target, 'scope', relay, '临时增加要求：' + requirement, target.dueAt, target.dueAt);
            taskId = target.id;
            beforeMessages.push({ sender: relay, text: relay === '设计 · 阿岚' ? '这版我先说一个落地问题：' + requirement + '。方便补一下吗？不然我这边图排不完。' : '宣伝这边追加一个请求：' + requirement + '。先补上，后面投流要用。' });
            messageText = relay + '刚提了一个要求：' + requirement + '。我把它加进了《' + target.title + '》的待办，DDL 仍是 ' + fmtDue(Date.parse(target.dueAt)) + '。这会挤占你的排期；如果做不完，直接回我理由申请改期，别自己硬扛。';
          } else {
            kind = 'checkin'; tag = 'checkin'; pressureKind = null;
            messageText = checkinMessageFor(state, tasks[0], now, rng);
            taskId = tasks[0].id;
          }
        }
      }
    } else if (canTake && roll < pressureChance + 0.22) {
      const created = createHandoverTask(state, now);
      if (created) {
        kind = 'handover'; tag = 'handover'; taskId = created.id; createdTaskId = created.id;
        messageText = handoverMessageFor(state, created, rng);
        sourceIds = created.sourceSnapshot && created.sourceSnapshot.sourceId ? [created.sourceSnapshot.sourceId] : [];
      } else {
        kind = 'checkin'; tag = 'checkin'; pressureKind = null;
        messageText = checkinMessageFor(state, tasks[0], now, rng); taskId = tasks[0].id;
      }
    } else if (active.length && roll < pressureChance + 0.22 + 0.17) {
      const target = active[Math.floor(rng() * active.length) % active.length];
      kind = 'demo'; tag = 'demo'; taskId = target.id;
      messageText = demoForTask(state, target);
    } else {
      const target = active.length ? active[Math.floor(rng() * active.length) % active.length] : tasks[0];
      kind = 'checkin'; tag = 'checkin'; taskId = target.id;
      messageText = checkinMessageFor(state, target, now, rng);
    }
  }

  simulation.seq = (simulation.seq || 0) + 1;
  simulation.lastAt = iso(now);
  simulation.lastKind = kind;
  if (kind === 'pressure') simulation.lastPressureAt = iso(now);
  const colleagueMessages = beforeMessages.map(item => pushMessage(state, now, 'colleague', item.text, 'pressure', [], item.sender));
  const mentorMessage = pushMessage(state, now, 'mentor', messageText, tag, sourceIds);
  // Mark proactive handover events so the site inbox can list them separately from chat replies.
  mentorMessage.event = true;
  const scheduled = nextHandoverAt(state);
  return {
    ran: true, kind, pressureKind, taskId, createdTaskId, messageId: mentorMessage.id, text: mentorMessage.text, mentorMessage,
    colleagueMessages: colleagueMessages.map(message => ({ id: message.id, sender: message.sender })),
    nextAt: scheduled ? iso(scheduled) : null, manual: manual === true,
  };
}

/** Let a typed chat message actually negotiate or accept a DDL change. */
function attemptChatScheduleAction(state, now, text) {
  const cleaned = String(text || '').trim();
  const extendWords = /(改期|延期|推迟|延到|推到|改到|晚点交|来不及|deadline|ddl|宽限|多给|再给)/i;
  const affirmative = /^(好|好吧|可以|行|接受|就按|听你的|没问题|ok)/i.test(cleaned) || /(就按这个|按这个日期|按你建议|按你说的|就这个日期)/.test(cleaned);
  const pending = state.pendingDue && state.pendingDue.taskId ? state.pendingDue : null;
  const preferred = activeByUrgency(state).filter(task => task.status === 'active');
  const pendingTask = pending ? preferred.find(task => task.id === pending.taskId) || null : null;
  const pendingAsk = !!(pending && pending.mode === 'ask' && pendingTask);
  const pendingCounter = !!(pending && pending.mode === 'counter' && pendingTask);
  const otherIntent = /(示范|没思路|没头绪|进度|汇报|规则|术语|动态|新闻|下一步|今天先|做什么|为什么|怎么|交接|安排|能力|复盘)/.test(cleaned);
  const shortFollowUp = cleaned.length <= 40 && !otherIntent;
  const canFollowAsk = pendingAsk && shortFollowUp;
  const canFollowCounter = pendingCounter && shortFollowUp;
  if (!extendWords.test(cleaned) && !affirmative && !canFollowAsk && !canFollowCounter) {
    if (pending && otherIntent) state.pendingDue = null;
    return null;
  }
  if (!preferred.length) {
    state.pendingDue = null;
    if (extendWords.test(cleaned) || pendingAsk) return { reply: { text: '现在没有正在写的任务，暂时不需要改期。要新活的话直接说“现在有新交接吗”。', tag: 'guide', sourceIds: [] }, actionNote: null };
    return null;
  }
  const target = pendingTask || preferred[0];
  const requested = parseRequestedDue(cleaned, now);
  const wantsNewDate = requested !== null && (extendWords.test(cleaned) || canFollowAsk || canFollowCounter);
  if (wantsNewDate) {
    try {
      const entry = negotiateTaskDue(state, target, requested, cleaned, now);
      if (entry.status === 'accepted') state.pendingDue = null;
      else state.pendingDue = { taskId: target.id, mode: 'counter', negotiationId: entry.id, at: iso(now) };
      return {
        reply: {
          text: (entry.status === 'accepted' ? '可以，我记下了。' : '我先给一个折中方案。') + '\n' + entry.response,
          tag: 'guide', sourceIds: [],
        },
        actionNote: 'DDL 协商已记录：' + (entry.status === 'accepted' ? '同意 ' + fmtDue(requested) : '反提议 ' + fmtDue(Date.parse(entry.counterDueAt))),
      };
    } catch (error) {
      if (error instanceof StudioError) return { reply: { text: error.message, tag: 'guide', sourceIds: [] }, actionNote: null };
      throw error;
    }
  }
  if (pendingCounter && affirmative) {
    const entry = target.negotiation.find(item => item.id === pending.negotiationId)
      || target.negotiation.slice().reverse().find(item => item.status === 'countered' && item.counterDueAt);
    if (entry && entry.status === 'countered' && entry.counterDueAt) {
      entry.status = 'accepted';
      entry.accepted = true;
      target.dueAt = entry.counterDueAt;
      target.updatedAt = iso(now);
      state.pendingDue = null;
      return {
        reply: { text: '好，就按这个日期来。《' + target.title + '》的 DDL 改为 ' + fmtDue(Date.parse(entry.counterDueAt)) + '。排期我这边记下了，按时交。', tag: 'guide', sourceIds: [] },
        actionNote: '已接受前辈建议的 DDL：' + fmtDue(Date.parse(entry.counterDueAt)),
      };
    }
  }
  if (extendWords.test(cleaned)) {
    state.pendingDue = { taskId: target.id, mode: 'ask', negotiationId: null, at: iso(now) };
    return {
      reply: { text: '可以。你想把《' + target.title + '》的 DDL 改到什么时候？直接回我一个具体时间，比如“延到周五晚上九点”或“改到 1 月 6 日 21:00”。', tag: 'guide', sourceIds: [] },
      actionNote: null,
    };
  }
  if (canFollowAsk) return { reply: { text: '我还没听清具体时间。回我一个明确日期，例如“周五 21:00”或“1 月 6 日 21:00”。', tag: 'guide', sourceIds: [] }, actionNote: null };
  if (pending && !affirmative) state.pendingDue = null;
  return null;
}



/* ------------------------------------------------------------------ */
/* Action dispatcher                                                   */
/* ------------------------------------------------------------------ */

export function handleAction(state, body, now = Date.now()) {
  if (!isObject(body)) throw new StudioError('invalid_request', '请求格式不正确。');
  const draft = clone(state);
  const op = body.op;
  let result = {};
  switch (op) {
    case 'saveProfile': {
      const profile = normalizeProfileInput(body.profile);
      draft.profile = { ...profile, updatedAt: iso(now) };
      if (!draft.meta.profileSavedAt) {
        draft.meta.profileSavedAt = iso(now);
        const onboarding = pushOnboarding(draft, now);
        result = { profile: draft.profile, onboarding: onboarding.map(message => message.id) };
      } else {
        result = { profile: draft.profile };
      }
      break;
    }
    case 'onboardingIntro': {
      requireProfile(draft);
      if (draft.meta.onboardingAt) { result = { skipped: true, onboarding: [] }; break; }
      // Migrate a legacy profile whose only history is the old single welcome line.
      const onlyWelcome = draft.conversation.every(message => message.role === 'mentor' && message.tag === 'welcome');
      if (onlyWelcome) draft.conversation = [];
      const onboarding = pushOnboarding(draft, now);
      result = { onboarding: onboarding.map(message => message.id) };
      break;
    }

    case 'saveMentee': {
      requireProfile(draft);
      const source = isObject(body.mentee) ? body.mentee : {};
      draft.mentee = {
        why: textOf(source.why, 600), background: textOf(source.background, 600),
        interest: textOf(source.interest, 600), focus: textOf(source.focus, 400),
        notes: draft.mentee ? draft.mentee.notes : [], updatedAt: iso(now),
      };
      result = { mentee: draft.mentee };
      break;
    }
    case 'removeMenteeNote': {
      requireProfile(draft);
      const noteId = textOf(body.noteId, 80);
      const before = draft.mentee ? draft.mentee.notes.length : 0;
      if (draft.mentee) draft.mentee.notes = draft.mentee.notes.filter(note => note.id !== noteId);
      const removed = before !== (draft.mentee ? draft.mentee.notes.length : 0);
      if (removed) draft.mentee.updatedAt = iso(now);
      result = { removed: removed ? noteId : null };
      break;
    }
    case 'clearMentee': {
      requireProfile(draft);
      draft.mentee = emptyMentee();
      draft.mentee.updatedAt = iso(now);
      result = { mentee: draft.mentee };
      break;
    }
    case 'startShadow': {
      requireProfile(draft);
      const week = draft.firstWeek;
      if (!week || !week.active) throw new StudioError('first_week_inactive', '新人第一周已经结束，可以直接领正式任务。');
      if (week.shadow.status !== 'todo') throw new StudioError('shadow_already', week.shadow.status === 'done' ? '影子练习已经交过了。' : '影子练习已经发给你了，直接在对话里回答。');
      const picked = autoPickSource(draft, draft.profile.directionId);
      if (!picked || !picked.news) throw new StudioError('source_unavailable', '现在没有可用的公开动态，稍后再试。');
      const news = picked.news;
      week.shadow = { status: 'issued', newsId: news.id, issuedAt: iso(now), answer: null, doneAt: null };
      const source = SOURCE_BY_ID[news.sourceId];
      const mentorMessage = pushMessage(draft, now, 'mentor', shadowExerciseText(news), 'firstweek', source ? [news.sourceId] : []);
      result = { shadow: week.shadow, newsId: news.id, mentorMessage };
      break;
    }
    case 'firstWeekTask': {
      requireProfile(draft);
      const week = draft.firstWeek;
      if (!week || !week.active) throw new StudioError('first_week_inactive', '新人第一周已经结束，可以直接领正式任务。');
      if (week.shadow.status !== 'done') throw new StudioError('shadow_required', '先把影子练习交了，再领第一个小交付。');
      if (week.mini.status !== 'todo') throw new StudioError('mini_exists', week.mini.status === 'passed' ? '第一个小交付已经通过了。' : '第一个小交付已经发给你了，去工作台完成它。');
      if (draft.tasks.length >= LIMITS.maxTasks - 1) throw new StudioError('task_limit', '任务太多了，先完成手头的再领。');
      const picked = autoPickSource(draft, draft.profile.directionId);
      if (!picked || !picked.news) throw new StudioError('source_unavailable', '现在没有可用的公开动态。');
      const task = buildTask(draft, { now, kind: 'topic', news: picked.news, topic: picked.topic });
      week.mini = { status: 'issued', taskId: task.id, issuedAt: iso(now), passedAt: null };
      const sourceId = task.sourceSnapshot && task.sourceSnapshot.sourceId ? [task.sourceSnapshot.sourceId] : [];
      const mentorMessage = pushMessage(draft, now, 'mentor', firstWeekTaskText(draft, task), 'firstweek', sourceId);
      result = { taskId: task.id, task, mentorMessage };
      break;
    }
    case 'skipFirstWeek': {
      requireProfile(draft);
      const week = draft.firstWeek;
      if (!week || !week.active) { result = { skipped: false }; break; }
      const auto = body.auto === true;
      finishFirstWeek(draft, now, auto ? 'week' : 'skip');
      const text = auto
        ? '新人第一周先到这里。接下来我会按正常节奏来：任务会更完整，也可能有客户或同事临时加东西。'
        : styleOf(draft).prefix + ' 好，那就不按新人周慢慢来了，直接上工。接下来按正常节奏交接。';
      const mentorMessage = pushMessage(draft, now, 'mentor', text, 'firstweek', []);
      result = { firstWeek: draft.firstWeek, mentorMessage, auto };
      break;
    }
    case 'decideTradeoff': {
      requireProfile(draft);
      const task = findTask(draft, body.taskId);
      const decision = task.decisions.find(item => item.id === body.decisionId);
      if (!decision) throw new StudioError('decision_not_found', '找不到这条取舍，可能已经不在任务里了。');
      if (decision.status !== 'open' || decision.chosen) throw new StudioError('decision_done', '这条取舍已经决定过了。');
      const optionId = ['accept', 'compromise', 'refuse'].includes(body.optionId) ? body.optionId : null;
      if (!optionId) throw new StudioError('invalid_option', '先选一个取舍方案。');
      const reason = textOf(body.reason, LIMITS.reasonMax);
      if (reason.length < 6) throw new StudioError('invalid_reason', '写下至少 6 个字的理由，前辈才知道你为什么这么选。');
      const oldDue = task.dueAt;
      if (optionId === 'accept') {
        const newDue = Date.parse(decision.proposedDueAt);
        if (!Number.isFinite(newDue) || newDue <= now + 60 * 60 * 1000) throw new StudioError('decision_expired', '客户希望的时间已经过了，按当前 DDL 处理。');
        task.dueAt = iso(newDue);
        appendTaskChange(task, now, 'expedite', decision.by, '你选择按新时间交：' + fmtDue(newDue) + '（理由：' + reason + '）', oldDue, task.dueAt);
      } else if (optionId === 'compromise') {
        const newDue = Date.parse(decision.compromiseDueAt);
        if (!Number.isFinite(newDue) || newDue <= now + 60 * 60 * 1000) throw new StudioError('decision_expired', '折中的时间已经过了，按当前 DDL 处理。');
        task.dueAt = iso(newDue);
        appendTaskChange(task, now, 'expedite', decision.by, '折中：争取到 ' + fmtDue(newDue) + '（理由：' + reason + '）', oldDue, task.dueAt);
      } else {
        appendTaskChange(task, now, 'info', decision.by, '带着理由回绝提前，维持 ' + fmtDue(Date.parse(task.dueAt)) + '（理由：' + reason + '）', oldDue, task.dueAt);
      }
      decision.chosen = optionId;
      decision.reason = reason;
      decision.chosenAt = iso(now);
      decision.status = 'resolved';
      task.updatedAt = iso(now);
      const style = styleOf(draft);
      let reply;
      if (optionId === 'accept') reply = '行，那就按 ' + fmtDue(Date.parse(task.dueAt)) + ' 来。我会按这个时间盯进度；方案里把先交付什么写清楚。';
      else if (optionId === 'compromise') reply = '我去跟佐藤争取到了一个中间时间：' + fmtDue(Date.parse(task.dueAt)) + '。按这个时间交。';
      else reply = '可以，理由我记下了。原 DDL ' + fmtDue(Date.parse(task.dueAt)) + ' 不变；把为什么不提前写进方案的风险说明，评审时我会问。';
      const mentorMessage = pushMessage(draft, now, 'mentor', style.prefix + ' ' + reply + ' ' + style.suffix, 'guide', []);
      result = { decision, taskId: task.id, dueAt: task.dueAt, mentorMessage, actionNote: '取舍已记录，DDL 已按你的选择处理。' };
      break;
    }
    case 'startInterview': {
      requireProfile(draft);
      if (draft.interview && draft.interview.active) throw new StudioError('interview_active', '先把当前的模拟面试答完，或者退出后再开一场。');
      const task = findTask(draft, body.taskId);
      if (!task.reviews.some(item => item.passed)) throw new StudioError('interview_needs_pass', '先通过一次评审，才能把它当作品来模拟面试。');
      draft.interview = {
        active: true, taskId: task.id, startedAt: iso(now), finishedAt: null,
        questions: buildInterviewQuestions(draft, task), answers: [], index: 0, feedback: '',
      };
      result = { interview: draft.interview };
      break;
    }
    case 'answerInterview': {
      requireProfile(draft);
      const interview = draft.interview;
      if (!interview || !interview.active) throw new StudioError('interview_inactive', '现在没有进行中的模拟面试。');
      const answer = textOf(body.answer, 2000);
      if (answer.length < 4) throw new StudioError('empty_answer', '至少写 4 个字，把想法说出来。');
      interview.answers.push(answer);
      interview.index = interview.answers.length;
      if (interview.answers.length >= interview.questions.length) {
        interview.active = false;
        interview.finishedAt = iso(now);
        const task = draft.tasks.find(item => item.id === interview.taskId);
        interview.feedback = task ? interviewFeedbackText(draft, task, interview.answers) : '5 题答完了。';
        const mentorMessage = pushMessage(draft, now, 'mentor', '模拟面试复盘：' + interview.feedback, 'interview', []);
        result = { interview, done: true, mentorMessage };
      } else {
        result = { interview, done: false };
      }
      break;
    }
    case 'cancelInterview': {
      requireProfile(draft);
      if (draft.interview && draft.interview.active) {
        draft.interview.active = false;
        draft.interview.finishedAt = iso(now);
        draft.interview.feedback = '这次模拟面试先到这儿。想继续时重新开始就好。';
      }
      result = { interview: draft.interview };
      break;
    }
    case 'setStyle': {
      const style = STYLE_BY_ID[body.styleId];
      if (!style) throw new StudioError('invalid_style', '请选择一个有效的带教风格。');
      draft.mentorStyle = style.id;
      result = { mentorStyle: style.id, label: style.label };
      break;
    }
    case 'chat': {
      requireProfile(draft);
      const text = textOf(body.text, LIMITS.messageMax);
      if (text.length < 1) throw new StudioError('empty_message', '先输入你想说的话。');
      const userMessage = pushMessage(draft, now, 'user', text, null, []);
      if (isHandoverRequest(text)) {
        draft.pendingDue = null;
        const outcome = runSimulationEvent(draft, now, true, { preferHandover: true });
        result = { userMessage, mentorMessage: outcome.mentorMessage, actionNote: null, handover: outcome };
        break;
      }
      const scheduled = attemptChatScheduleAction(draft, now, text);
      if (scheduled) {
        const mentorMessage = pushMessage(draft, now, 'mentor', scheduled.reply.text, scheduled.reply.tag, scheduled.reply.sourceIds);
        result = { userMessage, mentorMessage, actionNote: scheduled.actionNote || null };
        break;
      }
      draft.pendingDue = null;
      if (isFirstWeekShadowAnswer(draft, text)) {
        draft.firstWeek.shadow.status = 'done';
        draft.firstWeek.shadow.answer = text.slice(0, 2000);
        draft.firstWeek.shadow.doneAt = iso(now);
        const feedback = shadowFeedbackText(draft, text);
        const mentorMessage = pushMessage(draft, now, 'mentor', feedback, 'guide', []);
        result = { userMessage, mentorMessage, actionNote: '影子练习已记下；下一步是第一个小交付。', shadowAnswer: true };
        break;
      }
      const reply = chatReply(draft, now, text);
      const mentorMessage = pushMessage(draft, now, 'mentor', reply.text, reply.tag, reply.sourceIds);
      if (reply.onboardingReply) {
        const note = addMenteeNote(draft, now, text, 'onboarding');
        result = { userMessage, mentorMessage, actionNote: note ? '前辈把你刚才说的话记进了小档案。' : null, capturedNote: note ? note.id : null };
      } else {
        result = { userMessage, mentorMessage, actionNote: null };
      }
      break;
    }
    case 'simulationTick': {
      requireProfile(draft);
      const manual = body.manual === true;
      const userText = textOf(body.text, LIMITS.messageMax);
      let userMessage = null;
      if (manual && userText) userMessage = pushMessage(draft, now, 'user', userText, null, []);
      const outcome = runSimulationEvent(draft, now, manual);
      result = Object.assign({}, outcome, userMessage ? { userMessage: userMessage } : {});
      break;
    }
    case 'setSimulation': {
      const sim = draft.simulation;
      const nextEnabled = typeof body.enabled === 'boolean' ? body.enabled : sim.enabled;
      const nextPace = SIMULATION_PACES.includes(body.pace) ? body.pace : sim.pace;
      if (nextEnabled !== sim.enabled || nextPace !== sim.pace) {
        sim.enabled = nextEnabled;
        sim.pace = nextPace;
        sim.lastAt = iso(now);
      }
      const scheduled = nextHandoverAt(draft);
      result = { simulation: { enabled: sim.enabled, pace: sim.pace, nextAt: scheduled ? iso(scheduled) : null } };
      break;
    }
    case 'replaceMentorReply': {
      requireProfile(draft);
      const message = draft.conversation.find(item => item.id === body.messageId)
        || draft.conversation.slice().reverse().find(item => item.role === 'mentor');
      if (!message || message.role !== 'mentor') throw new StudioError('message_not_found', '找不到要更新的前辈回复。');
      const text = textOf(body.text, 3000);
      if (!text) throw new StudioError('empty_reply', '回复内容为空。');
      message.text = text;
      if (MESSAGE_TAGS.includes(body.tag)) message.tag = body.tag;
      message.ai = body.ai === true;
      if (Array.isArray(body.webSources)) message.webSources = normalizeWebSources(body.webSources);
      result = { messageId: message.id };
      break;
    }
    case 'assignTask': {
      requireProfile(draft);
      const requestedKind = ['launch', 'campaign'].includes(body.kind) ? body.kind : chooseAutoKind(draft);
      const picked = autoPickSource(draft, draft.profile.directionId);
      const task = buildTask(draft, { now, kind: requestedKind, news: picked.news, topic: picked.topic });
      result = { taskId: task.id, task };
      break;
    }
    case 'newsToTask': {
      requireProfile(draft);
      const news = NEWS_BY_ID[body.newsId];
      if (!news) throw new StudioError('news_not_found', '找不到这条动态。');
      const kind = KIND_BY_ID[body.kind] ? body.kind : news.suggestedKind;
      const openTopic = draft.topics.find(topic => topic.newsId === news.id && !topic.convertedTaskId) || null;
      const task = buildTask(draft, { now, kind, news, topic: openTopic });
      result = { taskId: task.id, task };
      break;
    }
    case 'addTopic': {
      requireProfile(draft);
      const news = NEWS_BY_ID[body.newsId];
      if (!news) throw new StudioError('news_not_found', '找不到这条动态。');
      const existing = draft.topics.find(topic => topic.newsId === news.id && !topic.convertedTaskId);
      if (existing) throw new StudioError('topic_exists', '这条动态已经在选题池里了。');
      if (draft.topics.length >= LIMITS.maxTopics) throw new StudioError('topic_limit', '选题池已满，请先移除不再需要的选题。');
      const topic = { id: 'tp-' + (draft.meta.nextTopicSeq++), newsId: news.id, newsSnapshot: snapshotNews(news), note: textOf(body.note, LIMITS.noteMax), createdAt: iso(now), convertedTaskId: null };
      draft.topics.push(topic);
      result = { topic };
      break;
    }
    case 'removeTopic': {
      const index = draft.topics.findIndex(topic => topic.id === body.topicId);
      if (index < 0) throw new StudioError('topic_not_found', '找不到这个选题。');
      draft.topics.splice(index, 1);
      result = { removed: body.topicId };
      break;
    }
    case 'topicToTask': {
      requireProfile(draft);
      const topic = draft.topics.find(item => item.id === body.topicId);
      if (!topic) throw new StudioError('topic_not_found', '找不到这个选题。');
      if (topic.convertedTaskId) throw new StudioError('topic_converted', '这个选题已经转为任务了。');
      const news = NEWS_BY_ID[topic.newsId] || normalizeNewsSnapshot(topic.newsSnapshot);
      if (!news) throw new StudioError('news_not_found', '选题引用的动态已不存在。');
      const kind = KIND_BY_ID[body.kind] ? body.kind : news.suggestedKind;
      const task = buildTask(draft, { now, kind, news, topic, topicId: topic.id });
      result = { taskId: task.id, task };
      break;
    }
    case 'toggleTodo': {
      const task = findTask(draft, body.taskId);
      const todo = task.todos.find(item => item.id === body.todoId);
      if (!todo) throw new StudioError('todo_not_found', '找不到这个待办。');
      todo.done = body.done === true ? true : (body.done === false ? false : !todo.done);
      task.updatedAt = iso(now);
      result = { todoId: todo.id, done: todo.done };
      break;
    }
    case 'addTodo': {
      const task = findTask(draft, body.taskId);
      const text = textOf(body.text, LIMITS.todoMax);
      if (text.length < 2) throw new StudioError('invalid_todo', '待办内容至少需要 2 个字。');
      if (task.todos.length >= 40) throw new StudioError('todo_limit', '这个任务的待办已经够多了，先完成再添加。');
      const todo = { id: nextTodoId(draft), text, done: false, auto: false, todoKind: 'custom' };
      task.todos.push(todo);
      task.updatedAt = iso(now);
      result = { todo };
      break;
    }
    case 'splitTask': {
      const task = findTask(draft, body.taskId);
      if (task.splitAt) throw new StudioError('already_split', '这个任务已经拆分过了。');
      const kindDef = KIND_BY_ID[task.kind] || KIND_BY_ID.campaign;
      const dueMs = Date.parse(task.dueAt);
      const kept = [];
      for (const todo of task.todos) {
        if (todo.auto && !todo.done) continue;
        if (todo.auto && todo.done) kept.push({ ...todo, auto: false, todoKind: 'legacy' });
        else kept.push(todo);
      }
      task.todos = kept;
      const created = kindDef.split.map(item => {
        const minutes = Math.max(5, Math.round(task.estimatedMinutes * item.weight / 5) * 5);
        const todo = {
          id: nextTodoId(draft), text: item.text, done: false, auto: true, todoKind: 'split', minutes,
          dueAt: iso(Math.max(now + 60 * 60 * 1000, Math.min(dueMs, dueMs - item.daysBefore * DAY_MS))),
        };
        task.todos.push(todo);
        return todo;
      });
      task.splitAt = iso(now);
      task.updatedAt = iso(now);
      result = { todos: created };
      break;
    }
    case 'toggleRevisit': {
      const task = findTask(draft, body.taskId);
      if (!task.revisitCardIds.includes(body.cardId)) throw new StudioError('invalid_revisit', '这个任务没有这条重现错题。');
      const done = !task.revisitDone.includes(body.cardId);
      task.revisitDone = done ? [...task.revisitDone, body.cardId] : task.revisitDone.filter(id => id !== body.cardId);
      task.updatedAt = iso(now);
      result = { cardId: body.cardId, done };
      break;
    }
    case 'saveWorkbench': {
      const task = findTask(draft, body.taskId);
      if (!isObject(body.workbench)) throw new StudioError('invalid_workbench', '工作台内容格式不正确。');
      for (const stage of STAGES) {
        const value = body.workbench[stage.id];
        if (value !== undefined && typeof value !== 'string') throw new StudioError('invalid_workbench', '「' + stage.label + '」的内容格式不正确。');
        if (typeof value === 'string' && value.length > LIMITS.fieldMax) throw new StudioError('workbench_too_long', '「' + stage.label + '」超过 ' + LIMITS.fieldMax + ' 字上限，请压缩后再保存。');
      }
      const next = clone(task.workbench);
      for (const stage of STAGES) if (typeof body.workbench[stage.id] === 'string') next[stage.id] = body.workbench[stage.id];
      task.workbench = next;
      task.updatedAt = iso(now);
      result = { savedAt: iso(now) };
      break;
    }
    case 'submitWork': {
      const task = findTask(draft, body.taskId);
      if (task.status === 'defense') throw new StudioError('defense_pending', '这一轮已经提交评审，请先完成答辩。');
      const level = LEVEL_BY_ID[task.levelId] || LEVELS[0];
      const missing = [];
      for (const stage of STAGES) {
        const length = (task.workbench[stage.id] || '').trim().length;
        if (length < level.minStageChars) missing.push('「' + stage.label + '」至少 ' + level.minStageChars + ' 字（当前 ' + length + ' 字）');
      }
      if (missing.length) throw new StudioError('workbench_incomplete', '以下阶段还没达到提交要求：' + missing.join('；') + '。');
      const role = validRole(body.role) ? body.role : 'reviewer';
      task.reviewRole = role;
      task.pending = {
        id: 'pending-' + task.id + '-' + (task.reviews.length + 1),
        at: iso(now), role,
        questions: buildChallenges(task, role).map((q, i) => ({ id: 'q' + i, q })),
        workbenchSnapshot: clone(task.workbench),
      };
      task.status = 'defense';
      task.updatedAt = iso(now);
      result = { pending: task.pending };
      break;
    }
    case 'defendWork': {
      const task = findTask(draft, body.taskId);
      if (task.status !== 'defense' || !task.pending) throw new StudioError('no_defense', '当前没有待完成的答辩。');
      const pending = task.pending;
      const rawAnswers = Array.isArray(body.answers) ? body.answers : [];
      const answers = pending.questions.map((_, i) => (typeof rawAnswers[i] === 'string' ? rawAnswers[i].trim().slice(0, LIMITS.fieldMax) : ''));
      const shortIndex = answers.findIndex(answer => answer.length < 8);
      if (shortIndex >= 0) throw new StudioError('answer_too_short', '第 ' + (shortIndex + 1) + ' 题的回答太短了，请至少写 8 个字。');
      const review = applyReviewOutcome(draft, task, pending, answers, now);
      result = { review, passed: review.passed };
      break;
    }
    case 'saveReflection': {
      const task = findTask(draft, body.taskId);
      task.reflection = typeof body.text === 'string' ? body.text.slice(0, LIMITS.reflectionMax) : '';
      task.updatedAt = iso(now);
      result = { savedAt: iso(now) };
      break;
    }
    case 'negotiateDue': {
      const task = findTask(draft, body.taskId);
      const requested = typeof body.dueAt === 'number' ? body.dueAt : Date.parse(body.dueAt);
      if (!Number.isFinite(requested)) throw new StudioError('invalid_due', '请选择有效的新 DDL。');
      const entry = negotiateTaskDue(draft, task, requested, body.reason, now);
      result = { negotiation: entry };
      break;
    }
    case 'acceptCounter': {
      const task = findTask(draft, body.taskId);
      const entry = task.negotiation.find(item => item.id === body.negotiationId);
      if (!entry || entry.status !== 'countered' || !entry.counterDueAt) throw new StudioError('no_counter', '没有可以接受的反提议日期。');
      entry.status = 'accepted';
      entry.accepted = true;
      task.dueAt = entry.counterDueAt;
      task.updatedAt = iso(now);
      result = { negotiation: entry };
      break;
    }
    case 'quizAnswer': {
      const rule = RULE_BY_ID[body.cardId];
      if (!rule) throw new StudioError('rule_not_found', '找不到这张规则卡片。');
      const option = Number(body.option);
      if (!Number.isInteger(option) || option < 0 || option >= rule.quiz.options.length) throw new StudioError('invalid_option', '请选择一个选项。');
      const review = body.review === true;
      const correct = option === rule.quiz.answer;
      draft.quiz.attempts.push({ at: iso(now), cardId: rule.id, option, correct, review });
      if (draft.quiz.attempts.length > LIMITS.maxQuizAttempts) draft.quiz.attempts = draft.quiz.attempts.slice(-LIMITS.maxQuizAttempts);
      let mastered = false;
      let dueAt = null;
      const existing = draft.quiz.wrong[rule.id];
      if (!correct) {
        const entry = existing ? clone(existing) : { wrongCount: 0, reviewCount: 0, intervalIndex: 0, dueAt: now + INTERVALS[0] * DAY_MS, lastWrongAt: null, lastReviewedAt: null };
        entry.wrongCount += 1;
        entry.reviewCount = 0;
        entry.intervalIndex = 0;
        entry.dueAt = now + INTERVALS[0] * DAY_MS;
        entry.lastWrongAt = iso(now);
        draft.quiz.wrong[rule.id] = entry;
        dueAt = iso(entry.dueAt);
      } else if (existing) {
        existing.reviewCount += 1;
        existing.intervalIndex += 1;
        if (existing.reviewCount >= INTERVALS.length) {
          delete draft.quiz.wrong[rule.id];
          mastered = true;
        } else {
          existing.dueAt = now + INTERVALS[Math.min(existing.intervalIndex, INTERVALS.length - 1)] * DAY_MS;
          existing.lastReviewedAt = iso(now);
          draft.quiz.wrong[rule.id] = existing;
          dueAt = iso(existing.dueAt);
        }
      }
      result = { correct, answer: rule.quiz.answer, explanation: rule.quiz.explanation, mastered, dueAt, review, cardId: rule.id };
      break;
    }
    case 'standup': {
      const dateKey = isDateKey(body.dateKey) ? body.dateKey : localDateKey(now);
      const yesterday = textOf(body.yesterday, LIMITS.messageMax);
      const today = textOf(body.today, LIMITS.messageMax);
      const blockers = textOf(body.blockers, LIMITS.messageMax);
      if (today.length < 2) throw new StudioError('invalid_standup', '请至少写下今天准备做什么。');
      const entry = {
        id: 'su-' + (draft.meta.nextStandupSeq++), dateKey, at: iso(now), yesterday, today, blockers,
        reply: standupReply(draft, now, blockers),
      };
      const index = draft.standups.findIndex(item => item.dateKey === dateKey);
      if (index >= 0) draft.standups.splice(index, 1, entry);
      else draft.standups.push(entry);
      draft.standups.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
      if (draft.standups.length > LIMITS.maxStandups) draft.standups = draft.standups.slice(-LIMITS.maxStandups);
      result = { standup: entry };
      break;
    }
    case 'weeklyReview': {
      const weekKey = isDateKey(body.weekKey) ? body.weekKey : weekKeyOf(now);
      const entry = {
        id: 'wr-' + (draft.meta.nextWeeklySeq++), weekKey, at: iso(now),
        wins: textOf(body.wins, 1200), blockers: textOf(body.blockers, 1200), nextWeek: textOf(body.nextWeek, 1200),
      };
      const index = draft.weeklyReviews.findIndex(item => item.weekKey === weekKey);
      if (index >= 0) draft.weeklyReviews.splice(index, 1, entry);
      else draft.weeklyReviews.push(entry);
      draft.weeklyReviews.sort((a, b) => a.weekKey.localeCompare(b.weekKey));
      if (draft.weeklyReviews.length > LIMITS.maxWeeklyReviews) draft.weeklyReviews = draft.weeklyReviews.slice(-LIMITS.maxWeeklyReviews);
      result = { weeklyReview: entry };
      break;
    }
    default:
      throw new StudioError('unknown_op', '不支持的操作。');
  }
  draft.meta.updatedAt = iso(now);
  draft.meta.revision = (draft.meta.revision || 0) + 1;
  return { state: parsePersistedState(draft), result };
}
