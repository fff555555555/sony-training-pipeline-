/* ==========================================================================
   企划训练场 · A&R Field Notes — client application (vanilla JS, no deps)
   ========================================================================== */
(function () {
  'use strict';

  const DATA = window.__SITE_DATA__;
  const app = document.getElementById('app');
  const headerEl = document.getElementById('site-header');
  const footerEl = document.getElementById('site-footer');
  const toastEl = document.getElementById('toast');

  if (!DATA) {
    app.innerHTML = '<div class="empty-box">站点数据尚未生成。请运行 <code>python run.py daily</code> 后刷新。</div>';
    return;
  }

  // ---------- safe storage helpers ----------
  const LS_LOGS = 'aur_local_logs_v1';
  const LS_PROG = 'aur_local_progress_v1';
  const LS_THEME = 'aur_theme_v1';
  const LS_NOTIF = 'aur_notif_seen_v1';
  const LS_NOTIF_READ = 'aur_notif_read_v2';
  const LS_MENTOR_INBOX = 'aur_mentor_inbox_v1';
  const LS_MENTOR_READ = 'aur_mentor_read_v1';
  const LS_MENTOR_OPEN = 'aur_mentor_open_v1';
  const MENTOR_TAGS = { handover: '工作交接', checkin: '进度确认', pressure: '临时变更', demo: '示范' };
  const LS_REVIEWS = 'aur_reviews_v1';
  const LS_TODOS = 'aur_review_todos_v1';
  function readLS(key, fallback) {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; }
  }
  function writeLS(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* ignore */ } }

  // ---------- escaping ----------
  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return ESC_MAP[c]; }); }
  function attr(v) { return esc(v).replace(/\s+/g, ' '); }
  function safeUrl(u) { const s = String(u || ''); return /^https?:\/\//i.test(s) ? s : '#'; }
  function fmtNum(n) {
    if (n === null || n === undefined || n === '') return '—';
    const x = Number(n);
    if (!isFinite(x)) return String(n);
    return x.toLocaleString('en-US', { maximumFractionDigits: 0 });
  }
  function fmtPoints(e) {
    if (!e || e.points === null || e.points === undefined || e.points === '') return '';
    const t = e.points_text || '';
    const u = e.points_unit || '';
    return (t ? t + ' ' : '') + fmtNum(e.points) + (u ? ' ' + u : '');
  }
  function fmtShort(iso) {
    if (!iso) return '';
    return String(iso).slice(5, 16).replace('T', ' ');
  }
  function localIsoNow() {
    const d = new Date();
    function p(n) { return (n < 10 ? '0' : '') + n; }
    const off = -d.getTimezoneOffset();
    const sign = off >= 0 ? '+' : '-';
    const abs = Math.abs(off);
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' +
      p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) +
      sign + p(Math.floor(abs / 60)) + ':' + p(abs % 60);
  }
  function fmtDate(iso) {
    if (!iso) return '';
    const p = String(iso).slice(0, 10).split('-');
    if (p.length !== 3) return String(iso);
    return p[0] + '.' + p[1] + '.' + p[2];
  }
  function weekdayOf(dateStr) {
    try { const d = new Date(dateStr + 'T00:00:00'); const w = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']; return w[d.getDay()]; } catch (e) { return ''; }
  }
  function genLabel(p) {
    if (!p) return '';
    if (p.generator === 'ai') return 'AI 润色' + (p.model ? ' · ' + p.model : '');
    if (p.generator === 'editorial' || p.editorial_used) return '人工编辑稿';
    if (p.generator === 'rule') return '规则引擎';
    return '本地生成';
  }
  function relTime(iso) {
    if (!iso) return '';
    const t = Date.parse(iso);
    if (!isFinite(t)) return fmtShort(iso);
    const diff = Date.now() - t;
    if (diff < 0) return fmtShort(iso);
    const m = Math.floor(diff / 60000);
    if (m < 1) return '刚刚';
    if (m < 60) return m + ' 分钟前';
    const h = Math.floor(m / 60);
    if (h < 24) return h + ' 小时前';
    const d = Math.floor(h / 24);
    if (d < 7) return d + ' 天前';
    return fmtShort(iso).slice(0, 5);
  }
  function notifItems() { return DATA.notifications || []; }
  function notifKey(it) { return String((it && (it.id || it.url)) || ((it && it.title) || '') + '|' + ((it && it.published_at) || '')); }
  function isNotifRead(it) { return !!state.notifRead[notifKey(it)]; }
  function initNotifRead() {
    // New format: one read timestamp per stable notification id.
    let read = readLS(LS_NOTIF_READ, null);
    if (read && typeof read === 'object' && !Array.isArray(read)) return read;
    read = {};
    const legacy = readLS(LS_NOTIF, '');
    const seenTs = legacy ? Date.parse(legacy) : 0;
    const now = Date.now();
    notifItems().forEach(function (it) {
      const t = Date.parse(it.published_at || '');
      if (!isFinite(t)) return;
      // Preserve the old "read up to timestamp" state by expanding it to
      // per-message state. A fresh visitor keeps the old 72-hour default.
      if ((seenTs && t <= seenTs) || (!seenTs && now - t > 72 * 3600 * 1000)) {
        read[notifKey(it)] = legacy || it.published_at || new Date(t).toISOString();
      }
    });
    writeLS(LS_NOTIF_READ, read);
    try { localStorage.removeItem(LS_NOTIF); } catch (e) { /* ignore */ }
    return read;
  }
  function persistNotifRead() { writeLS(LS_NOTIF_READ, state.notifRead); }
  function markNotificationRead(id, read) {
    if (!id) return;
    if (read === false) delete state.notifRead[id];
    else state.notifRead[id] = new Date().toISOString();
    persistNotifRead();
  }
  function markAllNotificationsRead() {
    notifItems().forEach(function (it) { state.notifRead[notifKey(it)] = new Date().toISOString(); });
    persistNotifRead();
  }
  function notifUnreadCount() {
    const items = notifItems();
    let n = 0;
    items.forEach(function (it) {
      if (!isNotifRead(it)) n++;
    });
    return n;
  }
  function sanitizeMentorEntry(it) {
    if (!it || typeof it.id !== 'string' || !it.id || !MENTOR_TAGS[it.tag]) return null;
    return {
      id: it.id.slice(0, 80), tag: it.tag, at: String(it.at || ''),
      text: String(it.text || '').slice(0, 1600), ai: !!it.ai,
    };
  }
  function initMentorInbox() {
    const raw = readLS(LS_MENTOR_INBOX, []);
    if (!Array.isArray(raw)) return [];
    return raw.map(sanitizeMentorEntry).filter(Boolean)
      .sort(function (a, b) { return (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0); })
      .slice(0, 20);
  }
  function initMentorRead() {
    const raw = readLS(LS_MENTOR_READ, {});
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  }
  function isMentorRead(entry) { return !!(state.mentorRead && state.mentorRead[entry.id]); }
  function mentorUnreadCount() {
    return (state.mentorInbox || []).filter(function (entry) { return !isMentorRead(entry); }).length;
  }
  function markMentorRead(ids) {
    const list = Array.isArray(ids) ? ids : (ids ? [ids] : []);
    const targets = list.length ? list : (state.mentorInbox || []).map(function (entry) { return entry.id; });
    let changed = false;
    targets.forEach(function (id) {
      if (id && !state.mentorRead[id]) { state.mentorRead[id] = new Date().toISOString(); changed = true; }
    });
    if (changed) { writeLS(LS_MENTOR_READ, state.mentorRead); renderHeader(); }
  }
  function toggleMentorRead(id) {
    if (!id) return;
    if (state.mentorRead[id]) delete state.mentorRead[id];
    else state.mentorRead[id] = new Date().toISOString();
    writeLS(LS_MENTOR_READ, state.mentorRead);
    renderHeader();
  }
  // The planning module derives these entries from its real conversation and
  // publishes them here, so the bell never invents handovers or dates.
  function publishMentorInbox(entries) {
    const list = (Array.isArray(entries) ? entries : []).map(sanitizeMentorEntry).filter(Boolean)
      .sort(function (a, b) { return (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0); })
      .slice(0, 20);
    const before = JSON.stringify(state.mentorInbox || []);
    const after = JSON.stringify(list);
    state.mentorInbox = list;
    writeLS(LS_MENTOR_INBOX, list);
    const keep = {};
    list.forEach(function (entry) { keep[entry.id] = 1; });
    let pruned = false;
    Object.keys(state.mentorRead || {}).forEach(function (id) {
      if (!keep[id]) { delete state.mentorRead[id]; pruned = true; }
    });
    if (pruned) writeLS(LS_MENTOR_READ, state.mentorRead);
    if (before !== after || pruned) renderHeader();
  }
  window.AurMentorInbox = {
    publish: publishMentorInbox,
    markRead: function (ids) { markMentorRead(ids); },
    markAllRead: function () { markMentorRead(); },
  };

  // ---------- state ----------
  const NAV = [
    ['today', '今日日报', '#/today'],
    ['planning', '前辈带教', '#/planning'],
    ['charts', '榜单中心', '#/charts'],
    ['chartlab', '榜单分析', '#/chartlab'],
    ['sony', '索尼解剖台', '#/sony'],
    ['learn', '学习库', '#/learn'],
    ['metrics', '指标查询', '#/metrics'],
    ['dossier', '企划档案', '#/dossier'],
    ['predictions', '预测回执', '#/predictions'],
    ['checkins', '打卡记录', '#/checkins'],
    ['achievements', '成就', '#/achievements'],
    ['weekly', '周复盘', '#/weekly'],
    ['archive', '往期', '#/archive'],
    ['sources', '数据源', '#/sources']
  ];

  // Four primary groups keep the daily learning path visible. Every existing
  // page is still one click away in the dropdowns and remains in the footer.
  const NAV_GROUPS = [
    { id: 'today', label: '今日训练', href: '#/today', routes: ['today'] },
    { id: 'planning', label: '前辈带教', href: '#/planning', routes: ['planning'] },
    { id: 'practice', label: '学与练', routes: ['chartlab', 'drills', 'learn', 'predictions'], items: [
      ['chartlab', '榜单分析'], ['drills', '训练卡'], ['learn', '学习库'], ['predictions', '预测回执']
    ] },
    { id: 'review', label: '复盘与档案', routes: ['weekly', 'checkins', 'achievements', 'dossier', 'miss', 'issue'], items: [
      ['weekly', '周复盘'], ['checkins', '打卡记录'], ['achievements', '成就'], ['dossier', '企划档案'], ['miss', 'Miss 档案']
    ] },
    { id: 'library', label: '资料与工具', routes: ['charts', 'sony', 'metrics', 'archive', 'sources'], items: [
      ['charts', '榜单中心'], ['sony', '索尼解剖台'], ['metrics', '指标查询'], ['archive', '往期日报'], ['sources', '数据源']
    ] }
  ];

  function parseRoute() {
    const h = location.hash.replace(/^#\/?/, '');
    if (!h || h === 'today') return { name: 'today' };
    const parts = h.split('/').filter(Boolean);
    if (parts[0] === 'issue' && parts[1]) return { name: 'issue', date: parts[1] };
    const known = ['today', 'planning', 'charts', 'chartlab', 'sony', 'learn', 'dossier', 'predictions', 'miss', 'checkins', 'achievements', 'weekly', 'archive', 'sources', 'metrics', 'drills'];
    return known.indexOf(parts[0]) >= 0 ? { name: parts[0] } : { name: 'today' };
  }

  const state = {
    route: parseRoute(),
    chartKey: (DATA.charts && DATA.charts[0]) ? DATA.charts[0].key : '',
    chartQuery: '',
    chartSonyOnly: false,
    learnTab: 'jp',
    jpQuery: '',
    kQuery: '',
    kLayer: 0,
    exType: '',
    eventType: 'all',
    notifOpen: false,
    notifRead: initNotifRead(),
    mentorInbox: initMentorInbox(),
    mentorRead: initMentorRead(),
    predMonth: 'all',
    checkinMonth: 'all',
    logs: {},
    reviews: {},
    progress: JSON.parse(JSON.stringify(DATA.progress || { jp: {}, knowledge: {} }))
  };

  // merge practice logs: server records + local offline-only records
  (function initLogs() {
    const base = {};
    (DATA.practice_log || []).forEach(function (l) { base[l.date + '|' + l.kind] = { content: l.content || '', prompt: l.prompt || '', updated_at: l.updated_at || '', meta: l.meta || {} }; });
    const local = readLS(LS_LOGS, {});
    Object.keys(local).forEach(function (k) {
      if (!(k in base) || (local[k].ts || 0) > Date.parse(base[k].updated_at || 0)) {
        base[k] = { content: local[k].content || '', prompt: local[k].prompt || '', updated_at: local[k].updated_at || '', meta: local[k].meta || {} };
      }
    });
    state.logs = base;
  })();
  (function initProgress() {
    const local = readLS(LS_PROG, { jp: {}, knowledge: {} });
    ['jp', 'knowledge'].forEach(function (t) {
      state.progress[t] = state.progress[t] || {};
      Object.keys(local[t] || {}).forEach(function (id) {
        if (!(id in state.progress[t])) state.progress[t][id] = local[t][id];
      });
    });
  })();
  (function initReviews() {
    const base = {};
    (DATA.answer_reviews || []).forEach(function (r) {
      if (r && r.date && r.kind) base[r.date + '|' + r.kind] = r;
    });
    const local = readLS(LS_REVIEWS, {});
    Object.keys(local).forEach(function (k) {
      const lr = local[k];
      if (!lr || typeof lr !== 'object') return;
      if (!(k in base) || (lr.created_ts || 0) > Date.parse(base[k].created_at || 0)) base[k] = lr;
    });
    state.reviews = base;
  })();

  // ---------- misc UI ----------
  let toastTimer = null;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('is-on'); }, 2600);
  }
  function api(path, body) {
    return fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
          return j;
        });
      });
  }
  function getLog(date, kind) { return state.logs[date + '|' + kind] || null; }
  function reviewKey(date, kind) { return date + '|' + kind; }
  function latestReview(date, kind) { return state.reviews[reviewKey(date, kind)] || null; }
  function persistReview(date, kind, review) {
    state.reviews[reviewKey(date, kind)] = review;
    const local = readLS(LS_REVIEWS, {});
    local[reviewKey(date, kind)] = Object.assign({}, review, { created_ts: Date.now() });
    writeLS(LS_REVIEWS, local);
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
  }
  function currentTheme() { return document.documentElement.getAttribute('data-theme') || 'light'; }
  function toggleTheme() {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    writeLS(LS_THEME, next);
    renderHeader();
  }

  function learnedBtn(type, id, onText, offText) {
    const on = (state.progress[type] || {})[id] === 'learned';
    return '<button class="btn btn-ghost btn-sm ' + (on ? 'is-on' : '') + '" data-action="toggle-learned" data-type="' + attr(type) + '" data-id="' + attr(id) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + (on ? (onText || '✓ 已掌握') : (offText || '标记已掌握')) + '</button>';
  }

  function sourceLinks(links) {
    if (!links || !links.length) return '';
    return '<div class="link-list">' + links.map(function (l) {
      const kind = l.source_kind === 'official' ? '官方' : (l.source_kind === 'official_reference' ? '官方教材' : '媒体');
      return '<a class="source-link-btn" href="' + safeUrl(l.url) + '" target="_blank" rel="noopener">' + esc(l.name || '原文') + ' <span class="sl-kind">' + esc(kind) + '</span> ↗</a>';
    }).join('') + '</div>';
  }

  function reviewDimRow(key, dim, label) {
    if (!dim) return '';
    const score = Math.max(0, Math.min(5, Number(dim.score) || 0));
    return '<div class="ar-dim"><div class="ar-dim-head"><span>' + esc(label) + '</span><b>' + score + '/5</b></div><div class="ar-bar"><i style="width:' + (score * 20) + '%"></i></div><p>' + esc(dim.comment || '') + '</p></div>';
  }

  const REVIEW_STEPS = ['先看结论', '只挑一处改', '现在去做'];
  const REVIEW_DIM_LABELS = [['evidence', '证据'], ['logic', '因果 / 假设'], ['decision', '取舍 / 动作'], ['calibration', '校准 / 反证']];
  const SELF_CHECKS = [
    ['evidence', '我用了具体事实或例子，并说明口径'],
    ['logic', '我说清了为什么，或提出了可检验的假设'],
    ['decision', '我给出了行动、优先级或代价'],
    ['calibration', '我写了边界、反例，或什么会让我改判']
  ];
  const SELF_FOCUS_LABELS = { evidence: '证据', logic: '因果 / 假设', decision: '取舍 / 动作', calibration: '校准 / 反证' };
  const LANGUAGE_REVIEW_KINDS = ['verb_collocation', 'tone_gradient', 'jp_scenario'];
  const LANGUAGE_REVIEW_DIM_LABELS = [['evidence', '正确性'], ['logic', '搭配与自然度'], ['decision', '语域与正式度'], ['calibration', '语义保真']];

  function isLanguageKind(kind) {
    const c = (DATA.grading_contracts || {})[kind] || {};
    return c.review_mode === 'language' || LANGUAGE_REVIEW_KINDS.indexOf(kind) >= 0;
  }

  function reviewMode(review) {
    const r = (review || {}).result || {};
    if (r.review_mode === 'language') return 'language';
    return isLanguageKind((review || {}).kind) ? 'language' : 'analysis';
  }

  function reviewDimLabels(review) {
    return reviewMode(review) === 'language' ? LANGUAGE_REVIEW_DIM_LABELS : REVIEW_DIM_LABELS;
  }

  function normalizeSelfAssessment(value) {
    if (!value || typeof value !== 'object' || !Object.keys(value).length) return {};
    const raw = value.checks && typeof value.checks === 'object' ? value.checks : value;
    const checks = {};
    SELF_CHECKS.forEach(function (x) { checks[x[0]] = !!raw[x[0]]; });
    const focus = SELF_FOCUS_LABELS[value.focus] ? value.focus : '';
    return { skipped: !!value.skipped, checks: checks, focus: focus, note: String(value.note || '').slice(0, 500) };
  }

  function selfAssessmentText(value) {
    const s = normalizeSelfAssessment(value);
    if (!s.checks || s.skipped) return '直接批改（未先自评）';
    const done = SELF_CHECKS.filter(function (x) { return s.checks[x[0]]; }).map(function (x) { return x[1].split('，')[0]; });
    const undone = SELF_CHECKS.filter(function (x) { return !s.checks[x[0]]; }).map(function (x) { return x[1].split('，')[0]; });
    return '已做到：' + (done.join('、') || '暂未标记') + '；还没做到：' + (undone.join('、') || '无') +
      (s.focus ? '；最没把握：' + (SELF_FOCUS_LABELS[s.focus] || s.focus) : '') +
      (s.note ? '。自评说明：' + s.note : '');
  }

  function selfCheckDims(kind) {
    const all = SELF_CHECKS.map(function (x) { return x[0]; });
    const c = ((DATA.grading_contracts || {})[kind] || {}).active_dimensions;
    if (!Array.isArray(c)) return all;
    const valid = c.filter(function (k) { return all.indexOf(k) >= 0; });
    return valid.length ? valid : all;
  }

  function selfCheckHtml(kind) {
    const dims = selfCheckDims(kind);
    const checks = SELF_CHECKS.filter(function (x) { return dims.indexOf(x[0]) >= 0; }).map(function (x) {
      return '<label class="sc-check"><input type="checkbox" data-self-check-item value="' + attr(x[0]) + '"><span>' + esc(x[1]) + '</span></label>';
    }).join('');
    const opts = '<option value="">还不确定</option>' + dims.map(function (k) {
      return '<option value="' + attr(k) + '">' + esc(SELF_FOCUS_LABELS[k]) + '</option>';
    }).join('');
    return '<section class="self-check" data-self-check aria-label="批改前自评">' +
      '<div class="sc-head"><div><span class="sc-label">先自评，再看批改</span><small>30 秒 · 只标记这次实际做了什么，不估分</small></div><button type="button" class="sc-close" data-action="self-cancel" aria-label="收起自评">×</button></div>' +
      '<div class="sc-grid">' + checks + '</div>' +
      '<div class="sc-row"><label class="sc-focus"><span>最没把握的是</span><select data-self-focus>' + opts + '</select></label>' +
      '<label class="sc-note"><span>如果只能改一处，我会先改……（可选）</span><textarea data-self-note rows="2" maxlength="300" placeholder="先说给自己听，再看反馈是否同意。"></textarea></label></div>' +
      '<div class="sc-actions"><button type="button" class="btn btn-accent btn-sm" data-action="self-submit">保存自评并看批改</button><button type="button" class="btn btn-ghost btn-sm" data-action="self-skip">跳过自评，直接批改</button></div>' +
    '</section>';
  }

  function collectSelfAssessment(checkEl) {
    const checks = {};
    if (!checkEl) return { skipped: true, checks: checks, focus: '', note: '' };
    checkEl.querySelectorAll('[data-self-check-item]').forEach(function (input) {
      const key = input.value;
      if (key) checks[key] = !!input.checked;
    });
    const focusEl = checkEl.querySelector('[data-self-focus]');
    const noteEl = checkEl.querySelector('[data-self-note]');
    return normalizeSelfAssessment({ checks: checks, focus: focusEl ? focusEl.value : '', note: noteEl ? noteEl.value : '' });
  }

  function reviewDimScore(dims, key) {
    const v = Number((dims || {})[key] && (dims || {})[key].score);
    return isFinite(v) ? v : 3;
  }

  function reviewActiveDims(review) {
    const all = REVIEW_DIM_LABELS.map(function (x) { return x[0]; });
    let c = (((review || {}).result || {}).task_contract || {}).active_dimensions;
    if (!Array.isArray(c)) c = (((DATA.grading_contracts || {})[(review || {}).kind] || {}).active_dimensions);
    if (!Array.isArray(c)) return all;
    const valid = c.filter(function (k) { return all.indexOf(k) >= 0; });
    return valid.length ? valid : all;
  }

  function reviewFocusDim(review) {
    const active = reviewActiveDims(review);
    const dims = ((review || {}).result || {}).dimensions || {};
    const labels = reviewDimLabels(review);
    const ranked = labels.filter(function (x) { return active.indexOf(x[0]) >= 0; })
      .sort(function (a, b) { return reviewDimScore(dims, a[0]) - reviewDimScore(dims, b[0]); });
    return ranked[0] || labels[0];
  }

  const LADDER_DIMS = ['evidence', 'logic', 'decision', 'calibration'];
  const LADDER_STEPS = {
    evidence: [
      null,
      { title: '写一条可核对的依据', prompt: '从今天的素材里挑一条事实，写成一句带数字、日期或来源的话。只写这一句。', pass: '句子里有一个具体、可核对的事实，并写明来源或口径。', minutes: 3 },
      { title: '把事实和推断分开', prompt: '写两句话：第一句是素材里可核对的事实（带来源、对象周或单位），第二句是这条事实还不能证明的推断。', pass: '事实与推断分开，且事实带口径。', minutes: 4 },
      { title: '用一条证据区分两种解释', prompt: '写三句话：A 解释、B 解释，以及一条能区分 A/B 的证据；说明为什么它能区分。', pass: '两种解释都成立，且有一条可核对的证据能把它们拉开。', minutes: 5 }
    ],
    logic: [
      null,
      { title: '把因果链写完整', prompt: '用今天的素材写一句“因为……所以……”，不要只用“可能是”代替机制。', pass: '有一个清楚的机制链，而不只是结论。', minutes: 3 },
      { title: '写出竞争解释', prompt: '对今天这条动作写出两个互相竞争的解释，再写一个能区分它们的数据。', pass: '两个解释都合理，并有一条可观察数据能区分。', minutes: 4 },
      { title: '让解释可以被推翻', prompt: '写一句你的判断、一句最强的反方解释，再写什么证据会让你改判。', pass: '判断、反方与改判条件同时存在。', minutes: 5 }
    ],
    decision: [
      null,
      { title: '先做一个动作', prompt: '假设预算只够做一件事：写你先做的一个动作，以及为什么是它。', pass: '动作具体，理由与目标直接相连。', minutes: 3 },
      { title: '把代价写出来', prompt: '在“先做什么”之后补一句：你暂时放弃什么，代价是什么。', pass: '有明确的放弃项，并说出代价。', minutes: 4 },
      { title: '给动作一个验证指标', prompt: '写清先做什么、放弃什么，再写一个验证指标与改选条件。', pass: '动作、代价、验证指标、改选条件都在。', minutes: 5 }
    ],
    calibration: [
      null,
      { title: '写一句改判条件', prompt: '对今天最想做的一个判断，写一句“如果看到……，我就改判为……”。', pass: '改判条件具体，且能被下一条素材检查。', minutes: 3 },
      { title: '把条件写成阈值', prompt: '沿用上面「上次题目」的场景，把「如果看到……」改写成一句能被核对的改判条件：看哪个公开指标、到哪一期 / 哪一天、达到什么数值（阈值）就改判。', pass: '指标、时间窗、阈值三者齐全。', minutes: 4 },
      { title: '先写反方再下注', prompt: '写下一个判断，再写最强的反方理由；说明什么证据会让你降低置信度。', pass: '反方理由具体，且不是重复你的判断。', minutes: 5 }
    ]
  };

  const LADDER_BACKGROUNDS = {
    evidence: {
      1: {
        what: '「证据」不是把“我觉得”写得更有底气，而是让读者能打开来源核对：哪份榜单或报道、哪一天、什么口径、哪个数字。',
        example: '示例骨架：『据〔来源〕在〔日期〕的报道 / 榜单，〔对象〕的〔指标〕是〔数字 + 单位〕（〔对象周 / 口径〕）。』'
      },
      2: {
        what: '这一台阶练的是把「事实」和「推断」分成两句。事实能被来源核对；推断是你对事实的解释，可能对，也可能需要修正。',
        example: '示例骨架：『事实：据〔来源〕〔日期〕，〔可核对数字 / 动作〕。推断：这还不能证明〔结论〕，只能说明〔更谨慎的判断〕。』'
      },
      3: {
        what: '当 A、B 两种解释都说得通时，你需要一条能区分它们的数据；不是再补一个支持自己的例子。',
        example: '示例骨架：『A 可能是〔解释一〕，B 可能是〔解释二〕。若是 A，应看到〔数据一〕；若是 B，应看到〔数据二〕。先查〔那个数据〕。』'
      }
    },
    logic: {
      1: {
        what: '「因果 / 假设」不是多写几个“因为所以”，而是说清一条机制：谁通过什么环节，导致什么变化。',
        example: '示例骨架：『〔起点动作〕先带来〔中间变化〕，再导致〔结果〕；中间的每一步需要〔证据〕。』'
      },
      2: {
        what: '同一件事通常不止一个解释。这一台阶要你写出两个都说得通的解释，再找一条能区分它们的数据。',
        example: '示例骨架：『解释 A 是〔…〕，解释 B 是〔…〕；若查〔数据〕看到〔结果一〕，更支持 A；看到〔结果二〕，更支持 B。』'
      },
      3: {
        what: '先站到自己的对面：写出最强的反方解释，以及什么证据会让你改判或降低置信度。',
        example: '示例骨架：『我倾向〔判断〕；最强反方是〔…〕；若出现〔证据〕，我会改判为〔…〕，或把置信度降到〔…〕。』'
      }
    },
    decision: {
      1: {
        what: '「取舍 / 动作」不是列一张长清单，而是像预算真的只够做一件事那样，只选一个先做，并说明为什么是它。',
        example: '示例骨架：『如果只能先做一件事，我会先〔动作〕，因为〔理由〕；暂不处理〔其他动作〕。』'
      },
      2: {
        what: '这一台阶要在“先做什么”后面补上你放弃什么、代价是什么。没有放弃项的取舍，通常只是愿望。',
        example: '示例骨架：『我先做〔动作〕，暂时放弃〔动作 / 资源〕；代价是〔具体后果〕，我会用〔观察信号〕确认它是否值得。』'
      },
      3: {
        what: '给动作装一个验证指标与改选条件：不是“做完就算”，而是提前说清什么结果说明要继续、什么结果说明要换。',
        example: '示例骨架：『先做〔动作〕，放弃〔…〕；到〔时间〕看〔指标〕，若达到〔阈值〕就继续，否则改为〔备选动作〕。』'
      }
    },
    calibration: {
      1: {
        what: '「校准 / 反证」不是补一句“我可能不对”，而是提前写下：看到什么可观察的结果，我就改判。',
        example: '示例骨架：『如果下一期〔来源 / 榜单〕显示〔可观察结果〕，我就维持〔原判断〕；如果出现〔相反结果〕，我就改判为〔…〕。』'
      },
      2: {
        what: '你在练：把“如果看到……”写得真的能被检验。“如果看到”不是感觉，而是可观察的指标；“接下来”要说清截止时间窗；“依旧 / 正确”要说清阈值。',
        example: '示例骨架：『到〔哪一期 / 哪一天〕，如果〔公开指标〕〔仍高于 / 低于 / 仍在〕〔具体阈值〕，我就维持原判断；若〔相反结果〕，就改判为〔…〕。』'
      },
      3: {
        what: '先写下判断，再写最强的反方理由；最后说清什么证据会让你降低置信度。',
        example: '示例骨架：『我判断〔…〕；最强反方是〔…〕；若出现〔证据〕，我会把置信度从〔X%〕降到〔Y%〕。』'
      }
    }
  };

  function ladderProfile() {
    const all = LADDER_DIMS.slice();
    const reviews = (DATA.answer_reviews || []).filter(function (rv) {
      return rv && rv.generator === 'ai' && reviewMode(rv) !== 'language';
    });
    reviews.sort(function (a, b) { return String(a.created_at || '').localeCompare(String(b.created_at || '')); });
    const stats = {};
    all.forEach(function (dim) {
      const eligible = reviews.filter(function (rv) {
        return reviewActiveDims(rv).indexOf(dim) >= 0 && ((rv.result || {}).dimensions || {})[dim];
      });
      const recent = eligible.slice(-4);
      const last3 = recent.slice(-3);
      const scored = recent.map(function (rv) {
        const score = reviewDimScore((rv.result || {}).dimensions || {}, dim);
        const fixedFocus = !!(rv.fix_check && rv.fix_check.status === 'fixed' && reviewFocusDim(rv)[0] === dim);
        return { score: score, pass3: score >= 3 || fixedFocus };
      });
      const hits3 = scored.slice(-3).filter(function (x) { return x.pass3; }).length;
      const hits4 = scored.filter(function (x) { return x.score >= 4; }).length;
      const recentScores = scored.slice(-3).map(function (x) { return x.score; });
      let level = 1;
      if (last3.length >= 3 && hits3 >= 2) level = 2;
      if (recent.length >= 4 && hits4 >= 3) level = 3;
      stats[dim] = {
        level: level, attempts: eligible.length, recentCount: last3.length, recentScores: recentScores,
        hits3: hits3, hits4: hits4
      };
    });
    const ranked = all.slice().sort(function (a, b) {
      if (stats[a].level !== stats[b].level) return stats[a].level - stats[b].level;
      return all.indexOf(a) - all.indexOf(b);
    });
    const dim = ranked[0];
    const s = stats[dim];
    const targetLevel = Math.min(3, s.level + 1);
    const step = LADDER_STEPS[dim][targetLevel];
    const labelRow = REVIEW_DIM_LABELS.filter(function (x) { return x[0] === dim; })[0] || [dim, dim];
    return {
      dim: dim, label: labelRow[1], kind: 'ladder_' + dim, level: s.level, targetLevel: targetLevel,
      step: step, stats: stats, hasReviews: reviews.length > 0, attempts: s.attempts,
      recentCount: s.recentCount, recentScores: s.recentScores, hits3: s.hits3
    };
  }

  function ladderUpgradeText(level) {
    if (level >= 3) return '已在 L3：继续在完整企划案里使用这一项，并在周复盘时回看它有没有退步。';
    if (level === 2) return '升级到 L3：最近 4 次要求这一项时，至少 3 次达到 4/5。';
    return '升级到 L2：最近 3 次要求这一项时，至少 2 次达到 3/5；该项的「改写一句」复核为已补上，也计一次。';
  }

  function ladderLastAttempt(plan) {
    const dim = plan.dim;
    const reviews = (DATA.answer_reviews || []).filter(function (rv) {
      return rv && rv.generator === 'ai' && reviewMode(rv) !== 'language';
    });
    reviews.sort(function (a, b) { return String(a.created_at || '').localeCompare(String(b.created_at || '')); });
    const eligible = reviews.filter(function (rv) {
      return reviewActiveDims(rv).indexOf(dim) >= 0 && ((rv.result || {}).dimensions || {})[dim];
    });
    for (let i = eligible.length - 1; i >= 0; i--) {
      const rv = eligible[i];
      const score = reviewDimScore((rv.result || {}).dimensions || {}, dim);
      const fixedFocus = !!(rv.fix_check && rv.fix_check.status === 'fixed' && reviewFocusDim(rv)[0] === dim);
      if (score < 3 && !fixedFocus) return rv;
    }
    return eligible[eligible.length - 1] || null;
  }

  function ladderQuote(review, dim) {
    const answer = String((review || {}).answer || '').replace(/\s+/g, ' ').trim();
    if (!answer) return '';
    const sentences = (answer.match(/[^。！？!?]+[。！？!?]?/g) || [answer]).map(function (s) { return s.trim(); }).filter(Boolean);
    const patterns = {
      evidence: /\d|据|来源|榜|枚|回|DL|PT|万|億/,
      logic: /因为|所以|导致|可能|说明|假设|如果|原因/,
      decision: /我会|先|优先|放弃|预算|选择|下一步|暂不/,
      calibration: /如果|若|假如|一旦|改判|则|维持|正确/
    };
    const matches = sentences.filter(function (s) { return patterns[dim] && patterns[dim].test(s); });
    let chosen = dim === 'calibration'
      ? (matches.length ? matches[matches.length - 1] : sentences[sentences.length - 1] || answer)
      : (matches[0] || sentences[sentences.length - 1] || answer);
    chosen = chosen.trim();
    return chosen.length > 140 ? chosen.slice(0, 140) + '…' : chosen;
  }

  function reviewTodoKey(review) {
    return (review.date || '') + '|' + (review.kind || '') + '|' + (review.id || review.created_at || 'local');
  }

  function reviewTodos(review) {
    const r = (review && review.result) || {};
    const dims = r.dimensions || {};
    if (review.generator !== 'ai') {
      const text = String(r.next_step || '').trim() || String((r.gaps || [])[0] || '').trim() || '按上面的结构项补一句。';
      return [{ text: text }];
    }
    if (reviewMode(review) === 'language') {
      const fix = String(r.single_fix || '').trim();
      if (fix) return [{ text: fix }];
      return [{
        text: (r.gaps || []).length
          ? '对照上面的缺口，只改一处助词、时态、搭配或语域；不要补充未要求的信息。'
          : '这一句已达到要求，不需要修改；可以结束本轮，或换一个对象再练一句。'
      }];
    }
    const focusKey = reviewFocusDim(review)[0];
    const actions = {
      evidence: '核对一个数字的口径：挑答案里的一个数字，补上来源、对象周与单位；可到「指标查询」确认它是否公开。',
      logic: '补一句竞争解释：除了你已经写的原因，还可能因为什么？写出「另一种可能是……」，再补一个能区分两者的数据。',
      decision: '做一次取舍：写清「如果预算只够做一件事，我先做……，暂时放弃……，代价是……」。',
      calibration: '先写反证再下注：补一句「如果看到……，我就改判为……」，把什么会推翻你说清楚。'
    };
    const todo = { text: String(r.single_fix || '').trim() || actions[focusKey] || actions.evidence };
    if (focusKey === 'evidence') {
      todo.link = '#/metrics';
      todo.linkLabel = reviewDimScore(dims, 'evidence') <= 2 ? '去指标查询 →' : '看指标口径 →';
    }
    return [todo];
  }

  function renderSelfComparison(review) {
    if (reviewMode(review) === 'language') return '';
    const self = normalizeSelfAssessment(review.self_assessment);
    if (!self.checks || self.skipped) return '';
    const dims = (review.result || {}).dimensions || {};
    const active = reviewActiveDims(review);
    const checks = SELF_CHECKS.filter(function (x) { return active.indexOf(x[0]) >= 0; });
    const marks = checks.map(function (x) {
      return '<span class="self-mark ' + (self.checks[x[0]] ? 'is-done' : 'is-todo') + '">' + esc(SELF_FOCUS_LABELS[x[0]]) + ' ' + (self.checks[x[0]] ? '✓' : '✗') + '</span>';
    }).join('');
    const differences = [];
    checks.forEach(function (x) {
      if (!dims[x[0]]) return;
      const score = reviewDimScore(dims, x[0]);
      if (self.checks[x[0]] && score <= 2) differences.push('你勾了「' + SELF_FOCUS_LABELS[x[0]] + '」，批改认为还不足');
      if (!self.checks[x[0]] && score >= 4) differences.push('你没勾「' + SELF_FOCUS_LABELS[x[0]] + '」，批改认为已做到');
    });
    let focusNote = '';
    if (self.focus) {
      const aiLow = reviewFocusDim(review);
      if (aiLow && aiLow[0] === self.focus) {
        focusNote = '你和批改都把「' + (SELF_FOCUS_LABELS[self.focus] || self.focus) + '」列为下一步重点。';
      } else if (aiLow) {
        focusNote = '你更担心「' + (SELF_FOCUS_LABELS[self.focus] || self.focus) + '」，批改建议先看「' + aiLow[1] + '」。对照两种判断，再决定改哪一句。';
      }
    }
    const compare = differences.length
      ? '自评与批改有出入：' + differences.join('；') + '。'
      : '你的自评与批改在主要判断上大致一致。';
    return '<div class="ar-self">' +
      '<div class="ar-self-head"><span>批改前自评</span><small>先记下自己的判断，再与反馈对照</small></div>' +
      '<div class="self-marks">' + marks + '</div>' +
      '<p class="ar-self-compare"><strong>自评 × 批改：</strong>' + esc(compare) + (focusNote ? ' ' + esc(focusNote) : '') + '</p>' +
      (self.note ? '<p class="ar-self-note">当时想先改：' + esc(self.note) + '</p>' : '') +
    '</div>';
  }

  function renderFixCheckHtml(check) {
    if (!check || typeof check !== 'object' || !Object.keys(check).length) return '';
    if (!check.available) return '<p class="fix-check-note">' + esc(check.message || 'AI 复核暂不可用；改写已保存。') + '</p>';
    const cls = check.status === 'fixed' ? 'is-fixed' : (check.status === 'partial' ? 'is-partial' : 'is-missing');
    return '<div class="fix-check ' + cls + '"><span class="fix-check-tag">' + esc(check.label || '复核结果') + '</span>' +
      (check.comment ? '<p>' + esc(check.comment) + '</p>' : '') +
      (check.next ? '<p class="fix-check-next"><strong>下一步：</strong>' + esc(check.next) + '</p>' : '') +
    '</div>';
  }

  function renderReviewHtml(review, currentAnswer) {
    if (!review || !review.result) return '';
    const r = review.result || {};
    const isAi = review.generator === 'ai';
    const isLadder = String(review.kind || '').indexOf('ladder_') === 0;
    const languageMode = reviewMode(review) === 'language';
    if (languageMode && isAi && r.review_mode !== 'language') {
      return '<div class="answer-review is-legacy" data-review-date="' + attr(review.date || '') + '" data-review-kind="' + attr(review.kind || '') + '">' +
        '<div class="ar-top"><div class="ar-id"><span class="ar-source">日语表达批改</span></div><span class="ar-top-hint">旧标准批改，已不适用</span></div>' +
        '<p class="ar-flow-note ar-language-note">这道题现在只评日语是否自然、正式、正确。这条反馈按旧标准生成，请点「重新批改」按新标准重判。</p>' +
        '<button class="btn btn-accent btn-sm" type="button" data-action="grade">按新标准重新批改</button>' +
      '</div>';
    }
    const dims = r.dimensions || {};
    const activeDims = reviewActiveDims(review);
    const dimHtml = isAi ? reviewDimLabels(review).filter(function (x) { return activeDims.indexOf(x[0]) >= 0; })
      .map(function (x) { return reviewDimRow(x[0], dims[x[0]], x[1]); }).join('') : '';
    const cal = r.calibration || {};
    const calLabels = [['claim', '你的判断'], ['evidence_used', '已经用到的证据'], ['missing_evidence', '还缺的证据'], ['assumption', '值得检查的假设'], ['counterevidence', '反证 / 什么会推翻'], ['confidence_note', '信心校准']];
    const calRows = languageMode ? '' : calLabels.filter(function (x) { return cal[x[0]]; }).map(function (x) {
      return '<div><dt>' + esc(x[1]) + '</dt><dd>' + esc(cal[x[0]]) + '</dd></div>';
    }).join('');
    const strengths = (r.strengths || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
    const gaps = (r.gaps || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
    const stale = currentAnswer !== undefined && String(review.answer || '') !== String(currentAnswer || '');
    const source = isAi ? (languageMode ? 'AI 批改 · 日语表达' : 'AI 批改') : (languageMode ? '日语表达批改 · 暂不可用' : '结构自查 · 不计分');
    const focus = reviewFocusDim(review);
    const focusDim = dims[focus[0]] || {};
    const focusScore = Math.max(0, Math.min(5, Number(focusDim.score) || 0));
    const focusFix = String(r.single_fix || '').trim();
    const ruleFocus = String((r.gaps || [])[0] || r.next_step || '').trim();
    const firstStrength = (r.strengths || [])[0] || '';
    const savedTodos = readLS(LS_TODOS, {});
    const checked = Array.isArray(savedTodos[reviewTodoKey(review)]) ? savedTodos[reviewTodoKey(review)] : [];
    const todoHtml = reviewTodos(review).map(function (t, i) {
      const done = checked.indexOf(i) >= 0;
      return '<li class="ar-todo' + (done ? ' is-done' : '') + '"><label><input type="checkbox" class="ar-todo-check" data-todo-idx="' + i + '"' + (done ? ' checked' : '') + '><span class="ar-todo-text">' + esc(t.text) + '</span></label>' +
        (t.link ? '<a class="ar-todo-link" href="' + attr(t.link) + '">' + esc(t.linkLabel || '去看看 →') + '</a>' : '') + '</li>';
    }).join('');
    const dots = REVIEW_STEPS.map(function (title, i) {
      return '<i class="ar-step-dot' + (i === 0 ? ' is-cur' : '') + '" data-step-dot="' + i + '"></i>';
    }).join('');
    const selfHtml = isAi ? renderSelfComparison(review) : '';
    const fullHtml = dimHtml || strengths || gaps || calRows || r.next_step || r.follow_up || r.rewrite || r.note;
    const moreSummary = languageMode
      ? '想深入时，再展开完整反馈（语言评分 / 全部依据）'
      : (isAi ? (isLadder ? '想深入时，再展开完整反馈（本项评分 / 全部依据）' : '想深入时，再展开完整反馈（参考分 / 四维反馈 / 全部依据）') : '想深入时，再展开完整自查（结构检查 / 全部依据）');
    const goodTitle = languageMode ? '表达得好' : (isAi ? '做得好' : '结构上已做到');
    const gapTitle = languageMode ? '可以更自然 / 更正式' : (isAi ? '需要补的' : '结构上还缺');
    const moreHtml = fullHtml ? '<details class="ar-more"><summary>' + moreSummary + '</summary><div class="ar-more-body">' +
      ((isAi && r.score != null && !isLadder) ? '<p class="ar-scoreline"><span>本次参考分</span><b>' + esc(r.score) + '</b><small>/100 · 只用于观察同一类答案的变化，不是能力等级</small></p>' : '') +
      (dimHtml ? '<div class="ar-dims">' + dimHtml + '</div>' : '') +
      ((strengths || gaps) ? '<div class="ar-two"><div><h4>' + goodTitle + '</h4><ul>' + strengths + '</ul></div><div><h4>' + gapTitle + '</h4><ul>' + gaps + '</ul></div></div>' : '') +
      (calRows ? '<div class="ar-cal"><h4>思路校准</h4><dl>' + calRows + '</dl></div>' : '') +
      (r.next_step ? '<p class="ar-next"><strong>下一步：</strong>' + esc(r.next_step) + '</p>' : '') +
      (r.follow_up ? '<p class="ar-follow"><strong>再追问：</strong>' + esc(r.follow_up) + '</p>' : '') +
      (r.rewrite ? '<details class="ar-rewrite"><summary>' + (languageMode ? '参考说法（更自然 / 更正式的说法）' : '参考改写（对照结构，不要背）') + '</summary><p>' + esc(r.rewrite) + '</p></details>' : '') +
      (r.note ? '<p class="ar-note">' + esc(r.note) + '</p>' : '') +
    '</div></details>' : '';
    const panel0Note = isAi
      ? (languageMode ? '先看这句是否自然、正式、正确；下面一步一步来。' : '先看这一句就够。下面一步一步来，每次只看一小块。')
      : (languageMode ? '本轮 AI 批改暂不可用，日语表达暂时无法判定；原句已保存，稍后可以重新批改。' : '本轮 AI 批改暂不可用：下面是结构自查，不计分、不与 AI 的参考分比较；稍后可以重新批改。');
    const panel1Html = isAi
      ? '<h4 class="ar-panel-title">只挑一个最值得改的地方</h4>' +
        '<p class="ar-focus-label">' + (languageMode ? '语言上最值得改的一项' : (isLadder ? '本题只评这一项' : '最低的一项')) + '：<b>' + esc(focus[1]) + ' ' + focusScore + '/5</b></p>' +
        '<p class="ar-focus-comment">' + esc(focusDim.comment || '') + '</p>' +
        (focusFix ? '<p class="ar-focus-gap"><strong>只改这一处：</strong>' + esc(focusFix) + '</p>' : '') +
        (firstStrength ? '<p class="ar-good-note"><strong>你已经做到：</strong>' + esc(firstStrength) + '</p>' : '') +
        '<p class="ar-flow-note">' + (languageMode ? '其他维度先不看；最后可以展开完整语言反馈。' : (isLadder ? '这道题只看这一项；最后可以展开完整反馈。' : '其他项先不看；最后可以展开完整批改。')) + '</p>'
      : (languageMode
        ? '<h4 class="ar-panel-title">暂时无法判断日语表达</h4>' +
          '<p class="ar-focus-gap"><strong>说明：</strong>' + esc(ruleFocus || r.summary || '') + '</p>' +
          '<p class="ar-flow-note">日语表达需要 AI 判断；这条没有用分析规则来打分。稍后重新批改即可。</p>'
        : '<h4 class="ar-panel-title">先补这一处（不计分）</h4>' +
          '<p class="ar-focus-gap"><strong>结构上先补：</strong>' + esc(ruleFocus || '对照下面的结构项补一句。') + '</p>' +
          (firstStrength ? '<p class="ar-good-note"><strong>结构上已看到：</strong>' + esc(firstStrength) + '</p>' : '') +
          '<p class="ar-flow-note">这不是对整篇答案的质量评分；AI 恢复后重新批改，会只挑一个真正值得改的地方。</p>');
    const panel2Note = isAi ? '只做下面这一条；然后在下方改写那一句，这一轮就闭合了。' : (languageMode ? '先按下面提示处理；这一步不计分。' : '先按下面这一条补一句；这一步不计分。');
    const fixCheckable = !!review.id;
    const fixHint = fixCheckable ? '只改最关键的一处；保存后自动复核这一句；原回答会保留' : '只改最关键的一处；原回答会保留，改写稿进入企划档案';
    const fixButtonText = fixCheckable ? (review.fix_note ? '更新改写并复核' : '保存并复核') : (review.fix_note ? '更新改写' : '保存改写');
    return '<div class="answer-review ' + (stale ? 'is-stale' : '') + '" data-review-date="' + attr(review.date || '') + '" data-review-kind="' + attr(review.kind || '') + '">' +
      '<div class="ar-top"><div class="ar-id"><span class="ar-source">' + source + '</span>' + ((isAi && r.level && !isLadder) ? '<span class="ar-level">' + esc(r.level) + '</span>' : '') + '</div><span class="ar-top-hint">' + (isAi ? (languageMode ? '先看是否自然、正式、正确，再只改一处' : (isLadder ? '先看是否达到合格线，再只改一处；只评这一项' : '先看结论，再只改一处；参考分收在最后')) : (languageMode ? 'AI 暂时不可用：日语表达暂未判定' : 'AI 暂时不可用：只做结构检查，不计分')) + '</span></div>' +
      selfHtml +
      '<div class="ar-flow">' +
        '<div class="ar-flow-progress">' + dots + '<span class="ar-flow-label" data-step-label aria-live="polite">第 1 / ' + REVIEW_STEPS.length + ' 步 · ' + esc(REVIEW_STEPS[0]) + '</span></div>' +
        '<section class="ar-panel" data-step-panel="0">' +
          '<p class="ar-summary">' + esc(r.summary || '') + '</p>' +
          '<p class="ar-flow-note">' + panel0Note + '</p>' +
        '</section>' +
        '<section class="ar-panel" data-step-panel="1" hidden>' + panel1Html + '</section>' +
        '<section class="ar-panel" data-step-panel="2" hidden>' +
          '<h4 class="ar-panel-title">现在就做</h4>' +
          '<p class="ar-flow-note">' + panel2Note + '</p>' +
          '<ul class="ar-todos">' + todoHtml + '</ul>' +
          (isAi ? '<p class="ar-flow-note">不必重写整篇；改写稿会保留原答案。</p>' : '<p class="ar-flow-note">AI 暂不可用时也可以先保存改写；稍后重新批改会重新评估。</p>') +
        '</section>' +
        '<div class="ar-steps-nav">' +
          '<button class="btn btn-ghost btn-sm" type="button" data-action="review-prev" hidden>← 上一步</button>' +
          '<button class="btn btn-accent btn-sm" type="button" data-action="review-next">下一步：只挑一处改</button>' +
        '</div>' +
      '</div>' +
      moreHtml +
      '<div class="ar-fix" data-fix-date="' + attr(review.date || '') + '" data-fix-kind="' + attr(review.kind || '') + '">' +
        '<div class="ar-fix-head"><span class="ar-fix-title">改写一句 · 留下修正痕迹</span><span class="ar-fix-hint">' + fixHint + '</span></div>' +
        '<textarea class="ar-fix-input" rows="2" maxlength="500" aria-label="改写最关键的一句" placeholder="' + (languageMode ? '例：把「…」改成「…」；更自然、更正式的说法是……' : '例：我原来把『…』当成了事实；更准确的一句是『…』，因为……') + '">' + esc(review.fix_note || '') + '</textarea>' +
        '<div class="ar-fix-foot"><span class="ar-fix-status" data-fix-status>' + (review.fixed_at ? '已保存于 ' + esc(fmtShort(review.fixed_at)) : (fixCheckable ? '一句话即可；保存后只复核这一句' : '一句话即可；Ctrl / ⌘ + Enter 保存')) + '</span><button class="btn btn-accent btn-sm" type="button" data-action="save-fix">' + fixButtonText + '</button></div>' +
        '<div class="ar-fix-check" data-fix-check>' + renderFixCheckHtml(review.fix_check) + '</div>' +
      '</div>' +
      (stale ? '<p class="ar-stale">答案已经修改；重新点「批改」后这里会更新。</p>' : '') +
      (review.created_at ? '<div class="ar-time">批改于 ' + esc(fmtShort(review.created_at)) + '</div>' : '') +
    '</div>';
  }

  function localGrade(date, kind, prompt, answer, context) {
    const text = String(answer || '').replace(/\s+/g, ' ').trim();
    if (isLanguageKind(kind)) {
      const result = {
        score: 0, level: '',
        summary: '这是一道日语表达练习；离线或静态站点没有 AI，无法判断是否自然、正式、正确。原句已保存，之后在本地站点重新批改即可。',
        dimensions: {}, strengths: [], gaps: [], calibration: {},
        next_step: '在本地站点连接 AI 后，重新点「批改」。',
        follow_up: '', rewrite: '', single_fix: '', review_mode: 'language',
        generator: 'rule',
        note: '日语表达批改需要 AI；系统不会用分析规则假装判断日语对错。'
      };
      return { id: null, date: date, kind: kind, prompt: prompt, answer: text, result: result, generator: 'rule', model: '', created_at: localIsoNow() };
    }
    const nums = text.match(/\d[\d,.]*\s*(?:万|亿|枚|回|pt|Pt|PT|dl|DL|%|％|名|位|週|周|倍)?/g) || [];
    const low = text.toLowerCase();
    const has = function (words) { return words.some(function (w) { return low.indexOf(String(w).toLowerCase()) >= 0; }); };
    const chartTerms = ['榜', '排名', '第', '位', '枚', '回', 'dl', 'pt', '销量', '播放', '再生', '下载', '点数', '占比', '集中'];
    const causalTerms = ['因为', '所以', '由于', '导致', '原因', '机制', '来自', '源于', '因此', '从而', '说明', '假设'];
    const hypothesisTerms = ['假设', '可能', '也许', '一种解释', '另一种', '如果', '推测', '竞争'];
    const actionTerms = ['我会', '先做', '优先', '下一步', '预算', '投入', '验证', '测试', '补', '安排', '行动', '尝试'];
    const tradeoffTerms = ['代价', '牺牲', '取舍', '只有', '只能', '放弃', '成本', '风险', '优先'];
    const uncertaintyTerms = ['不确定', '可能', '未必', '不能证明', '需要验证', '仍然', '假设', '局限', '偏差'];
    const falsifyTerms = ['推翻', '反证', '证伪', '如果', '除非', '看到', '下周', '下週', '验证', '检查', '会改变'];
    const counterTerms = ['但是', '然而', '另一方面', '反过来', '反例', '反驳', '相反', '不过'];
    const uniqueNums = Array.from(new Set(nums));
    let evidence = 1 + (nums.length ? 2 : 0) + (has(chartTerms) ? 1 : 0) + (text.length >= 80 ? 1 : 0) + (uniqueNums.length >= 2 ? 1 : 0);
    let logic = 1 + (has(causalTerms) ? 2 : 0) + (has(hypothesisTerms) ? 1 : 0) + (has(counterTerms) ? 1 : 0) + (text.length >= 100 ? 1 : 0);
    let decision = 1 + (has(actionTerms) ? 2 : 0) + (has(tradeoffTerms) ? 1 : 0) + (has(falsifyTerms) ? 1 : 0) + (text.length >= 80 ? 1 : 0);
    let calibration = 1 + (has(uncertaintyTerms) ? 2 : 0) + (has(falsifyTerms) ? 1 : 0) + (has(counterTerms) ? 1 : 0) + (text.length >= 100 ? 1 : 0);
    evidence = Math.min(5, evidence); logic = Math.min(5, logic); decision = Math.min(5, decision); calibration = Math.min(5, calibration);
    if (text.length < 20) { evidence = Math.min(evidence, 2); logic = Math.min(logic, 2); decision = Math.min(decision, 2); calibration = Math.min(calibration, 2); }
    let score = Math.round((evidence * 1.2 + logic * 1.2 + decision + calibration * 1.1) / 22.5 * 100);
    if (text.length < 20) score = Math.min(score, 35);
    score = Math.max(0, Math.min(88, score));
    const level = score >= 85 ? '接近企划' : (score >= 70 ? '良好' : (score >= 50 ? '基础' : '待起步'));
    const strengths = [];
    const gaps = [];
    if (evidence >= 3) strengths.push('已经开始用具体数字或榜单术语支撑判断。'); else gaps.push('证据还偏少：至少引用一个名次、单位或对象周，并说明它来自哪张榜。');
    if (logic >= 3) strengths.push('写出了因果或假设，而不是只给结论。'); else gaps.push('因果链偏薄：把『因为…所以…』写完整，并标出这是事实还是假设。');
    if (decision >= 3) strengths.push('有可执行的动作或取舍意识。'); else gaps.push('还缺下一步：如果预算只够做一件事，先做什么、代价是什么。');
    if (calibration >= 3) strengths.push('意识到结论的边界或需要验证。'); else gaps.push('校准不足：写清什么结果会推翻你，以及你有多确定。');
    if (!strengths.length) strengths.push('你愿意先写下判断，这本身就是反馈循环的起点。');
    if (!gaps.length) gaps.push('结构已经比较完整；下一步是把假设收紧成一个可量化的预测。');
    let summary = '观点有了，但还没有把榜单里的数字变成证据。';
    if (nums.length && has(causalTerms) && has(actionTerms) && has(uncertaintyTerms.concat(falsifyTerms))) summary = '结构比较完整，下一步重点是把假设再收紧。';
    else if (nums.length && has(causalTerms) && has(actionTerms)) summary = '分析已经有结构，还缺一个可验证的边界。';
    else if (nums.length && has(causalTerms)) summary = '判断有了，但还缺一个可执行的下一步。';
    else if (nums.length) summary = '判断有了，但因果机制还比较薄。';
    const firstSentence = text ? text.split(/[。！？!?]\s*/)[0].slice(0, 180) : '';
    const strongTone = has(['一定', '必然', '肯定', '绝对']);
    let nextStep = '把答案压缩成一句可验证的预测：指标、时间、阈值。';
    if (evidence < 3) nextStep = '重写一次：先写两条可见数据，再写一个竞争假设，最后写你会怎么验证。';
    else if (logic < 3) nextStep = '把结论改成一个假设，并写出它最可能错在哪里。';
    else if (decision < 3) nextStep = '补一句取舍：如果预算只够做一件事，先做什么、放弃什么。';
    const result = {
      score: score, level: level, summary: summary,
      dimensions: {
        evidence: { score: evidence, comment: '是否引用了口径正确的数字与事实。' },
        logic: { score: logic, comment: '是否写出机制、竞争假设与反证。' },
        decision: { score: decision, comment: '是否给出动作、代价与优先顺序。' },
        calibration: { score: calibration, comment: '是否意识到不确定性、验证方式与失败条件。' }
      },
      strengths: strengths, gaps: gaps,
      calibration: {
        claim: firstSentence || '还没有可识别的判断句。',
        evidence_used: uniqueNums.length ? uniqueNums.join('、').slice(0, 240) : '还没有引用具体数字。',
        missing_evidence: '与对象周、口径一致的跨榜数据，或能区分竞争假设的外部指标。',
        assumption: '你默认了当前名次变化能代表真实需求或热度；需要检查这个前提。',
        counterevidence: '如果下周名次/播放/销量没有按你的假设变化，或出现相反渠道的数据，判断应被修正。',
        confidence_note: strongTone ? '语气较强（出现了『一定 / 必然 / 肯定』等），但缺少反证条件。' : '语气比较克制；建议再补上概率或可证伪条件。'
      },
      next_step: nextStep,
      follow_up: '如果下周这条数据反转，你会改哪个判断？',
      rewrite: '',
      generator: 'rule',
      note: '离线结构自查（不计分）：只检查有没有数字、因果、行动与边界；不替代 AI 对事实和口径的判断。'
    };
    return { id: null, date: date, kind: kind, prompt: prompt, answer: text, result: result, generator: 'rule', model: '', created_at: localIsoNow() };
  }

  function editorBlock(date, kind, opts) {
    opts = opts || {};
    const log = getLog(date, kind);
    const val = log ? (log.content || '') : '';
    const prompt = opts.prompt || '';
    const meta = opts.meta || (log && log.meta) || null;
    const metaAttr = meta ? ' data-meta="' + attr(JSON.stringify(meta)) + '"' : '';
    const review = latestReview(date, kind);
    const allowGrade = opts.grade !== false;
    const optionalSelf = allowGrade && !review && !isLanguageKind(kind)
      ? '<details class="self-opt"><summary>先自评再看批改（可选，约 30 秒）</summary>' + selfCheckHtml(kind) + '</details>'
      : '';
    return '<div class="editor ' + (val ? 'saved' : '') + '">' +
      '<div class="editor-head"><span class="editor-label">' + esc(opts.label || '我的笔记') + '</span><span class="editor-hint">' + esc(opts.hint || 'Ctrl / ⌘ + Enter 保存 · 自动进入 7 天复盘') + '</span></div>' +
      '<textarea data-editor data-date="' + attr(date) + '" data-kind="' + attr(kind) + '" data-prompt="' + attr(prompt) + '"' + metaAttr + ' rows="' + (opts.rows || 4) + '" placeholder="' + attr(opts.placeholder || '写下你的判断与依据…') + '" aria-label="' + attr(opts.label || '我的笔记') + '">' + esc(val) + '</textarea>' +
      '<div class="editor-foot"><span class="char-count">' + val.length + ' 字</span><span class="editor-actions">' +
        (allowGrade ? '<button class="btn btn-ghost btn-sm" type="button" data-action="grade">批改 · 校准</button>' : '') +
        '<button class="btn btn-accent btn-sm" type="button" data-action="save">' + (val ? '更新保存' : (opts.saveLabel || '保存到训练档案')) + '</button>' +
      '</span></div>' +
      (allowGrade ? optionalSelf + '<div class="review-mount" data-review-mount>' + renderReviewHtml(review, val) + '</div>' : '') +
      '</div>';
  }

  // ---------- header / footer ----------
  function bellSvg() {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/></svg>';
  }

  function mentorGroupHtml() {
    const entries = state.mentorInbox || [];
    const unread = entries.filter(function (entry) { return !isMentorRead(entry); }).length;
    const rows = entries.length ? entries.map(function (entry) {
      const read = isMentorRead(entry);
      const label = MENTOR_TAGS[entry.tag] || '前辈消息';
      const summary = String(entry.text || '').replace(/\s+/g, ' ').trim();
      return '<div class="notif-row mentor-row ' + (read ? 'is-read' : 'is-unread') + '">' +
        '<a class="notif-item mentor-item' + (read ? ' is-read' : '') + '" href="#/planning" data-mentor-id="' + attr(entry.id) + '">' +
        '<span class="mentor-symbol" aria-hidden="true">澪</span>' +
        '<span class="notif-body">' +
          '<span class="mentor-tag-row"><span class="notif-deep-tag mentor-tag">' + esc(label) + '</span>' + (entry.ai ? '<span class="mentor-ai-tag">AI 措辞</span>' : '') + '</span>' +
          '<span class="notif-summary">' + esc(summary) + '</span>' +
          '<span class="notif-meta">' + esc(relTime(entry.at)) + ' · 点开回到带教台</span>' +
        '</span></a>' +
        '<button type="button" class="notif-mark" data-action="toggle-mentor" data-mentor-id="' + attr(entry.id) + '" aria-label="' + (read ? '标为未读' : '标为已读') + '" title="' + (read ? '标为未读' : '标为已读') + '">' + (read ? '标为未读' : '标为已读') + '</button>' +
      '</div>';
    }).join('') : '<div class="notif-empty mentor-empty">暂时没有前辈的新交接。她来时，这里会留下记录。</div>';
    return '<section class="notif-group mentor-group" aria-label="澪前辈的工作交接">' +
      '<div class="notif-grouphead"><div><strong>澪前辈</strong><small>' + entries.length + ' 条交接记录 · ' + unread + ' 条未读</small></div>' +
      (unread ? '<button type="button" class="notif-allread" data-action="read-all-mentor">全部已读</button>' : (entries.length ? '<span class="notif-done">已读完</span>' : '')) + '</div>' +
      '<div class="notif-list">' + rows + '</div>' +
    '</section>';
  }

  function notifPanelHtml() {
    if (!state.notifOpen) return '';
    const items = notifItems();
    const unread = items.filter(function (it) { return !isNotifRead(it); }).length;
    const deepCount = items.filter(function (it) { return it.is_deep; }).length;
    const mentorUnread = mentorUnreadCount();
    const rows = items.length ? items.map(function (it) {
      const read = isNotifRead(it);
      const key = notifKey(it);
      const deep = !!it.is_deep;
      const summary = it.one_line || it.summary || it.title;
      const summarySource = it.summary_generator === 'ai' ? 'AI 摘要' : '原文摘要';
      return '<div class="notif-row ' + (read ? 'is-read' : 'is-unread') + (deep ? ' is-deep' : '') + '">' +
        '<a class="notif-item ' + (it.is_sony ? 'is-sony ' : '') + (read ? 'is-read ' : '') + (deep ? 'is-deep ' : '') + '" href="' + safeUrl(it.url) + '" target="_blank" rel="noopener" data-notif-id="' + attr(key) + '">' +
        '<span class="notif-symbol ' + (deep ? 'is-deep' : '') + '" aria-hidden="true">' + (deep ? '◆' : '●') + '</span>' +
        '<span class="notif-body">' +
          (deep ? '<span class="notif-deep-tag" title="' + attr(it.deep_reason || '') + '">◆ 深读 · 分析</span>' : '') +
          '<span class="notif-summary">' + esc(summary) + '</span>' +
          '<span class="notif-original" title="原标题">' + esc(it.title) + '</span>' +
          '<span class="notif-meta">' + esc(it.music_category || it.type_label || '') + ' · ' + esc(it.source_name || '') + ' · ' + esc(relTime(it.published_at)) + ' · ' + summarySource + '</span>' +
        '</span></a>' +
        '<button type="button" class="notif-mark" data-action="toggle-notif" data-notif-id="' + attr(key) + '" aria-label="' + (read ? '标为未读' : '标为已读') + '" title="' + (read ? '标为未读' : '标为已读') + '">' + (read ? '标为未读' : '标为已读') + '</button>' +
      '</div>';
    }).join('') : '<div class="notif-empty">暂时没有音乐快讯，稍后再来看看。</div>';
    return '<aside class="notif-panel is-open" role="dialog" aria-label="消息中心">' +
      '<div class="notif-head"><div><strong>消息</strong><small>澪前辈交接 + 音乐快讯 · ' + (unread + mentorUnread) + ' 条未读</small></div><button class="notif-close" data-action="toggle-notifications" aria-label="关闭消息">×</button></div>' +
      '<div class="notif-scroll">' + mentorGroupHtml() +
        '<section class="notif-group music-group" aria-label="最新音乐快讯">' +
          '<div class="notif-grouphead"><div><strong>最新音乐快讯</strong><small>只显示音乐相关消息 · ' + unread + ' 条未读 / 共 ' + items.length + ' 条 · ◆ 深读 ' + deepCount + ' 条</small></div>' +
          (unread ? '<button type="button" class="notif-allread" data-action="read-all-notifications">全部已读</button>' : (items.length ? '<span class="notif-done">已读完</span>' : '')) + '</div>' +
          '<div class="notif-list">' + rows + '</div>' +
        '</section>' +
      '</div>' +
      '<div class="notif-foot"><span>点前辈消息会回到带教台对话 · ● 快讯 / ◆ 深读</span></div></aside>';
  }

  function newsflashStrip() {
    const items = notifItems();
    if (!items.length) return '';
    return '<section class="newsflash" aria-label="最新音乐快讯"><span class="newsflash-label">音乐快讯</span><div class="newsflash-track">' + items.slice(0, 6).map(function (it) {
      const deep = !!it.is_deep;
      const summary = it.one_line || it.summary || it.title;
      const tip = (deep ? '◆ 深读｜' : '') + '摘要：' + summary + '｜原标题：' + it.title;
      return '<a class="newsflash-item ' + (it.is_sony ? 'is-sony ' : '') + (isNotifRead(it) ? 'is-read ' : '') + (deep ? 'is-deep ' : '') + '" href="' + safeUrl(it.url) + '" target="_blank" rel="noopener" title="' + attr(tip) + '" data-notif-id="' + attr(notifKey(it)) + '"><span class="nf-time">' + esc(relTime(it.published_at)) + '</span><span class="nf-symbol ' + (deep ? 'is-deep' : '') + '" aria-hidden="true">' + (deep ? '◆' : '●') + '</span>' + (it.is_sony ? '<span class="nf-sony">索尼</span>' : '') + (deep ? '<span class="nf-deep">深读</span>' : '') + '<span class="nf-title">' + esc(summary) + '</span></a>';
    }).join('') + '</div><button class="newsflash-more" data-action="toggle-notifications" aria-label="查看全部快讯">全部 →</button></section>';
  }

  function mainNavHtml(routeName) {
    return NAV_GROUPS.map(function (g) {
      const inGroup = g.routes.indexOf(routeName) >= 0;
      if (!g.items) {
        return '<a class="nav-link ' + (inGroup ? 'is-active' : '') + '" href="' + g.href + '" aria-current="' + (inGroup ? 'page' : 'false') + '">' + esc(g.label) + '</a>';
      }
      const links = g.items.map(function (it) {
        return '<a class="nav-menu-link ' + (routeName === it[0] ? 'is-active' : '') + '" href="#' + it[0] + '">' + esc(it[1]) + '</a>';
      }).join('');
      return '<details class="nav-group">' +
        '<summary class="nav-link nav-trigger ' + (inGroup ? 'is-active' : '') + '">' + esc(g.label) + '<span class="nav-caret" aria-hidden="true"></span></summary>' +
        '<div class="nav-menu" role="menu">' + links + '</div>' +
      '</details>';
    }).join('');
  }

  function renderHeader() {
    if (!headerEl) return;
    const route = state.route;
    const active = route.name === 'issue' ? 'archive' : route.name;
    const m = DATA.meta;
    const p = DATA.digest || {};
    const icon = currentTheme() === 'dark'
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/></svg>';
    headerEl.innerHTML =
      '<div class="ticker"><div class="ticker-inner">' +
        '<span class="t-item"><span class="t-dot"></span>TOKYO · ' + esc(m.today) + ' · ' + esc(weekdayOf(m.today)) + '</span>' +
        '<span class="t-item t-hide-m">第 ' + esc(m.issue_no) + ' 期</span>' +
        '<span class="t-item t-hide-m">' + esc(genLabel(p)) + '</span>' +
        '<span class="t-spacer"></span>' +
        '<span class="t-badge">A&amp;R FIELD NOTES</span>' +
      '</div></div>' +
      '<div class="masthead">' +
        '<a class="brand" href="#/today" aria-label="企划训练场 首页"><span class="seal">訓</span><span class="brand-text"><strong>企划训练场</strong><em>A&amp;R FIELD NOTES</em></span></a>' +
        '<nav class="main-nav" aria-label="主导航">' + mainNavHtml(active) + '</nav>' +
        '<div class="mast-actions">' +
          (function () {
            const unread = notifUnreadCount() + mentorUnreadCount();
            const label = unread ? '消息中心：' + unread + ' 条未读' : '消息中心：没有未读';
            return '<button class="icon-btn notif-btn" data-action="toggle-notifications" aria-label="' + attr(label) + '" aria-expanded="' + (state.notifOpen ? 'true' : 'false') + '" title="消息（前辈交接与音乐快讯）">' + bellSvg() + (unread > 0 ? '<span class="notif-badge">' + (unread > 9 ? '9+' : unread) + '</span>' : '') + '</button>';
          })() +
          '<button class="icon-btn" data-action="toggle-theme" aria-label="切换深浅色主题" title="切换深浅色">' + icon + '</button>' +
        '</div>' +
      '</div>' + notifPanelHtml();
  }

  function renderFooter() {
    if (!footerEl) return;
    const m = DATA.meta;
    footerEl.innerHTML =
      '<div class="footer-inner">' +
        '<div class="footer-brand"><span class="seal">訓</span><div><strong>企划训练场 · A&amp;R Field Notes</strong><p>' + esc(m.tagline) + '</p></div></div>' +
        '<div class="footer-links">' + NAV.map(function (n) { return '<a href="' + n[2] + '">' + esc(n[1]) + '</a>'; }).join('') + '</div>' +
        '<p class="footer-disclaimer">' + esc(m.disclaimer) + ' 本站不展示任何账号密钥；所有 API Key 只保存在你本机的 .env 或 GitHub Secrets 中。' + (m.public_mode ? ' 本页为公开只读版：你的练习与「已掌握」进度只保存在当前浏览器本地，不会上传。' : '') + '</p>' +
        '<div class="footer-meta"><span>GENERATED · ' + esc(m.generated_at || '') + '</span><span>VERSION ' + esc(m.version || '1.0.0') + ' · ' + esc(genLabel(DATA.digest)) + '</span></div>' +
      '</div>';
  }

  // ---------- section heading ----------
  function sectionHead(no, en, title, note) {
    return '<div class="section-head"><div class="section-head-main"><span class="section-no">' + esc(no) + '</span><div class="section-titles"><div class="eyebrow">' + esc(en) + '</div><h2>' + esc(title) + '</h2></div></div>' + (note ? '<div class="section-head-note">' + esc(note) + '</div>' : '') + '</div>';
  }

  // ---------- Today: hero ----------
  const TODAY_FOCUS = {
    chart: { title: '读一条榜单信号', why: '先看口径，再把名次读成渠道、受众与下一步判断。', minutes: 4, target: 'sec-chart' },
    sony: { title: '拆一条索尼案例', why: '只拆一个真实动作，写下一句「如果是我会……」。', minutes: 5, target: 'sec-sony' },
    industry: { title: '带走一条行业打法', why: '把别人的动作，变成你在自己处境里能试的第一步。', minutes: 3, target: 'sec-industry' },
    jp: { title: '用日语处理一个小场景', why: '先听、再回答，最后把追问写成一句自己的工作表达。', minutes: 3, target: 'sec-jp' },
    practice: { title: '完成今日练习题', why: '把今天的素材变成一个可保存、可展示的小产出。', minutes: 10, target: 'sec-practice' },
    weekly: { title: '收拢本周，做一次周复盘', why: '把本周的判断、错误与日语收成一页，再决定下周只改哪一处。', minutes: 20, href: '#/weekly' }
  };

  function stripTimeLead(text) {
    // Older editorial copy embedded its own time estimate (often inconsistent
    // with the actual module times). Time guidance now comes from the plan.
    return String(text || '').replace(/^今天\s*[\d０-９.]+\s*分钟[：:，,]\s*/, '');
  }

  function todayFocus(p, isArchive) {
    const d = new Date(String(p.date || '') + 'T12:00:00');
    const dow = isNaN(d.getTime()) ? 1 : d.getDay();
    const plan = { 0: 'weekly', 1: 'chart', 2: 'sony', 3: 'industry', 4: 'chart', 5: 'sony', 6: 'jp' };
    function available(key) {
      if (key === 'chart') return !!(p.chart_signal && p.chart_signal.kind !== 'unavailable' && (p.chart_signal.title || p.chart_signal.summary_zh));
      if (key === 'sony') return !!(p.sony_event && (p.sony_event.title_jp || p.sony_event.title_zh));
      if (key === 'industry') return !!(p.industry_signal && (p.industry_signal.title_jp || p.industry_signal.title_zh));
      if (key === 'jp') return !!(p.jp_card && (p.jp_card.term || p.jp_card.word));
      if (key === 'practice') return !!(p.practice || p.knowledge_card);
      if (key === 'weekly') return !isArchive && !!(DATA.weekly && !DATA.weekly.unavailable);
      return false;
    }
    if (!isArchive) {
      const ladder = ladderProfile();
      if (ladder.hasReviews) {
        return {
          key: 'ladder', title: '只练一处：' + ladder.label,
          why: '只练「' + ladder.label + '」这一项：' + ladder.step.title + '。批改只看这一项。',
          minutes: ladder.step.minutes, target: 'sec-ladder'
        };
      }
    }
    let key = plan[dow] || 'chart';
    if (!available(key)) {
      key = ['chart', 'sony', 'industry', 'jp', 'practice'].find(available) || 'practice';
    }
    return Object.assign({ key: key }, TODAY_FOCUS[key]);
  }

  function todayHero(p, isArchive) {
    const parts = String(p.date || '').split('-');
    const day = parts[2] || '';
    const month = parts[1] || '';
    const year = parts[0] || '';
    const logGuess = getLog(p.date, 'guess');
    const logPractice = getLog(p.date, 'practice');
    const sonyDone = !!getLog(p.date, 'sony_note') || !!getLog(p.date, 'sony_questions');
    const industryDone = !!getLog(p.date, 'industry_note') || !!getLog(p.date, 'industry_question');
    const jpDone = !!getLog(p.date, 'jp_probe');
    const knowledgeDone = !!getLog(p.date, 'knowledge_apply');
    const ladder = !isArchive ? ladderProfile() : null;
    const ladderItem = (ladder && ladder.hasReviews) ? [{ no: '階', title: '当前台阶 · ' + ladder.label, time: ladder.step.minutes + ' 分钟', minutes: ladder.step.minutes, target: 'sec-ladder', done: !!getLog(p.date, ladder.kind) }] : [];
    const menu = ladderItem.concat([
      { no: '01', title: '榜单信号', time: '4 分钟', minutes: 4, target: 'sec-chart', done: !!logGuess },
      { no: '02', title: '索尼案例', time: '5 分钟', minutes: 5, target: 'sec-sony', done: sonyDone },
      { no: '10', title: '10 秒判断', time: '10 秒', minutes: 0.17, target: 'sec-bet', done: !!getLog(p.date, 'bet') },
      { no: '03', title: '行业信号', time: '3 分钟', minutes: 3, target: 'sec-industry', done: industryDone },
      { no: '+1', title: '判断复盘', time: '2 分钟', minutes: 2, target: 'sec-review', done: !!getLog(p.date, 'review') },
      { no: '語', title: '今日日语', time: '3 分钟', minutes: 3, target: 'sec-jp', done: jpDone },
      { no: '知', title: '知识卡 + 练习', time: '10 分钟', minutes: 10, target: 'sec-practice', done: !!logPractice || knowledgeDone }
    ]);
    const focus = todayFocus(p, isArchive);
    const allMinutes = Math.round(menu.reduce(function (sum, item) { return sum + item.minutes; }, 0));
    const focusAction = focus.href
      ? '<a class="btn btn-light" href="' + focus.href + '">' + (isArchive ? '查看本期复盘' : '开始今日主任务') + ' →</a>'
      : '<a class="btn btn-light" href="#/today" data-action="goto" data-target="' + focus.target + '">' + (isArchive ? '查看本期主任务' : '开始今日主任务') + ' ↓</a>';
    const stats = p.stats || {};
    return '<section class="hero today-hero" aria-labelledby="hero-title">' +
      '<div class="hero-ghost" aria-hidden="true">企画</div>' +
      '<div class="hero-grid">' +
        '<div class="hero-main">' +
          '<div class="hero-kicker">' + esc(p.weekday_label || '') + ' · 第 ' + esc(p.issue_no || '') + ' 期' + (isArchive ? ' · 往期回顾' : '') + '</div>' +
          '<h1 class="hero-title" id="hero-title">' + esc(p.title || '企划训练场') + '</h1>' +
          (p.editorial && p.editorial.greeting ? '<p class="hero-greeting">' + esc(p.editorial.greeting) + '</p>' : '') +
          (p.editorial && p.editorial.focus ? '<p class="hero-focus">' + esc(stripTimeLead(p.editorial.focus)) + '</p>' : '') +
          '<div class="hero-actions">' +
            focusAction +
            '<a class="btn btn-outline-light" href="#/drills">今日训练卡</a>' +
            '<button class="btn btn-outline-light" data-action="print">打印 / 存为 PDF</button>' +
          '</div>' +
        '</div>' +
        '<aside class="hero-side">' +
          '<div class="date-block"><span class="date-day">' + esc(day) + '</span><span class="date-sub"><span>' + esc(year) + ' / ' + esc(month) + '</span><span class="date-weekday">' + esc(p.weekday_label || '') + '</span></span></div>' +
          '<div class="hero-focus-card">' +
            '<div class="hfc-top"><span class="hfc-tag">' + (isArchive ? '这一期的主任务' : '今日只做这一件') + '</span><span class="hfc-time">约 ' + focus.minutes + ' 分钟</span></div>' +
            '<h2>' + esc(focus.title) + '</h2><p>' + esc(focus.why) + '</p>' +
          '</div>' +
          '<details class="hero-menu-details"><summary>全部今日模块 · 约 ' + allMinutes + ' 分钟（可选）</summary>' +
            '<div class="hero-menu">' + menu.map(function (mi) {
              return '<a href="#/today" data-action="goto" data-target="' + mi.target + '"><span class="hm-no">' + esc(mi.no) + '</span><span class="hm-title">' + esc(mi.title) + (mi.target === focus.target ? ' <span class="hm-focus-tag">推荐</span>' : '') + (mi.done ? ' <span class="hm-done">· 已写</span>' : '') + '</span><span class="hm-min">' + esc(mi.time) + '</span></a>';
            }).join('') + '</div>' +
          '</details>' +
        '</aside>' +
      '</div>' +
      '<div class="hero-stats">' +
        '<div class="hero-stat"><span class="hs-label">最新榜单条目</span><span class="hs-value">' + fmtNum(stats.chart_entries) + '<small>条</small></span></div>' +
        '<div class="hero-stat"><span class="hs-label">入库宣发事件</span><span class="hs-value">' + fmtNum(stats.events) + '<small>件</small></span></div>' +
        '<div class="hero-stat"><span class="hs-label">索尼系上榜条目</span><span class="hs-value">' + fmtNum(stats.sony_chart_entries) + '<small>条</small></span></div>' +
        '<div class="hero-stat"><span class="hs-label">累计日报</span><span class="hs-value">' + fmtNum((DATA.digests || []).length) + '<small>期</small></span></div>' +
      '</div>' +
    '</section>';
  }

  // ---------- Today: chart signal ----------
  function movementHtml(movement, delta) {
    if (movement === 'new') return '<span class="movement mv-new">NEW</span>';
    if (movement === 're') return '<span class="movement mv-re">RE</span>';
    if (movement === 'up') return '<span class="movement mv-up">▲ ' + Math.abs(delta || 0) + '</span>';
    if (movement === 'down') return '<span class="movement mv-down">▼ ' + Math.abs(delta || 0) + '</span>';
    if (movement === 'stay') return '<span class="movement mv-stay">—</span>';
    return '<span class="movement mv-none">—</span>';
  }

  function chartSignalCard(p) {
    const cs = p.chart_signal || {};
    if (!cs || cs.kind === 'unavailable') {
      return '<article class="card signal-card" id="sec-chart"><div class="empty-box">' + esc(cs.summary_zh || '暂无榜单信号') + '</div></article>';
    }
    const key = String(cs.title || '') + '|' + String(cs.artist || '');
    let presence = '';
    if (cs.presence && cs.presence.length) {
      presence = '<div class="sub-label">跨榜坐标 · 同一首歌在不同口径里的位置</div><div class="presence-grid">' + cs.presence.map(function (x) {
        return '<div class="presence-pill ' + (x.is_sony ? 'is-sony' : '') + '"><span class="p-chart">' + esc(x.chart_short || x.chart_name) + '</span><span class="p-rank">' + esc(x.rank) + '<small>位</small></span><span class="p-num">' + esc(fmtPoints(x) || (x.week_date || '')) + '</span></div>';
      }).join('') + '</div>';
    }
    let table = '';
    if (cs.evidence_table && cs.evidence_table.length) {
      table = '<div class="sub-label">本期榜单 TOP10</div><div class="mini-table-wrap"><table class="mini-table"><thead><tr><th>#</th><th>作品 / 艺人</th><th>数据</th><th>备注</th></tr></thead><tbody>' + cs.evidence_table.map(function (r) {
        const hl = (String(r.title || '') + '|' + String(r.artist || '')) === key;
        return '<tr class="' + (hl ? 'is-highlight' : '') + '"><td class="mt-rank">' + esc(r.rank) + '</td><td><span class="mt-title">' + esc(r.title) + '</span><span class="mt-artist">' + esc(r.artist) + '</span></td><td class="mt-num">' + esc(fmtPoints(r) || '—') + '</td><td>' + (r.status ? '<span class="pill pill-ghost">' + esc(r.status) + '</span>' : '') + (r.is_sony ? ' <span class="pill pill-accent">索尼系</span>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    }
    const signalMeta = {
      source: 'chart_signal', chart_name: cs.chart_name || '', week_date: cs.week_date || '',
      period_text: cs.period_text || '', kind: cs.kind || '', headline: cs.headline || '',
      artist: cs.artist || '', title: cs.title || '', summary: cs.summary_zh || '',
      ranks: (cs.presence || []).map(function (x) {
        return { chart: x.chart_short || x.chart_name || '', rank: x.rank, points: fmtPoints(x) || '' };
      }),
      top: (cs.evidence_table || []).map(function (r) {
        return { rank: r.rank, title: r.title, artist: r.artist, points: fmtPoints(r) || '', status: r.status || '' };
      })
    };
    return '<article class="card signal-card" id="sec-chart">' +
      '<div class="signal-meta">' +
        '<span class="pill pill-dark">' + esc(cs.chart_name || '') + '</span>' +
        '<span class="pill">' + esc(cs.week_date || '') + (cs.period_text ? ' · 对象周 ' + esc(cs.period_text) : '') + '</span>' +
        '<span class="pill pill-accent">规则检测 · ' + esc(kindName(cs.kind)) + '</span>' +
      '</div>' +
      '<div class="signal-top">' +
        '<div class="rank-badge"><span class="rb-label">RANK</span><span class="rb-no"><span class="rb-prefix">#</span>' + esc(cs.rank || '—') + '</span></div>' +
        '<div><h3 class="signal-headline">' + esc(cs.headline || '') + '</h3>' +
          '<div class="signal-song"><span><strong>' + esc(cs.artist || '') + '</strong></span><span>《' + esc(cs.title || '') + '》</span>' + (cs.points !== null && cs.points !== undefined ? '<span>' + esc(cs.points_text || '') + ' ' + fmtNum(cs.points) + ' ' + esc(cs.points_unit || '') + '</span>' : '') + '</div></div>' +
      '</div>' +
      '<p class="signal-summary">' + esc(cs.summary_zh || '') + '</p>' +
      presence + table +
      '<div class="question-box"><span class="q-label">值得追问 · The Question</span><p>' + esc(cs.question || '') + '</p></div>' +
      (cs.why_it_matters ? '<div class="why-box"><span class="why-tag">WHY</span><span>' + esc(cs.why_it_matters) + '</span></div>' : '') +
      '<div class="source-row"><span>来源</span><a href="' + safeUrl(cs.source_url) + '" target="_blank" rel="noopener">' + esc(cs.source_name || '榜单原始页') + ' ↗</a></div>' +
      '<div id="sec-guess">' + editorBlock(p.date, 'guess', { label: '我的判断 · 7 天后回来看', prompt: cs.question || '', rows: 4, saveLabel: '记下我的判断', placeholder: '我觉得这更像是……；依据是……；如果下一阶段只做一件事，我会……', meta: signalMeta }) + '</div>' +
      '<div class="chart-practice-link"><a class="btn btn-dark btn-sm" href="#/chartlab">把这类落差练成方法：榜单分析专项 →</a></div>' +
    '</article>';
  }

  function kindName(kind) {
    return {
      physical_driven: '实体/流媒体错位', streaming_driven: '流媒体驱动', new_entry_top10: '新进入 TOP10',
      big_climber: '大幅上升', big_drop: '大幅下滑', longevity: '长尾', cross_chart_gap: '跨榜差距', sony_momentum: '索尼强势',
      counterintuitive: '反常识'
    }[kind] || '榜单变化';
  }

  // ---------- Today: event cards ----------
  function eventMeta(ev) {
    const kindPill = ev.source_kind === 'official' ? '<span class="pill pill-ok"><span class="dot"></span>官方公告</span>' : '<span class="pill"><span class="dot"></span>媒体报道</span>';
    return '<div class="event-meta">' +
      '<span class="pill pill-accent">' + esc(ev.type_label || '') + '</span>' +
      kindPill +
      (ev.published_at ? '<span class="pill pill-ghost">' + esc(fmtShort(ev.published_at)) + '</span>' : '') +
      (ev.source_count && ev.source_count > 1 ? '<span class="pill pill-ghost">' + esc(ev.source_count) + ' 家来源</span>' : '') +
      (ev.official && ev.source_kind !== 'official' ? '<span class="pill pill-ok">含官方来源</span>' : '') +
    '</div>';
  }

  function eventSectionSony(p) {
    const ev = p.sony_event || {};
    const an = ev.anatomy || {};
    const qs = ev.questions || [];
    const orig = [];
    if (ev.original_summary) orig.push('<div class="orig-label">原始摘要</div><p>' + esc(ev.original_summary) + '</p>');
    if (ev.body) orig.push('<div class="orig-label">原文全文（Billboard JAPAN 等）</div>' + String(ev.body).split('\n').filter(function (x) { return x.trim(); }).map(function (x) { return '<p>' + esc(x) + '</p>'; }).join(''));
    const anatomy = [
      ['01', '它属于企划链的哪一环？', an.chain_zh || ''],
      ['02', '它想解决的是什么约束？', an.constraint_zh || ''],
      ['03', '如果去掉索尼的资源，还成立吗？', an.transferable_zh || ''],
      ['04', '它的最小可复制单元是什么？', an.mvu_zh || '']
    ];
    const evMeta = {
      source: 'sony_event', event_title: ev.title_zh || ev.title_jp || '', event_title_jp: ev.title_jp || '',
      event_summary: ev.summary_zh || '', significance: ev.significance_zh || '',
      event_type: ev.type_label || ev.event_type || '', event_source: ev.source_name || '',
      event_date: ev.published_at || '', source_kind: ev.source_kind || '', anatomy: an
    };
    return '<article class="card event-card is-sony" id="sec-sony">' +
      eventMeta(ev) +
      '<h3 class="event-title-jp" lang="ja">' + esc(ev.title_jp || ev.title_zh || '') + '</h3>' +
      (ev.title_zh && ev.title_zh !== ev.title_jp ? '<p class="event-title-zh">' + esc(ev.title_zh) + '</p>' : '') +
      '<p class="event-summary">' + esc(ev.summary_zh || '') + '</p>' +
      (ev.significance_zh ? '<div class="insight-box"><span class="label">企划视角 · Why it matters</span><p>' + esc(ev.significance_zh) + '</p></div>' : '') +
      '<div class="sub-label">案例解剖 · 四问</div>' +
      '<div class="anatomy-grid">' + anatomy.map(function (a) {
        return '<div class="anatomy-item"><span class="a-no">Q' + a[0] + '</span><h4>' + esc(a[1]) + '</h4><p>' + esc(a[2]) + '</p></div>';
      }).join('') + '</div>' +
      (ev.map_position ? '<div class="sub-label">产业结构活地图 · 这条动作发生在哪个节点</div>' + industryMapBlock(ev.map_position, p.date, 'map_sony') : '') +
      otherDepartmentBlock(p) +
      committeeBlock(ev.tieup_structure, p.date, 'tieup_sony') +
      (qs.length ? '<div class="sub-label">把问题带走</div><ul class="questions-list">' + qs.slice(0, 4).map(function (q) { return '<li>' + esc(q) + '</li>'; }).join('') + '</ul>' : '') +
      (qs.length ? editorBlock(p.date, 'sony_questions', { label: '我的回答 · 从问题清单里选 1–2 个', prompt: qs.join('\n'), rows: 5, saveLabel: '保存回答', placeholder: '选 Q…：我认为……；依据是……；如果……就说明我错了。', meta: evMeta }) : '') +
      sourceLinks(ev.links) +
      (orig.length ? '<details class="original-box"><summary>查看原文摘要与全文（自主抓取，用于核对事实）</summary><div class="orig-body">' + orig.join('') + '</div></details>' : '') +
      editorBlock(p.date, 'sony_note', { label: '我的案例笔记', prompt: ev.title_zh || ev.title_jp || '', rows: 4, saveLabel: '保存案例笔记', placeholder: '如果是我负责这个企划，我会…… / 我不同意的一点是……', meta: evMeta }) +
    '</article>';
  }

  function eventSectionIndustry(p) {
    const ev = p.industry_signal || {};
    const orig = [];
    if (ev.original_summary) orig.push('<div class="orig-label">原始摘要</div><p>' + esc(ev.original_summary) + '</p>');
    if (ev.body) orig.push('<div class="orig-label">原文全文</div>' + String(ev.body).split('\n').filter(function (x) { return x.trim(); }).map(function (x) { return '<p>' + esc(x) + '</p>'; }).join(''));
    const indMeta = {
      source: 'industry_signal', event_title: ev.title_zh || ev.title_jp || '', event_title_jp: ev.title_jp || '',
      event_summary: ev.summary_zh || '', lesson: ev.lesson_zh || '',
      event_type: ev.type_label || ev.event_type || '', event_source: ev.source_name || '',
      event_date: ev.published_at || '', source_kind: ev.source_kind || ''
    };
    return '<article class="card event-card" id="sec-industry">' +
      eventMeta(ev) +
      '<h3 class="event-title-jp" lang="ja">' + esc(ev.title_jp || '') + '</h3>' +
      (ev.title_zh && ev.title_zh !== ev.title_jp ? '<p class="event-title-zh">' + esc(ev.title_zh) + '</p>' : '') +
      '<p class="event-summary">' + esc(ev.summary_zh || '') + '</p>' +
      (ev.lesson_zh ? '<div class="insight-box"><span class="label">可迁移的一点 · Transferable</span><p>' + esc(ev.lesson_zh) + '</p></div>' : '') +
      committeeBlock(ev.tieup_structure, p.date, 'tieup_industry') +
      (ev.question ? '<div class="question-box"><span class="q-label">带到自己的处境里</span><p>' + esc(ev.question) + '</p></div>' : '') +
      ((ev.questions && ev.questions.length) ? '<div class="sub-label">更多追问</div><ul class="questions-list">' + ev.questions.slice(0, 6).map(function (q) { return '<li>' + esc(q) + '</li>'; }).join('') + '</ul>' : '') +
      ((ev.question || (ev.questions && ev.questions.length)) ? editorBlock(p.date, 'industry_question', { label: '我的回答 · 行业信号追问', prompt: [ev.question || ''].concat(ev.questions || []).filter(function (x) { return x; }).join('\n'), rows: 4, saveLabel: '保存回答', placeholder: '这条动作发生在……；它想解决的约束是……；我能搬走的是……', meta: indMeta }) : '') +
      sourceLinks(ev.links) +
      (orig.length ? '<details class="original-box"><summary>查看原文摘要与全文（自主抓取，用于核对事实）</summary><div class="orig-body">' + orig.join('') + '</div></details>' : '') +
      editorBlock(p.date, 'industry_note', { label: '我的启发', prompt: ev.title_zh || ev.title_jp || '', rows: 3, saveLabel: '保存启发', placeholder: '这条动作里，我能搬到自己处境里的第一步是……', meta: indMeta }) +
    '</article>';
  }

  // ---------- Today: review ----------
  function reviewCard(p) {
    const rv = p.review || {};
    if (!rv.available) {
      return '<article class="card" id="sec-review"><div class="review-empty"><div><p class="prose">' + esc(rv.prompt || '') + '</p></div><a class="btn btn-dark" href="#/today" data-action="goto" data-target="sec-guess">去写下今日判断 ↑</a></div></article>';
    }
    return '<article class="card" id="sec-review">' +
      '<div class="event-meta"><span class="pill pill-accent">' + esc(rv.days_ago || 7) + ' 天前</span>' + (rv.prev_date ? '<span class="pill pill-ghost">' + esc(rv.prev_date) + '</span>' : '') + '</div>' +
      (rv.headline_prev ? '<p class="prose"><strong>' + esc(rv.headline_prev) + '</strong></p>' : '') +
      '<div class="review-quote"><span class="rq-label">当时的问题</span>' + esc(rv.question_prev || '') + '</div>' +
      '<div class="review-quote"><span class="rq-label">你当时的判断</span>' + (rv.user_guess ? esc(rv.user_guess) : '（那时还没有写下判断——没关系，现在补上也不迟。）') + '</div>' +
      editorBlock(p.date, 'review', { label: '一周后回看', prompt: (rv.question_prev || '') + (rv.user_guess ? '\n\n当时的判断：' + rv.user_guess : '') + '\n\n7 天后的现在：请用新证据说明当时判断被验证还是推翻，以及下次会多问什么。', rows: 4, saveLabel: '保存复盘', placeholder: '当时我认为……；现在的新证据是……；所以被验证 / 被推翻的是……；下次我会多问……', meta: { source: 'review', question_prev: rv.question_prev || '', previous_guess: rv.user_guess || '', prev_date: rv.prev_date || '' } }) +
    '</article>';
  }

  // ---------- Today: JP / knowledge / practice ----------
  function jpCard(p) {
    const j = p.jp_card || {};
    if (!j.term) return '';
    return '<article class="card jp-card" id="sec-jp">' +
      '<div class="jp-top"><span class="pill pill-accent">今日日语</span><span class="pill">' + esc(j.category || '专业日语') + '</span>' + (j.in_today ? '<span class="pill pill-ok"><span class="dot"></span>来自今日素材</span>' : '<span class="pill pill-ghost">拓展词</span>') + '</div>' +
      '<div class="jp-term-row"><ruby class="jp-term">' + esc(j.term) + '<rt>' + esc(j.reading || '') + '</rt></ruby></div>' +
      '<p class="jp-meaning">' + esc(j.meaning_zh || '') + '</p>' +
      '<div class="jp-example"><p class="je-jp" lang="ja">' + esc(j.example_jp || '') + '</p><p class="je-zh">' + esc(j.example_zh || '') + '</p></div>' +
      '<div class="jp-probe"><span class="probe-tag">追问</span><span>' + esc(j.probe || '') + '</span></div>' +
      editorBlock(p.date, 'jp_probe', { label: '我的回答 · 日语追问', prompt: j.probe || '', rows: 3, saveLabel: '保存回答', placeholder: '先用中文写下你的判断，再试着用日语写一句…', meta: { source: 'jp_probe', term: j.term || '', reading: j.reading || '', meaning_zh: j.meaning_zh || '', example_jp: j.example_jp || '', example_zh: j.example_zh || '', source_note: j.source_note || j.source || '' } }) +
      '<div class="jp-foot"><div><button class="jp-speaking" data-action="speak" data-text="' + attr(j.term || '') + '">▶ 听发音</button> ' + learnedBtn('jp', j.id || '', '✓ 已掌握', '标记已掌握') + '</div><span class="muted small">' + esc(j.source_note || j.source || '') + '</span></div>' +
    '</article>';
  }

  function knowledgeCard(p) {
    const k = p.knowledge_card || {};
    if (!k.title) return '';
    return '<article class="card" id="sec-knowledge">' +
      '<div class="kc-top"><span class="pill pill-indigo">' + esc(k.layer_name || '') + '</span><span class="pill pill-ghost">知识卡</span></div>' +
      '<h3 class="kc-title">' + esc(k.title) + '</h3>' +
      '<p class="kc-one">' + esc(k.one_liner || '') + '</p>' +
      '<p class="kc-detail">' + esc(k.detail_zh || '') + '</p>' +
      (k.apply_prompt ? '<div class="kc-apply"><span class="ka-label">今天试着填一格</span><p>' + esc(k.apply_prompt) + '</p>' + (k.apply_hint ? '<p style="margin-top:6px"><strong>结合今天：</strong>' + esc(k.apply_hint) + '</p>' : '') +
        editorBlock(p.date, 'knowledge_apply', { label: '我的回答 · 把知识卡用起来', prompt: (k.apply_prompt || '') + (k.apply_hint ? '\n结合今天：' + k.apply_hint : ''), rows: 4, saveLabel: '保存回答', placeholder: '我认为它主要发生在……环，因为……；另外……', meta: { source: 'knowledge_apply', title: k.title || '', one_liner: k.one_liner || '', detail_zh: k.detail_zh || '', layer_name: k.layer_name || '', apply_prompt: k.apply_prompt || '', apply_hint: k.apply_hint || '' } }) + '</div>' : '') +
      '<div class="kc-foot">' + learnedBtn('knowledge', k.id || '', '✓ 已掌握', '标记已掌握') + (k.source_url ? '<a class="source-link-btn" href="' + safeUrl(k.source_url) + '" target="_blank" rel="noopener">' + esc(k.source_title || '延伸阅读') + ' ↗</a>' : '') + '</div>' +
    '</article>';
  }

  function practiceCard(p) {
    const pr = p.practice || {};
    if (!pr.title) return '';
    const stepList = Array.isArray(pr.steps) ? pr.steps : [];
    const rubricList = Array.isArray(pr.rubric) ? pr.rubric : [];
    const steps = stepList.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    const rubric = rubricList.map(function (r) { return '<span class="rubric">' + esc(r) + '</span>'; }).join('');
    const gradingPrompt = [pr.title || '', pr.brief || '',
      stepList.length ? '作答步骤：' + stepList.map(function (s, i) { return (i + 1) + '. ' + s; }).join(' ') : '',
      rubricList.length ? '自检标准：' + rubricList.join('；') : ''
    ].filter(Boolean).join('\n\n');
    return '<article class="card card-indigo-top" id="sec-practice">' +
      '<div class="kc-top"><span class="pill pill-indigo">今日练习 · ' + esc(pr.type_label || '') + '</span><span class="pill pill-ghost">' + esc(pr.time_min || 10) + ' 分钟</span><span class="pill pill-ghost">' + esc(pr.weekday_label || p.weekday_label || '') + '</span></div>' +
      '<h3 class="kc-title">' + esc(pr.title) + '</h3>' +
      '<p class="kc-detail">' + esc(pr.brief || '') + '</p>' +
      (steps ? '<ol class="practice-steps">' + steps + '</ol>' : '') +
      (rubric ? '<div class="rubric-row">' + rubric + '</div>' : '') +
      (pr.type_align ? '<p class="muted small" style="margin-top:10px">' + esc(pr.type_align) + '</p>' : '') +
      editorBlock(p.date, 'practice', { label: '今日产出', prompt: gradingPrompt, rows: 8, saveLabel: '保存今日练习', placeholder: '按上面的步骤写下你的答案（3–10 行即可，不必完美）。', meta: { source: 'practice', title: pr.title || '', type_label: pr.type_label || '' } }) +
    '</article>';
  }

  function radarSection(p) {
    const radar = p.sony_radar || DATA.sony_radar || [];
    if (!radar.length) return '';
    const groups = {};
    radar.forEach(function (r) { const k = r.chart_short || r.code; (groups[k] = groups[k] || []).push(r); });
    const body = Object.keys(groups).map(function (k) {
      return '<div><div class="radar-group-title">' + esc(k) + ' · 索尼系在榜</div><div class="radar-list">' + groups[k].map(function (r) {
        return '<span class="radar-item"><span class="ri-rank">' + esc(r.rank) + '</span><span><strong>' + esc(r.title) + '</strong> <span class="ri-artist">' + esc(r.artist) + '</span></span></span>';
      }).join('') + '</div></div>';
    }).join('');
    return '<section class="section" aria-label="索尼雷达">' + sectionHead('索', 'SONY RADAR', '索尼雷达 · 今天谁在榜上', '来自 Oricon 发售元与艺人种子名单的辅助识别') + '<div class="card"><div class="radar-wrap">' + body + '</div></div></section>';
  }

  function issueNav(p, isArchive) {
    const list = (DATA.digests || []).slice().sort(function (a, b) { return a.date.localeCompare(b.date); });
    const idx = list.findIndex(function (d) { return d.date === p.date; });
    const prev = idx > 0 ? list[idx - 1] : null;
    const next = idx >= 0 && idx < list.length - 1 ? list[idx + 1] : null;
    return '<div class="issue-nav">' +
      (prev ? '<a class="btn btn-ghost" href="#/issue/' + attr(prev.date) + '">← 上一期 · ' + esc(prev.issue_no) + '</a>' : '<a class="btn btn-ghost" href="#/archive">全部往期</a>') +
      (next ? '<a class="btn btn-ghost" href="#/issue/' + attr(next.date) + '">下一期 · ' + esc(next.issue_no) + ' →</a>' : (isArchive ? '<a class="btn btn-ghost" href="#/today">回到最新一期 →</a>' : '<a class="btn btn-ghost" href="#/archive">全部往期 →</a>')) +
    '</div>';
  }

  // ---------- Output side: industry map, 10-second bet, reverse brief, JP scenario ----------
  function industryMapBlock(mp, date, kind) {
    if (!mp) return '';
    const chain = (DATA.library && DATA.library.supply_chain) || [];
    const active = mp.active_nodes || [];
    const nodes = chain.map(function (n, i) {
      return '<span class="im-node ' + (active.indexOf(n.id) >= 0 ? 'is-active' : '') + '" title="' + attr(n.zh || '') + '">' + esc(n.label || n.id) + '</span>' + (i < chain.length - 1 ? '<span class="im-arrow" aria-hidden="true">→</span>' : '');
    }).join('');
    const edges = (mp.edges || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
    const downstream = (mp.downstream || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
    const internal = (mp.internal || []).map(function (x) { return '<span class="pill pill-accent">' + esc(x) + '</span>'; }).join('');
    const mapMeta = { source: 'industry_map', node_label: mp.node_label || '', active_nodes: active, edges: mp.edges || [], downstream: mp.downstream || [], internal: mp.internal || [], question: mp.question || '' };
    const answer = (mp.question && date) ? editorBlock(date, kind || 'map_question', { label: '我的读图回答', prompt: mp.question, rows: 3, saveLabel: '保存回答', placeholder: '这条动作在……节点；它调动了……；如果换成……', meta: mapMeta }) : '';
    return '<div class="map-box">' +
      '<div class="map-head"><span class="map-label">产业结构活地图 · 这条动作的坐标</span><span class="map-node">' + esc(mp.node_label || '') + '</span></div>' +
      '<div class="im-flow" aria-label="产业链节点">' + nodes + '</div>' +
      '<div class="map-grid"><div><span class="map-k">调动的「边」</span><ul class="map-ul">' + edges + '</ul></div><div><span class="map-k">传导到下游</span><ul class="map-ul">' + downstream + '</ul></div></div>' +
      '<div class="map-foot"><div class="map-internal"><span class="map-k">涉及索尼内部职能</span>' + internal + '</div><div class="map-q">' + esc(mp.question || '') + '</div></div>' +
    '</div>' + answer;
  }

  function dailyBetCard(p) {
    const b = p.daily_bet || {};
    if (!b.question) return '';
    const se = p.sony_event || {};
    const meta = { event_url: se.url || b.event_url || '', event_title: se.title_zh || se.title_jp || b.event_title || '', event_type: se.event_type || b.event_type || '', event_date: p.date, source: 'daily_bet', event_summary: se.summary_zh || '', event_significance: se.significance_zh || '' };
    const yc = p.yesterday_check || {};
    let ycHtml = '';
    if (yc.available) {
      const followups = (yc.followups || []).map(function (f) {
        return '<li><a href="' + safeUrl(f.url) + '" target="_blank" rel="noopener">' + esc(f.title) + '</a><span class="muted small"> · ' + esc(f.source_name || '') + ' · ' + esc(fmtShort(f.published_at)) + '</span></li>';
      }).join('');
      ycHtml = '<div class="bet-check">' +
        '<div class="bet-check-head"><span class="pill pill-indigo">昨日核对</span><span class="muted small">' + esc(yc.prev_date || '') + '</span></div>' +
        '<p class="bet-q-prev">' + esc(yc.question || '') + '</p>' +
        '<div class="bet-answer ' + (yc.has_answer ? '' : 'is-empty') + '"><span class="ba-label">你当时的判断</span>' + (yc.has_answer ? esc(yc.answer) : '昨天没有留下判断——今天就是开始。') + '</div>' +
        (followups ? '<div class="bet-follow"><span class="ba-label">后续报道</span><ul>' + followups + '</ul></div>' : '<p class="muted small bet-pending">' + esc(yc.message || '') + '</p>') +
      '</div>';
    } else if (yc.message) {
      ycHtml = '<div class="bet-check is-empty"><p class="muted small">' + esc(yc.message) + '</p></div>';
    }
    return '<article class="card bet-card" id="sec-bet">' +
      '<div class="bet-head"><span class="pill pill-accent">10 秒判断</span><span class="pill pill-ghost">明日核对</span></div>' +
      '<div class="question-box bet-question"><span class="q-label">今天只写一句话</span><p>' + esc(b.question) + '</p></div>' +
      '<p class="muted small bet-instruction">' + esc(b.instruction || '') + '</p>' +
      editorBlock(p.date, 'bet', { label: '一句话预测 / 判断', prompt: b.question || '', rows: 2, saveLabel: '记下这句话', placeholder: '例如：更可能是……，因为……', meta: meta }) +
      '<div class="bet-upgrade"><span>一句话判断适合 10 秒训练；要让系统到期拿证据回来对账，需要写清阈值、验证源与证伪条件。</span><a class="btn btn-ghost btn-sm" href="#/predictions">升级为结构化预测 →</a></div>' +
      ycHtml +
    '</article>';
  }

  function reverseBriefCard(rb, opts) {
    opts = opts || {};
    if (!rb || !rb.available || !rb.event) return '';
    const ev = rb.event;
    const meta = { event_url: ev.url || '', event_title: ev.title || '', event_type: ev.event_type || '', event_date: ev.event_date || '', week_key: rb.week_key || '', source: 'reverse_brief' };
    const templates = (rb.template || []).map(function (t) {
      return '<div class="rb-step"><span class="rb-no">' + esc(t.no) + '</span><div><strong>' + esc(t.title) + '</strong><p>' + esc(t.hint) + '</p></div></div>';
    }).join('');
    const hints = (rb.constraint_hints || []).map(function (h) { return '<li>' + esc(h) + '</li>'; }).join('');
    const rubric = (rb.rubric || []).map(function (r) { return '<span class="rubric">' + esc(r) + '</span>'; }).join('');
    return '<article class="card reverse-card" ' + (opts.id ? 'id="' + opts.id + '"' : '') + '>' +
      '<div class="kc-top"><span class="pill pill-accent">本周反向企划题</span><span class="pill pill-ghost">' + esc(rb.week_key || '') + '</span><span class="pill pill-ghost">约 20 分钟</span></div>' +
      '<h3 class="kc-title">' + esc(ev.title || '') + '</h3>' +
      '<div class="source-row"><span>' + esc(ev.event_date || '') + ' · ' + esc(ev.type_label || '') + (ev.artist ? ' · ' + esc(ev.artist) : '') + '</span>' + (ev.url ? '<a href="' + safeUrl(ev.url) + '" target="_blank" rel="noopener">' + esc(ev.source_name || '原文') + ' ↗</a>' : '') + '</div>' +
      (ev.summary ? '<p class="kc-detail">' + esc(ev.summary) + '</p>' : '') +
      '<div class="insight-box"><span class="label">任务</span><p>' + esc(rb.prompt || '') + '</p></div>' +
      (hints ? '<div class="rb-hints"><span class="map-k">可以还原的约束</span><ul>' + hints + '</ul></div>' : '') +
      '<div class="rb-steps">' + templates + '</div>' +
      (rubric ? '<div class="rubric-row">' + rubric + '</div>' : '') +
      editorBlock(rb.date || DATA.meta.today, 'reverse_brief', { label: '我的反向企划案', prompt: ev.title || '', rows: 8, saveLabel: '保存反向企划案', placeholder: '01 约束：…\n02 替代方案：…\n03 取舍：…\n04 验证指标：…', meta: meta }) +
    '</article>';
  }

  function jpScenarioCard(jp, opts) {
    opts = opts || {};
    if (!jp || !jp.available) return '';
    const rbEvent = opts.reverse_event || null;
    const meta = { scenario_id: jp.id, week_key: jp.week_key || '', event_url: rbEvent ? (rbEvent.url || '') : '', event_title: rbEvent ? (rbEvent.title || '') : '', event_type: rbEvent ? (rbEvent.event_type || '') : '', event_date: rbEvent ? (rbEvent.event_date || '') : '', source: 'jp_scenario' };
    const reqs = (jp.requirements || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
    const models = (jp.model_jp || []).map(function (x) { return '<p class="jsj-jp" lang="ja">' + esc(x) + '</p>'; }).join('');
    return '<article class="card jp-scenario-card" ' + (opts.id ? 'id="' + opts.id + '"' : '') + '>' +
      '<div class="kc-top"><span class="pill pill-indigo">本周日语场景写作</span><span class="pill pill-ghost">' + esc(jp.scene || '') + '</span><span class="pill pill-ghost">每周 1 次 · 3 分钟</span></div>' +
      '<h3 class="kc-title">' + esc(jp.title || '') + '</h3>' +
      '<p class="kc-detail">' + esc(jp.prompt || '') + '</p>' +
      (reqs ? '<ol class="practice-steps">' + reqs + '</ol>' : '') +
      '<div class="jsj-polish"><span class="map-k">替换一个「中文思维直译」的词</span><p class="jsj-before">' + esc(jp.before || '') + '</p><p class="jsj-arrow">↓</p><p class="jsj-after" lang="ja">' + esc(jp.after || '') + '</p><p class="muted small">' + esc(jp.tips || '') + '</p></div>' +
      '<details class="original-box"><summary>查看参考表达（写完后再看）</summary><div class="orig-body">' + models + '</div></details>' +
      ((jp.material_jp && jp.material_jp.length) ? '<div class="jsj-material"><span class="map-k">本周素材中的真实日文</span>' + jp.material_jp.map(function (x) { return '<p lang="ja">' + esc(x) + '</p>'; }).join('') + '</div>' : '') +
      editorBlock(jp.date || DATA.meta.today, 'jp_scenario', { label: '我的日语场景写作', prompt: jp.title || '', rows: 4, saveLabel: '保存日语写作', placeholder: '用日语写 2–3 句……', meta: meta }) +
    '</article>';
  }

  function committeeBlock(ts, date, kind) {
    if (!ts) return '';
    const parties = (ts.parties || []).map(function (x) { return '<span class="pill pill-gold">' + esc(x) + '</span>'; }).join('');
    return '<div class="committee-box">' +
      '<div class="committee-head"><span class="pill pill-gold">Tie-up 的对方结构</span><strong>' + esc(ts.title || '') + '</strong></div>' +
      '<p>' + esc(ts.explanation || '') + '</p>' +
      (parties ? '<div class="committee-parties">' + parties + '</div>' : '') +
      '<div class="question-box" style="margin-top:12px"><span class="q-label">A&R 的谈判位置</span><p>' + esc(ts.question || '') + '</p></div>' +
      ((ts.question && date) ? editorBlock(date, kind || 'tieup_question', { label: '我的回答 · A&R 的谈判位置', prompt: ts.question, rows: 3, saveLabel: '保存回答', placeholder: '对方最在意……；我会先争取……；因为……', meta: { source: 'tieup_structure', title: ts.title || '', explanation: ts.explanation || '', parties: ts.parties || [], question: ts.question || '' } }) : '') +
    '</div>';
  }

  function otherDepartmentBlock(p) {
    const od = p.other_department || {};
    if (!od.question) return '';
    const se = p.sony_event || {};
    const meta = { event_url: se.url || od.event_url || '', event_title: se.title_zh || se.title_jp || od.event_title || '', event_type: se.event_type || od.event_type || '', event_date: p.date, source: 'other_dept', role: od.role || '', event_summary: se.summary_zh || '', event_significance: se.significance_zh || '' };
    return '<div class="dept-box">' +
      '<div class="dept-head"><span class="pill pill-indigo">如果我是另一个部门 · 今日视角</span><span class="pill pill-ghost">' + esc(od.role || '') + ' · ' + esc(od.focus || '') + '</span></div>' +
      '<p class="dept-q">' + esc(od.question || '') + '</p>' +
      '<p class="muted small">' + esc(od.hint || '') + '</p>' +
      editorBlock(p.date, 'other_dept', { label: '如果我是' + (od.role || '另一个部门') + '（一句话）', prompt: od.question || '', rows: 2, saveLabel: '保存换位回答', placeholder: '一句话即可：我会先……', meta: meta }) +
    '</div>';
  }

  function metricLookupBlock(subj) {
    const q = [subj.artist || '', subj.title || ''].join(' ').trim();
    if (!q) return '';
    const enc = encodeURIComponent(q);
    const links = [
      ['Google', 'https://www.google.com/search?q=' + enc],
      ['YouTube', 'https://www.youtube.com/results?search_query=' + enc],
      ['TikTok', 'https://www.tiktok.com/search?q=' + enc],
      ['X', 'https://x.com/search?q=' + enc + '&f=live'],
      ['Oricon News', 'https://www.google.com/search?q=' + encodeURIComponent('site:oricon.co.jp ' + q)],
      ['Billboard JAPAN', 'https://www.google.com/search?q=' + encodeURIComponent('site:billboard-japan.com ' + q)],
      ['Ticket Pia', 'https://www.google.com/search?q=' + encodeURIComponent('site:t.pia.jp ' + q)],
      ['eplus', 'https://www.google.com/search?q=' + encodeURIComponent('site:eplus.jp ' + q)],
      ['Google Trends', 'https://trends.google.com/trends/explore?q=' + enc + '&hl=ja&geo=JP']
    ];
    return '<div class="metric-lookup"><div class="ml-head"><strong>查数据入口 · 针对当前作品</strong><span>自动带出搜索词；查不到后台指标时，看「指标查询」再决定怎么写。</span></div><div class="ml-actions">' +
      links.map(function (x) { return '<a class="lookup-chip" href="' + attr(x[1]) + '" target="_blank" rel="noopener">' + esc(x[0]) + ' ↗</a>'; }).join('') +
      '<a class="lookup-chip lookup-guide" href="#/metrics">指标查询指南 →</a></div></div>';
  }

  function sspCard(p) {
    const s = p.daily_ssp || {};
    const subj = s.subject || {};
    if (!subj.title) return '';
    const tpl = ((DATA.output_templates || {}).ssp) || {};
    const tplCols = tpl.columns || [];
    const metaBase = { event_url: subj.event_url || '', event_title: subj.event_title || '', event_type: subj.event_type || '', event_date: p.date, source: 'ssp', song_title: subj.title, artist: subj.artist || '' };
    const cols = (s.columns || []).map(function (col, idx) {
      const kind = 'ssp_' + col.key;
      const tcol = tplCols.find(function (x) { return x.key === col.key; }) || tplCols[idx] || {};
      const hints = (tcol.hints && tcol.hints.length) ? tcol.hints : (col.hints || []);
      return '<div class="ssp-col ssp-' + esc(col.key) + '">' +
        '<div class="ssp-col-head"><span class="ssp-letter">' + esc(col.label || '') + '</span><span class="ssp-col-title">' + esc(col.title || '') + '</span></div>' +
        '<ul class="ssp-hints">' + hints.map(function (h) { return '<li>' + esc(h) + '</li>'; }).join('') + '</ul>' +
        editorBlock(p.date, kind, { label: (col.label || '') + ' 栏', prompt: (subj.artist || '') + '《' + (subj.title || '') + '》· ' + (col.label || ''), rows: 3, saveLabel: '保存 ' + (col.label || ''), placeholder: (col.label || '') + '：' + (hints[0] || ''), meta: Object.assign({}, metaBase, { ssp_column: col.key || '', ssp_title: col.title || '', ssp_hints: hints, ssp_instruction: tpl.instruction || s.instruction || '' }) }) +
      '</div>';
    }).join('');
    return '<article class="card ssp-card" id="sec-ssp">' +
      '<div class="kc-top"><span class="pill pill-accent">今日功能性拆解</span><span class="pill pill-ghost">Song / Story / Proof</span><span class="pill pill-ghost">约 5 分钟</span></div>' +
      '<h3 class="kc-title">' + esc(subj.artist || '') + '《' + esc(subj.title || '') + '》</h3>' +
      '<div class="source-row"><span>' + esc(subj.context || '') + '</span>' + (subj.url ? '<a href="' + safeUrl(subj.url) + '" target="_blank" rel="noopener">查看素材 ↗</a>' : '') + '</div>' +
      '<p class="kc-detail">' + esc(tpl.instruction || s.instruction || '') + '</p>' +
      '<div class="ssp-grid">' + cols + '</div>' +
      '<div class="ssp-proof-note"><strong>Proof 查不到完播率/票务精确销量？</strong> 不要编数字：看 <a href="#/metrics">指标查询</a>，用公开代理指标并在答案里写明「代理 / 待核对」。</div>' +
      metricLookupBlock(subj) +
      '<p class="muted small" style="margin-top:10px">' + esc(tpl.note || s.note || '') + '</p>' +
    '</article>';
  }

  function rejectCard(wr, opts) {
    opts = opts || {};
    if (!wr || !wr.available) return '';
    const steps = (wr.template || []).map(function (t) {
      return '<div class="rb-step"><span class="rb-no">' + esc(t.label || '') + '</span><div><strong>' + esc(t.label || '') + '</strong><p>' + esc(t.hint || '') + '</p></div></div>';
    }).join('');
    const rubric = (wr.rubric || []).map(function (r) { return '<span class="rubric">' + esc(r) + '</span>'; }).join('');
    return '<article class="card reject-card" ' + (opts.id ? 'id="' + opts.id + '"' : '') + '>' +
      '<div class="kc-top"><span class="pill pill-accent">每周固定动作</span><span class="pill pill-ghost">A&R 的拒绝</span><span class="pill pill-ghost">' + esc(wr.week_key || '') + '</span></div>' +
      '<h3 class="kc-title">' + esc(wr.title || '') + '</h3>' +
      '<p class="kc-detail">' + esc(wr.prompt || '') + '</p>' +
      '<div class="rb-steps">' + steps + '</div>' +
      (rubric ? '<div class="rubric-row">' + rubric + '</div>' : '') +
      (wr.note ? '<p class="muted small" style="margin-top:8px">' + esc(wr.note) + '</p>' : '') +
      editorBlock(wr.date || DATA.meta.today, 'weekly_reject', { label: '我的拒绝理由（三句话）', prompt: wr.title || '', rows: 5, saveLabel: '保存我的拒绝', placeholder: '对象：……\nSong：……\nStory：……\nProof：……', meta: { week_key: wr.week_key || '', source: 'weekly_reject', date: wr.date || '' } }) +
    '</article>';
  }

  function ladderCard(p, opts) {
    opts = opts || {};
    if (opts.isArchive) return '';
    const plan = ladderProfile();
    if (!plan.hasReviews) return '';
    const step = plan.step;
    const se = p.sony_event || {};
    const cs = p.chart_signal || {};
    const materialTitle = se.title_zh || se.title_jp || cs.headline || cs.title || '今日素材';
    const materialSummary = se.summary_zh || cs.summary_zh || cs.headline || '';
    const bg = ((LADDER_BACKGROUNDS[plan.dim] || {})[plan.targetLevel]) || { what: '', example: '' };
    const bgExample = String(bg.example || '').replace(/^示例骨架：/, '');
    const lastAttempt = ladderLastAttempt(plan);
    const lastQuote = lastAttempt ? ladderQuote(lastAttempt, plan.dim) : '';
    const lastPrompt = lastAttempt ? String(lastAttempt.prompt || '').replace(/\s+/g, ' ').trim() : '';
    const lastAnswer = lastAttempt ? String(lastAttempt.answer || '').replace(/\s+/g, ' ').trim() : '';
    const lastPromptShort = lastPrompt.length > 520 ? lastPrompt.slice(0, 520) + '…' : lastPrompt;
    const lastAnswerShort = lastAnswer.length > 360 ? lastAnswer.slice(0, 360) + '…' : lastAnswer;
    const lastRaw = lastAttempt ? ((((lastAttempt.result || {}).dimensions || {})[plan.dim]) || {}) : {};
    const lastComment = String(lastRaw.comment || '').trim().slice(0, 280);
    const lastDate = lastAttempt ? fmtShort(lastAttempt.created_at) : '';
    const scenarioHelp = (lastAttempt && plan.dim === 'calibration' && plan.targetLevel === 2)
      ? (lastAttempt.kind === 'verb_observation'
        ? '这次就沿用上面的动词词频场景。之后可观察的是每期日报「训练卡 → 新闻稿动词词频」里最近 5 条索尼标题中的発表 / 解禁 / 公開等计数；时间窗可以写「到下一期日报更新时」，阈值可以写「其中一个动词出现 2 条及以上」。你也可以改用同一场景的其他公开指标，但要写清对象、口径与数值。'
        : '这次沿用上面的上次题目作为场景。可观察指标从题面里的公开信息中选；时间窗写到哪一期 / 哪一天；阈值写清达到什么数值就改判。')
      : '';
    const prompt = '当前台阶 · ' + plan.label + '（L' + plan.level + ' → L' + plan.targetLevel + '）\n' + step.title + '\n' + step.prompt + '\n合格线：' + step.pass + '\n只写这一处，不写完整企划案。';
    const meta = {
      source: 'ladder', dimension: plan.dim, dimension_label: plan.label,
      level: plan.level, target_level: plan.targetLevel, pass: step.pass,
      material_title: materialTitle, material_summary: materialSummary,
      chart_summary: cs.summary_zh || '', chart_headline: cs.headline || '',
      sony_summary: se.summary_zh || '', sony_significance: se.significance_zh || '',
      ladder_background: bg.what || '', ladder_last_answer: lastQuote || '',
      ladder_last_comment: lastComment || '', ladder_example: bgExample,
      ladder_last_prompt: lastPromptShort, ladder_scenario_help: scenarioHelp
    };
    const levels = LADDER_DIMS.map(function (dim) {
      const row = REVIEW_DIM_LABELS.filter(function (x) { return x[0] === dim; })[0] || [dim, dim];
      const level = plan.stats[dim].level;
      return '<span class="ladder-level' + (dim === plan.dim ? ' is-target' : '') + '"><span>' + esc(row[1]) + '</span><b>L' + level + '</b>' + (dim === plan.dim ? '<small>本轮</small>' : '') + '</span>';
    }).join('');
    const basis = plan.attempts
      ? '依据：最近 ' + plan.recentCount + ' 次要求「' + plan.label + '」的 AI 批改里，' + (plan.hits3 ? plan.hits3 + ' 次达到 3/5' : '还没有达到 3/5') + '；在要求这一项的 ' + plan.attempts + ' 次批改中反复出现。'
      : '依据：还没有要求「' + plan.label + '」的 AI 批改记录；从这一项开始建立台阶。';
    const contextHtml = '<div class="ladder-background">' +
      '<span class="lm-title">背景 · 为什么是这道题</span>' +
      (bg.what ? '<p>' + esc(bg.what) + '</p>' : '') +
      (lastAttempt && (lastQuote || lastComment)
        ? '<div class="ladder-last"><span class="lm-title">你上次的真实卡点' + (lastDate ? ' · ' + esc(lastDate) : '') + '</span>' +
          (lastPromptShort ? '<p class="ladder-last-prompt"><span class="map-k">上次题目 / 场景</span>' + esc(lastPromptShort) + '</p>' : '') +
          (lastAnswerShort ? '<p class="ladder-last-answer"><span class="map-k">你当时的完整回答</span>' + esc(lastAnswerShort) + '</p>' : '') +
          (lastQuote ? '<span class="map-k">这次要改的一句</span>' : '') +
          (lastQuote ? '<blockquote class="ladder-quote">「' + esc(lastQuote) + '」</blockquote>' : '') +
          (lastComment ? '<p class="ladder-last-comment"><span class="map-k">当时批改</span>' + esc(lastComment) + '</p>' : '') +
          '</div>'
        : '') +
      (scenarioHelp ? '<p class="ladder-scenario"><span class="map-k">这个场景里可观察什么</span>' + esc(scenarioHelp) + '</p>' : '') +
      (bgExample ? '<p class="ladder-example"><span class="map-k">示例骨架 · 不是本题答案</span>' + esc(bgExample) + '</p>' : '') +
      (plan.dim === 'calibration' && plan.targetLevel === 2
        ? '<p class="ladder-hint"><span class="map-k">对回你的原句</span>把「接下来」换成具体时间窗，把「依旧 / 上升 / 下降」换成公开指标，把「正确 / 不好」换成阈值。</p>'
        : '') +
      '</div>';
    const materialHtml = materialSummary ? '<div class="ladder-material"><span class="lm-title">今日素材 · ' + esc(materialTitle) + '</span><p>' + esc(materialSummary) + '</p>' + (se.significance_zh ? '<p class="muted small">' + esc(se.significance_zh) + '</p>' : '') + '</div>' : '';
    const placeholder = (plan.dim === 'calibration' && plan.targetLevel === 2)
      ? '从你上次那句开始改：指标 + 时间窗 + 阈值。'
      : '按背景与合格线只写这一处，不要写成完整企划案。';
    return '<section class="section" id="sec-ladder">' +
      sectionHead('階', 'LADDER · 一次只升一级', '当前台阶 · 只练一处', '用你的批改记录选下一项；不加题量，只换练习目标') +
      '<article class="card ladder-card">' +
        '<div class="kc-top"><span class="pill pill-gold">当前台阶</span><span class="pill pill-ghost">' + esc(plan.label) + ' · L' + plan.level + ' → L' + plan.targetLevel + '</span><span class="pill pill-ghost">约 ' + esc(step.minutes) + ' 分钟</span></div>' +
        '<div class="ladder-level-row">' + levels + '</div>' +
        contextHtml +
        '<h3 class="kc-title">' + esc(step.title) + '</h3>' +
        '<p class="kc-detail">' + esc(step.prompt) + '</p>' +
        '<div class="ladder-pass"><span class="map-k">合格线</span><span>' + esc(step.pass) + '</span></div>' +
        '<p class="muted small ladder-basis">' + esc(basis) + '</p>' +
        '<p class="muted small">' + esc(ladderUpgradeText(plan.level)) + '</p>' +
        materialHtml +
        '<div class="ladder-actions"><button class="btn btn-ghost btn-sm" type="button" data-action="goto" data-target="sec-sony">看今日索尼事件 ↓</button><button class="btn btn-ghost btn-sm" type="button" data-action="goto" data-target="sec-chart">看今日榜单信号 ↓</button></div>' +
        editorBlock(p.date, plan.kind, { label: '只练「' + plan.label + '」· 写这一句', prompt: prompt, rows: 3, saveLabel: '保存这一句', placeholder: placeholder, meta: meta }) +
      '</article>' +
    '</section>';
  }

  function renderTodayPage(p, opts) {
    opts = opts || {};
    if (!p || !p.date) {
      return '<div class="page"><div class="empty-box">还没有日报。请运行 <code>python run.py daily</code> 生成第一期，然后刷新本页。</div></div>';
    }
    const optional = '<section class="section">' + sectionHead('01', 'CHART SIGNAL · 把名次读成问题', '榜单信号', '一篇新闻式的『谁第一』之外，去读渠道结构') + chartSignalCard(p) + '</section>' +
      '<section class="section">' + sectionHead('02', 'SONY CASEBOOK · 把一个动作拆成方法', '索尼宣发事件', '只选一条与索尼直接相关的事件，把它当作案例') + eventSectionSony(p) + '</section>' +
      '<section class="section">' + sectionHead('10', 'TEN-SECOND BET · 今天先押一个判断', '10 秒判断 · 明日核对', '10 秒、一句话；明天回来看你的判断和后续报道是否对得上') + dailyBetCard(p) + '</section>' +
      todayPredictionSection(p, opts) +
      '<section class="section">' + sectionHead('聴', 'FUNCTIONAL LISTENING · 不要问「好不好听」，问它为谁、在什么场景成立', '今日功能性拆解 · Song / Story / Proof', '每栏 1–3 个要点或一句判断') + sspCard(p) + '</section>' +
      '<section class="section">' + sectionHead('03', 'INDUSTRY SIGNAL · 把别人的打法带回自己的处境', '行业信号', '防止视野收窄到只盯索尼') + eventSectionIndustry(p) + '</section>' +
      '<section class="section">' + sectionHead('+1', 'REVIEW LOOP · 让判断进入反馈循环', '判断复盘', '7 天后的回看，才是把信息变成判断力的地方') + reviewCard(p) + '</section>' +
      '<section class="section">' + sectionHead('語', 'PROFESSIONAL JAPANESE · 从素材里长出来的词', '今日日语', '不背通用词表，只学今天用得上的') + jpCard(p) + '</section>' +
      '<section class="section">' + sectionHead('知', 'INDUSTRY KNOWLEDGE · 一张卡，一个判断框架', '今日知识卡', '按企划部每天要做的判断来组织') + knowledgeCard(p) + '</section>' +
      '<section class="section">' + sectionHead('練', 'DAILY PRACTICE · 把信息变成可展示的产出', '今日练习', '每天一个微小、可交付的企划练习') + practiceCard(p) + '</section>' +
      ((p.reverse_brief && p.reverse_brief.available) ? '<section class="section">' + sectionHead('週', 'WEEKLY REVERSE BRIEF · 在约束下做一次取舍', '本周反向企划题', '每周五固定练习：拆一个真实决策，写一个替代方案') + reverseBriefCard(p.reverse_brief, { id: 'sec-reverse' }) + '</section>' : '') +
      ((p.weekly_reject && p.weekly_reject.available) ? '<section class="section">' + sectionHead('拒', 'WEEKLY REJECT · 说「不」更接近 A&R 的日常', '本周 A&R 的拒绝', '三句话，必须落在 Song / Story / Proof 上') + rejectCard(p.weekly_reject, { id: 'sec-reject' }) + '</section>' : '') +
      (p.weekly_note ? '<div class="weekend-note"><span>' + esc(p.weekly_note) + '</span><a class="btn btn-dark btn-sm" href="#/weekly">去周复盘 →</a></div>' : '') +
      radarSection(p) +
      issueNav(p, !!opts.isArchive);
    const ladderOn = !opts.isArchive && ladderProfile().hasReviews;
    const optionalWrap = ladderOn
      ? '<details class="today-more" id="today-more"><summary><span class="tm-title">今日其他模块（可选）</span><span class="tm-note">阅读、日语、知识卡、练习都在这里；想加练时再展开</span></summary>' + optional + '</details>'
      : optional;
    return '<div class="page">' +
      todayHero(p, !!opts.isArchive) +
      (!opts.isArchive ? newsflashStrip() : '') +
      (!opts.isArchive ? checkinCard() : '') +
      (!opts.isArchive ? achievementStrip() : '') +
      ladderCard(p, opts) +
      optionalWrap +
    '</div>';
  }

  // ---------- Charts page ----------
  function renderChartsPage() {
    const charts = DATA.charts || [];
    if (!charts.length) {
      return '<div class="page">' + pageHead('CHARTS', '榜单中心', '把名次，读懂成渠道结构', 'Billboard JAPAN 与 ORICON 周榜的最新快照。每个数字都带着来源、日期与口径。', '榜') + '<div class="empty-box">还没有榜单数据。请先运行 <code>python run.py collect</code>。</div></div>';
    }
    let chart = charts.find(function (c) { return c.key === state.chartKey; }) || charts[0];
    const entries = chart.entries || [];
    const tabs = charts.map(function (c) {
      return '<button class="chart-tab ' + (c.key === chart.key ? 'is-active' : '') + '" data-action="set-chart" data-key="' + attr(c.key) + '"><span class="ct-name">' + esc(c.short || c.name) + '</span><span class="ct-date">' + esc(c.week_date) + ' · ' + esc(c.entry_count) + ' 条</span></button>';
    }).join('');
    const podium = entries.slice(0, 3).map(function (e) {
      return '<div class="podium-card"><div class="pod-rank">' + esc(e.rank) + '</div><div class="pod-info"><div class="pod-title">' + esc(e.title) + '</div><div class="pod-artist">' + esc(e.artist) + (e.is_sony ? ' · 索尼系' : '') + '</div><div class="pod-points">' + esc(fmtPoints(e)) + '</div></div></div>';
    }).join('');
    const rows = entries.map(function (e) {
      const search = (String(e.title || '') + ' ' + String(e.artist || '') + ' ' + String(e.label || '')).toLowerCase();
      const note = [];
      if (e.weeks_on_chart) note.push('上榜 ' + e.weeks_on_chart + ' 周');
      if (e.release_date) note.push('发行 ' + e.release_date);
      if (e.label) note.push(e.label);
      return '<tr class="' + (e.is_sony ? 'is-sony' : '') + '" data-search="' + attr(search) + '" data-sony="' + (e.is_sony ? '1' : '0') + '">' +
        '<td><span class="rank-slash">#</span><span class="rank-num">' + esc(e.rank) + '</span></td>' +
        '<td>' + movementHtml(e.movement, e.delta) + '</td>' +
        '<td class="td-title"><strong>' + esc(e.title) + '</strong><span class="td-artist">' + esc(e.artist) + '</span></td>' +
        '<td><span class="td-points">' + (e.points !== null && e.points !== undefined ? fmtNum(e.points) + ' <small>' + esc(e.points_unit || e.points_text || '') + '</small>' : '—') + '</span></td>' +
        '<td><div class="td-meta">' + (e.is_sony ? '<span class="pill pill-accent">索尼系</span>' : '') + (e.movement === 'new' ? '<span class="pill pill-gold">NEW</span>' : '') + '</div><div class="td-note">' + esc(note.join(' · ')) + '</div></td>' +
      '</tr>';
    }).join('');
    const meta = '<div class="pill pill-ghost">' + esc(chart.name) + '</div><div class="pill pill-ghost">公开日 / 周次 ' + esc(chart.week_date) + '</div>' + (chart.period_text ? '<div class="pill pill-ghost">对象周 ' + esc(chart.period_text) + '</div>' : '') + '<div class="pill pill-ghost">' + esc(chart.entry_count) + ' 条</div>';
    return '<div class="page">' +
      pageHead('CHARTS', '榜单中心', '把名次，读懂成渠道结构', 'Billboard JAPAN 与 ORICON 周榜的最新快照。每个数字都带着来源、日期与口径；对比它们，比记住名次更有价值。', '榜', meta) +
      '<div class="chart-tabs" role="tablist" aria-label="榜单切换">' + tabs + '</div>' +
      '<div class="chart-toolbar">' +
        '<div class="search-box"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input class="search-input" type="search" data-chart-search placeholder="搜索歌名 / 艺人…" value="' + attr(state.chartQuery) + '" aria-label="搜索榜单"></div>' +
        '<div class="chart-tools"><button class="chip ' + (state.chartSonyOnly ? 'is-active' : '') + '" data-action="toggle-sony-filter" aria-pressed="' + (state.chartSonyOnly ? 'true' : 'false') + '">只看索尼系</button><span class="chart-count" id="chart-count">共 ' + entries.length + ' 条</span></div>' +
      '</div>' +
      (podium ? '<div class="podium">' + podium + '</div>' : '') +
      '<div class="chart-table-wrap"><table class="chart-table" id="chart-table"><thead><tr><th>排名</th><th>走势</th><th>作品 / 艺人</th><th>本期数据</th><th>标签与备注</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<div class="chart-footnote">数据快照：' + esc(chart.source === 'oricon' ? 'ORICON NEWS 周间榜（Shift_JIS 页面已转码解析；仅覆盖本次抓取的前若干名）' : 'Billboard JAPAN 榜单页') + '。最新周次 ' + esc(chart.week_date) + '。<a href="' + safeUrl(chart.url) + '" target="_blank" rel="noopener">查看原始页面 ↗</a>　『索尼系』依据 Oricon 发售元与 <code>content/sony_artists.json</code> 种子名单辅助判断，请在『数据源』页查看说明。</div>' +
      '<div class="chart-cta"><div><strong>看懂了名次，下一步是读结构</strong><span>用当前榜单做 4 道动态练习：口径、跨榜落差、集中度、动能。</span></div><a class="btn btn-accent" href="#/chartlab">进入榜单分析 →</a></div>' +
    '</div>';
  }

  function filterChartTable() {
    const q = state.chartQuery.trim().toLowerCase();
    const rows = document.querySelectorAll('#chart-table tbody tr');
    let visible = 0;
    rows.forEach(function (tr) {
      const okQ = !q || (tr.getAttribute('data-search') || '').indexOf(q) >= 0;
      const okS = !state.chartSonyOnly || tr.getAttribute('data-sony') === '1';
      const show = okQ && okS;
      tr.classList.toggle('is-hidden', !show);
      if (show) visible++;
    });
    const c = document.getElementById('chart-count');
    if (c) c.textContent = '显示 ' + visible + ' / ' + rows.length;
  }

  // ---------- Chart analysis lab ----------
  function chartTableHtml(tbl) {
    if (!tbl || !tbl.rows || !tbl.rows.length) return '';
    const headers = (tbl.headers || []).map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('');
    const rows = tbl.rows.map(function (row) {
      return '<tr>' + (row || []).map(function (cell) { return '<td>' + esc(cell) + '</td>'; }).join('') + '</tr>';
    }).join('');
    return '<div class="cl-table-wrap"><div class="sub-label">' + esc(tbl.caption || '') + '</div><div class="mini-table-wrap"><table class="cl-table"><thead><tr>' + headers + '</tr></thead><tbody>' + rows + '</tbody></table></div></div>';
  }

  function renderChartCase(c, idx) {
    const today = DATA.meta.today || '';
    const done = !!getLog(today, c.kind);
    const facts = (c.facts || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
    const tables = (c.tables || []).map(chartTableHtml).join('');
    const steps = (c.steps || []).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    const rubric = (c.rubric || []).map(function (r) { return '<span class="rubric">' + esc(r) + '</span>'; }).join('');
    return '<article class="card chartlab-case" id="' + attr(c.id) + '">' +
      '<div class="cl-case-top"><span class="pill pill-accent">练习 ' + (idx + 1) + ' · ' + esc(c.skill || '') + '</span><span class="pill pill-ghost">' + esc(c.time_min || 10) + ' 分钟</span><span class="pill pill-ghost">' + esc(c.difficulty || '') + '</span>' + (done ? '<span class="pill pill-ok"><span class="dot"></span>已保存</span>' : '') + '</div>' +
      '<h3 class="kc-title">' + esc(c.title || '') + '</h3>' +
      '<p class="kc-detail">' + esc(c.brief || '') + '</p>' +
      (facts ? '<div class="cl-facts"><span class="map-k">先看数据</span><ul>' + facts + '</ul></div>' : '') +
      (c.data_note ? '<p class="muted small cl-verified">数据核对：' + esc(c.data_note) + '</p>' : '') +
      tables +
      (steps ? '<div class="sub-label">作答步骤</div><ol class="practice-steps">' + steps + '</ol>' : '') +
      (rubric ? '<div class="rubric-row">' + rubric + '</div>' : '') +
      (c.caveat ? '<p class="muted small cl-caveat">口径提醒：' + esc(c.caveat) + '</p>' : '') +
      '<div class="question-box"><span class="q-label">我的分析题</span><p>' + esc(c.question || '') + '</p></div>' +
      editorBlock(today, c.kind, { label: '我的分析', prompt: c.question || '', rows: 9, saveLabel: '保存分析', placeholder: '先写事实（名次 / 单位 / 对象周）→ 再写三个竞争假设 → 再写证据与反证 → 最后写取舍与校准。', meta: { source: 'chart_training', case_id: c.id, skill: c.skill, title: c.title, facts: c.facts, rubric: c.rubric, caveat: c.caveat } }) +
    '</article>';
  }

  function renderChartLabPage() {
    const ct = DATA.chart_training || {};
    const cases = ct.cases || [];
    if (!cases.length) {
      return '<div class="page">' + pageHead('CHART LAB', '榜单分析', '把很多榜单，变成一套读榜方法', '用当前真实榜单练习：口径、对照、竞争假设、证据与取舍。', '析') + '<div class="empty-box">还没有生成榜单练习。请先运行 <code>python run.py daily</code> 生成最新榜单快照。</div></div>';
    }
    const framework = (ct.framework || []).map(function (f) {
      return '<div class="cl-step"><span class="cl-no">' + esc(f.no) + '</span><h4>' + esc(f.title) + '</h4><p>' + esc(f.prompt || '') + '</p><small>' + esc(f.hint || '') + '</small></div>';
    }).join('');
    return '<div class="page">' +
      pageHead('CHART LAB', '榜单分析', '榜单不是答案，是一组可以练习的证据', ct.method || '读榜五步法：口径 → 对照 → 竞争假设 → 证据与反证 → 取舍与校准', '析') +
      '<section class="cl-method"><div class="sub-label">读榜五步法</div><div class="cl-framework">' + framework + '</div><p class="muted small">建议每天选 1 题写；写完后点「批改 · 校准」。批改会检查证据、因果、取舍与校准，并给出下一步，而不是替你写答案。</p></section>' +
      '<div class="cl-cases">' + cases.map(renderChartCase).join('') + '</div>' +
      '<div class="cl-nav"><a class="btn btn-ghost" href="#/charts">← 回到榜单中心</a><a class="btn btn-ghost" href="#/today">去今日日报 →</a></div>' +
    '</div>';
  }

  // ---------- Page head helper ----------
  function pageHead(eyebrow, title, heading, desc, ghost, meta) {
    return '<section class="page-head" data-ghost="' + attr(ghost || '') + '"><div class="page-head-inner">' +
      '<div class="eyebrow">' + esc(eyebrow) + '</div>' +
      '<h1>' + esc(heading) + '</h1>' +
      '<p>' + esc(desc) + '</p>' +
      (meta ? '<div class="ph-meta">' + meta + '</div>' : '') +
    '</div></section>';
  }

  // ---------- Sony page ----------
  const VALUE_MAP = [
    ['音楽企画制作', 'A&R / 制作', '以音源作品为轴：企划方向、选曲、制作推进、新人发掘，连接公司内外各部门。', '01'],
    ['音楽宣伝', '宣伝 / Promotion', '电视、电台、杂志的出演与刊登交涉；SNS、流媒体、influencer 联动。', '02'],
    ['音楽営業', '営業 / Marketing & Sales', '商品形态、流通、店头与电商、特典与促销；数字营销与数据运营。', '03'],
    ['マネジメント', 'Management / 经纪', '艺人整体运营与长期方向，常以事务所为载体，与 A&R 共同制定年度计划。', '04']
  ];

  function renderSonyPage() {
    const allEvents = (DATA.events || []);
    const sonyEvents = allEvents.filter(function (e) { return e.is_sony && e.event_type !== 'knowledge'; }).sort(function (a, b) {
      return (b.event_date || '').localeCompare(a.event_date || '') || ((b.score || 0) - (a.score || 0));
    });
    const types = [];
    sonyEvents.forEach(function (e) { if (types.indexOf(e.event_type) < 0) types.push(e.event_type); });
    const filtered = state.eventType === 'all' ? sonyEvents : sonyEvents.filter(function (e) { return e.event_type === state.eventType; });
    const refs = (DATA.library && DATA.library.references) || [];
    const refCards = refs.map(function (r) {
      return '<a class="ref-card" href="' + safeUrl(r.url) + '" target="_blank" rel="noopener"><div class="rc-top"><span class="rc-type">' + esc(r.type || '') + '</span><span class="rc-arrow">↗</span></div><h3>' + esc(r.title) + '</h3><p>' + esc(r.description || '') + '</p><div class="rc-foot">' + esc(r.publisher || '') + '</div></a>';
    }).join('');
    const filters = '<button class="chip ' + (state.eventType === 'all' ? 'is-active' : '') + '" data-action="set-eventtype" data-type="all">全部 (' + sonyEvents.length + ')</button>' + types.map(function (t) {
      const label = (allEvents.find(function (e) { return e.event_type === t; }) || {}).type_label || t;
      return '<button class="chip ' + (state.eventType === t ? 'is-active' : '') + '" data-action="set-eventtype" data-type="' + attr(t) + '">' + esc(label) + '</button>';
    }).join('');
    const eventCards = filtered.slice(0, 48).map(function (ev) {
      const an = ev.anatomy || {};
      const src = (ev.sources || []).slice(0, 3).map(function (s) {
        return '<a class="source-link-btn" href="' + safeUrl(s.url) + '" target="_blank" rel="noopener">' + esc(s.name || '原文') + ' <span class="sl-kind">' + (s.source_kind === 'official' ? '官方' : '媒体') + '</span> ↗</a>';
      }).join('');
      return '<article class="archive-event is-sony">' +
        '<div class="ae-meta"><span class="pill pill-ghost">' + esc(ev.event_date || '') + '</span><span class="pill pill-accent">' + esc(ev.type_label || '') + '</span>' + (ev.official ? '<span class="pill pill-ok"><span class="dot"></span>含官方来源</span>' : '<span class="pill"><span class="dot"></span>媒体报道</span>') + '<span class="pill pill-ghost">' + esc(ev.article_count || 1) + ' 篇归并</span></div>' +
        '<h3>' + esc(ev.title) + '</h3>' +
        (ev.summary ? '<p class="ae-summary">' + esc(ev.summary) + '</p>' : '') +
        (src ? '<div class="ae-links">' + src + '</div>' : '') +
        '<details><summary>展开案例四问（解剖这个动作）</summary><div class="anatomy-grid">' +
          '<div class="anatomy-item"><span class="a-no">Q·01</span><h4>它属于企划链的哪一环？</h4><p>' + esc(an.chain_zh || '') + '</p></div>' +
          '<div class="anatomy-item"><span class="a-no">Q·02</span><h4>它想解决的是什么约束？</h4><p>' + esc(an.constraint_zh || '') + '</p></div>' +
          '<div class="anatomy-item"><span class="a-no">Q·03</span><h4>可迁移的部分是什么？</h4><p>' + esc(an.transferable_zh || '') + '</p></div>' +
          '<div class="anatomy-item"><span class="a-no">Q·04</span><h4>它的最小可复制单元？</h4><p>' + esc(an.mvu_zh || '') + '</p></div>' +
        '</div><ul class="questions-list">' + (ev.questions || []).map(function (q) { return '<li>' + esc(q) + '</li>'; }).join('') + '</ul></details>' +
      '</article>';
    }).join('');
    return '<div class="page">' +
      pageHead('SONY CASEBOOK', '索尼解剖台', '把每一个动作，拆成可迁移的企划方法', '索尼的新闻不该只被『看过』。这里按索尼自己的职能语言，把官方新闻稿、媒体报道与战略动作收进案例档案，并附上四问解剖框架。', '解剖') +
      '<div class="sub-head"><h2>先看懂地图：索尼音乐的四类职能</h2><span class="sub-note">据 Cocotame 官方职种介绍整理</span></div>' +
      '<div class="value-map">' + VALUE_MAP.map(function (v) { return '<div class="value-card" data-no="' + v[3] + '"><div class="vc-jp">' + esc(v[0]) + '</div><div class="vc-zh">' + esc(v[1]) + '</div><p>' + esc(v[2]) + '</p></div>'; }).join('') + '</div>' +
      '<div class="sub-head"><h2>官方教材 · 必读</h2><span class="sub-note">索尼自己发布的第一手材料，比二手解读更值得反复读</span></div>' +
      '<div class="ref-grid">' + refCards + '</div>' +
      '<div class="sub-head" style="margin-top:38px"><h2>案例档案</h2><span class="sub-note">共 ' + sonyEvents.length + ' 条索尼相关事件 · 按日期归档</span></div>' +
      '<div class="filter-row">' + filters + '</div>' +
      (eventCards ? '<div class="event-list">' + eventCards + '</div>' : '<div class="empty-box">这个分类下暂无事件。</div>') +
    '</div>';
  }

  // ---------- Learn page ----------
  function progressBar(type, label) {
    const lib = DATA.library || {};
    const items = type === 'jp' ? (lib.jp_terms || []) : (lib.knowledge_cards || []);
    const total = items.length;
    let learned = 0;
    items.forEach(function (it) { if ((state.progress[type] || {})[it.id] === 'learned') learned++; });
    const pct = total ? Math.round(learned * 100 / total) : 0;
    return '<div class="progress-line" data-progress="' + attr(type) + '"><div class="progress-bar"><i style="width:' + pct + '%"></i></div><span class="progress-text">' + esc(label) + ' ' + learned + ' / ' + total + '</span></div>';
  }

  function renderJpPanel() {
    const terms = (DATA.library && DATA.library.jp_terms) || [];
    const cards = terms.map(function (t) {
      const learned = (state.progress.jp || {})[t.id] === 'learned';
      const search = [t.term, t.reading, t.meaning_zh, t.category, (t.aliases || []).join(' '), t.example_jp || ''].join(' ').toLowerCase();
      return '<article class="term-card ' + (learned ? 'is-learned' : '') + '" data-search="' + attr(search) + '">' +
        '<div class="term-head"><div><div class="term-word" lang="ja">' + esc(t.term) + '</div><div class="term-reading">' + esc(t.reading || '') + '</div></div><span class="pill pill-ghost">' + esc(t.category || '') + '</span></div>' +
        '<p class="term-meaning">' + esc(t.meaning_zh || '') + '</p>' +
        '<details><summary>例句 · 追问 · 出处</summary>' +
          (t.example_jp ? '<p class="te-jp" lang="ja">' + esc(t.example_jp) + '</p>' : '') +
          (t.example_zh ? '<p class="te-zh">' + esc(t.example_zh) + '</p>' : '') +
          (t.probe ? '<p class="te-probe"><strong>追问：</strong>' + esc(t.probe) + '</p>' : '') +
          (t.source ? '<p class="te-zh">来源：' + esc(t.source) + '</p>' : '') +
        '</details>' +
        '<div class="term-foot"><button class="jp-speaking" data-action="speak" data-text="' + attr(t.term) + '">▶ 朗读</button>' + learnedBtn('jp', t.id, '✓ 已掌握', '标记已掌握') + '</div>' +
      '</article>';
    }).join('');
    return '<div class="lib-toolbar">' + progressBar('jp', '已掌握') + '<div class="search-box"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input class="search-input" type="search" data-jp-search placeholder="搜索术语 / 读音 / 中文释义…" value="' + attr(state.jpQuery) + '" aria-label="搜索日语术语"></div></div>' +
      '<div class="term-grid" id="jp-grid">' + cards + '</div>';
  }

  function renderKnowledgePanel() {
    const lib = DATA.library || {};
    const cards = lib.knowledge_cards || [];
    const layers = lib.knowledge_layers || [];
    const layerChips = '<button class="chip ' + (state.kLayer === 0 ? 'is-active' : '') + '" data-action="set-layer" data-layer="0">全部层级</button>' + layers.map(function (l) {
      return '<button class="chip ' + (state.kLayer === l.id ? 'is-active' : '') + '" data-action="set-layer" data-layer="' + attr(l.id) + '">L' + esc(l.id) + ' · ' + esc(l.name) + '</button>';
    }).join('');
    const items = cards.filter(function (c) { return state.kLayer === 0 || c.layer === state.kLayer; });
    const html = items.map(function (c) {
      const learned = (state.progress.knowledge || {})[c.id] === 'learned';
      const search = [c.title, c.one_liner, c.detail_zh, c.layer_name, (c.tags || []).join(' ')].join(' ').toLowerCase();
      return '<article class="k-card ' + (learned ? 'is-learned' : '') + '" data-search="' + attr(search) + '">' +
        '<div class="k-layer">L' + esc(c.layer) + ' · ' + esc(c.layer_name || '') + '</div>' +
        '<h3>' + esc(c.title) + '</h3>' +
        '<p class="k-one">' + esc(c.one_liner || '') + '</p>' +
        '<details><summary>展开：解释 · 填空 · 出处</summary><div class="k-detail">' + esc(c.detail_zh || '') + '</div>' +
        (c.apply_prompt ? '<div class="k-apply"><strong>今天试着填一格：</strong>' + esc(c.apply_prompt) + '</div>' : '') +
        (c.source_url ? '<p class="te-zh" style="margin-top:8px">出处：<a href="' + safeUrl(c.source_url) + '" target="_blank" rel="noopener">' + esc(c.source_title || '延伸阅读') + ' ↗</a></p>' : '') +
        '</details>' +
        '<div class="term-foot">' + learnedBtn('knowledge', c.id, '✓ 已掌握', '标记已掌握') + (c.source_url ? '<a class="source-link-btn" href="' + safeUrl(c.source_url) + '" target="_blank" rel="noopener">原文 ↗</a>' : '') + '</div>' +
      '</article>';
    }).join('');
    return '<div class="lib-toolbar">' + progressBar('knowledge', '已掌握') + '<div class="search-box"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input class="search-input" type="search" data-k-search placeholder="搜索知识卡…" value="' + attr(state.kQuery) + '" aria-label="搜索知识卡"></div></div>' +
      '<div class="filter-row">' + layerChips + '</div>' +
      '<div class="k-grid" id="k-grid">' + html + '</div>';
  }

  function renderExercisePanel() {
    const lib = DATA.library || {};
    const types = lib.exercise_types || [];
    const items = lib.exercises || [];
    const typeChips = '<button class="chip ' + (!state.exType ? 'is-active' : '') + '" data-action="set-extype" data-type="">全部题型</button>' + types.map(function (t) {
      return '<button class="chip ' + (state.exType === t.id ? 'is-active' : '') + '" data-action="set-extype" data-type="' + attr(t.id) + '">' + esc(t.label) + '</button>';
    }).join('');
    const filtered = state.exType ? items.filter(function (i) { return i.type === state.exType; }) : items;
    const html = filtered.map(function (ex) {
      return '<article class="ex-card">' +
        '<div class="ex-top"><span class="pill pill-indigo">' + esc(ex.type_label || '') + '</span><span class="pill pill-ghost">' + esc(ex.time_min || 10) + ' 分钟</span></div>' +
        '<h3>' + esc(ex.title) + '</h3>' +
        '<p class="ex-brief">' + esc(ex.brief || '') + '</p>' +
        '<ol>' + (ex.steps || []).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
        '<div class="rubric-row">' + (ex.rubric || []).map(function (r) { return '<span class="rubric">' + esc(r) + '</span>'; }).join('') + '</div>' +
        (ex.type_align ? '<p class="muted small" style="margin-top:8px">' + esc(ex.type_align) + '</p>' : '') +
      '</article>';
    }).join('');
    return '<div class="filter-row">' + typeChips + '</div><div class="ex-grid">' + html + '</div>';
  }

  function metricStatusClass(status) {
    return { public: 'pill-ok', partial: 'pill-gold', gated: 'pill-indigo', private: 'pill-ghost' }[status] || 'pill-ghost';
  }

  function metricSourceHtml(s) {
    const label = esc(s.name || '来源');
    const access = s.access ? '<span class="metric-access">' + esc(s.access) + '</span>' : '';
    const what = s.what ? '<span class="metric-what">' + esc(s.what) + '</span>' : '';
    const link = s.url ? '<a href="' + safeUrl(s.url) + '" target="_blank" rel="noopener">' + label + ' ↗</a>' : '<strong>' + label + '</strong>';
    return '<li>' + link + access + what + '</li>';
  }

  function renderMetricCard(item) {
    const sources = (item.public_sources || []).map(metricSourceHtml).join('');
    const proxies = (item.proxies || []).map(function (p) {
      return '<li><strong>' + esc(p.name || '') + '</strong><span>' + esc(p.how || '') + '</span></li>';
    }).join('');
    return '<article class="metric-card" id="metric-' + attr(item.id || '') + '">' +
      '<div class="metric-top"><span class="pill ' + metricStatusClass(item.status) + '">' + esc(item.status_label || '') + '</span><span class="metric-jp">' + esc(item.jp || '') + '</span></div>' +
      '<h3>' + esc(item.name || '') + '</h3>' +
      '<p class="metric-summary">' + esc(item.summary || '') + '</p>' +
      '<div class="metric-block"><h4>公开入口 / 谁能看到</h4><ul class="metric-sources">' + sources + '</ul></div>' +
      (proxies ? '<div class="metric-block"><h4>公开数据不够时：用代理指标</h4><ul class="metric-proxies">' + proxies + '</ul></div>' : '') +
      '<div class="metric-template"><div class="mt-head"><span>作答可以这样写</span><button class="btn btn-ghost btn-sm" type="button" data-action="copy" data-text="' + attr(item.answer_template || '') + '">复制模板</button></div><p>' + esc(item.answer_template || '') + '</p></div>' +
      (item.avoid ? '<p class="metric-avoid"><strong>不要这样写：</strong>' + esc(item.avoid) + '</p>' : '') +
    '</article>';
  }

  function renderMetricsPanel() {
    const g = DATA.metric_guide || {};
    const items = g.items || [];
    if (!items.length) {
      return '<div class="empty-box">指标查询指南尚未加载。请运行 <code>python run.py site</code> 后刷新。</div>';
    }
    const cats = (g.categories || []).map(function (cat) {
      const list = items.filter(function (it) { return it.category === cat.id; });
      if (!list.length) return '';
      return '<section class="metric-section"><div class="sub-label">' + esc(cat.label) + ' · ' + esc(String(cat.id).toUpperCase()) + '</div><div class="metric-grid">' + list.map(renderMetricCard).join('') + '</div></section>';
    }).join('');
    return '<div class="metric-intro"><strong>先判断数据在哪一层，再决定怎么写。</strong><span>' + esc(g._note || '') + '</span></div>' + cats +
      '<p class="muted small metric-checked">核对日期：' + esc(g.checked_at || '') + ' · 平台入口与字段会变化，以实际页面为准。</p>';
  }

  function renderMetricsPage() {
    return '<div class="page">' +
      pageHead('METRICS', '指标查询', '查不到，不等于可以编', '完播率、票务、会员数、现场动员……有些数据只在平台后台或主办方手里。先判断可得性，再找公开入口或代理指标，最后在答案里写明口径与边界。', '查') +
      renderMetricsPanel() +
      '<div class="cl-nav"><a class="btn btn-ghost" href="#/today">去今日 Proof 练习 →</a><a class="btn btn-ghost" href="#/learn">回到学习库</a></div>' +
    '</div>';
  }

  function renderLearnPage() {
    const lib = DATA.library || {};
    const counts = { jp: (lib.jp_terms || []).length, k: (lib.knowledge_cards || []).length, ex: (lib.exercises || []).length, metrics: ((DATA.metric_guide || {}).items || []).length };
    const tabs = '<div class="lib-tabs" role="tablist"><button class="lib-tab ' + (state.learnTab === 'jp' ? 'is-active' : '') + '" data-action="set-learn-tab" data-tab="jp">日语术语 <small>' + counts.jp + '</small></button><button class="lib-tab ' + (state.learnTab === 'knowledge' ? 'is-active' : '') + '" data-action="set-learn-tab" data-tab="knowledge">行业知识卡 <small>' + counts.k + '</small></button><button class="lib-tab ' + (state.learnTab === 'exercises' ? 'is-active' : '') + '" data-action="set-learn-tab" data-tab="exercises">训练题库 <small>' + counts.ex + '</small></button><button class="lib-tab ' + (state.learnTab === 'metrics' ? 'is-active' : '') + '" data-action="set-learn-tab" data-tab="metrics">指标查询 <small>' + counts.metrics + '</small></button></div>';
    let panel = '';
    if (state.learnTab === 'jp') panel = renderJpPanel();
    else if (state.learnTab === 'knowledge') panel = renderKnowledgePanel();
    else if (state.learnTab === 'exercises') panel = renderExercisePanel();
    else panel = renderMetricsPanel();
    return '<div class="page">' +
      pageHead('LIBRARY', '学习库', '从今天的素材里，长出专业日语与判断框架', '70 个索尼音乐企划高频术语、24 张按判断类型组织的知识卡、15 道可执行的训练题，以及一份「查不到数据时怎么办」的指标查询指南。标记已掌握，进度会记在你的训练档案里。', '学') +
      tabs + panel +
    '</div>';
  }

  function filterGrid(selector, q) {
    const query = (q || '').trim().toLowerCase();
    document.querySelectorAll(selector + ' [data-search]').forEach(function (el) {
      const show = !query || (el.getAttribute('data-search') || '').indexOf(query) >= 0;
      el.classList.toggle('is-hidden', !show);
    });
  }

  function checklistBlock(date, kind, items) {
    const log = getLog(date, kind);
    let selected = [];
    if (log) {
      try { selected = JSON.parse(log.content || '{}').checked || []; } catch (e) { selected = []; }
    }
    const rows = (items || []).map(function (item) {
      return '<label class="promo-check"><input type="checkbox" data-checklist-item value="' + attr(item) + '"' + (selected.indexOf(item) >= 0 ? ' checked' : '') + '><span>' + esc(item) + '</span></label>';
    }).join('');
    return '<div class="promo-checklist" data-checklist-date="' + attr(date) + '" data-checklist-kind="' + attr(kind) + '">' +
      '<div class="promo-check-grid">' + rows + '</div>' +
      '<div class="editor-foot"><span class="char-count">' + selected.length + ' / ' + (items || []).length + ' 项已勾选</span><button class="btn btn-accent btn-sm" type="button" data-action="save-checklist">保存勾选</button></div></div>';
  }

  function renderDrillsPage() {
    const t = DATA.training || {};
    const p = DATA.digest || {};
    const date = t.date || p.date || DATA.meta.today || '';
    const weekDate = (DATA.weekly && DATA.weekly.range_start) || date;
    const se = p.sony_event || {};
    const ci = t.counterintuitive || {};
    const vf = t.verb_frequency || {};
    const ns = t.number_sense || {};
    const tg = t.tone_gradient || {};
    const vc = t.verb_collocation || {};
    const terms = t.term_watch || [];
    const weekly = t.weekly || {};
    const intro = weekly.intro25 || {};
    const obs = weekly.observation || {};
    const tags = t.interview_tags || {};

    const ciHtml = ci.available && (ci.items || []).length
      ? ci.items.map(function (x) {
          return '<div class="drill-row"><strong>' + esc((x.artist || '') + '《' + (x.title || '') + '》') + '</strong>' +
            '<span>' + esc(x.chart || '') + '：第 ' + esc(x.rank_prev) + ' → ' + esc(x.rank_now) + '（+' + esc(x.rank_delta) + '）｜' +
            esc(x.stream_metric || '流媒体') + '：' + esc(x.stream_prev) + ' → ' + esc(x.stream_now) + '（' + esc(x.stream_delta) + '）</span>' +
            '<p>' + esc(x.question || '') + '</p></div>';
        }).join('') + editorBlock(date, 'counterintuitive', { label: '我的反常识判断', prompt: '排名升了，流媒体没升：这是哪一种热度？', rows: 3, saveLabel: '保存判断', placeholder: '我觉得这更像是……；依据是……；下一步我会查……' })
      : '<p class="muted small">' + esc(ci.note || '本周暂无连续两周的可对照快照；不硬造信号。') + '</p>';
    const vfChips = Object.keys(vf.counts || {}).map(function (k) { return '<span class="drill-chip">' + esc(k) + ' × ' + esc(vf.counts[k]) + '</span>'; }).join('');
    const vfHtml = '<div class="drill-chips">' + vfChips + '</div>' +
      '<p class="drill-line">' + esc(vf.line || '') + '</p>' +
      ((vf.sample_titles || []).length ? '<details class="original-box"><summary>看我们统计的 ' + vf.sample_titles.length + ' 条索尼标题</summary><div class="orig-body">' + vf.sample_titles.map(function (x) { return '<p>' + esc(x) + '</p>'; }).join('') + '</div></details>' : '') +
      editorBlock(date, 'verb_observation', { label: '我的动词观察', prompt: vf.line || '', rows: 2, saveLabel: '保存观察', placeholder: '今天「解禁」多，说明宣发在……；我会用一个动作验证……' });

    const diffHtml = (se.official_url && se.media_url)
      ? '<div class="drill-compare"><div class="drill-compare-col"><h4>官方稿</h4><a href="' + safeUrl(se.official_url) + '" target="_blank" rel="noopener">' + esc(se.official_source || '官方来源') + ' ↗</a><p>' + esc(se.official_summary || '（打开原始页核对）') + '</p></div>' +
        '<div class="drill-compare-col"><h4>媒体报道</h4><a href="' + safeUrl(se.media_url) + '" target="_blank" rel="noopener">' + esc(se.media_source || '媒体来源') + ' ↗</a><p>' + esc(se.media_summary || '（打开原始页核对）') + '</p></div></div>' +
        '<ul class="drill-questions"><li>官方强调什么？</li><li>媒体补了什么？</li><li>媒体没提什么？</li></ul>' +
        editorBlock(date, 'source_diff', { label: '我的三处差异', prompt: '官方强调什么？媒体补了什么？媒体没提什么？', rows: 4, saveLabel: '保存差异', placeholder: '官方强调……；媒体补充……；媒体没有提……' })
      : '<p class="muted small">今天的事件没有同时抓到官方稿和媒体报道。等双源出现时再对照；现在可以先写一个假设：如果官方稿出现，它最可能强调什么？</p>' +
        editorBlock(date, 'source_diff', { label: '先写一个双源假设', prompt: '如果官方稿出现，它会强调什么？媒体可能补什么？', rows: 3, saveLabel: '保存假设', placeholder: '官方稿可能强调……；媒体可能补充……' });

    const followups = (se.followups || []).map(function (f) {
      return '<li><strong>' + esc(f.source_name || f.source || '') + '</strong> · ' + esc(fmtShort(f.published_at) || f.published_at || '') + (f.url ? ' · <a href="' + safeUrl(f.url) + '" target="_blank" rel="noopener">' + esc(f.title || '后续来源') + ' ↗</a>' : '') + '</li>';
    }).join('');
    const timelineHtml = '<div class="drill-timeline"><div><span class="drill-time">首发</span><strong>' + esc(se.first_source || '—') + '</strong> · ' + esc(fmtShort(se.first_seen_at) || se.first_seen_at || '—') + (se.first_url ? ' · <a href="' + safeUrl(se.first_url) + '" target="_blank" rel="noopener">原文 ↗</a>' : '') + '</div>' +
      (followups ? '<div><span class="drill-time">后续补充</span><ul>' + followups + '</ul></div>' : '<div><span class="drill-time">后续补充</span><p class="muted small">目前没有第二个独立来源。</p></div>') + '</div>' +
      '<p class="muted small">先看时间与来源类型，再判断谁是最早的口供；转载不等于首发。</p>';

    const nsHtml = (ns.items || []).length
      ? ns.items.map(function (x) { return '<div class="drill-number"><strong>' + esc(x.label || '') + '</strong><span>' + esc(x.value || '') + ' = ' + esc(x.converted || '') + '</span><small>' + esc(x.reference || '') + '</small><p>' + esc(x.question || '') + '</p></div>'; }).join('') +
        editorBlock(date, 'number_sense', { label: '数字体感', prompt: ns.question || '', rows: 2, saveLabel: '保存体感', placeholder: '这个数字在周榜里大概是……量级，因为……' })
      : '<p class="muted small">' + esc(ns.question || '今天没有可换算的销量/播放数字。') + '</p>';

    const toneHtml = '<div class="drill-sentence">' + (tg.sentence ? '<span class="pill pill-accent">' + esc(tg.level || '') + '</span><p lang="ja">' + esc(tg.sentence) + '</p><small>' + esc(tg.source || '') + '</small>' : '<p class="muted small">今天原文没有命中明显的语气标记；先用右侧四种句型做替换练习。</p>') + '</div>' +
      '<div class="tone-grid">' + (tg.patterns || []).map(function (x) { return '<div class="tone-card"><span class="tone-level">' + esc(x.level || '') + '</span><strong lang="ja">' + esc(x.pattern || '') + '</strong><p lang="ja">' + esc(x.example || '') + '</p><small>' + esc(x.note || '') + '</small></div>'; }).join('') + '</div>' +
      editorBlock(date, 'tone_gradient', { label: '我的语气改写', prompt: '同一个意思，用四种语气各写一句', rows: 3, saveLabel: '保存改写', placeholder: '断定：… / 可能：… / 传闻：… / 官方发表：…' });

    const vcHtml = vc.verb ? '<div class="drill-verb"><span class="pill pill-indigo">' + esc(vc.verb) + '</span><p lang="ja">' + esc(vc.example_jp || '') + '</p><small>' + esc(vc.example_zh || '') + ' · ' + esc(vc.source_type || '') + '</small><p class="muted small">' + esc(vc.source_note || '') + '</p></div>' +
      editorBlock(date, 'verb_collocation', { label: '换一个对象造句', prompt: vc.verb || '', rows: 2, saveLabel: '保存造句', placeholder: '例：___ が ___ を発表しました。' }) : '<p class="muted small">今天没有匹配到动词搭配卡。</p>';

    const termHtml = terms.map(function (x) {
      return '<div class="drill-term ' + (x.in_today ? 'is-hit' : '') + '"><div><strong>' + esc(x.label || '') + '</strong>' + (x.in_today ? '<span class="pill pill-ok">今日出现</span>' : '<span class="pill pill-ghost">今日未出现</span>') + '</div><p>' + esc(x.explanation || '') + '</p></div>';
    }).join('') + editorBlock(date, 'term_check', { label: '用一句话区分', prompt: '今天最容易混的术语是哪一个？它和 X 的区别是……', rows: 2, saveLabel: '保存区分', placeholder: 'タイアップ 是……，CMソング 是……，区别在于……' });

    const introHtml = (intro.questions || []).map(function (q, i) {
      const kind = ['intro25_identity', 'intro25_hook', 'intro25_reask'][i] || ('intro25_' + i);
      return '<div class="drill-question"><span class="drill-q-no">0' + (i + 1) + '</span><p>' + esc(q) + '</p></div>' +
        editorBlock(weekDate, kind, { label: '我的回答', prompt: q, rows: 2, saveLabel: '保存回答', placeholder: '听一遍，按真实感受写……' });
    }).join('');
    const obsPrompts = obs.prompts || [];
    const obsKinds = ['observe_seen', 'observe_stop', 'observe_change'];
    const obsHtml = obsPrompts.map(function (q, i) {
      return '<div class="drill-question"><span class="drill-q-no">0' + (i + 1) + '</span><p>' + esc(q) + '</p></div>' +
        editorBlock(weekDate, obsKinds[i] || ('observe_' + i), { label: '现场观察', prompt: q, rows: 2, saveLabel: '保存观察', placeholder: '只写一个具体细节……' });
    }).join('');
    const orgRows = (weekly.org_tracking || []).map(function (x) { return '<li><strong>' + esc(x.title || '') + '</strong><span>' + esc(x.event_date || '') + ' · ' + esc(x.event_type || '') + '</span></li>'; }).join('');
    const tagCounts = (tags.counts || []).map(function (x) { return '<span class="drill-chip">' + esc(x.tag) + ' × ' + esc(x.count) + '</span>'; }).join('');
    const tagSamples = (tags.samples || []).slice(0, 6).map(function (x) { return '<li><span class="pill pill-ghost">' + esc(x.tag) + '</span> ' + esc(x.excerpt || '') + '</li>'; }).join('');
    const tagHtml = tags.available ? ('<div class="drill-chips">' + tagCounts + '</div>' + (tagSamples ? '<ul class="drill-tag-samples">' + tagSamples + '</ul>' : '') + '<p class="muted small">' + esc(tags.note || '') + '</p>') : '<p class="muted small">' + (DATA.meta.public_mode ? '公开版不显示个人素材标签；在本地版可看到按关键词候选的月度计数。' : '本月还没有可打标签的练习或预测记录。') + '</p>';

    const card = function (id, kicker, title, body) {
      return '<article class="card drill-card" id="' + attr(id) + '"><div class="drill-kicker">' + esc(kicker) + '</div><h3 class="kc-title">' + esc(title) + '</h3>' + body + '</article>';
    };

    return '<div class="page">' +
      pageHead('DRILLS', '训练卡', '把「看新闻」变成「看见不对」', '每日卡 / 每周卡 / 每月卡：反常识信号、25秒前奏、动词词频、双源差异、发布时间线、清单、语气梯度、搭配、术语、数字与组织变动。', '卡') +
      '<div class="drill-section"><div class="sub-label">每日 · DAILY</div>' +
        card('drill-counter', '01 反常识信号 · 先看哪里不对劲', '排名升了，流媒体却没升？', ciHtml) +
        card('drill-verbs', '03 新闻稿动词词频', '今天索尼在用什么动词？', vfHtml) +
        card('drill-diff', '04 官方稿 vs 媒体报道', '同一事件，谁补了什么、谁没提什么？', diffHtml) +
        card('drill-timeline', '05 事件时间线', '首发源 → 后续补充', timelineHtml) +
        card('drill-numbers', '16 数字单位敏感度', '别只说「很多」', nsHtml) +
        card('drill-tone', '10 日语语气梯度', '不是语法错，是语气错', toneHtml) +
        card('drill-verb-pair', '11 日语动词搭配', '背搭配，不背孤立单词', vcHtml) +
        card('drill-terms', '12 术语误用检测', '面试官会从用词判断你是否真的懂', termHtml) +
      '</div>' +
      '<div class="drill-section"><div class="sub-label">每周 · WEEKLY</div>' +
        card('drill-intro25', '02 25秒前奏承诺', '每周选一首新歌，只回答三个问题' + (intro.subject ? ' · 建议对象：' + intro.subject : ''), introHtml) +
        card('drill-checklist', '06 宣发物料清单', '把「宣发」变成可清点的 8 项动作', checklistBlock(weekDate, 'promo_checklist', weekly.checklist || [])) +
        card('drill-observe', '14 5分钟现场观察', '一个让你停下来的瞬间', obsHtml) +
        card('drill-not-happened', '07 未发生事件观察', '预测了却没发生的事，也值得记', editorBlock(weekDate, 'not_happened', { label: '预期会发生但没发生', prompt: '我这周预期会发生、但没有发生的事是……', rows: 3, saveLabel: '保存未发生观察', placeholder: '我原本以为会……；实际没有……；可能是预算 / 档期 / 策略留白……' })) +
      '</div>' +
      '<div class="drill-section"><div class="sub-label">每月 · MONTHLY</div>' +
        card('drill-org', '15 组织变动轻追踪', '谁动了、哪个部门、可能影响什么判断？', '<ul class="drill-org">' + (orgRows || '<li class="muted small">本月暂无符合「人事 / 設立 / 合弁 / 組織」关键词的索尼事件。</li>') + '</ul>') +
        card('drill-tags', '13 面试素材自动标签', '把真实经历变成可检索的故事', tagHtml) +
      '</div>' +
      '<div class="cl-nav"><a class="btn btn-ghost" href="#/today">回到今日日报</a><a class="btn btn-ghost" href="#/predictions">去预测台账写「反方一句」/「预期未发生」→</a><a class="btn btn-ghost" href="#/weekly">去周复盘 →</a></div>' +
    '</div>';
  }

  // ---------- Weekly page ----------
  function renderWeeklyPage() {
    const w = DATA.weekly;
    if (!w) {
      return '<div class="page">' + pageHead('WEEKLY REVIEW', '周复盘', '把一周的碎片，合成一段可展示的企划观察', '每周日自动汇总本周的三信号、术语、知识卡与练习记录，并留出 150 字『索尼观察』的整合任务。', '周') +
        '<div class="empty-box">还没有周报。运行 <code>python run.py weekly</code> 生成当周周报；或等周日的定时任务自动完成。<br><a class="btn btn-accent" href="#/today" style="margin-top:14px">回到今日日报 →</a></div></div>';
    }
    const it = w.integration || {};
    const stats = w.stats || {};
    const statGrid = '<div class="week-grid">' +
      '<div class="week-stat"><div class="ws-label">本期日报</div><div class="ws-value">' + fmtNum(stats.digests) + '<small>期</small></div></div>' +
      '<div class="week-stat"><div class="ws-label">高优先级信号</div><div class="ws-value">' + fmtNum(stats.signals) + '<small>个</small></div></div>' +
      '<div class="week-stat"><div class="ws-label">索尼动作</div><div class="ws-value">' + fmtNum(stats.sony_moves) + '<small>条</small></div></div>' +
      '<div class="week-stat"><div class="ws-label">你的训练产出</div><div class="ws-value">' + fmtNum((w.practice_stats || {}).total) + '<small>份</small></div></div>' +
    '</div>';
    const sigs = (w.top_signals || []).map(function (s, i) {
      return '<div class="week-item"><span class="wi-no">' + (i + 1) + '</span><div><div class="wi-title">' + esc(s.headline) + '</div><div class="wi-sub">' + esc(s.question || '') + '</div></div></div>';
    }).join('');
    function moveItem(m) {
      return '<div class="week-item"><span class="wi-no">·</span><div><div class="wi-title">' + (m.url ? '<a href="' + safeUrl(m.url) + '" target="_blank" rel="noopener">' + esc(m.title) + '</a>' : esc(m.title)) + '</div><div class="wi-sub">' + esc(m.event_date || '') + ' · ' + esc(m.type_label || '') + (m.summary ? ' · ' + esc(m.summary) : '') + '</div></div></div>';
    }
    const learnedJp = (w.learned_jp || []).map(function (j) { return '<span class="learned-chip"><strong lang="ja">' + esc(j.term) + '</strong> <small>' + esc(j.reading || '') + '</small></span>'; }).join('') || '<span class="muted small">本周还没有日语卡记录。</span>';
    const learnedK = (w.learned_knowledge || []).map(function (k) { return '<span class="learned-chip"><strong>' + esc(k.title) + '</strong> <small>' + esc(k.layer_name || '') + '</small></span>'; }).join('') || '<span class="muted small">本周还没有知识卡记录。</span>';
    const digests = (w.digests || []).map(function (d) { return '<a class="week-item" style="text-decoration:none" href="#/issue/' + attr(d.date) + '"><span class="wi-no">' + esc(d.issue_no) + '</span><div><div class="wi-title">' + esc(d.title) + '</div><div class="wi-sub">' + esc(d.date) + '</div></div></a>'; }).join('');
    const focus = (w.next_week_focus || []).map(function (x) { return '<span class="rubric">' + esc(x) + '</span>'; }).join('');
    const pl = DATA.prediction_ledger || {};
    const weeklyReverse = pl.available ? '<div class="reverse-nudge ' + ((pl.reverse_this_week || 0) ? 'is-on' : '') + '" style="margin-top:14px"><div><strong>本周反向预测：' + fmtNum(pl.reverse_this_week || 0) + ' 条</strong><span>' + ((pl.reverse_this_week || 0) ? '你已经留下「我认为不会发生」的判断；周日回看它们的回执。' : '本周还缺一条反向预测——除了押「会发生」，也押一条「不会发生 / 会失败」。') + '</span></div><a class="btn btn-ghost btn-sm" href="#/predictions">去写反向预测 →</a></div>' : '';
    return '<div class="page">' +
      pageHead('WEEKLY REVIEW', '周复盘', w.title || '本周企划观察', '把本周的榜单信号、索尼动作、术语与练习收拢成一页——『判断—反馈』的循环在这里闭合。', '周', '<div class="pill pill-ghost">' + esc(w.range_start || '') + ' – ' + esc(w.range_end || '') + '</div><div class="pill ' + (w.status === 'final' ? 'pill-ok' : 'pill-gold') + '">' + (w.status === 'final' ? '已定稿' : '进行中 · 周日自动定稿') + '</div>') +
      statGrid +
      weeklyReverse +
      '<div class="chart-cta"><div><strong>本周训练卡</strong><span>25秒前奏承诺 · 8项宣发物料清单 · 5分钟现场观察</span></div><a class="btn btn-accent" href="#/drills">打开训练卡 →</a></div>' +
      '<div class="card"><div class="sub-label" style="margin-top:0">本周综述</div><p class="signal-summary" style="margin-top:8px">' + esc(w.summary_zh || '') + '</p>' + (focus ? '<div class="rubric-row">' + focus + '</div>' : '') + '</div>' +
      '<div class="week-section"><h3>本周榜单信号 <span class="ws-en">SIGNALS</span></h3><div class="week-list">' + (sigs || '<div class="empty-box">暂无信号</div>') + '</div></div>' +
      '<div class="week-cols" style="margin-top:26px">' +
        '<div class="week-section" style="margin-top:0"><h3>索尼动作 <span class="ws-en">SONY MOVES</span></h3><div class="week-list">' + ((w.sony_moves || []).slice(0, 6).map(moveItem).join('') || '<div class="empty-box">暂无</div>') + '</div></div>' +
        '<div class="week-section" style="margin-top:0"><h3>行业侧信号 <span class="ws-en">INDUSTRY</span></h3><div class="week-list">' + ((w.industry_signals || []).slice(0, 4).map(moveItem).join('') || '<div class="empty-box">暂无</div>') + '</div></div>' +
      '</div>' +
      '<div class="week-cols" style="margin-top:26px">' +
        '<div class="week-section" style="margin-top:0"><h3>本周日语 <span class="ws-en">JAPANESE</span></h3><div class="learned-list">' + learnedJp + '</div></div>' +
        '<div class="week-section" style="margin-top:0"><h3>本周知识卡 <span class="ws-en">KNOWLEDGE</span></h3><div class="learned-list">' + learnedK + '</div></div>' +
      '</div>' +
      ((w.reverse_brief && w.reverse_brief.available) ? '<div class="week-section"><h3>本周反向企划题 <span class="ws-en">REVERSE BRIEF</span></h3>' + reverseBriefCard(w.reverse_brief, { id: 'sec-reverse' }) + '</div>' : '') +
      ((w.weekly_reject && w.weekly_reject.available) ? '<div class="week-section"><h3>本周 A&amp;R 的拒绝 <span class="ws-en">SAY NO</span></h3>' + rejectCard(w.weekly_reject, { id: 'sec-reject' }) + '</div>' : '') +
      ((w.jp_scenario && w.jp_scenario.available) ? '<div class="week-section"><h3>本周日语场景写作 <span class="ws-en">JP OUTPUT</span></h3>' + jpScenarioCard(w.jp_scenario, { reverse_event: (w.reverse_brief && w.reverse_brief.event) || null, id: 'sec-jp-scenario' }) + '</div>' : '') +
      '<div class="card integration-card" style="margin-top:28px"><div class="kc-top"><span class="pill pill-indigo">周日整合 · 本周作业</span><span class="pill pill-ghost">' + esc(it.time_min || 20) + ' 分钟</span></div>' +
        '<h3 class="kc-title">' + esc(it.title || '150 字索尼观察') + '</h3><p class="kc-detail">' + esc(it.brief || '') + '</p>' +
        '<ol class="practice-steps">' + (it.steps || []).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
        '<div class="rubric-row">' + (it.rubric || []).map(function (r) { return '<span class="rubric">' + esc(r) + '</span>'; }).join('') + '</div>' +
        editorBlock(it.date || DATA.meta.today, 'weekly', { label: '本周整合产出', prompt: it.title || '150 字索尼观察', rows: 8, saveLabel: '保存本周整合', placeholder: '用 150–250 字写一段可以直接放进 ES / 面试素材库的索尼观察……' }) +
      '</div>' +
      (digests ? '<div class="week-section"><h3>本周日报 <span class="ws-en">ISSUES</span></h3><div class="week-list">' + digests + '</div></div>' : '') +
    '</div>';
  }

  // ---------- Archive ----------
  const OUTPUT_KINDS = { bet: '10 秒判断', reverse_brief: '反向企划案', jp_scenario: '日语场景写作', sony_note: '案例笔记', ssp_song: 'Song · 作品', ssp_story: 'Story · 为什么是现在', ssp_proof: 'Proof · 决策信号', other_dept: '换位部门追问', weekly_reject: 'A&R 的拒绝', receipt_rewrite: '回执重来草稿', ladder_evidence: '台阶 · 证据', ladder_logic: '台阶 · 因果', ladder_decision: '台阶 · 取舍', ladder_calibration: '台阶 · 校准' };
  const REVIEW_KIND_LABELS = {
    guess: '榜单判断', sony_note: '案例笔记', sony_questions: '案例四问', industry_question: '行业追问',
    industry_note: '行业启发', review: '一周回看', jp_probe: '日语追问', knowledge_apply: '知识卡应用',
    practice: '今日练习', bet: '10 秒判断', bet_outcome: '判断结果', reverse_brief: '反向企划案',
    jp_scenario: '日语场景写作', weekly_reject: 'A&R 的拒绝', weekly: '周整合', other_dept: '换位部门追问',
    source_diff: '双源对照', tone_gradient: '语气改写', term_check: '术语辨析', verb_collocation: '日语动词搭配',
    counterintuitive: '反常识判断', verb_observation: '动词观察', number_sense: '数字体感',
    ladder_evidence: '台阶 · 证据', ladder_logic: '台阶 · 因果', ladder_decision: '台阶 · 取舍', ladder_calibration: '台阶 · 校准'
  };

  function isRewriteKind(kind) { return String(kind || '').indexOf('receipt_rewrite:') === 0; }
  function outputKindLabel(kind) { return isRewriteKind(kind) ? '回执重来草稿' : (OUTPUT_KINDS[kind] || kind || ''); }
  function reviewKindLabel(kind) {
    const k = String(kind || '');
    if (REVIEW_KIND_LABELS[k]) return REVIEW_KIND_LABELS[k];
    if (k.indexOf('chartlab') === 0) return '榜单分析';
    if (k.indexOf('map_') === 0) return '产业地图';
    if (k.indexOf('tieup_') === 0) return 'Tie-up 结构';
    if (k.indexOf('observe_') === 0) return '现场观察';
    return k || '训练回答';
  }

  function buildDossierModel() {
    const events = (DATA.events || []).filter(function (e) { return e.is_sony && e.event_type !== 'knowledge'; });
    const logsAll = Object.keys(state.logs).map(function (k) {
      const l = state.logs[k] || {};
      const parts = k.split('|');
      return { key: k, date: parts[0], kind: parts.slice(1).join('|'), content: String(l.content || '').trim(), prompt: l.prompt || '', meta: l.meta || {}, updated_at: l.updated_at || '' };
    });
    const rewrites = logsAll.filter(function (l) { return l.content && isRewriteKind(l.kind); }).sort(function (a, b) { return String(b.updated_at || b.date || '').localeCompare(String(a.updated_at || a.date || '')); });
    const corrections = Object.keys(state.reviews).map(function (k) {
      const rv = state.reviews[k] || {};
      return {
        key: k, date: rv.date || '', kind: rv.kind || '', prompt: rv.prompt || '', answer: rv.answer || '',
        fix_note: rv.fix_note || '', fixed_at: rv.fixed_at || '', self_assessment: rv.self_assessment || null
      };
    }).filter(function (rv) { return rv.fix_note; }).sort(function (a, b) {
      return String(b.fixed_at || b.date || '').localeCompare(String(a.fixed_at || a.date || ''));
    });
    const logs = logsAll.filter(function (l) { return l.content && OUTPUT_KINDS[l.kind] && !isRewriteKind(l.kind); });
    const outcomes = {};
    logsAll.forEach(function (l) { if (l.kind === 'bet_outcome') outcomes[l.date] = l; });
    const byUrl = {};
    events.forEach(function (e) {
      (e.sources || []).forEach(function (s) { if (s.url) byUrl[s.url] = e; });
      if (e.url) byUrl[e.url] = e;
    });
    const digestByDate = {};
    (DATA.digests || []).forEach(function (d) { digestByDate[d.date] = d; });
    const bets = logsAll.filter(function (l) { return l.kind === 'bet' && l.content; }).sort(function (a, b) { return b.date.localeCompare(a.date); }).map(function (l) {
      let object = (l.meta && l.meta.event_title) || '';
      if (!object && digestByDate[l.date]) object = (digestByDate[l.date].payload.sony_event || {}).title_zh || (digestByDate[l.date].payload.sony_event || {}).title_jp || '';
      if (!object) object = l.prompt || '';
      const followups = [];
      (DATA.digests || []).forEach(function (d) {
        const yc = d.payload && d.payload.yesterday_check;
        if (yc && yc.prev_date === l.date && yc.followups) yc.followups.forEach(function (f) { followups.push(f); });
      });
      const out = outcomes[l.date];
      return { date: l.date, object: object, question: l.prompt || '', judgment: l.content, followups: followups, outcome: out ? out.content : '', meta: l.meta || {} };
    });
    function resolveEvent(l) {
      const m = l.meta || {};
      if (m.event_url && byUrl[m.event_url]) return byUrl[m.event_url];
      if (m.event_title) {
        const found = events.find(function (e) { return e.title === m.event_title || e.title.indexOf(m.event_title) >= 0 || (m.event_title.length > 8 && m.event_title.indexOf(e.title) >= 0); });
        if (found) return found;
      }
      if ((l.kind === 'bet' || l.kind === 'sony_note') && digestByDate[l.date]) {
        const se = digestByDate[l.date].payload.sony_event || {};
        if (se.url && byUrl[se.url]) return byUrl[se.url];
        if (se.title_jp) {
          const f = events.find(function (e) { return e.title === se.title_jp || e.title.indexOf(se.title_jp) >= 0 || (e.title.length > 8 && se.title_jp.indexOf(e.title) >= 0); });
          if (f) return f;
        }
      }
      return null;
    }
    const groups = new Map();
    events.forEach(function (e) { groups.set(e, { event: e, outputs: [] }); });
    const unmatched = [];
    logs.forEach(function (l) {
      const e = resolveEvent(l);
      if (e && groups.has(e)) groups.get(e).outputs.push(l); else unmatched.push(l);
    });
    const all = Array.from(groups.values());
    const withOut = all.filter(function (g) { return g.outputs.length; }).sort(function (a, b) { return (b.outputs.length - a.outputs.length) || (b.event.event_date || '').localeCompare(a.event.event_date || ''); });
    const without = all.filter(function (g) { return !g.outputs.length; }).sort(function (a, b) { return (b.event.event_date || '').localeCompare(a.event.event_date || ''); });
    const stats = { outputs: logs.length + rewrites.length, eventsWith: withOut.length, bets: 0, reverse: 0, jp: 0, notes: 0, ssp: 0, dept: 0, reject: 0, rewrites: rewrites.length, corrections: corrections.length };
    logs.forEach(function (l) {
      if (l.kind === 'bet') stats.bets++; else if (l.kind === 'reverse_brief') stats.reverse++;
      else if (l.kind === 'jp_scenario') stats.jp++; else if (l.kind === 'sony_note') stats.notes++;
      else if (l.kind.indexOf('ssp_') === 0) stats.ssp++; else if (l.kind === 'other_dept') stats.dept++;
      else if (l.kind === 'weekly_reject') stats.reject++;
    });
    return { groups: withOut.concat(without.slice(0, 24)), unmatched: unmatched, stats: stats, bets: bets, rewrites: rewrites, corrections: corrections };
  }

  function dossierOutputHtml(o) {
    const cls = (o.kind === 'bet' || isRewriteKind(o.kind)) ? 'pill-accent' : o.kind === 'reverse_brief' ? 'pill-gold' : (o.kind === 'jp_scenario' || isRewriteKind(o.kind)) ? 'pill-indigo' : 'pill-ok';
    return '<div class="dossier-output"><div class="do-head"><span class="pill ' + cls + '">' + esc(outputKindLabel(o.kind)) + '</span><span class="muted small">' + esc(o.date || '') + '</span></div>' +
      (o.prompt ? '<p class="do-q">' + esc(o.prompt) + '</p>' : '') +
      '<p class="do-content">' + esc(o.content).replace(/\n/g, '<br>') + '</p></div>';
  }

  function dossierCorrectionHtml(c) {
    const self = normalizeSelfAssessment(c.self_assessment);
    const hasSelf = self.checks && !self.skipped;
    return '<article class="dossier-correction">' +
      '<div class="do-head"><span class="pill pill-accent">修正档案</span><span class="pill pill-ghost">' + esc(reviewKindLabel(c.kind)) + '</span><span class="muted small">' + esc(c.date || '') + (c.fixed_at ? ' · 改写于 ' + esc(fmtShort(c.fixed_at)) : '') + '</span></div>' +
      (c.prompt ? '<p class="dc-prompt">' + esc(c.prompt) + '</p>' : '') +
      '<div class="dc-grid">' +
        '<div class="dc-col"><span class="dc-k">原回答</span><p>' + esc(c.answer).replace(/\n/g, '<br>') + '</p></div>' +
        '<div class="dc-col is-revised"><span class="dc-k">我的改写</span><p>' + esc(c.fix_note).replace(/\n/g, '<br>') + '</p></div>' +
      '</div>' +
      (hasSelf ? '<p class="dc-self"><strong>改写前的自评：</strong>' + esc(selfAssessmentText(self)) + '</p>' : '') +
    '</article>';
  }

  function renderDossierPage() {
    const model = buildDossierModel();
    const st = model.stats;
    const statGrid = '<div class="dossier-stats">' +
      '<div class="week-stat"><div class="ws-label">输出总数</div><div class="ws-value">' + fmtNum(st.outputs) + '<small>条</small></div></div>' +
      '<div class="week-stat"><div class="ws-label">已留下判断的索尼事件</div><div class="ws-value">' + fmtNum(st.eventsWith) + '<small>件</small></div></div>' +
      '<div class="week-stat"><div class="ws-label">10 秒判断</div><div class="ws-value">' + fmtNum(st.bets) + '<small>条</small></div></div>' +
      '<div class="week-stat"><div class="ws-label">反向企划案</div><div class="ws-value">' + fmtNum(st.reverse) + '<small>篇</small></div></div>' +
      '<div class="week-stat"><div class="ws-label">日语场景写作</div><div class="ws-value">' + fmtNum(st.jp) + '<small>篇</small></div></div>' +
      '<div class="week-stat"><div class="ws-label">回执重来草稿</div><div class="ws-value">' + fmtNum(st.rewrites) + '<small>篇</small></div></div>' +
      '<div class="week-stat"><div class="ws-label">批改后的改写</div><div class="ws-value">' + fmtNum(st.corrections) + '<small>条</small></div></div>' +
    '</div>';
    const eventCards = model.groups.map(function (g) {
      const e = g.event;
      const href = (e.sources && e.sources[0] && e.sources[0].url) || e.url || '';
      const outs = g.outputs.map(dossierOutputHtml).join('');
      return '<article class="dossier-event ' + (g.outputs.length ? 'has-outputs' : '') + '">' +
        '<div class="de-top"><span class="pill pill-ghost">' + esc(e.event_date || '') + '</span><span class="pill pill-accent">' + esc(e.type_label || '') + '</span>' + (e.map_position ? '<span class="pill pill-indigo">' + esc(e.map_position.node_label || '') + '</span>' : '') + '</div>' +
        '<h3>' + (href ? '<a href="' + safeUrl(href) + '" target="_blank" rel="noopener">' + esc(e.title) + '</a>' : esc(e.title)) + '</h3>' +
        (e.map_position && e.map_position.edges && e.map_position.edges.length ? '<p class="de-map"><strong>产业链坐标：</strong>' + esc(e.map_position.edges.join(' / ')) + '</p>' : '') +
        (outs ? '<div class="do-list">' + outs + '</div>' : '<p class="de-empty">还没有留下输出——去今日日报写一句「10 秒判断」，或去周复盘完成「反向企划案 / 日语场景写作」。</p>') +
      '</article>';
    }).join('');
    const unmatchedHtml = model.unmatched.length ? '<div class="dossier-unmatched"><div class="sub-head"><h2>其他输出</h2><span class="sub-note">还没有绑定到具体索尼事件（例如对艺人场景写作）</span></div>' + model.unmatched.map(dossierOutputHtml).join('') + '</div>' : '';
    const betTable = model.bets.length ? '<div class="bet-table-wrap"><table class="bet-table"><thead><tr><th>日期</th><th>对象</th><th>判断（一句话）</th><th>后来发生了什么</th></tr></thead><tbody>' + model.bets.map(function (b) {
      const auto = (b.followups || []).map(function (f) { return '<a href="' + safeUrl(f.url) + '" target="_blank" rel="noopener">' + esc(f.title) + '</a>'; }).join('<br>');
      return '<tr><td class="bt-date">' + esc(b.date) + '</td><td class="bt-object">' + esc(b.object) + '</td><td class="bt-judgment">' + esc(b.judgment) + '</td><td class="bt-outcome">' +
        (auto ? '<div class="bt-auto">' + auto + '</div>' : '') +
        editorBlock(b.date, 'bet_outcome', { label: '后来发生了什么', prompt: b.question || b.object || '', rows: 2, saveLabel: '保存结果', placeholder: '被验证 / 被推翻 / 仍待观察……', meta: b.meta || {} }) +
      '</td></tr>';
    }).join('') + '</tbody></table></div>' : '<div class="empty-box">还没有事前判断。每天的「10 秒判断」会自动按日期进入这张表；在结果发生前写下它，才有价值。</div>';
    const rewritesHtml = model.rewrites.length ? '<div class="sub-head"><h2>回执 → 企划案草稿</h2><span class="sub-note">每次对账后写的「如果重来一次」；这里按回执保存日期归档</span></div>' + '<div class="dossier-rewrites">' + model.rewrites.map(dossierOutputHtml).join('') + '</div>' : '';
    const correctionsHtml = model.corrections.length ? '<div class="sub-head"><h2>修正档案 · 从原回答到改写</h2><span class="sub-note">批改不是终点；这里留下你实际改过的那一句，以及当时怎样判断自己</span></div>' + '<div class="dossier-corrections">' + model.corrections.map(dossierCorrectionHtml).join('') + '</div>' : '';
    return '<div class="page">' +
      pageHead('DOSSIER', '企划档案', '不要按日期堆积笔记，要按索尼的真实事件积累判断', '这里不展示你看了多少新闻，而是展示：你对哪些索尼决策下过判断、写过替代方案、练过什么表达。三个月后打开它，这就是「関わりの厚み」的证据。', '档', '<div class="pill pill-ghost">' + fmtNum(st.outputs) + ' 条输出</div><div class="pill pill-ghost">' + fmtNum(st.eventsWith) + ' 个事件已有判断</div>') +
      statGrid +
      '<div class="dossier-toolbar"><button class="btn btn-dark btn-sm" data-action="export-dossier">导出档案 Markdown</button><span class="muted small">已留下改写 ' + fmtNum(st.corrections) + ' 条 · 拒绝 ' + fmtNum(st.reject) + ' 篇 · 重来草稿 ' + fmtNum(st.rewrites) + ' 篇 · 导出可直接放进 ES / 面试素材库</span></div>' +
      correctionsHtml +
      '<div class="sub-head"><h2>事前判断档案</h2><span class="sub-note">字段只有四个：日期 / 对象 / 判断（一句话） / 后来发生了什么</span></div>' + betTable +
      rewritesHtml +
      (st.outputs === 0 ? '<div class="empty-box">还没有任何输出。从今天的「10 秒判断」开始——去 <a href="#/today">今日日报</a> 写一句话，明天它会回来找你核对。</div>' : '') +
      '<div class="dossier-list">' + eventCards + '</div>' + unmatchedHtml +
    '</div>';
  }

  function exportDossierMarkdown() {
    const model = buildDossierModel();
    const lines = ['# 企划档案 · A&R Field Notes', '', '导出时间：' + new Date().toISOString(), '', '## 概览', '', '- 输出总数：' + model.stats.outputs, '- 已留下判断的索尼事件：' + model.stats.eventsWith, '- 批改后留下的改写：' + model.stats.corrections, '- 10 秒判断：' + model.stats.bets, '- 反向企划案：' + model.stats.reverse, '- 日语场景写作：' + model.stats.jp, '- Song/Story/Proof 栏位：' + model.stats.ssp, '- 换位部门追问：' + model.stats.dept, '- A&R 的拒绝：' + model.stats.reject, '- 回执重来草稿：' + model.stats.rewrites, '- 案例笔记：' + model.stats.notes];
    const cell = function (s) { return String(s || '').replace(/\|/g, '\\|').replace(/\n/g, ' '); };
    if (model.corrections.length) {
      lines.push('', '## 修正档案（原来怎么想 → 后来怎样改）');
      model.corrections.forEach(function (c) {
        lines.push('', '### ' + (c.date || '') + ' · ' + reviewKindLabel(c.kind), '');
        if (c.prompt) lines.push('> ' + c.prompt.replace(/\n/g, '\n> '), '');
        lines.push('**原回答**', '', c.answer, '', '**我的改写**', '', c.fix_note);
        const self = normalizeSelfAssessment(c.self_assessment);
        if (self.checks && !self.skipped) lines.push('', '**改写前的自评**：' + selfAssessmentText(self));
      });
    }
    if (model.bets.length) {
      lines.push('', '## 事前判断档案（写在结果之前）', '', '| 日期 | 对象 | 判断（一句话） | 后来发生了什么 |', '|---|---|---|---|');
      model.bets.forEach(function (b) {
        let later = (b.followups || []).map(function (f) { return f.title; }).join('；');
        if (b.outcome) later += (later ? '；' : '') + b.outcome;
        lines.push('| ' + cell(b.date) + ' | ' + cell(b.object) + ' | ' + cell(b.judgment) + ' | ' + cell(later || '（待观察）') + ' |');
      });
    }
    if (model.rewrites.length) {
      lines.push('', '## 回执 → 企划案草稿（如果重来一次）');
      model.rewrites.forEach(function (o) {
        lines.push('', '### ' + o.date + ' · ' + (o.meta && o.meta.target ? o.meta.target : '回执'), '', o.prompt ? '> ' + o.prompt + '\n' : '', o.content);
      });
    }
    model.groups.forEach(function (g) {
      if (!g.outputs.length) return;
      const e = g.event;
      lines.push('', '## ' + e.title, '', '- 日期：' + (e.event_date || ''), '- 类型：' + (e.type_label || ''), '- 来源：' + ((e.sources && e.sources[0] && e.sources[0].url) || e.url || ''));
      if (e.map_position) lines.push('- 产业链坐标：' + (e.map_position.node_label || ''));
      g.outputs.forEach(function (o) { lines.push('', '### ' + outputKindLabel(o.kind) + ' · ' + o.date, '', o.prompt ? '> ' + o.prompt + '\n' : '', o.content); });
    });
    if (model.unmatched.length) {
      lines.push('', '## 其他输出');
      model.unmatched.forEach(function (o) { lines.push('', '### ' + outputKindLabel(o.kind) + ' · ' + o.date, '', o.prompt ? '> ' + o.prompt + '\n' : '', o.content); });
    }
    try {
      const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'aur-dossier-' + DATA.meta.today + '.md';
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      toast('已导出企划档案 Markdown');
    } catch (err) { toast('导出失败，请手动截图保存'); }
  }

  function renderArchivePage() {
    const list = (DATA.digests || []);
    const cards = list.map(function (d) {
      return '<a class="issue-card" href="#/issue/' + attr(d.date) + '">' +
        '<div class="ic-top"><span>第 ' + esc(d.issue_no) + ' 期</span><span>' + esc(d.date) + ' · ' + esc(weekdayOf(d.date)) + '</span></div>' +
        '<h3>' + esc(d.title || '') + '</h3>' +
        (d.chart_headline ? '<p class="ic-chart">01 / ' + esc(d.chart_headline) + '</p>' : '') +
        (d.sony_title ? '<p class="ic-chart">02 / ' + esc(d.sony_title) + '</p>' : '') +
        '<span class="ic-foot">打开这一期 →</span>' +
      '</a>';
    }).join('');
    return '<div class="page">' +
      pageHead('ARCHIVE', '往期日报', '每一期，都是一次完整的训练闭环', '所有已生成的日报都保存在本地 SQLite 与 site/data.json；在这里按日期回看。', '往') +
      (cards ? '<div class="issue-grid">' + cards + '</div>' : '<div class="empty-box">还没有日报。运行 <code>python run.py daily</code> 生成第一期。</div>') +
    '</div>';
  }

  function renderIssue(date) {
    const d = (DATA.digests || []).find(function (x) { return x.date === date; });
    if (!d) {
      return '<div class="page"><div class="empty-box">没有找到 ' + esc(date) + ' 的日报。<br><a class="btn btn-ghost" href="#/archive" style="margin-top:12px">返回往期列表</a></div></div>';
    }
    return renderTodayPage(d.payload, { isArchive: true });
  }

  // ---------- Sources page ----------
  function friendlyStatus(s) {
    if (s.status === 'ok') return { label: '正常', cls: 'st-ok' };
    if (s.status === 'error') return { label: '失败', cls: 'st-error' };
    return { label: s.status || '—', cls: '' };
  }
  function friendlyMessage(msg) {
    if (!msg) return '';
    if (msg.indexOf('429') >= 0) return 'Oricon 暂时限流（HTTP 429）：站点已自动等待重试；若仍失败，下次运行会继续补抓，不影响其他榜单。';
    if (msg.indexOf('timed out') >= 0 || msg.indexOf('SSL') >= 0 || msg.indexOf('timeout') >= 0) return '网络超时：Oricon 在中国大陆网络通常需要开启 VPN、配置代理，或改在 GitHub Actions（海外）运行。';
    return msg.length > 180 ? msg.slice(0, 180) + '…' : msg;
  }
  function renderSourcesPage() {
    const r = DATA.meta.readiness || {};
    const sources = DATA.sources || [];
    const sourceCards = sources.map(function (s) {
      const st = friendlyStatus(s);
      return '<div class="source-card"><div class="sc-top"><span class="sc-name">' + esc(s.label) + '</span><span class="sc-status ' + st.cls + '"><span class="st-dot"></span>' + esc(st.label) + '</span></div><div class="sc-meta">最近运行：' + esc(fmtShort(s.finished_at) || '—') + ' · 本次入库 ' + fmtNum(s.items) + ' 条</div>' + (s.message ? '<div class="sc-msg">' + esc(friendlyMessage(s.message)) + '</div>' : '') + '</div>';
    }).join('');
    const aiState = r.ai ? '已配置 · ' + r.ai_model : '未配置（使用规则引擎 / 人工稿）';
    const oriconOk = /^oricon:/.test(sources.map(function (x) { return x.source; }).join(',')) && sources.filter(function (x) { return x.source.indexOf('oricon:') === 0 && x.status === 'ok'; }).length;
    const oriconTotal = sources.filter(function (x) { return x.source.indexOf('oricon:') === 0; }).length;
    const ready = [
      ['AI 摘要', r.ai ? '已连接 ' + r.ai_model : '未连接 · 规则引擎兜底', r.ai ? 'on' : 'off', r.ai ? '日报会由 LLM 润色；编辑稿仍可覆盖。' : '没有 Key 时不会停摆：规则引擎与人工编辑稿照常输出。运行 python run.py doctor 可检查。'],
      ['Telegram 推送', r.telegram ? '已配置 Bot' : '未配置', r.telegram ? 'on' : 'off', r.telegram ? '日报会推送到你设置的 Chat ID。' : '日报仍写入 data/outbox/ 与本地站点；配好 Token 后运行 push 即可。'],
      ['邮件摘要', r.email ? '已配置 SMTP' : '未配置', r.email ? 'on' : 'off', r.email ? '同时发送 HTML 邮件版。' : '可选：用邮箱接收每日备份。'],
      ['Oricon 采集', oriconOk ? oriconOk + ' / ' + oriconTotal + ' 个榜单成功' : '本次未采集到', oriconOk ? 'on' : 'off', '周榜页面为 Shift_JIS；本机需能访问 oricon.co.jp（VPN / 代理 / GitHub Actions）。']
    ].map(function (x) {
      return '<div class="ready-card"><div class="rd-name">' + esc(x[0]) + '</div><div class="rd-value ' + x[2] + '">' + esc(x[1]) + '</div><p>' + esc(x[3]) + '</p></div>';
    }).join('');
    const cmds = [
      'python run.py daily',
      'python run.py collect',
      'python run.py weekly',
      'python run.py push --dry',
      'python run.py serve --open',
      'python run.py doctor'
    ].map(function (c) { return '<div class="cmd-box"><code>' + esc(c) + '</code><button class="cmd-copy" data-action="copy" data-text="' + attr(c) + '">复制</button></div>'; }).join('');
    return '<div class="page">' +
      pageHead('PIPELINE & SOURCES', '数据源与流水线', '一份公开、可核查、可重跑的数据管道', '从原始页面到一份你能拿去练习的日报：每一步都保留来源与口供，让你能验证、能复现、也能自己扩展。', '源') +
      '<div class="pipeline">' +
        '<div class="pipe-step"><div class="ps-no">01</div><h4>采集</h4><p>Billboard JAPAN、ORICON、SME 新闻稿、Billboard News、PR TIMES、Cocotame 的原始页面。</p></div>' +
        '<div class="pipe-step"><div class="ps-no">02</div><h4>原始存档</h4><p>每次 HTML/XML 响应存入 data/raw/，解析器出错时无需重抓，可随时回放修复。</p></div>' +
        '<div class="pipe-step"><div class="ps-no">03</div><h4>归并与信号</h4><p>把 dozens of 报道归并成事件；用规则从榜单中找出值得追问的变化。</p></div>' +
        '<div class="pipe-step"><div class="ps-no">04</div><h4>编辑</h4><p>人工编辑稿 / DeepSeek 润色 / 规则引擎三层，任一层都可独立工作。</p></div>' +
        '<div class="pipe-step"><div class="ps-no">05</div><h4>分发</h4><p>本地站点、Markdown outbox、Telegram、邮件。你的训练记录保存在 SQLite。</p></div>' +
      '</div>' +
      '<div class="sub-head" style="margin-top:0"><h2>数据源健康状态</h2><span class="sub-note">取每个源最近一次运行结果 · 更新时间 ' + esc(fmtShort(DATA.meta.generated_at)) + '</span></div>' +
      '<div class="source-grid">' + (sourceCards || '<div class="empty-box">还没有运行记录。请先运行 <code>python run.py collect</code>。</div>') + '</div>' +
      '<div class="sub-head"><h2>能力开关</h2><span class="sub-note">不显示任何密钥内容，只显示是否就绪</span></div>' +
      '<div class="ready-grid">' + ready + '</div>' +
      '<div class="sub-head"><h2>常用命令</h2><span class="sub-note">在项目目录下运行 · 零第三方依赖</span></div>' +
      cmds +
      '<div class="sub-head"><h2>边界与说明</h2><span class="sub-note">请把它们当作训练工具，而不是投资/商业决策的唯一依据</span></div>' +
      '<div class="note-block"><h4>关于数据口径</h4><ul>' +
        '<li>Billboard Japan Hot 100 与 Oricon 的统计口径不同：Oricon 单曲榜是推定实体销量，数字单曲榜是下载数，流媒体榜是再生数，合算榜是换算点数；请勿把不同单位直接相加或比较。</li>' +
        '<li>每个榜单都保留 week_date；当两个榜的周次相差超过 10 天时，系统不会生成跨榜差距信号，以免误导。</li>' +
        '<li>『索尼系』标记依据 Oricon 公布的发售元（label）与 content/sony_artists.json 种子名单，可能存在遗漏或误判；可在该文件中自行增删。</li>' +
        '<li>Oricon 周榜每页 10 条、分页提供更多名次；本次抓取的覆盖范围以页面显示为准（通常前 50 名）。未上榜只代表『未进入本次抓取范围』。</li>' +
      '</ul></div>' +
      '<div class="note-block"><h4>关于 AI 与事实</h4><ul>' +
        '<li>日报事实来自采集到的原文、榜单与官方新闻稿；AI 只负责在给定素材内润色，不创造数字、日期或引语。</li>' +
        '<li>没有配置 API Key 时，系统退化为『规则引擎 + 人工编辑稿』；站点会如实标注 generator。</li>' +
        '<li>外部新闻与榜单版权归原权利人。本项目用于个人学习，请遵守来源网站的 robots / 使用条款，保持低频率抓取。</li>' +
      '</ul></div>' +
    '</div>';
  }

  // ---------- Prediction ledger / callback / calibration ----------
  const PRED_HORIZON_DEFAULTS = [
    { layer: 'instant', label: '即时信号', hint: 'TikTok / 电台 / 新报道', source: 'news', offset: 0, span: 7 },
    { layer: 'monthly', label: '月度', hint: '流媒体累计 / 实体销量', source: 'manual', offset: 30, span: 7 },
    { layer: 'quarterly', label: '季度', hint: '年度榜 / 专辑带动', source: 'manual', offset: 90, span: 7 }
  ];

  function pct(v) {
    if (v === null || v === undefined || !isFinite(Number(v))) return '—';
    return Math.round(Number(v) * 100) + '%';
  }

  function shiftDateStr(dateStr, days) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || '');
    if (!m) return '';
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    d.setDate(d.getDate() + days);
    function pad(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function formField(form, name) {
    const el = form.querySelector('[name="' + name + '"]');
    return el ? String(el.value || '').trim() : '';
  }

  function reloadWithFlash(msg) {
    try { sessionStorage.setItem('aur_flash_v1', msg); } catch (e) { /* ignore */ }
    toast(msg);
    setTimeout(function () { window.location.reload(); }, 700);
  }

  function predStatusClass(status) {
    if (status === 'hit') return 'is-hit';
    if (status === 'partial') return 'is-partial';
    if (status === 'miss' || status === 'expected_not_happened') return 'is-miss';
    if (status === 'open') return 'is-open';
    return 'is-muted';
  }

  function predDerivedShadowStatus(status) {
    if (status === 'hit') return 'miss';
    if (status === 'miss') return 'hit';
    if (status === 'partial') return 'partial';
    return '';
  }

  function predGradeTag(grade) {
    if (!grade) return '';
    return '<span class="grade-tag grade-' + attr(String(grade).toLowerCase()) + '" title="证据等级">' + esc(grade) + ' 级</span>';
  }

  function predSourceOptions(ledger, selected) {
    const opts = [];
    (ledger.chart_keys || []).forEach(function (k) {
      opts.push('<option value="' + attr(k) + '"' + (selected === k ? ' selected' : '') + '>' + esc((ledger.chart_labels || {})[k] || k) + ' · 到期自动比对</option>');
    });
    opts.push('<option value="news"' + (selected === 'news' ? ' selected' : '') + '>新闻关键词 · 出现相关报道时轻提醒，之后人工回执</option>');
    opts.push('<option value="manual"' + (selected === 'manual' ? ' selected' : '') + '>人工回执 · 自己找事实核对</option>');
    return opts.join('');
  }

  function predEvidenceItems(evidence) {
    const items = (evidence || []).map(function (ev) {
      if (!ev) return '';
      const grade = ev.grade ? predGradeTag(ev.grade) : '';
      if (ev.type === 'chart') {
        const meta = [ev.chart || '', ev.week_date || ''].filter(Boolean).join(' · ');
        const rank = ev.rank ? '第 ' + ev.rank + ' 位' : '已核对';
        return '<li>' + grade + '<span>' + esc(meta) + ' · ' + esc(ev.title || '') + (ev.artist ? ' / ' + esc(ev.artist) : '') + ' · ' + esc(rank) + '</span>' + (ev.url ? ' <a href="' + safeUrl(ev.url) + '" target="_blank" rel="noopener">查看榜单快照 ↗</a>' : '') + '</li>';
      }
      if (ev.type === 'chart_absence') {
        return '<li>' + grade + '<span>' + esc(ev.chart || '') + ' · ' + esc(ev.week_date || '') + ' · 已抓取前 ' + esc(ev.coverage || '—') + ' 名，目标未出现</span>' + (ev.url ? ' <a href="' + safeUrl(ev.url) + '" target="_blank" rel="noopener">查看榜单快照 ↗</a>' : '') + '</li>';
      }
      if (ev.type === 'manual') return '<li>' + grade + '<span>人工回执：' + esc(ev.note || '未填写补充证据') + '</span></li>';
      if (ev.type === 'deadline') return '<li><span>时间窗口已关闭（' + esc(ev.note || '') + '）</span></li>';
      return '<li>' + grade + '<span>' + esc(ev.note || ev.type || '证据') + '</span></li>';
    }).filter(Boolean).join('');
    return items ? '<ul class="pr-evidence">' + items + '</ul>' : '';
  }

  function predShadowBlock(pred) {
    const sh = pred.shadow || {};
    if (!sh.opposite_claim) return '';
    const ledger = DATA.prediction_ledger || {};
    const derived = pred.status && pred.status !== 'open' ? predDerivedShadowStatus(pred.status) : '';
    const resultPill = derived ? '<span class="pill pred-status ' + predStatusClass(derived) + '">反方推导：' + esc((ledger.status_labels || {})[derived] || derived) + '</span>' : '<span class="muted small">主判断尚未回执；影子先保留，之后再按补集对照。</span>';
    return '<div class="shadow-box">' +
      '<div class="shadow-head"><span class="pill pill-gold">影子反方</span><span class="muted small">' + esc(sh.generator === 'ai' ? 'AI 生成' : '规则反方') + (sh.model ? ' · ' + esc(sh.model) : '') + '</span><span class="muted small">反方置信度 ' + esc(pct(sh.confidence)) + '</span></div>' +
      '<p class="shadow-claim">' + esc(sh.opposite_claim) + '</p>' +
      '<p class="shadow-reason">' + esc(sh.reason || '') + '</p>' +
      '<div class="shadow-foot">' + resultPill + '<span class="muted small">影子是主判断的相反立场；结果按补集推导，不是一个独立的数据预测，只用来暴露反方盲点。</span></div>' +
    '</div>';
  }

  function predJaBlock(cb) {
    if (!cb || !cb.ja_reflection) return '';
    return '<div class="ja-reflect"><span class="map-k">日本語で振り返る · 振り返り</span><p lang="ja">' + esc(cb.ja_reflection) + '</p><div class="ja-actions"><button type="button" class="btn btn-ghost btn-sm" data-action="speak" data-text="' + attr(cb.ja_reflection) + '">▶ 朗读</button><button type="button" class="btn btn-ghost btn-sm" data-action="copy" data-text="' + attr(cb.ja_reflection) + '">复制</button></div></div>';
  }

  function predRewriteEditor(pred, cb, dateStr) {
    if (!pred || !cb) return '';
    const date = dateStr || pred.check_after || DATA.meta.today;
    const kind = 'receipt_rewrite:' + (pred.prediction_id || '');
    return '<div class="rewrite-box"><div class="cal-head"><h4>回执 → 企划案草稿</h4><span>不用每次写长；命中或未命中后留一句「如果重来」。</span></div>' +
      '<p class="rewrite-q">如果重来一次，在<strong>同样预算 / 同样资源约束</strong>下，我会把哪一步换掉？为什么？</p>' +
      editorBlock(date, kind, {
        label: '如果重来一次', prompt: pred.claim || '', rows: 4, saveLabel: '保存重来草稿',
        placeholder: '150 字左右：换掉哪一步、为什么、保住了什么……',
        meta: { prediction_id: pred.prediction_id || '', target: pred.target || '', claim: pred.claim || '', status: (cb && cb.status) || pred.status || '', source: 'receipt_rewrite', date: date }
      }) + '</div>';
  }

  function predHorizonResolveBox(pred, h, ledger) {
    if (!h || h.status !== 'open') return '';
    const due = h.is_due || ((h.check_after || '') <= (DATA.meta.today || ''));
    const statusOpts = ['hit', 'partial', 'miss', 'expected_not_happened', 'unverifiable', 'expired'].map(function (s) {
      return '<option value="' + s + '">' + esc((ledger.status_labels || {})[s] || s) + '</option>';
    }).join('');
    const gradeOpts = ['A', 'B', 'C', 'D'].map(function (g) {
      return '<option value="' + g + '"' + ((pred.basis_grade || 'C') === g ? ' selected' : '') + '>' + esc(g + ' 级 · ' + ((ledger.evidence_grades || {})[g] || '')) + '</option>';
    }).join('');
    return '<details class="resolve-box horizon-resolve"><summary>' + (due ? '这一层已到期' : '这一层未到期') + '：写回「' + esc(h.label || h.layer) + '」的人工回执</summary>' +
      '<div class="resolve-grid"><label class="pf-field"><span>这一层判定 <i>*</i></span><select name="status"><option value="">请选择…</option>' + statusOpts + '</select></label>' +
      '<label class="pf-field"><span>证据等级</span><select name="evidence_grade">' + gradeOpts + '</select></label>' +
      '<label class="pf-field pf-span-2"><span>证据等级自检（可留空）</span><textarea name="grade_reflection" rows="2" placeholder="命中时：靠 A/B 级证据，还是 D 级运气？未命中时：是否把 D 级信号当成了 A 级依据？"></textarea></label>' +
      '<label class="pf-field pf-span-2"><span>这一层的实际（outcome_summary）<i>*</i></span><textarea name="outcome_summary" rows="2" placeholder="只写这一层的实际数据 / 事实。"></textarea></label>' +
      '<label class="pf-field pf-span-2"><span>与主判断的差异 / 归因<i>*</i></span><textarea name="difference" rows="2" placeholder="例如：周榜 miss，但月度累计 hit——哪一层先对、哪一层后错？"></textarea></label>' +
      '<label class="pf-field pf-span-2"><span>这一层下次可改<i>*</i></span><textarea name="next_time" rows="2" placeholder="下一注在这一层要怎么改？"></textarea></label>' +
      '<label class="pf-field pf-span-2"><span>如果重来只改一处（one_change）<i>*</i></span><textarea name="one_change" rows="2" placeholder="例如：我会把周榜权重从 0.6 调到 0.3。"></textarea></label>' +
      '<label class="pf-field pf-span-2"><span>证据文本 / 链接说明（可留空）</span><textarea name="evidence_text" rows="2" placeholder="例：流媒体累计 +18%；https://…"></textarea></label></div>' +
      '<button type="button" class="btn btn-accent btn-sm" data-action="resolve-horizon" data-pred-id="' + attr(pred.prediction_id || '') + '" data-layer="' + attr(h.layer || '') + '">写入这一层回执</button></details>';
  }

  function predTimeline(pred, ledger, opts) {
    opts = opts || {};
    const horizons = pred.horizons || [];
    if (!horizons.length) return '';
    const primaryIsChart = (pred.sources || []).some(function (s) { return s.indexOf(':') >= 0; });
    const rows = [{
      layer: 'primary', label: primaryIsChart ? '周榜 · 主回执' : '主回执', status: pred.status, status_label: pred.status_label,
      check_after: pred.check_after, check_until: pred.check_until, source_labels: pred.source_labels,
      threshold: pred.threshold, outcome_summary: pred.outcome_summary, difference: pred.difference,
      next_time: pred.next_time, evidence: [], resolved_by: pred.resolved_by, is_primary: true, is_due: pred.is_due
    }].concat(horizons);
    const html = rows.map(function (x) {
      const cls = predStatusClass(x.status || 'open');
      const isPrimary = !!x.is_primary;
      const due = x.is_due || ((x.status === 'open') && ((x.check_after || '') <= (DATA.meta.today || '')));
      return '<div class="ht-row ' + cls + '"><span class="ht-dot" aria-hidden="true"></span><div class="ht-body">' +
        '<div class="ht-head"><strong>' + esc(x.label || x.layer) + '</strong><span class="pill pred-status ' + cls + '">' + esc(x.status_label || x.status || '') + '</span><span class="muted small">' + esc(x.check_after || '') + (x.check_until ? ' ～ ' + esc(x.check_until) : '') + '</span>' + (isPrimary ? '<span class="pill pill-ghost">主判断</span>' : (due && x.status === 'open' ? '<span class="pill pill-gold">已到期</span>' : '')) + '</div>' +
        '<div class="ht-meta">' + esc((x.source_labels || []).join(' / ') || '人工回执') + (x.threshold ? ' · ' + esc(x.threshold) : '') + '</div>' +
        ((!isPrimary && x.status !== 'open') ? '<p class="ht-outcome"><span class="pr-k">这一层实际</span>' + esc(x.outcome_summary || '') + '</p>' : '') +
        ((!isPrimary && x.status !== 'open' && x.difference) ? '<p class="ht-diff"><span class="pr-k">差异</span>' + esc(x.difference) + '</p>' : '') +
        ((!isPrimary && x.status !== 'open') ? predEvidenceItems(x.evidence) : '') +
        ((!isPrimary && x.status === 'open') ? predHorizonResolveBox(pred, x, ledger) : '') +
      '</div></div>';
    }).join('');
    return '<div class="pred-timeline"><span class="map-k">多时间尺度回执 · 同一判断的不同时间截面</span><div class="ht-rows">' + html + '</div>' +
      '<p class="muted small timeline-note">先对后错、先错后对都值得记录：周榜只是其中一个截面，月度与季度可以独立回执。</p></div>';
  }

  function predHorizonEventCard(c, compact) {
    const pred = c.prediction || {};
    const cb = c.payload || {};
    const cls = predStatusClass(cb.status || 'open');
    return '<article class="pred-horizon-event ' + cls + '">' +
      '<div class="phe-head"><div><span class="pr-eyebrow">追加回执 · ' + esc(cb.layer_label || '') + '</span><span class="pr-id">#' + esc(pred.prediction_id || '') + '</span></div><span class="pill pred-status ' + cls + '">' + esc(cb.status_label || '') + '</span></div>' +
      '<p class="phe-claim">主判断：' + esc(pred.claim || '') + '</p>' +
      '<p class="phe-row"><span class="pr-k">这一层实际</span>' + esc(cb.outcome_summary || '') + '</p>' +
      ((!compact && cb.difference) ? '<p class="phe-row"><span class="pr-k">差异</span>' + esc(cb.difference) + '</p>' : '') +
      ((!compact && cb.next_time) ? '<p class="phe-row"><span class="pr-k">下次可改</span>' + esc(cb.next_time) + '</p>' : '') +
      (cb.ja_reflection ? '<p class="phe-ja" lang="ja">' + esc(cb.ja_reflection) + '</p>' : '') +
    '</article>';
  }

  function predReceiptCard(c, opts) {
    opts = opts || {};
    const pred = c.prediction || {};
    const cb = c.payload || {};
    const status = cb.status || pred.status || 'open';
    const cls = predStatusClass(status);
    const tags = (pred.basis_tags || []).map(function (t) { return '<span class="pill pill-ghost">' + esc(t) + '</span>'; }).join('');
    if (opts.compact) {
      return '<article class="pred-today-card ' + cls + '">' +
        '<div class="ptc-head"><span class="ptc-id">预测回执 #' + esc(pred.prediction_id || '') + '</span><span class="pill pred-status ' + cls + '">' + esc(cb.status_label || pred.status_label || '') + '</span></div>' +
        '<p class="ptc-claim">' + esc(pred.claim || '') + '</p>' +
        '<p class="ptc-row"><span class="pr-k">实际</span>' + esc(cb.outcome_summary || '') + '</p>' +
        (cb.difference ? '<p class="ptc-row"><span class="pr-k">差异</span>' + esc(cb.difference) + '</p>' : '') +
        (cb.next_time ? '<p class="ptc-row"><span class="pr-k">下次可改</span>' + esc(cb.next_time) + '</p>' : '') +
        (cb.ja_reflection ? '<p class="ptc-ja" lang="ja">' + esc(cb.ja_reflection) + '</p>' : '') +
        '<a class="ptc-link" href="#/predictions">查看完整回执、证据与下一轮追问 →</a>' +
      '</article>';
    }
    const evidence = predEvidenceItems(cb.evidence);
    const gradeCheck = cb.grade_reflection
      ? '<div class="grade-reflection"><span class="map-k">证据等级复盘</span><p>' + esc(cb.grade_reflection) + '</p></div>'
      : '<div class="grade-check"><span class="map-k">证据等级自检</span><p>' + ((status === 'hit' || status === 'partial') ? '这次命中靠的是 A/B 级证据，还是 D 级运气？' : '当时是不是把 D 级信号当成了 A 级依据？') + '</p></div>';
    const followups = (cb.followups || []).map(function (f, i) {
      return '<li><span class="pr-fu-no">0' + (i + 1) + '</span><div><strong>' + esc(f.label || '') + '</strong><p>' + esc(f.question || '') + '</p></div></li>';
    }).join('');
    const stancePill = (pred.stance === 'reverse') ? '<span class="pill pill-gold">反向预测 · 我说不会</span>' : '';
    const shadow = predShadowBlock(pred);
    const shadowBtn = (!pred.shadow || !pred.shadow.opposite_claim) ? '<button type="button" class="btn btn-ghost btn-sm" data-action="generate-shadow" data-pred-id="' + attr(pred.prediction_id || '') + '">生成影子反方</button>' : '';
    return '<article class="pred-receipt ' + cls + '">' +
      '<div class="pr-head"><div><span class="pr-eyebrow">预测回执 · RECEIPT</span><span class="pr-id">#' + esc(pred.prediction_id || '') + '</span></div><span class="pill pred-status ' + cls + '">' + esc(cb.status_label || pred.status_label || '') + '</span></div>' +
      '<div class="pr-meta"><span class="pill pill-ghost">' + esc(pred.created_date || '') + '</span><span class="pill pill-ghost">' + esc(pred.category_label || '') + '</span>' + stancePill + '<span class="pill pill-ghost">置信度 ' + esc(pct(pred.confidence)) + '</span>' + predGradeTag(pred.basis_grade) + '<span class="pill pill-ghost">' + esc((pred.source_labels || []).join(' / ')) + '</span></div>' +
      '<div class="pr-claim"><span class="map-k">你当时判断</span><p>' + esc(pred.claim || '') + '</p>' + (pred.target ? '<div class="pr-target">对象：' + esc(pred.target) + (pred.threshold ? ' · 阈值：' + esc(pred.threshold) : '') + '</div>' : '') + '</div>' +
      (pred.counter_argument ? '<div class="pr-counter"><span class="pr-k">反方一句（事前写下）</span><p>' + esc(pred.counter_argument) + '</p></div>' : '') +
      '<div class="pr-two"><div class="pr-field"><span class="pr-k">当时的依据</span><p>' + esc(pred.basis || '') + '</p>' + (tags ? '<div class="pr-tags">' + tags + '</div>' : '') + '</div><div class="pr-field"><span class="pr-k">什么算错（事前写下）</span><p>' + esc(pred.falsifiable_if || '') + '</p></div></div>' +
      '<div class="pr-actual"><span class="map-k">事实回执 · 实际发生了什么</span><p>' + esc(cb.outcome_summary || '') + '</p>' + evidence + '</div>' +
      gradeCheck +
      '<div class="pr-two pr-two-core"><div class="pr-field"><span class="pr-k">差异 / 归因</span><p>' + esc(cb.difference || '') + '</p></div><div class="pr-field"><span class="pr-k">下次可改</span><p>' + esc(cb.next_time || '') + '</p></div></div>' +
      '<div class="pr-one-change"><span class="pr-k">如果重来，我只改这一处</span><p>' + esc(cb.one_change || pred.one_change || '—') + '</p></div>' +
      predTimeline(pred, DATA.prediction_ledger || {}) +
      shadow +
      (followups ? '<div class="pr-followups"><span class="map-k">下一轮追问 · 让台账滚动起来</span><ol>' + followups + '</ol></div>' : '') +
      predJaBlock(cb) +
      predRewriteEditor(pred, cb, c.date || '') +
      '<div class="pr-foot"><span class="muted small">' + esc(cb.resolved_by === 'auto' ? '系统按验证源自动回执' : '人工回执') + (cb.resolved_at || pred.resolved_at ? ' · ' + esc(fmtShort(cb.resolved_at || pred.resolved_at)) : '') + '</span><div class="pr-actions">' + shadowBtn + '<button type="button" class="btn btn-accent btn-sm" data-action="prefill-prediction" data-category="' + attr(pred.category || 'other') + '" data-target="' + attr(pred.target || '') + '" data-source="' + attr((pred.sources || ['manual'])[0] || 'manual') + '" data-confidence="' + attr(pred.confidence == null ? '' : pred.confidence) + '" data-check-after="' + attr(pred.check_after || '') + '" data-stance="' + attr(pred.stance || 'forward') + '" data-grade="' + attr(pred.basis_grade || 'C') + '">登记下一注 →</button></div></div>' +
    '</article>';
  }

  function predRegisterForm(ledger) {
    const cats = ledger.categories || {};
    const catOptions = Object.keys(cats).map(function (k) { return '<option value="' + attr(k) + '">' + esc(cats[k]) + '</option>'; }).join('');
    const tags = (ledger.basis_tags || []).map(function (t) {
      return '<label class="pf-tag"><input type="checkbox" name="basis_tags" value="' + attr(t) + '"><span>' + esc(t) + '</span></label>';
    }).join('');
    const stanceOptions = ['forward', 'reverse'].map(function (k) {
      return '<option value="' + k + '">' + esc((ledger.stances || {})[k] || k) + '</option>';
    }).join('');
    const gradeOptions = ['A', 'B', 'C', 'D'].map(function (g) {
      return '<option value="' + g + '"' + (g === 'B' ? ' selected' : '') + '>' + esc(g + ' 级 · ' + ((ledger.evidence_grades || {})[g] || '')) + '</option>';
    }).join('');
    const today = DATA.meta.today || '';
    const horizonRows = PRED_HORIZON_DEFAULTS.map(function (h) {
      const after = shiftDateStr(today, h.offset);
      const until = shiftDateStr(after, h.span);
      return '<div class="horizon-row"><label class="pf-check"><input type="checkbox" name="horizon_enabled" value="' + h.layer + '"><span><strong>' + esc(h.label) + '</strong><small>' + esc(h.hint) + '</small></span></label>' +
        '<label class="pf-field pf-mini"><span>验证源</span><select name="horizon_source_' + h.layer + '">' + predSourceOptions(ledger, h.source) + '</select></label>' +
        '<label class="pf-field pf-mini"><span>阈值</span><input type="text" name="horizon_threshold_' + h.layer + '" maxlength="80" placeholder="rank &lt;= 20"></label>' +
        '<label class="pf-field pf-mini"><span>验证日</span><input type="date" name="horizon_check_after_' + h.layer + '" value="' + attr(after) + '"></label>' +
        '<label class="pf-field pf-mini"><span>最晚验证日</span><input type="date" name="horizon_check_until_' + h.layer + '" value="' + attr(until) + '"></label></div>';
    }).join('');
    return '<details class="card pred-register" id="pred-register" open>' +
      '<summary class="pred-register-summary"><span class="pill pill-accent">下一条预测</span><strong>写一个「结果未知、但能被事实检验」的判断</strong><span class="muted small">不写「我觉得会火」 · 写清对象、阈值、依据与什么算错</span></summary>' +
      '<div class="pred-rule-box"><span>没有这五个，预测就不可回执：</span><b>claim</b><b>threshold</b><b>time_window</b><b>falsifiable_if</b><b>source_to_check</b></div>' +
      '<form id="pred-form" class="pred-form" novalidate>' +
        '<label class="pf-field"><span>预测类型 <i>*</i></span><select name="category">' + catOptions + '</select></label>' +
        '<label class="pf-field"><span>验证源（source_to_check）<i>*</i></span><select name="source">' + predSourceOptions(ledger, 'billboard_japan:hot100') + '</select></label>' +
        '<label class="pf-field pf-span-2"><span>对象（target）<i>*</i></span><input type="text" name="target" maxlength="160" placeholder="例：=LOVE《とくべチュ、して》" autocomplete="off"><small>榜单预测请写艺人・作品名；系统用它与榜单条目的标题 / 艺人做匹配。</small></label>' +
        '<label class="pf-field pf-span-2"><span>一句话判断（claim）<i>*</i></span><textarea name="claim" rows="2" maxlength="500" placeholder="例：2027-01-05 的 Billboard Japan Hot 100 进入前 20。"></textarea></label>' +
        '<label class="pf-field pf-span-2"><span>立场（stance）</span><select name="stance">' + stanceOptions + '</select><small>每周至少写一条反向预测：专门训练「我认为不会发生 / 会失败」。</small></label>' +
        '<label class="pf-field"><span>阈值（threshold）</span><input type="text" name="threshold" maxlength="80" placeholder="rank &lt;= 20 / 前20 / TOP20"><small>榜单预测必填；新闻与人工回执可留空。</small></label>' +
        '<label class="pf-field"><span>方向（direction）</span><select name="direction"><option value="">不指定</option><option value="up">上升 / 进入更高位</option><option value="down">下降 / 回落</option><option value="stable">持平 / 维持</option><option value="other">其他 / 事件发生</option></select></label>' +
        '<label class="pf-field"><span>验证日期（check_after）<i>*</i></span><input type="date" name="check_after" value="' + attr(shiftDateStr(today, 7)) + '"><small>到期后系统才会自动比对该期榜单；写今天可立刻验证。</small></label>' +
        '<label class="pf-field"><span>最晚验证日（check_until）</span><input type="date" name="check_until"><small>超过仍未确认事实，会自动记为 expired，不硬判。</small></label>' +
        '<label class="pf-field"><span>时间窗（time_window）</span><input type="text" name="time_window" maxlength="120" placeholder="例：2027-01-05 周榜 / 2027-02 之内"><small>留空则由验证日期与验证源自动生成。</small></label>' +
        '<label class="pf-field"><span>置信度（0–1）<i>*</i></span><input type="number" name="confidence" min="0" max="1" step="0.05" value="0.65" inputmode="decimal"><small>写下你认为这件事发生的概率；校准报告会与真实命中率对比。</small></label>' +
        '<label class="pf-field"><span>依据等级（basis_grade）</span><select name="basis_grade">' + gradeOptions + '</select><small>这次最有力的依据是 A / B / C / D 哪一级？校准时会看你是不是把 D 级当成了 A 级。</small></label>' +
        '<label class="pf-field pf-span-2"><span>当时的依据（basis）<i>*</i></span><textarea name="basis" rows="2" maxlength="1000" placeholder="例：TikTok 使用量上升 + 电台追加 + 新曲初动。"></textarea></label>' +
        '<div class="pf-field pf-span-2"><span>依据标签（用于校准：带哪种信号的预测更准）</span><div class="pf-tags">' + tags + '</div></div>' +
        '<label class="pf-field pf-span-2"><span>什么算错（falsifiable_if）<i>*</i></span><textarea name="falsifiable_if" rows="2" maxlength="500" placeholder="例：未进前 20；或流媒体未同步上升。"></textarea></label>' +
        '<label class="pf-field pf-span-2"><span>反方一句（counter_argument）<i>*</i></span><textarea name="counter_argument" rows="2" maxlength="500" placeholder="反方：TikTok 热度可能只是短期挑战，不会传导到周榜。"></textarea><small>每条预测都必须写下它可能错在哪里；回执时会看反方有没有说对。</small></label>' +
        '<label class="pf-check pf-span-2"><input type="checkbox" name="generate_shadow" checked><span><strong>同时生成影子反方</strong><small>让 LLM / 规则反方给出一条相反判断；你不需要同意它，月底看谁更准。</small></span></label>' +
        '<fieldset class="pf-horizons pf-span-2"><legend>多时间尺度回执（可选） · 主回执之外的追加层</legend><p class="pf-horizon-note">即时信号看 TikTok / 电台 / 新报道；月度看流媒体累计、实体销量；季度看年度榜 / 专辑带动。主回执通常承担周榜。每一层独立回执，可以「周榜 miss、月度 hit」。</p>' + horizonRows + '</fieldset>' +
        '<div class="pf-submit"><button type="button" class="btn btn-accent" data-action="create-prediction">登记并进入台账</button><span class="muted small">登记后每天自动扫描；榜单到期自动回执，新闻 / 人工待到期待确认。只有证据，不做无根据判定。</span></div>' +
      '</form>' +
    '</details>';
  }

  function calibrationMinN() {
    const v = Number((DATA.prediction_ledger || {}).calibration_min_n);
    return v > 0 ? v : 10;
  }

  function predStatCards(stats) {
    const over = stats.overconfidence;
    const minN = calibrationMinN();
    const enough = Number(stats.eligible || 0) >= minN;
    const stillNeed = Math.max(0, minN - Number(stats.eligible || 0));
    const overLabel = over === null || over === undefined ? '—' : (over > 0 ? '+' : '') + Math.round(Number(over) * 100) + ' pt';
    return '<div class="pred-stats">' +
      '<div class="pred-stat"><span class="ps-label">预测总数</span><strong>' + fmtNum(stats.total || 0) + '<small>条</small></strong><span class="ps-sub">进行中 ' + fmtNum(stats.open || 0) + '</span></div>' +
      '<div class="pred-stat"><span class="ps-label">可校准</span><strong>' + fmtNum(stats.eligible || 0) + '<small>条</small></strong><span class="ps-sub">命中 ' + fmtNum(stats.hit || 0) + ' / 部分 ' + fmtNum(stats.partial || 0) + ' / 未中 ' + fmtNum(stats.miss || 0) + '</span></div>' +
      '<div class="pred-stat"><span class="ps-label">调整命中率</span><strong' + (enough ? '' : ' class="is-suppressed"') + '>' + (enough ? pct(stats.adjusted_hit_rate) : '样本不足') + '</strong><span class="ps-sub">' + (enough ? 'partial 按 0.5 计' : '还差 ' + stillNeed + ' 条可校准预测') + '</span></div>' +
      '<div class="pred-stat"><span class="ps-label">平均置信度</span><strong>' + pct(stats.avg_confidence) + '</strong><span class="ps-sub">你说自己有多确定</span></div>' +
      '<div class="pred-stat ' + (enough && over > 0.08 ? 'is-warn' : '') + '"><span class="ps-label">置信度 − 命中率</span><strong' + (enough ? '' : ' class="is-suppressed"') + '>' + (enough ? overLabel : '—') + '</strong><span class="ps-sub">' + (enough ? (over > 0.08 ? '偏过度自信' : (over < -0.08 ? '偏保守' : '大致对齐')) : '达到 ' + minN + ' 条后再看') + '</span></div>' +
    '</div>';
  }

  function calTable(title, rows, note) {
    if (!rows || !rows.length) return '';
    const minN = calibrationMinN();
    const body = rows.map(function (r) {
      const enough = Number(r.eligible || 0) >= minN;
      return '<tr class="' + (enough ? '' : 'is-low-sample') + '"><td>' + esc(r.label || '—') + '</td><td class="num">' + fmtNum(r.eligible || 0) + '</td><td class="num">' + fmtNum(r.hit || 0) + ' / ' + fmtNum(r.partial || 0) + ' / ' + fmtNum(r.miss || 0) + '</td><td class="num">' + (enough ? pct(r.strict_hit_rate) : '—') + '</td><td class="num">' + (enough ? pct(r.adjusted_hit_rate) : '—') + '</td><td class="num">' + pct(r.avg_confidence) + '</td></tr>';
    }).join('');
    return '<div class="cal-block"><div class="cal-head"><h4>' + esc(title) + '</h4>' + (note ? '<span>' + esc(note) + '</span>' : '') + '</div><div class="cal-table-wrap"><table class="cal-table"><thead><tr><th>分组</th><th>可校准 n</th><th>命中 / 部分 / 未中</th><th>严格命中率</th><th>调整命中率</th><th>平均置信度</th></tr></thead><tbody>' + body + '</tbody></table></div><p class="cal-table-note">少于 ' + minN + ' 条的组只显示可核对计数，不计算命中率（表中以「—」表示）。</p></div>';
  }

  function predConfidenceCurve(rows) {
    if (!rows || !rows.length) return '';
    const minN = calibrationMinN();
    const ready = rows.filter(function (r) { return Number(r.eligible || 0) >= minN; });
    if (!ready.length) {
      return '<div class="cal-block"><div class="cal-head"><h4>过度自信曲线</h4><span>先有足够样本，再谈偏差</span></div><div class="cal-suppressed-box">当前每个置信度分组都少于 ' + minN + ' 条，暂不绘制命中率与信心曲线。先继续记录判断，并回看每条回执是否可证伪。</div></div>';
    }
    const body = ready.map(function (r) {
      const actual = (r.adjusted_hit_rate === null || r.adjusted_hit_rate === undefined) ? null : Number(r.adjusted_hit_rate);
      const pred = r.avg_confidence === null || r.avg_confidence === undefined ? null : Number(r.avg_confidence);
      const aw = actual === null ? 0 : Math.max(0, Math.min(100, Math.round(actual * 100)));
      const pw = pred === null ? 0 : Math.max(0, Math.min(100, Math.round(pred * 100)));
      return '<div class="curve-row"><span class="curve-label">' + esc(r.label || '') + '</span><div class="curve-track" role="img" aria-label="实际命中率 ' + esc(pct(actual)) + '，平均置信度 ' + esc(pct(pred)) + '"><i style="width:' + aw + '%"></i>' + (pred !== null ? '<b style="left:' + pw + '%"></b>' : '') + '</div><span class="curve-vals"><b>' + esc(pct(actual)) + '</b> / ' + esc(pct(pred)) + ' · n=' + fmtNum(r.eligible || 0) + '</span></div>';
    }).join('');
    return '<div class="cal-block"><div class="cal-head"><h4>过度自信曲线</h4><span>横条 = 实际调整命中率；竖线 = 你说的平均置信度（80% 的预测真的中了吗？）</span></div><div class="cal-curve">' + body + '</div><div class="curve-legend"><span><i></i> 实际命中率</span><span><b></b> 平均置信度</span><span>横条越短于竖线，越过低自信 → 过度自信</span></div>' + (ready.length < rows.length ? '<p class="cal-table-note">仅显示可校准 n ≥ ' + minN + ' 的分组；其余分组样本不足。</p>' : '') + '</div>';
  }

  function predHorizonCalTable(rows) {
    if (!rows || !rows.length) return '';
    const body = rows.map(function (r) {
      return '<tr><td>' + esc(r.label || '') + '</td><td class="num">' + fmtNum(r.eligible || 0) + '</td><td class="num">' + fmtNum(r.hit || 0) + ' / ' + fmtNum(r.partial || 0) + ' / ' + fmtNum(r.miss || 0) + '</td><td class="num">' + pct(r.strict_hit_rate) + '</td><td class="num">' + pct(r.adjusted_hit_rate) + '</td><td class="num">' + fmtNum(r.open || 0) + '</td></tr>';
    }).join('');
    return '<div class="cal-block"><div class="cal-head"><h4>多尺度追加回执</h4><span>同一个判断在即时 / 月 / 季度层分别怎样？</span></div><div class="cal-table-wrap"><table class="cal-table"><thead><tr><th>时间尺度</th><th>可校准 n</th><th>命中 / 部分 / 未中</th><th>严格命中率</th><th>调整命中率</th><th>进行中</th></tr></thead><tbody>' + body + '</tbody></table></div></div>';
  }

  function predShadowCal(shadow) {
    if (!shadow || !shadow.n) return '';
    const minN = calibrationMinN();
    if (Number(shadow.n || 0) < minN) {
      return '<div class="cal-block"><div class="cal-head"><h4>你 vs 影子反方</h4><span>样本不足</span></div><div class="cal-suppressed-box">目前可对比 n=' + fmtNum(shadow.n) + '，少于 ' + minN + ' 条。暂不比较谁的命中率更高；先看两边理由在哪些条件上不同。</div></div>';
    }
    const catRows = (shadow.by_category || []).map(function (r) {
      return '<tr><td>' + esc(r.label || '') + '</td><td class="num">' + fmtNum(r.n || 0) + '</td><td class="num">' + pct(r.user_adjusted_hit_rate) + '</td><td class="num">' + pct(r.shadow_adjusted_hit_rate) + '</td></tr>';
    }).join('');
    return '<div class="cal-block"><div class="cal-head"><h4>你 vs 影子反方</h4><span>反方是主判断的补集：你低于 50% 的类型，就是反方占上风的地方。</span></div>' +
      '<div class="cal-compare-grid"><div class="compare-card"><span class="pr-k">你 · 调整命中率</span><strong>' + pct(shadow.user_adjusted_hit_rate) + '</strong><small>可对比 n=' + fmtNum(shadow.n) + '</small></div><div class="compare-card shadow-side"><span class="pr-k">影子反方 · 调整命中率</span><strong>' + pct(shadow.shadow_adjusted_hit_rate) + '</strong><small>AI 生成 ' + fmtNum(shadow.ai_generated || 0) + ' · 规则 ' + fmtNum(shadow.rule_generated || 0) + '</small></div></div>' +
      (catRows ? '<div class="cal-table-wrap" style="margin-top:12px"><table class="cal-table" style="min-width:480px"><thead><tr><th>类型</th><th>可对比 n</th><th>你的调整命中率</th><th>影子反方</th></tr></thead><tbody>' + catRows + '</tbody></table></div>' : '') +
    '</div>';
  }

  function predBaselineCal(base) {
    if (!base || !base.n) return '';
    const minN = calibrationMinN();
    if (Number(base.n || 0) < minN) {
      return '<div class="cal-block"><div class="cal-head"><h4>你 vs 简单机械规则</h4><span>样本不足</span></div><div class="cal-suppressed-box">目前可对比 n=' + fmtNum(base.n) + '，少于 ' + minN + ' 条。暂不判断你是否比机械规则多用了信号；先继续积累。</div></div>';
    }
    return '<div class="cal-block"><div class="cal-head"><h4>你 vs 简单机械规则</h4><span>如果差不多，说明你还没证明自己比机械规则多用了什么信号。</span></div>' +
      '<div class="cal-compare-grid"><div class="compare-card"><span class="pr-k">你 · 严格命中率</span><strong>' + pct(base.user_hit_rate) + '</strong><small>命中 ' + fmtNum(base.user_hits || 0) + ' / ' + fmtNum(base.n) + '</small></div><div class="compare-card baseline-side"><span class="pr-k">机械基准 · 严格命中率</span><strong>' + pct(base.baseline_hit_rate) + '</strong><small>命中 ' + fmtNum(base.baseline_hits || 0) + ' / ' + fmtNum(base.n) + '</small></div></div>' +
      '<p class="rule-note"><span class="pr-k">机械基准规则</span>' + esc(base.rule || '') + '</p></div>';
  }

  function predOpenCard(p, signals, ledger) {
    const cls = p.is_due ? 'is-due' : '';
    const tags = (p.basis_tags || []).map(function (t) { return '<span class="pill pill-ghost">' + esc(t) + '</span>'; }).join('');
    const sig = (signals || []).map(function (c) {
      return '<li>' + esc(c.date || '') + '：' + (c.payload.articles || []).map(function (a) {
        return '<a href="' + safeUrl(a.url) + '" target="_blank" rel="noopener">' + esc(a.title || '') + '</a>';
      }).join(' / ') + '</li>';
    }).join('');
    const statusOpts = ['hit', 'partial', 'miss', 'expected_not_happened', 'unverifiable', 'expired'].map(function (s) {
      return '<option value="' + s + '">' + esc((ledger.status_labels || {})[s] || s) + '</option>';
    }).join('');
    const gradeOpts = ['A', 'B', 'C', 'D'].map(function (g) {
      return '<option value="' + g + '"' + ((p.basis_grade || 'C') === g ? ' selected' : '') + '>' + esc(g + ' 级 · ' + ((ledger.evidence_grades || {})[g] || '')) + '</option>';
    }).join('');
    const stancePill = p.stance === 'reverse' ? '<span class="pill pill-gold">反向预测 · 我说不会</span>' : '';
    const shadow = predShadowBlock(p);
    const shadowBtn = (!p.shadow || !p.shadow.opposite_claim) ? '<button type="button" class="btn btn-ghost btn-sm" data-action="generate-shadow" data-pred-id="' + attr(p.prediction_id || '') + '">生成影子反方</button>' : '';
    return '<article class="pred-open-card ' + cls + '">' +
      '<div class="poc-head"><div><span class="pr-eyebrow">OPEN · 进行中</span><span class="pr-id">#' + esc(p.prediction_id || '') + '</span></div><div class="poc-pills">' + (p.is_due ? '<span class="pill pill-gold">已到期 · 等待回执</span>' : '<span class="pill pill-ghost">未到期</span>') + '<span class="pill pred-status is-open">' + esc(p.status_label || '进行中') + '</span></div></div>' +
      '<p class="poc-claim">' + esc(p.claim || '') + '</p>' +
      '<div class="poc-meta"><span>对象：' + esc(p.target || '') + '</span>' + (p.threshold ? '<span>阈值：' + esc(p.threshold) + '</span>' : '') + '<span>置信度：' + esc(pct(p.confidence)) + '</span>' + stancePill + predGradeTag(p.basis_grade) + '<span>验证源：' + esc((p.source_labels || []).join(' / ')) + '</span><span>验证日：' + esc(p.check_after || '') + (p.check_until ? '（最晚 ' + esc(p.check_until) + '）' : '') + '</span></div>' +
      '<div class="poc-basis"><span class="pr-k">依据</span><p>' + esc(p.basis || '') + '</p>' + (tags ? '<div class="pr-tags">' + tags + '</div>' : '') + '<span class="pr-k">什么算错</span><p>' + esc(p.falsifiable_if || '') + '</p></div>' +
      (p.counter_argument ? '<div class="poc-counter"><span class="pr-k">反方一句</span><p>' + esc(p.counter_argument) + '</p></div>' : '') +
      predTimeline(p, ledger) +
      shadow +
      (sig ? '<div class="poc-signals"><span class="map-k">相关信号（轻提醒，未判定）</span><ul>' + sig + '</ul></div>' : '') +
      '<div class="poc-foot">' + shadowBtn + '</div>' +
      '<details class="resolve-box"><summary>事实已经出现？人工写回主回执</summary>' +
        '<div class="resolve-grid"><label class="pf-field"><span>判定 <i>*</i></span><select name="status"><option value="">请选择…</option>' + statusOpts + '</select></label>' +
        '<label class="pf-field"><span>证据等级</span><select name="evidence_grade">' + gradeOpts + '</select></label>' +
        '<label class="pf-field pf-span-2"><span>证据等级自检（可留空）</span><textarea name="grade_reflection" rows="2" placeholder="命中时：靠 A/B 级证据，还是 D 级运气？未命中时：是否把 D 级信号当成了 A 级依据？"></textarea></label>' +
        '<label class="pf-field pf-span-2"><span>实际发生了什么（outcome_summary）<i>*</i></span><textarea name="outcome_summary" rows="2" placeholder="只写事实与数据，不写猜测。"></textarea></label>' +
        '<label class="pf-field pf-span-2"><span>差异 / 归因（difference）<i>*</i></span><textarea name="difference" rows="2" placeholder="你当时高估 / 低估了什么？判断与事实的差距在哪里？"></textarea></label>' +
        '<label class="pf-field pf-span-2"><span>下次可改（next_time）<i>*</i></span><textarea name="next_time" rows="2" placeholder="下一次同类判断，你会改哪个条件或置信度？"></textarea></label>' +
        '<label class="pf-field pf-span-2"><span>如果重来只改一处（one_change）<i>*</i></span><textarea name="one_change" rows="2" placeholder="例如：我会把电台追加从 0.2 调到 0.4。"></textarea></label>' +
        '<label class="pf-field pf-span-2"><span>证据文本 / 链接说明（可留空）</span><textarea name="evidence_text" rows="2" placeholder="例：Billboard Japan 2027-01-05 周榜第 23 位；https://…"></textarea></label></div>' +
        '<button type="button" class="btn btn-accent btn-sm" data-action="resolve-prediction" data-pred-id="' + attr(p.prediction_id || '') + '">写入回执并校准</button>' +
      '</details>' +
    '</article>';
  }

  function renderPredictionsPage() {
    const ledger = DATA.prediction_ledger || {};
    const head = pageHead('PREDICTION LEDGER', '预测回执', '未知时押注，让事实回来对账', '登记一条可证伪的判断；系统在到期日拿榜单或相关事实回来写回执。不是「事实发生了提醒你」，而是带着证据和你对账，并把这次对账变成下一次判断的输入。', '响', '<span class="pill">预测台账</span><span class="pill">事实回执</span><span class="pill">校准报告</span>');
    if (!ledger.available) {
      return '<div class="page">' + head + '<div class="empty-box">预测台账是你的个人判断记录，<strong>公开站点不会发布</strong>它。<br>请在本地运行 <code>python run.py serve</code>，打开本机站点登记与回看预测。</div></div>';
    }
    const stats = ledger.stats || {};
    const items = ledger.items || [];
    const callbacks = ledger.callbacks || [];
    const months = ledger.months || [];
    if (state.predMonth !== 'all' && months.indexOf(state.predMonth) < 0) state.predMonth = 'all';
    const cal = (ledger.calibrations || {})[state.predMonth] || (ledger.calibrations || {}).all || { stats: {}, by_category: [], by_confidence: [], by_basis: [], by_window: [], by_stance: [], by_evidence_grade: [], by_horizon: [], narrative: [] };
    const resolved = callbacks.filter(function (c) { return c.kind === 'resolution'; });
    const signals = callbacks.filter(function (c) { return c.kind === 'signal'; });
    const openItems = items.filter(function (p) { return p.status === 'open'; }).sort(function (a, b) {
      return Number(b.is_due) - Number(a.is_due) || String(a.check_after || '').localeCompare(String(b.check_after || ''));
    });
    const signalsByPred = {};
    signals.forEach(function (c) {
      const id = c.prediction_id || '';
      signalsByPred[id] = signalsByPred[id] || [];
      signalsByPred[id].push(c);
    });
    const dueCount = (ledger.due || []).length;
    const hDueCount = (ledger.horizon_due || []).length;
    const dueParts = [];
    if (dueCount) dueParts.push(fmtNum(dueCount) + ' 条主预测');
    if (hDueCount) dueParts.push(fmtNum(hDueCount) + ' 层追加回执');
    const dueBanner = (dueCount || hDueCount) ? '<div class="pred-due-banner"><div><strong>' + esc(dueParts.join(' · ')) + ' 已到期待确认</strong><span>榜单层点「立即扫描」会用最新快照自动比对；新闻 / 人工层请在台账或回执时间线里写下事实。</span></div><a class="btn btn-dark btn-sm" href="#pred-open">查看待回执 →</a></div>' : '';
    const reverseCount = ledger.reverse_this_week || 0;
    const reverseNudge = '<div class="reverse-nudge ' + (reverseCount ? 'is-on' : '') + '"><div><strong>本周反向预测（' + esc(ledger.week_key || '') + '）：' + fmtNum(reverseCount) + ' 条</strong><span>' + (reverseCount ? '你已经在训练「说不」——继续看回执里哪些拒绝是对的。' : '还没有「我认为不会发生 / 会失败」的预测。每周至少写一条，补上只记录看好谁的选择偏差。') + '</span></div><button type="button" class="btn btn-ghost btn-sm" data-action="prefill-reverse">写一条反向预测 →</button></div>';
    const toolbar = '<div class="pred-toolbar"><a class="btn btn-ghost btn-sm" href="#/miss">Miss 档案 →</a><span class="muted small">每天日报会自动扫描一次；也可以在事实出现后手动触发：</span><button type="button" class="btn btn-ghost btn-sm" data-action="scan-predictions">立即扫描到期预测</button></div>';
    const receiptsHtml = resolved.length ? resolved.map(function (c) { return predReceiptCard(c); }).join('') : '<div class="empty-box">还没有事实回执。先登记一条——第一条到期回执出现时，这里才会开始真正校准你的判断。</div>';
    const openHtml = openItems.length ? openItems.map(function (p) { return predOpenCard(p, signalsByPred[p.prediction_id] || [], ledger); }).join('') : '<div class="empty-box">没有进行中的预测。从一条具体、可证伪的小判断开始。</div>';
    const signalsHtml = signals.length ? '<section class="section"><div id="pred-signals"></div>' + sectionHead('04', 'LIGHT SIGNAL · 只是相关报道，不判定命中', '相关信号 · 轻提醒', '目标 / 艺人在新报道中出现时先提醒；它不等于事实已经验证，判定仍以到期证据为准。') +
      '<div class="pred-signal-list">' + signals.slice(0, 12).map(function (c) {
        const pred = c.prediction || {};
        const articles = (c.payload || {}).articles || [];
        return '<article class="pred-signal-card"><div class="psc-head"><span class="pill pill-indigo">相关信号 · 未判定</span><span class="muted small">' + esc(c.date || '') + '</span><span class="pr-id">#' + esc(pred.prediction_id || '') + '</span></div><p class="psc-claim">' + esc(pred.claim || '') + '</p><ul>' + articles.map(function (a) { return '<li><a href="' + safeUrl(a.url) + '" target="_blank" rel="noopener">' + esc(a.title || '') + '</a><span class="muted small"> · ' + esc(a.source_name || '') + ' · ' + esc(fmtShort(a.published_at || '')) + '</span></li>'; }).join('') + '</ul></article>';
      }).join('') + '</div></section>' : '';
    const monthTabs = '<div class="cal-tabs"><button type="button" class="chip ' + (state.predMonth === 'all' ? 'is-active' : '') + '" data-action="set-pred-month" data-month="all">全部</button>' + months.map(function (m) {
      return '<button type="button" class="chip ' + (state.predMonth === m ? 'is-active' : '') + '" data-action="set-pred-month" data-month="' + attr(m) + '">' + esc(m) + '</button>';
    }).join('') + '</div>';
    const calStats = cal.stats || {};
    const narratives = (cal.narrative || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
    const calMinN = calibrationMinN();
    const calEnough = Number(calStats.eligible || 0) >= calMinN;
    const calLowBanner = calEnough ? '' : '<div class="cal-small-sample"><div><strong>样本不足，先不下校准结论</strong><span>这个时段有 ' + fmtNum(calStats.eligible || 0) + ' 条可校准预测；少于 ' + calMinN + ' 条时，只显示计数与过程信息，不显示命中率、过度自信曲线和分组比较。</span></div></div>';
    return '<div class="page">' +
      head +
      predStatCards(stats) +
      dueBanner +
      reverseNudge +
      toolbar +
      '<section class="section">' + sectionHead('01', 'REGISTER · 先把判断写成可被检验的形式', '登记预测', '结果未知时写下；系统只做证据汇总，不替事实背书。') + predRegisterForm(ledger) + '</section>' +
      '<section class="section"><div id="pred-inbox"></div>' + sectionHead('02', 'CALLBACK INBOX · 带着证据回来对账', '回执收件箱', '每张回执都必须有实际事实、证据、差异与下次可改。没有差异的解释，只是事后归因。') + '<div class="pred-receipt-list">' + receiptsHtml + '</div></section>' +
      '<section class="section"><div id="pred-open"></div>' + sectionHead('03', 'OPEN LEDGER · 让台账滚动起来', '进行中 / 待到期待回执', '已到期且无法自动确认的，请人工写下事实。未到期的也可以提前回执。') + '<div class="pred-open-list">' + openHtml + '</div></section>' +
      signalsHtml +
      '<section class="section"><div id="pred-calibration"></div>' + sectionHead('05', 'CALIBRATION · 知道自己为什么对、为什么错', '校准报告', '命中率不是你多厉害，而是你了解自己在哪些条件下可靠。样本小时，只把结论当作下一步假设。') +
        '<div class="cal-card">' + monthTabs + '<div class="cal-summary"><span>共 ' + fmtNum(calStats.total || 0) + ' 条</span><span>可校准 ' + fmtNum(calStats.eligible || 0) + ' 条</span><span>进行中 ' + fmtNum(calStats.open || 0) + '</span><span>无法验证 ' + fmtNum(calStats.unverifiable || 0) + '</span><span>已过期 ' + fmtNum(calStats.expired || 0) + '</span></div>' +
        calLowBanner +
        predConfidenceCurve(cal.by_confidence) +
        calTable('按预测类型', cal.by_category, '榜单 / tie-up / 宣发 / 厂牌 / 现场') +
        calTable('按置信度', cal.by_confidence, '你说 80% 的预测，实际命中多少？') +
        calTable('按依据标签', cal.by_basis, '带「电台追加」的是否比只带「TikTok」更准？') +
        calTable('按时间窗', cal.by_window, '你通常高估还是低估传导速度？') +
        calTable('按立场', cal.by_stance, '正向 vs 反向：你更擅长押「会发生」还是「不会发生」？') +
        calTable('按证据等级', cal.by_evidence_grade, 'A 官方数据 / B 榜单或销售 / C 媒体报道 / D 传闻或 SNS') +
        predHorizonCalTable(cal.by_horizon) +
        predShadowCal(cal.shadow) +
        predBaselineCal(cal.baseline) +
        (narratives ? '<div class="cal-narrative"><span class="map-k">本期校准解读</span><ul>' + narratives + '</ul></div>' : '') +
        '<p class="muted small cal-footnote">口径：严格命中率 = 命中 / 可校准样本；调整命中率将 partial 计为 0.5。unverifiable 与 expired 不硬判、也不计入命中率。影子反方按主判断补集推导；机械基准只看登记日是否已在阈值内。少于 ' + calMinN + ' 条可校准预测时，不显示比率与偏差结论；达到门槛后也只是描述性统计，不是行业规律。</p>' +
        '</div></section>' +
    '</div>';
  }

  function renderMissArchivePage() {
    const ledger = DATA.prediction_ledger || {};
    const head = pageHead('MISS ARCHIVE', 'Miss 档案', '失败不是安全答案，是带日期的修正记录', '这里只收未命中的回执：当时判断、实际结果、差异原因、下次会改什么。面试里「失敗から学んだこと」如果需要真实素材，从这里拿。', '败', '<span class="pill">只收 miss</span><span class="pill">带证据</span><span class="pill">带修正</span>');
    if (!ledger.available) {
      return '<div class="page">' + head + '<div class="empty-box">Miss 档案属于个人判断记录，公开站点不会发布。</div></div>';
    }
    const callbacks = ledger.callbacks || [];
    const primary = callbacks.filter(function (c) { return c.kind === 'resolution' && (c.payload || {}).status === 'miss'; });
    const horizon = callbacks.filter(function (c) { return String(c.kind || '').indexOf('horizon_resolution:') === 0 && (c.payload || {}).status === 'miss'; });
    const total = primary.length + horizon.length;
    const cards = primary.map(function (c) { return predReceiptCard(c); }).join('') + horizon.map(function (c) { return predHorizonEventCard(c); }).join('');
    return '<div class="page">' + head +
      '<div class="miss-toolbar"><a class="btn btn-ghost btn-sm" href="#/predictions">← 回到预测回执</a><span class="muted small">共 ' + fmtNum(total) + ' 条 miss 回执（主判断 ' + fmtNum(primary.length) + ' · 多尺度层 ' + fmtNum(horizon.length) + '）。</span></div>' +
      (cards ? '<div class="miss-list">' + cards + '</div>' : '<div class="empty-box">Miss 档案还是空的。不是没失败，而是还没登记可证伪的预测。去「预测回执」写下一条，结果未知时押注，到期回来对账。</div>') +
    '</div>';
  }

  // ---------- Daily check-in ----------
  function checkinSummaryPills(s) {
    s = s || {};
    const items = [];
    if (s.practice_count) items.push(['练习', s.practice_count]);
    if (s.prediction_count) items.push(['登记预测', s.prediction_count]);
    if (s.receipt_count) items.push(['回执', s.receipt_count]);
    if (s.learned_count) items.push(['已掌握', s.learned_count]);
    if (!items.length) return '<span class="muted small">今天暂未留下其他训练记录——写一句、登记一条，或先完成打卡。</span>';
    return items.map(function (x) { return '<span class="pill pill-ghost"><strong>' + fmtNum(x[1]) + '</strong> ' + esc(x[0]) + '</span>'; }).join('');
  }

  function checkinWeekStrip(c) {
    const cells = (c.last7 || []).map(function (d) {
      return '<div class="ck-week-day ' + (d.checked ? 'is-on' : '') + (d.is_today ? ' is-today' : '') + '" title="' + attr(d.date + ' ' + d.weekday + (d.checked ? ' · 已打卡' : '')) + '"><span>' + esc(d.weekday.replace('周', '')) + '</span><strong>' + esc(d.day) + '</strong><i></i></div>';
    }).join('');
    return '<div class="ck-week-strip-head"><span>最近 7 天</span><span class="muted small">已打卡 ' + fmtNum((c.last7 || []).filter(function (d) { return d.checked; }).length) + ' / 7</span></div><div class="ck-week-strip">' + cells + '</div>';
  }

  function checkinCard() {
    const c = DATA.checkin_ledger || {};
    if (!c.available) return '';
    const checked = !!c.checked_today;
    return '<section class="checkin-card ' + (checked ? 'is-checked' : '') + '" id="sec-checkin">' +
      '<div class="checkin-top"><div class="checkin-top-left"><span class="pill pill-accent">每日打卡</span><span class="checkin-date">' + esc(c.today || '') + ' · ' + esc(weekdayOf(c.today || '')) + '</span></div><span class="pill ' + (checked ? 'pill-ok' : 'pill-gold') + '">' + (checked ? '今日已打卡' : '今天还没打卡') + '</span></div>' +
      '<div class="checkin-body">' +
        '<div class="checkin-main">' +
          '<div class="checkin-num"><strong>' + fmtNum(c.current_streak || 0) + '</strong><span>连续天数</span></div>' +
          '<div class="checkin-info"><div class="checkin-stats"><span>最长 <b>' + fmtNum(c.longest_streak || 0) + '</b> 天</span><span>本月 <b>' + fmtNum(c.this_month || 0) + '</b> 天</span><span>累计 <b>' + fmtNum(c.total || 0) + '</b> 天</span>' + (checked && c.today_checked_at ? '<span>今日打卡于 <b>' + esc(fmtShort(c.today_checked_at)) + '</b></span>' : '') + '</div>' +
          '<div class="checkin-activity">' + checkinSummaryPills(c.today_summary) + '</div></div>' +
        '</div>' +
        '<div class="checkin-side">' + checkinWeekStrip(c) + '<a class="checkin-all" href="#/checkins">全部打卡记录 →</a></div>' +
      '</div>' +
      '<div class="checkin-action"><input id="checkin-note" class="checkin-note" type="text" maxlength="500" value="' + attr(c.today_note || '') + '" placeholder="一句话记录今天（可选）：今天留下了什么判断？" aria-label="今日打卡备注"><button type="button" class="btn btn-accent btn-sm" data-action="checkin">' + (checked ? '更新今日备注' : '完成今日打卡') + '</button>' + (checked ? '<button type="button" class="checkin-undo" data-action="undo-checkin">撤销今日打卡</button>' : '') + '</div>' +
    '</section>';
  }

  function checkinHeatmap(c) {
    const cal = c.calendar || [];
    const monthLabels = [];
    let lastMonth = '';
    for (let w = 0; w < 12; w++) {
      const d = cal[w * 7];
      if (!d) { monthLabels.push('<span></span>'); continue; }
      const m = d.date.slice(0, 7);
      if (m !== lastMonth) { monthLabels.push('<span>' + Number(d.date.slice(5, 7)) + '月</span>'); lastMonth = m; } else monthLabels.push('<span></span>');
    }
    const cells = cal.map(function (d) {
      const status = d.future ? '未来' : (d.checked ? '已打卡' : '未打卡');
      return '<span class="heat-cell ' + (d.checked ? 'is-on' : '') + (d.is_today ? ' is-today' : '') + (d.future ? ' is-future' : '') + '" title="' + attr(d.date + ' ' + d.weekday + ' · ' + status) + '"></span>';
    }).join('');
    return '<div class="heatmap-wrap"><div class="heatmap-head"><h3>过去 12 周</h3><span class="muted small">每一格是一天 · 从 ' + esc((cal[0] || {}).date || '') + ' 到今天</span></div>' +
      '<div class="heatmap-months">' + monthLabels.join('') + '</div>' +
      '<div class="heatmap-body"><div class="heatmap-weekdays"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div><div class="heatmap-grid">' + cells + '</div></div>' +
      '<div class="heatmap-legend"><span><i class="is-on"></i> 已打卡</span><span><i></i> 未打卡</span><span><i class="is-today"></i> 今天</span><span class="muted">连续记录不是为了完美，而是让「今天也练了」看得见。</span></div></div>';
  }

  function checkinHistoryDay(d) {
    const parts = String(d.date || '').split('-');
    const sum = d.summary || {};
    return '<article class="ck-day"><div class="ck-day-date"><strong>' + esc(parts[2] || '') + '</strong><span>' + esc(d.weekday || '') + '</span><small>' + esc(parts[0] + '.' + parts[1]) + '</small></div>' +
      '<div class="ck-day-body"><div class="ck-day-head"><span class="pill pill-ok">已打卡</span><span class="muted small">' + esc(fmtShort(d.checked_at) || '') + '</span>' + (sum.activity_count ? '<span class="pill pill-ghost">当天 ' + fmtNum(sum.activity_count) + ' 项活动</span>' : '') + '</div>' +
      (d.note ? '<p class="ck-day-note">' + esc(d.note) + '</p>' : '') +
      '<div class="ck-day-summary">' + checkinSummaryPills(sum) + '</div></div></article>';
  }

  function renderCheckinsPage() {
    const c = DATA.checkin_ledger || {};
    const head = pageHead('CHECK-IN LOG', '每日打卡', '让「今天也练了」看得见', '打卡不是仪式感，是把每天微小的训练变成可回看的连续记录。今天写了判断、登记了预测、收到了回执，或者只是来过——都值得留下一个日期。', '勤', '<span class="pill">连续天数</span><span class="pill">12 周热力图</span><span class="pill">按月回看</span>');
    if (!c.available) {
      return '<div class="page">' + head + '<div class="empty-box">每日打卡记录属于个人训练档案，公开站点不会发布。<br>请在本地运行 <code>python run.py serve</code>，打开本机站点使用。</div></div>';
    }
    const months = c.months || [];
    if (state.checkinMonth !== 'all' && months.indexOf(state.checkinMonth) < 0) state.checkinMonth = 'all';
    const days = (c.days || []).filter(function (d) { return state.checkinMonth === 'all' || d.date.slice(0, 7) === state.checkinMonth; });
    const monthTabs = '<div class="cal-tabs"><button type="button" class="chip ' + (state.checkinMonth === 'all' ? 'is-active' : '') + '" data-action="set-checkin-month" data-month="all">全部 ' + fmtNum(c.total || 0) + '</button>' + months.map(function (m) {
      return '<button type="button" class="chip ' + (state.checkinMonth === m ? 'is-active' : '') + '" data-action="set-checkin-month" data-month="' + attr(m) + '">' + esc(m) + ' · ' + fmtNum((c.month_counts || {})[m] || 0) + '</button>';
    }).join('') + '</div>';
    const status = '<div class="checkin-log-status ' + (c.checked_today ? 'is-on' : '') + '"><div><span class="pill ' + (c.checked_today ? 'pill-ok' : 'pill-gold') + '">' + (c.checked_today ? '今日已打卡' : '今天还没打卡') + '</span><p>' + (c.checked_today ? (c.today_note ? '今日备注：' + esc(c.today_note) : '今天已留下日期；没有备注也可以。') : '回到今日日报，写一句判断或直接打卡。') + '</p></div>' + (c.checked_today ? '<a class="btn btn-ghost btn-sm" href="#/today">回今日日报更新备注 →</a>' : '<a class="btn btn-accent btn-sm" href="#/today">去今日日报打卡 →</a>') + '</div>';
    const history = days.length ? '<div class="ck-history">' + days.map(checkinHistoryDay).join('') + '</div>' : '<div class="empty-box">这个月还没有打卡记录。今天的第一次打卡，就是连续的第一天。</div>';
    return '<div class="page">' + head +
      '<div class="checkin-big-stats">' +
        '<div class="ck-big"><span>当前连续</span><strong>' + fmtNum(c.current_streak || 0) + '<small>天</small></strong></div>' +
        '<div class="ck-big"><span>最长连续</span><strong>' + fmtNum(c.longest_streak || 0) + '<small>天</small></strong></div>' +
        '<div class="ck-big"><span>本月打卡</span><strong>' + fmtNum(c.this_month || 0) + '<small>天</small></strong></div>' +
        '<div class="ck-big"><span>累计打卡</span><strong>' + fmtNum(c.total || 0) + '<small>天</small></strong></div>' +
      '</div>' +
      status +
      '<div class="card checkin-heat-card">' + checkinHeatmap(c) + '</div>' +
      '<div class="sub-head"><h2>打卡历史</h2><span class="sub-note">日期 / 一句话备注 / 当天留下的训练活动</span></div>' +
      monthTabs + history +
    '</div>';
  }

  // ---------- Achievements / study time ----------
  function fmtStudyDuration(seconds) {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    if (s <= 0) return '0 分钟';
    if (s < 60) return s + ' 秒';
    const minutes = Math.floor(s / 60);
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h > 0) return h + ' 小时' + (m ? ' ' + m + ' 分钟' : '');
    return m + ' 分钟';
  }

  function achievementCard(x) {
    const pct = Math.max(0, Math.min(100, Number(x.percent) || 0));
    return '<article class="ach-card ' + (x.unlocked ? 'is-unlocked' : '') + '">' +
      '<div class="ach-icon" aria-hidden="true">' + esc(x.icon || '成') + '</div>' +
      '<div class="ach-body"><div class="ach-card-head"><h4>' + esc(x.title || '') + '</h4><span class="ach-state">' + (x.unlocked ? '✓ 已解锁' : '未解锁') + '</span></div>' +
      '<p>' + esc(x.description || '') + '</p>' +
      '<div class="ach-progress"><i style="width:' + pct + '%"></i></div>' +
      '<div class="ach-meta"><span>' + esc(x.progress_label || '') + '</span><b>' + pct + '%</b></div></div></article>';
  }

  function renderAchievementsBody(a) {
    const s = a.summary || {};
    const pct = Math.max(0, Math.min(100, Number(s.percent) || 0));
    const cats = (a.categories || []).map(function (cat) {
      return '<section class="ach-group"><div class="ach-group-head"><h3>' + esc(cat.label || '') + '</h3><span class="pill pill-ghost">已解锁 ' + fmtNum(cat.unlocked || 0) + ' / ' + fmtNum(cat.total || 0) + '</span></div>' +
        '<div class="ach-grid">' + (cat.items || []).map(achievementCard).join('') + '</div></section>';
    }).join('');
    const next = a.next_achievement;
    const nextPct = next ? Math.max(0, Math.min(100, Number(next.percent) || 0)) : 0;
    const nextHtml = next
      ? '<div class="ach-next"><div class="ach-next-text"><span class="ach-kicker">下一个成就</span><h3>' + esc(next.title || '') + '</h3><p>' + esc(next.description || '') + '</p></div><div class="ach-next-side"><span>' + esc(next.progress_label || '') + '</span><div class="ach-progress"><i style="width:' + nextPct + '%"></i></div></div></div>'
      : '<div class="ach-next ach-next-done"><div class="ach-next-text"><span class="ach-kicker">ALL CLEAR</span><h3>全部成就已解锁</h3><p>接下来不需要再追新的徽章。把一两个练习做深，比收集更多成就更有价值。</p></div></div>';
    return '<div class="ach-wrap">' +
      '<div class="ach-stats">' +
        '<div class="ach-stat"><span class="ach-kicker">已解锁</span><strong>' + fmtNum(s.unlocked_count || 0) + '<small> / ' + fmtNum(s.total_count || 0) + '</small></strong><div class="ach-progress"><i style="width:' + pct + '%"></i></div><span class="ach-sub">完成 ' + pct + '%</span></div>' +
        '<div class="ach-stat"><span class="ach-kicker">累计学习</span><strong>' + esc(fmtStudyDuration(s.total_study_seconds || 0)) + '</strong><span class="ach-sub">今天 ' + esc(fmtStudyDuration(s.today_study_seconds || 0)) + '</span></div>' +
        '<div class="ach-stat"><span class="ach-kicker">连续打卡</span><strong>' + fmtNum(s.current_streak || 0) + '<small> 天</small></strong><span class="ach-sub">最长 ' + fmtNum(s.longest_streak || 0) + ' 天</span></div>' +
        '<div class="ach-stat"><span class="ach-kicker">批改 / 改错</span><strong>' + fmtNum(s.graded_total || 0) + '<small> / ' + fmtNum(s.fixes_total || 0) + '</small></strong><span class="ach-sub">批改次数 / 改错句数</span></div>' +
      '</div>' +
      nextHtml + cats +
      '<p class="ach-note">' + esc(a.note || '') + '</p>' +
    '</div>';
  }

  function renderAchievementsPage() {
    const a = DATA.achievements || {};
    const head = pageHead('ACHIEVEMENTS', '成就', '把「今天也练了」变成看得见的里程碑', '完成情况和真实学习时长都会留下记录：看得到已经解锁的，也看得到下一项离你有多近。每次只追一个小目标。', '成', '<span class="pill">完成量</span><span class="pill">学习时长</span><span class="pill">可勾选 TODO</span>');
    if (!a.available) {
      return '<div class="page">' + head + '<div class="empty-box">成就统计属于个人训练档案，公开站点不会发布。<br>请在本地运行 <code>python run.py serve</code>，打开本机站点查看成就与累计学习时长。</div></div>';
    }
    return '<div class="page">' + head + '<div id="achievements-root">' + renderAchievementsBody(a) + '</div></div>';
  }

  function achievementStrip() {
    const a = DATA.achievements || {};
    if (!a.available) return '';
    const s = a.summary || {};
    const next = a.next_achievement;
    return '<div class="ach-strip" id="today-achievements">' +
      '<div class="ach-strip-text"><span class="ach-kicker">ACHIEVEMENTS · 成就</span><strong>已解锁 ' + fmtNum(s.unlocked_count || 0) + ' / ' + fmtNum(s.total_count || 0) + ' 项</strong><span>' + (next ? '下一个：' + esc(next.title || '') + ' · ' + esc(next.progress_label || '') : '全部成就已解锁，继续保持。') + '</span></div>' +
      '<div class="ach-strip-side"><span class="ach-strip-time">累计学习 ' + esc(fmtStudyDuration(s.total_study_seconds || 0)) + '</span><a class="btn btn-ghost btn-sm" href="#/achievements">查看成就 →</a></div>' +
    '</div>';
  }

  function refreshAchievementViews(a) {
    DATA.achievements = a;
    const root = document.getElementById('achievements-root');
    if (root && state.route.name === 'achievements') root.innerHTML = renderAchievementsBody(a);
    const strip = document.getElementById('today-achievements');
    if (strip) strip.outerHTML = achievementStrip();
  }

  function refreshAchievements() {
    if (!DATA || !DATA.meta || DATA.meta.public_mode) return;
    fetch('/api/achievements', { cache: 'no-store' }).then(function (r) {
      return r.ok ? r.json() : null;
    }).then(function (res) {
      if (!res || !res.ok || !res.achievements) return;
      refreshAchievementViews(res.achievements);
    }).catch(function () {});
  }

  async function doCheckin(btn) {
    const noteEl = document.getElementById('checkin-note');
    const note = noteEl ? noteEl.value : '';
    btn.disabled = true; btn.textContent = '打卡中…';
    try {
      const r = await api('/api/checkins', { note: note });
      const streak = (r.ledger || {}).current_streak || 0;
      reloadWithFlash('今日已打卡 · 连续 ' + streak + ' 天。明天再回来看看。');
    } catch (err) {
      toast(err.message || '打卡失败');
      btn.disabled = false; btn.textContent = '完成今日打卡';
    }
  }

  async function undoCheckin(btn) {
    if (!window.confirm('撤销今天的打卡？打卡记录会删除，但今天的练习、预测和回执不会受影响。')) return;
    btn.disabled = true; btn.textContent = '撤销中…';
    try {
      await api('/api/checkins/undo', {});
      reloadWithFlash('已撤销今日打卡。');
    } catch (err) {
      toast(err.message || '撤销失败');
      btn.disabled = false; btn.textContent = '撤销今日打卡';
    }
  }

  function todayPredictionSection(p, opts) {
    const ledger = DATA.prediction_ledger || {};
    let callbacks = [];
    let due = [];
    let horizonDue = [];
    if (opts && opts.isArchive) {
      callbacks = p.prediction_callbacks || [];
      due = p.prediction_due || [];
      horizonDue = p.prediction_horizon_due || [];
    } else if (ledger.available) {
      const since = p.date || DATA.meta.today || '';
      callbacks = (ledger.callbacks || []).filter(function (c) { return String(c.date || '') >= since; });
      due = ledger.due || [];
      horizonDue = ledger.horizon_due || [];
    }
    const resolved = callbacks.filter(function (c) { return c.kind === 'resolution'; });
    const horizonResolved = callbacks.filter(function (c) { return String(c.kind || '').indexOf('horizon_resolution:') === 0; });
    const signals = callbacks.filter(function (c) { return c.kind === 'signal' || String(c.kind || '').indexOf('horizon_signal:') === 0; });
    if (!resolved.length && !due.length && !signals.length && !horizonResolved.length && !horizonDue.length) return '';
    const cards = resolved.slice(0, 3).map(function (c) { return predReceiptCard(c, { compact: true }); }).join('');
    const hCards = horizonResolved.slice(0, 2).map(function (c) { return predHorizonEventCard(c, true); }).join('');
    const dueHtml = due.slice(0, 2).map(function (pr) {
      return '<div class="pred-today-due"><span class="pill pill-gold">主判断已到期 · 待到期待回执</span><span class="pr-id">#' + esc(pr.prediction_id || '') + '</span><p>' + esc(pr.claim || '') + '</p><a href="#/predictions">去写人工回执 →</a></div>';
    }).join('') + horizonDue.slice(0, 3).map(function (h) {
      return '<div class="pred-today-due"><span class="pill pill-gold">' + esc(h.label || '') + '层已到期 · 待到期待回执</span><span class="pr-id">#' + esc(h.prediction_id || '') + '</span><p>' + esc(h.claim || '') + '</p><a href="#/predictions">去回执时间线写这一层 →</a></div>';
    }).join('');
    const sigHtml = signals.length ? '<details class="pred-today-signals"><summary>相关信号（轻提醒，未判定） · ' + fmtNum(signals.length) + ' 条</summary><ul>' + signals.slice(0, 6).map(function (c) {
      const pred = c.prediction || {};
      const layer = (c.payload && c.payload.layer_label) ? '（' + c.payload.layer_label + '）' : '';
      return '<li><strong>#' + esc(pred.prediction_id || '') + '</strong> ' + esc(layer) + ' ' + esc(pred.claim || '') + (c.payload && c.payload.articles && c.payload.articles[0] ? ' — <a href="' + safeUrl(c.payload.articles[0].url) + '" target="_blank" rel="noopener">' + esc(c.payload.articles[0].title || '') + '</a>' : '') + '</li>';
    }).join('') + '</ul></details>' : '';
    return '<section class="section">' +
      sectionHead('回', 'PREDICTION CALLBACK · 当时的判断，事实回来对账', '预测回执', '只有到期 / 事实出现后，才把判断和证据放在一起看。差异与下次可改，才是核心。') +
      '<div class="pred-today-list">' + cards + hCards + dueHtml + '</div>' + sigHtml +
      '<div class="pred-today-foot"><a class="btn btn-ghost btn-sm" href="#/predictions">进入预测台账 · 回执收件箱与校准报告 →</a></div>' +
    '</section>';
  }

  async function createPredictionFromForm(form) {
    if (!form) return;
    const btn = form.querySelector('[data-action="create-prediction"]');
    const confidence = parseFloat(formField(form, 'confidence'));
    if (!isFinite(confidence)) { toast('置信度请填写 0–1 之间的数字'); return; }
    const tags = Array.prototype.map.call(form.querySelectorAll('input[name="basis_tags"]:checked'), function (el) { return el.value; });
    const horizons = [];
    PRED_HORIZON_DEFAULTS.forEach(function (h) {
      const cb = form.querySelector('input[name="horizon_enabled"][value="' + h.layer + '"]');
      if (cb && cb.checked) {
        const hAfter = formField(form, 'horizon_check_after_' + h.layer);
        let hUntil = formField(form, 'horizon_check_until_' + h.layer);
        // If the user moved the verification date past the pre-filled end
        // date, re-open a 7-day window instead of failing on a stale default.
        if (hUntil && hAfter && hUntil < hAfter) hUntil = shiftDateStr(hAfter, 7);
        horizons.push({
          layer: h.layer, source: formField(form, 'horizon_source_' + h.layer),
          threshold: formField(form, 'horizon_threshold_' + h.layer),
          check_after: hAfter, check_until: hUntil
        });
      }
    });
    const payload = {
      category: formField(form, 'category'),
      target: formField(form, 'target'), claim: formField(form, 'claim'),
      direction: formField(form, 'direction'), threshold: formField(form, 'threshold'),
      time_window: formField(form, 'time_window'), check_after: formField(form, 'check_after'),
      check_until: formField(form, 'check_until'), confidence: confidence,
      basis: formField(form, 'basis'), basis_tags: tags, falsifiable_if: formField(form, 'falsifiable_if'),
      counter_argument: formField(form, 'counter_argument'),
      sources: [formField(form, 'source')], stance: formField(form, 'stance') || 'forward',
      basis_grade: formField(form, 'basis_grade') || 'C', horizons: horizons,
      generate_shadow: !!form.querySelector('[name="generate_shadow"]:checked'), shadow_use_ai: true
    };
    if (!payload.target) { toast('请填写预测对象（target）'); return; }
    if (!payload.claim) { toast('请填写一句话判断（claim）'); return; }
    if (!payload.check_after) { toast('请填写验证日期（check_after）'); return; }
    if (!payload.basis) { toast('请填写当时的依据（basis）'); return; }
    if (!payload.falsifiable_if) { toast('请填写什么算错（falsifiable_if）'); return; }
    if (!payload.counter_argument) { toast('请填写反方一句（counter_argument）'); return; }
    if (btn) { btn.disabled = true; btn.textContent = payload.generate_shadow ? '登记并生成影子反方…' : '登记中…'; }
    try {
      const r = await api('/api/predictions', payload);
      const id = (r.prediction || {}).prediction_id || '';
      reloadWithFlash('已登记预测 #' + id + (horizons.length ? '（+' + horizons.length + ' 个时间尺度层）' : '') + '。到期后会带证据回来对账。');
    } catch (err) {
      toast(err.message || '登记失败，请检查字段');
      if (btn) { btn.disabled = false; btn.textContent = '登记并进入台账'; }
    }
  }

  async function resolvePredictionFromForm(btn) {
    const box = btn.closest('.resolve-box'); if (!box) return;
    const pid = btn.getAttribute('data-pred-id') || '';
    const payload = {
      prediction_id: pid, status: formField(box, 'status'), evidence_grade: formField(box, 'evidence_grade') || 'C',
      grade_reflection: formField(box, 'grade_reflection'),
      outcome_summary: formField(box, 'outcome_summary'), difference: formField(box, 'difference'),
      next_time: formField(box, 'next_time'), one_change: formField(box, 'one_change'), evidence_text: formField(box, 'evidence_text')
    };
    if (!payload.status) { toast('请选择判定结果'); return; }
    if (!payload.outcome_summary) { toast('请写清实际发生了什么'); return; }
    if (!payload.difference) { toast('请写清判断与事实的差异 / 归因'); return; }
    if (!payload.next_time) { toast('请写下一次可改什么'); return; }
    if (!payload.one_change) { toast('请写下如果重来只改哪一处（one_change）'); return; }
    btn.disabled = true; btn.textContent = '写入中…';
    try {
      await api('/api/predictions/resolve', payload);
      reloadWithFlash('预测回执 #' + pid + ' 已写入。差异与下一轮追问已存档。');
    } catch (err) {
      toast(err.message || '写入失败');
      btn.disabled = false; btn.textContent = '写入回执并校准';
    }
  }

  async function resolveHorizonFromForm(btn) {
    const box = btn.closest('.resolve-box'); if (!box) return;
    const pid = btn.getAttribute('data-pred-id') || '';
    const layer = btn.getAttribute('data-layer') || '';
    const payload = {
      prediction_id: pid, layer: layer, status: formField(box, 'status'),
      evidence_grade: formField(box, 'evidence_grade') || 'C',
      grade_reflection: formField(box, 'grade_reflection'),
      outcome_summary: formField(box, 'outcome_summary'), difference: formField(box, 'difference'),
      next_time: formField(box, 'next_time'), one_change: formField(box, 'one_change'), evidence_text: formField(box, 'evidence_text')
    };
    if (!payload.status) { toast('请选择这一层的判定'); return; }
    if (!payload.outcome_summary) { toast('请写清这一层的实际事实'); return; }
    if (!payload.difference) { toast('请写清这一层与主判断的差异 / 归因'); return; }
    if (!payload.next_time) { toast('请写下这一层下次可改什么'); return; }
    if (!payload.one_change) { toast('请写下这一层如果重来只改哪一处'); return; }
    btn.disabled = true; btn.textContent = '写入中…';
    try {
      await api('/api/predictions/resolve-horizon', payload);
      reloadWithFlash('「' + layer + '」层回执 #' + pid + ' 已写入。');
    } catch (err) {
      toast(err.message || '写入失败');
      btn.disabled = false; btn.textContent = '写入这一层回执';
    }
  }

  async function generateShadowFor(btn) {
    const pid = btn.getAttribute('data-pred-id') || '';
    btn.disabled = true; btn.textContent = '反方生成中…';
    try {
      await api('/api/predictions/shadow', { prediction_id: pid, use_ai: true });
      reloadWithFlash('影子反方已生成。它不是要你同意，而是留一个可反驳的立场。');
    } catch (err) {
      toast(err.message || '生成失败');
      btn.disabled = false; btn.textContent = '生成影子反方';
    }
  }

  async function scanPredictions(btn) {
    if (btn) { btn.disabled = true; btn.textContent = '扫描中…'; }
    try {
      const r = await api('/api/predictions/scan', {});
      reloadWithFlash('扫描完成：今日回执 ' + (r.callbacks || 0) + ' 条；还有 ' + ((r.due || 0) + (r.horizon_due || 0)) + ' 条 / 层等待人工确认。');
    } catch (err) {
      toast(err.message || '扫描失败');
      if (btn) { btn.disabled = false; btn.textContent = '立即扫描到期预测'; }
    }
  }

  function prefillPrediction(el) {
    const form = document.getElementById('pred-form');
    if (!form) return;
    const detail = document.getElementById('pred-register');
    if (detail) detail.open = true;
    const set = function (name, value) {
      const f = form.querySelector('[name="' + name + '"]');
      if (f) f.value = value == null ? '' : String(value);
    };
    set('category', el.getAttribute('data-category') || 'other');
    set('target', el.getAttribute('data-target') || '');
    set('source', el.getAttribute('data-source') || 'manual');
    set('stance', el.getAttribute('data-stance') || 'forward');
    set('basis_grade', el.getAttribute('data-grade') || 'C');
    const c = el.getAttribute('data-confidence');
    if (c !== null && c !== '') set('confidence', c);
    const orig = el.getAttribute('data-check-after') || '';
    const base = /^\d{4}-\d{2}-\d{2}$/.test(orig) ? orig : (DATA.meta.today || '');
    set('check_after', shiftDateStr(base, 7));
    set('check_until', ''); set('time_window', ''); set('claim', ''); set('threshold', '');
    set('direction', ''); set('basis', ''); set('falsifiable_if', '');
    form.querySelectorAll('input[name="basis_tags"]').forEach(function (cb) { cb.checked = false; });
    form.querySelectorAll('input[name="horizon_enabled"]').forEach(function (cb) { cb.checked = false; });
    const shadowCb = form.querySelector('[name="generate_shadow"]'); if (shadowCb) shadowCb.checked = true;
    if (detail) detail.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(function () { const f = form.querySelector('[name="claim"]'); if (f) f.focus({ preventScroll: true }); }, 420);
    toast('已带入对象、验证源与建议验证日；请重写「下一注」的判断、依据与证伪条件。');
  }

  function prefillReverse() {
    const form = document.getElementById('pred-form');
    if (!form) return;
    const detail = document.getElementById('pred-register');
    if (detail) detail.open = true;
    const stance = form.querySelector('[name="stance"]'); if (stance) stance.value = 'reverse';
    if (detail) detail.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(function () { const f = form.querySelector('[name="claim"]'); if (f) f.focus({ preventScroll: true }); }, 420);
    toast('已切到「反向预测」立场：写一个你认为不会发生 / 会失败的判断。');
  }

  // ---------- Router / render ----------
  function setTitle(t) { document.title = (t ? t + ' · ' : '') + '企划训练场 A&R Field Notes'; }

  function render(preserveScroll) {
    const route = state.route;
    let html = '';
    let title = '';
    switch (route.name) {
      case 'today': html = renderTodayPage(DATA.digest, { isArchive: false }); title = '今日日报'; break;
      case 'planning': html = renderPlanningPage(); title = '前辈带教'; break;
      case 'issue': html = renderIssue(route.date); title = '往期 · ' + route.date; break;
      case 'charts': html = renderChartsPage(); title = '榜单中心'; break;
      case 'chartlab': html = renderChartLabPage(); title = '榜单分析'; break;
      case 'sony': html = renderSonyPage(); title = '索尼解剖台'; break;
      case 'learn': html = renderLearnPage(); title = '学习库'; break;
      case 'dossier': html = renderDossierPage(); title = '企划档案'; break;
      case 'metrics': html = renderMetricsPage(); title = '指标查询'; break;
      case 'drills': html = renderDrillsPage(); title = '训练卡'; break;
      case 'predictions': html = renderPredictionsPage(); title = '预测回执'; break;
      case 'miss': html = renderMissArchivePage(); title = 'Miss 档案'; break;
      case 'checkins': html = renderCheckinsPage(); title = '每日打卡'; break;
      case 'achievements': html = renderAchievementsPage(); title = '成就'; break;
      case 'weekly': html = renderWeeklyPage(); title = '周复盘'; break;
      case 'archive': html = renderArchivePage(); title = '往期日报'; break;
      case 'sources': html = renderSourcesPage(); title = '数据源'; break;
      default: html = renderTodayPage(DATA.digest, {}); title = '今日日报';
    }
    app.innerHTML = html;
    app.classList.remove('app-loading');
    app.classList.add('app-root');
    renderHeader();
    renderFooter();
    setTitle(title);
    if (preserveScroll) { window.scrollTo(0, window.__preserveY || 0); } else { window.scrollTo(0, 0); }
    afterRender();
  }

  function afterRender() {
    // Keep chart filter state applied after a chart tab render.
    if (state.route.name === 'charts' && document.getElementById('chart-table')) filterChartTable();
    if (state.route.name === 'learn') {
      if (state.learnTab === 'jp' && state.jpQuery) filterGrid('#jp-grid', state.jpQuery);
      if (state.learnTab === 'knowledge' && state.kQuery) filterGrid('#k-grid', state.kQuery);
    }
    if (state.route.name === 'achievements') refreshAchievements();
    if (state.route.name === 'planning') mountPlanningStudio();
  }

  // ---------- Mentor studio (built into this site; loaded on demand) ----------
  let planningStudioPromise = null;
  function renderPlanningPage() {
    return '<div id="planning-root" class="planning-root" aria-live="polite"><div class="ps-loading"><span class="ps-loading-seal">澪</span><strong>正在请澪前辈过来…</strong><span>读取训练档案</span></div></div>';
  }
  function loadPlanningStudio() {
    if (window.PlanningStudio) return Promise.resolve(window.PlanningStudio);
    if (!planningStudioPromise) {
      planningStudioPromise = import('./planning.js').then(function (mod) {
        window.PlanningStudio = mod;
        return mod;
      }).catch(function (err) {
        planningStudioPromise = null;
        throw err;
      });
    }
    return planningStudioPromise;
  }
  // Site-wide: loading the studio data lets the mentor hand over work even while
  // the reader is on another page. Errors here never disturb the normal site.
  function preloadPlanningStudio() {
    if (!window.fetch) return;
    loadPlanningStudio().then(function (mod) {
      if (mod && typeof mod.bootstrap === 'function') mod.bootstrap({ data: DATA, toast: toast });
    }).catch(function () { /* the mentor page loads it on demand with an inline error */ });
  }
  function mountPlanningStudio() {
    const root = document.getElementById('planning-root');
    if (!root) return;
    loadPlanningStudio().then(function (mod) {
      const current = document.getElementById('planning-root');
      if (current && state.route.name === 'planning' && mod && typeof mod.mount === 'function') {
        mod.mount(current, { data: DATA, toast: toast });
      }
    }).catch(function () {
      const current = document.getElementById('planning-root');
      if (current) current.innerHTML = '<div class="empty-box">前辈带教页面没有加载成功。请确认 site/assets/planning.js、planning-engine.js 与 planning-sources.js 已随站点一起部署，然后刷新重试。</div>';
    });
  }

  function softRerender() {
    const y = window.scrollY;
    render(false);
    requestAnimationFrame(function () { window.scrollTo(0, y); });
  }

  // ---------- Practice / progress persistence ----------
  async function savePractice(date, kind, prompt, content, meta) {
    const key = date + '|' + kind;
    meta = meta || (state.logs[key] && state.logs[key].meta) || {};
    state.logs[key] = { content: content, prompt: prompt, updated_at: new Date().toISOString(), meta: meta };
    const local = readLS(LS_LOGS, {});
    local[key] = { content: content, prompt: prompt, updated_at: state.logs[key].updated_at, meta: meta, ts: Date.now() };
    writeLS(LS_LOGS, local);
    let savedServer = false;
    try {
      await api('/api/practice', { date: date, kind: kind, prompt: prompt, content: content, meta: meta });
      savedServer = true;
    } catch (e) { savedServer = false; }
    toast(savedServer ? '已保存到训练档案（SQLite）' : '已保存到本机浏览器（离线模式）');
    return savedServer;
  }

  async function runEditorGrade(wrap, btn, ta, selfAssessment) {
    const answer = ta.value.trim();
    if (!answer) { toast('先写下你的答案，再提交批改'); ta.focus(); return; }
    const date = ta.getAttribute('data-date'), kind = ta.getAttribute('data-kind'), prompt = ta.getAttribute('data-prompt') || '';
    let meta = null;
    try { const raw = ta.getAttribute('data-meta'); if (raw) meta = JSON.parse(raw); } catch (err) { meta = null; }
    btn.disabled = true; btn.textContent = '批改中…';
    const optEl = wrap.querySelector('.self-opt'); if (optEl) optEl.remove();
    try {
      await savePractice(date, kind, prompt, ta.value, meta);
      const res = await api('/api/grade', { date: date, kind: kind, prompt: prompt, answer: ta.value, context: meta || {}, self_assessment: selfAssessment });
      if (!res || !res.review) throw new Error('批改响应为空');
      const rv = res.review;
      rv.self_assessment = rv.self_assessment || selfAssessment;
      persistReview(date, kind, rv);
      const checkEl = wrap.querySelector('[data-self-check]'); if (checkEl) checkEl.remove();
      const mount = wrap.querySelector('[data-review-mount]');
      if (mount) mount.innerHTML = renderReviewHtml(rv, ta.value);
      wrap.classList.add('graded');
      btn.disabled = false; btn.textContent = '重新批改';
      toast('批改完成 · 先看反馈，再改写一句');
      if (mount) setTimeout(function () { mount.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, 100);
    } catch (err) {
      // Public static site has no /api: keep a useful structural self-check offline.
      const rv = localGrade(date, kind, prompt, answer, meta || {});
      rv.self_assessment = selfAssessment;
      persistReview(date, kind, rv);
      const checkEl = wrap.querySelector('[data-self-check]'); if (checkEl) checkEl.remove();
      const mount = wrap.querySelector('[data-review-mount]');
      if (mount) mount.innerHTML = renderReviewHtml(rv, ta.value);
      wrap.classList.add('graded');
      btn.disabled = false; btn.textContent = '重新批改';
      toast('结构自查完成（不计分；AI 批改需连接本地服务）');
      if (mount) setTimeout(function () { mount.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, 100);
    }
  }

  async function toggleLearned(type, id) {
    const cur = (state.progress[type] || {})[id] === 'learned';
    const next = cur ? 'unlearned' : 'learned';
    state.progress[type] = state.progress[type] || {};
    state.progress[type][id] = next;
    const local = readLS(LS_PROG, { jp: {}, knowledge: {} });
    local[type] = local[type] || {};
    local[type][id] = next;
    writeLS(LS_PROG, local);
    let savedServer = false;
    try { await api('/api/progress', { card_type: type, card_id: id, status: next }); savedServer = true; } catch (e) { savedServer = false; }
    // update DOM buttons in place (no full rerender → unsaved textareas are preserved)
    document.querySelectorAll('[data-action="toggle-learned"][data-type="' + type + '"][data-id="' + id + '"]').forEach(function (btn) {
      const on = next === 'learned';
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.textContent = on ? '✓ 已掌握' : '标记已掌握';
      const card = btn.closest('.term-card, .k-card');
      if (card) card.classList.toggle('is-learned', on);
    });
    // update progress bars
    document.querySelectorAll('[data-progress="' + type + '"]').forEach(function (line) {
      const lib = DATA.library || {};
      const items = type === 'jp' ? (lib.jp_terms || []) : (lib.knowledge_cards || []);
      let learned = 0;
      items.forEach(function (it) { if ((state.progress[type] || {})[it.id] === 'learned') learned++; });
      const pct = items.length ? Math.round(learned * 100 / items.length) : 0;
      const i = line.querySelector('.progress-bar i'); if (i) i.style.width = pct + '%';
      const t = line.querySelector('.progress-text'); if (t) t.textContent = (type === 'jp' ? '已掌握' : '已掌握') + ' ' + learned + ' / ' + items.length;
    });
    toast((next === 'learned' ? '已标记为掌握' : '已取消掌握') + (savedServer ? '' : '（离线记录）'));
  }

  function speak(text) {
    if (!text) return;
    if (!('speechSynthesis' in window)) { toast('当前浏览器不支持语音朗读'); return; }
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ja-JP';
      u.rate = 0.9;
      const voices = window.speechSynthesis.getVoices();
      const v = voices.find(function (x) { return x.lang && x.lang.toLowerCase().indexOf('ja') === 0; });
      if (v) u.voice = v;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
      toast('朗读：' + text);
    } catch (e) { toast('朗读不可用'); }
  }

  // ---------- Event delegation ----------
  document.addEventListener('click', function (e) {
    if (!e.target.closest('.nav-group')) {
      document.querySelectorAll('.nav-group[open]').forEach(function (g) { g.open = false; });
    }
    const navSummary = e.target.closest('.nav-group > summary');
    if (navSummary) {
      const current = navSummary.parentElement;
      document.querySelectorAll('.nav-group[open]').forEach(function (g) { if (g !== current) g.open = false; });
      return;
    }
    if (state.notifOpen && !e.target.closest('.notif-panel') && !e.target.closest('[data-action="toggle-notifications"]')) {
      state.notifOpen = false;
      renderHeader();
    }
    const notifLink = e.target.closest('a[data-notif-id]');
    if (notifLink) {
      const id = notifLink.getAttribute('data-notif-id') || '';
      markNotificationRead(id, true);
      // Update the clicked strip/panel item immediately, then refresh the
      // badge without blocking the link's default "open original" action.
      document.querySelectorAll('a[data-notif-id]').forEach(function (node) {
        if (node.getAttribute('data-notif-id') === id) node.classList.add('is-read');
      });
      setTimeout(renderHeader, 0);
    }
    const mentorLink = e.target.closest('a[data-mentor-id]');
    if (mentorLink) {
      const messageId = mentorLink.getAttribute('data-mentor-id') || '';
      if (messageId) {
        // Remember the message before the hash change so the mentor module can
        // open the matching conversation even if it has not loaded yet.
        try { sessionStorage.setItem(LS_MENTOR_OPEN, JSON.stringify({ messageId: messageId, at: new Date().toISOString() })); } catch (err) { /* ignore */ }
        state.notifOpen = false;
        markMentorRead([messageId]);
        renderHeader();
        try { window.dispatchEvent(new CustomEvent('aur:mentor-focus', { detail: { messageId: messageId } })); } catch (err) { /* ignore */ }
      }
    }
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const act = el.getAttribute('data-action');
    if (act === 'toggle-notifications') { state.notifOpen = !state.notifOpen; renderHeader(); return; }
    if (act === 'toggle-notif') { e.preventDefault(); const id = el.getAttribute('data-notif-id') || ''; markNotificationRead(id, isNotifRead({ id: id }) ? false : true); renderHeader(); return; }
    if (act === 'read-all-notifications') { markAllNotificationsRead(); renderHeader(); return; }
    if (act === 'toggle-mentor') { e.preventDefault(); toggleMentorRead(el.getAttribute('data-mentor-id') || ''); return; }
    if (act === 'read-all-mentor') { markMentorRead(); return; }
    if (act === 'toggle-theme') { toggleTheme(); return; }
    if (act === 'goto') {
      e.preventDefault();
      const t = document.getElementById(el.getAttribute('data-target'));
      if (!t) return;
      const more = t.closest ? t.closest('details.today-more') : null;
      if (more && !more.open) {
        more.open = true;
        requestAnimationFrame(function () { t.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
      } else {
        t.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      return;
    }
    if (act === 'print') { e.preventDefault(); window.print(); return; }
    if (act === 'speak') { speak(el.getAttribute('data-text')); return; }
    if (act === 'copy') { const text = el.getAttribute('data-text') || ''; if (navigator.clipboard) { navigator.clipboard.writeText(text).then(function () { toast('已复制到剪贴板'); }, function () { toast('复制失败，请手动选择'); }); } else { toast('复制不可用，请手动选择'); } return; }
    if (act === 'export-dossier') { exportDossierMarkdown(); return; }
    if (act === 'create-prediction') { createPredictionFromForm(document.getElementById('pred-form')); return; }
    if (act === 'resolve-prediction') { resolvePredictionFromForm(el); return; }
    if (act === 'resolve-horizon') { resolveHorizonFromForm(el); return; }
    if (act === 'generate-shadow') { generateShadowFor(el); return; }
    if (act === 'scan-predictions') { scanPredictions(el); return; }
    if (act === 'prefill-prediction') { prefillPrediction(el); return; }
    if (act === 'prefill-reverse') { prefillReverse(); return; }
    if (act === 'checkin') { doCheckin(el); return; }
    if (act === 'undo-checkin') { undoCheckin(el); return; }
    if (act === 'set-checkin-month') { state.checkinMonth = el.getAttribute('data-month') || 'all'; const y = window.scrollY; render(false); requestAnimationFrame(function () { window.scrollTo(0, y); }); return; }
    if (act === 'set-pred-month') { state.predMonth = el.getAttribute('data-month') || 'all'; const y = window.scrollY; render(false); requestAnimationFrame(function () { window.scrollTo(0, y); }); return; }
    if (act === 'save') {
      const wrap = el.closest('.editor'); if (!wrap) return;
      const ta = wrap.querySelector('textarea[data-editor]'); if (!ta) return;
      el.disabled = true; el.textContent = '保存中…';
      let meta = null;
      try { const raw = ta.getAttribute('data-meta'); if (raw) meta = JSON.parse(raw); } catch (err) { meta = null; }
      savePractice(ta.getAttribute('data-date'), ta.getAttribute('data-kind'), ta.getAttribute('data-prompt'), ta.value, meta).then(function () {
        wrap.classList.add('saved'); el.disabled = false; el.textContent = '✓ 已保存';
        setTimeout(function () { el.textContent = '更新保存'; }, 1600);
      });
      return;
    }
    if (act === 'save-checklist') {
      const wrap = el.closest('.promo-checklist'); if (!wrap) return;
      const date = wrap.getAttribute('data-checklist-date') || '';
      const kind = wrap.getAttribute('data-checklist-kind') || 'promo_checklist';
      const checked = Array.from(wrap.querySelectorAll('input[data-checklist-item]:checked')).map(function (x) { return x.value; });
      el.disabled = true; el.textContent = '保存中…';
      savePractice(date, kind, '宣发物料 checklist', JSON.stringify({ checked: checked }), { source: 'promo_checklist' }).then(function () {
        el.disabled = false; el.textContent = '已保存';
        const count = wrap.querySelector('.char-count'); if (count) count.textContent = checked.length + ' / ' + wrap.querySelectorAll('input[data-checklist-item]').length + ' 项已勾选';
        setTimeout(function () { el.textContent = '更新勾选'; }, 1500);
      });
      return;
    }
    if (act === 'review-prev' || act === 'review-next') {
      const card = el.closest('.answer-review'); if (!card) return;
      const panels = Array.from(card.querySelectorAll('[data-step-panel]'));
      if (!panels.length) return;
      let cur = panels.findIndex(function (p) { return !p.hidden; });
      if (cur < 0) cur = 0;
      const next = act === 'review-next' ? Math.min(panels.length - 1, cur + 1) : Math.max(0, cur - 1);
      panels.forEach(function (p, i) { p.hidden = i !== next; });
      card.setAttribute('data-step', String(next));
      card.querySelectorAll('[data-step-dot]').forEach(function (d, i) {
        d.classList.toggle('is-cur', i === next);
        d.classList.toggle('is-done', i < next);
      });
      const label = card.querySelector('[data-step-label]');
      if (label) label.textContent = '第 ' + (next + 1) + ' / ' + REVIEW_STEPS.length + ' 步 · ' + REVIEW_STEPS[next];
      const prev = card.querySelector('[data-action="review-prev"]'); if (prev) prev.hidden = next === 0;
      const nextBtn = card.querySelector('[data-action="review-next"]');
      if (nextBtn) {
        nextBtn.hidden = next === panels.length - 1;
        nextBtn.textContent = next === 0 ? '下一步：只挑一处改' : '下一步：看具体动作';
      }
      if (panels[next]) panels[next].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    if (act === 'save-fix') {
      const wrap = el.closest('.ar-fix'); if (!wrap) return;
      const input = wrap.querySelector('.ar-fix-input'); if (!input) return;
      const text = input.value.trim();
      if (!text) { toast('先写一句追加作答或改错'); input.focus(); return; }
      const date = wrap.getAttribute('data-fix-date') || '';
      const kind = wrap.getAttribute('data-fix-kind') || '';
      const rv = state.reviews[reviewKey(date, kind)];
      if (!rv) { toast('还没有批改记录，请先点「批改 · 校准」'); return; }
      const fixedAt = localIsoNow();
      rv.fix_note = text; rv.fixed_at = fixedAt;
      rv.fix_check = {}; rv.fix_checked_at = '';
      persistReview(date, kind, rv);
      el.disabled = true; el.textContent = '保存中…';
      const status = wrap.querySelector('[data-fix-status]');
      const checkBox = wrap.querySelector('[data-fix-check]');
      if (checkBox) checkBox.innerHTML = '';
      const labelFor = function () {
        return rv.id ? (rv.fix_note ? '更新改写并复核' : '保存并复核') : (rv.fix_note ? '更新改写' : '保存改写');
      };
      const finish = function (serverSaved) {
        if (status) status.textContent = '已保存于 ' + fmtShort(fixedAt);
        toast(serverSaved ? '这一句已写入批改记录' : '这一句已保存在本机浏览器');
        if (!rv.id || !serverSaved) {
          if (checkBox && rv.id) checkBox.innerHTML = '<p class="fix-check-note">保存未到达本地服务，这次没有复核；改写已留在本机。</p>';
          el.disabled = false; el.textContent = labelFor();
          return;
        }
        el.disabled = true; el.textContent = '复核中…';
        if (checkBox) checkBox.innerHTML = '<p class="fix-check-note">正在只复核这一句…</p>';
        api('/api/review_fix_check', { id: rv.id }).then(function (res2) {
          if (res2 && res2.review) {
            rv.fix_check = res2.review.fix_check || {};
            rv.fix_checked_at = res2.review.fix_checked_at || '';
            persistReview(date, kind, rv);
          }
          if (checkBox) checkBox.innerHTML = renderFixCheckHtml(rv.fix_check);
          el.disabled = false; el.textContent = labelFor();
          toast('这一句已保存并复核');
        }).catch(function () {
          if (checkBox) checkBox.innerHTML = '<p class="fix-check-note">复核暂不可用，但改写已保存。</p>';
          el.disabled = false; el.textContent = labelFor();
        });
      };
      if (rv.id) {
        api('/api/review_fix', { id: rv.id, fix_note: text }).then(function (res) {
          if (res && res.review && res.review.fixed_at) {
            rv.fixed_at = res.review.fixed_at;
            persistReview(date, kind, rv);
          }
          finish(true);
        }).catch(function () { finish(false); });
      } else {
        finish(false);
      }
      return;
    }
    if (act === 'self-cancel') {
      const checkEl = el.closest('[data-self-check]'); if (checkEl) checkEl.remove();
      const opt = el.closest('.self-opt'); if (opt) opt.remove();
      return;
    }
    if (act === 'self-submit' || act === 'self-skip') {
      const checkEl = el.closest('[data-self-check]'); if (!checkEl || el.disabled) return;
      const wrap = checkEl.closest('.editor'); if (!wrap) return;
      const btn = wrap.querySelector('[data-action="grade"]');
      const ta = wrap.querySelector('textarea[data-editor]'); if (!btn || !ta) return;
      if (!ta.value.trim()) { toast('先写下你的答案，再提交批改'); ta.focus(); return; }
      const selfAssessment = act === 'self-skip' ? { skipped: true, checks: {}, focus: '', note: '' } : collectSelfAssessment(checkEl);
      el.disabled = true; el.textContent = '批改中…';
      runEditorGrade(wrap, btn, ta, selfAssessment);
      return;
    }
    if (act === 'grade') {
      const wrap = el.closest('.editor'); if (!wrap) return;
      const ta = wrap.querySelector('textarea[data-editor]'); if (!ta) return;
      const answer = ta.value.trim();
      if (!answer) { toast('先写下你的答案，再提交批改'); ta.focus(); return; }
      const optional = wrap.querySelector('.self-opt'); if (optional) optional.remove();
      runEditorGrade(wrap, el, ta, { skipped: true, checks: {}, focus: '', note: '' });
      return;
    }
    if (act === 'toggle-learned') { toggleLearned(el.getAttribute('data-type'), el.getAttribute('data-id')); return; }
    if (act === 'set-chart') { state.chartKey = el.getAttribute('data-key'); state.chartQuery = ''; state.chartSonyOnly = false; render(false); return; }
    if (act === 'toggle-sony-filter') { state.chartSonyOnly = !state.chartSonyOnly; el.classList.toggle('is-active', state.chartSonyOnly); el.setAttribute('aria-pressed', state.chartSonyOnly ? 'true' : 'false'); filterChartTable(); return; }
    if (act === 'set-learn-tab') { state.learnTab = el.getAttribute('data-tab'); state.jpQuery = ''; state.kQuery = ''; render(false); return; }
    if (act === 'set-layer') { state.kLayer = parseInt(el.getAttribute('data-layer'), 10) || 0; const y = window.scrollY; render(false); requestAnimationFrame(function () { window.scrollTo(0, y); }); return; }
    if (act === 'set-extype') { state.exType = el.getAttribute('data-type') || ''; const y = window.scrollY; render(false); requestAnimationFrame(function () { window.scrollTo(0, y); }); return; }
    if (act === 'set-eventtype') { state.eventType = el.getAttribute('data-type') || 'all'; const y = window.scrollY; render(false); requestAnimationFrame(function () { window.scrollTo(0, y); }); return; }
  });

  document.addEventListener('input', function (e) {
    const t = e.target;
    if (t.matches('[data-editor]')) {
      const wrap = t.closest('.editor');
      if (wrap) { const c = wrap.querySelector('.char-count'); if (c) c.textContent = t.value.length + ' 字'; wrap.classList.remove('saved'); }
      return;
    }
    if (t.matches('[data-chart-search]')) { state.chartQuery = t.value; filterChartTable(); return; }
    if (t.matches('[data-jp-search]')) { state.jpQuery = t.value; filterGrid('#jp-grid', t.value); return; }
    if (t.matches('[data-k-search]')) { state.kQuery = t.value; filterGrid('#k-grid', t.value); return; }
  });

  document.addEventListener('change', function (e) {
    const t = e.target;
    if (!t || !t.matches || !t.matches('.ar-todo-check')) return;
    const card = t.closest('.answer-review'); if (!card) return;
    const date = card.getAttribute('data-review-date') || '';
    const kind = card.getAttribute('data-review-kind') || '';
    const rv = state.reviews[reviewKey(date, kind)]; if (!rv) return;
    const idx = parseInt(t.getAttribute('data-todo-idx'), 10); if (isNaN(idx)) return;
    const all = readLS(LS_TODOS, {});
    const key = reviewTodoKey(rv);
    let done = Array.isArray(all[key]) ? all[key].slice() : [];
    if (t.checked) { if (done.indexOf(idx) < 0) done.push(idx); } else { done = done.filter(function (x) { return x !== idx; }); }
    all[key] = done;
    writeLS(LS_TODOS, all);
    const li = t.closest('.ar-todo'); if (li) li.classList.toggle('is-done', t.checked);
  });

  document.addEventListener('submit', function (e) {
    if (e.target && e.target.id === 'pred-form') {
      e.preventDefault();
      createPredictionFromForm(e.target);
    }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      document.querySelectorAll('.nav-group[open]').forEach(function (g) { g.open = false; });
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && e.target && e.target.matches && e.target.matches('textarea[data-editor], textarea.ar-fix-input')) {
      e.preventDefault();
      if (e.target.matches('textarea.ar-fix-input')) {
        const fix = e.target.closest('.ar-fix'); const fixBtn = fix && fix.querySelector('[data-action="save-fix"]'); if (fixBtn) fixBtn.click();
        return;
      }
      const wrap = e.target.closest('.editor'); if (!wrap) return;
      const btn = wrap.querySelector('[data-action="save"]'); if (btn) btn.click();
    }
  });

  // ---------- Active study-time tracker ----------
  const STUDY_TICK_MS = 15000;
  const STUDY_IDLE_MS = 120000;
  const STUDY_FLUSH_AT = 30;
  let studyPendingSeconds = 0;
  let studyLastTick = Date.now();
  let studyLastActivity = Date.now();

  function markStudyActivity() { studyLastActivity = Date.now(); }

  function flushStudyTime(useBeacon) {
    if (!DATA || !DATA.meta || DATA.meta.public_mode) return;
    const seconds = Math.min(300, Math.floor(studyPendingSeconds));
    if (seconds <= 0) return;
    studyPendingSeconds -= seconds;
    if (useBeacon && navigator.sendBeacon) {
      try {
        const blob = new Blob([JSON.stringify({ seconds: seconds })], { type: 'application/json' });
        if (navigator.sendBeacon('/api/study_time', blob)) return;
      } catch (e) { /* fall through to fetch */ }
    }
    api('/api/study_time', { seconds: seconds }).then(function (res) {
      if (res && res.achievements) refreshAchievementViews(res.achievements);
    }).catch(function () {
      studyPendingSeconds = Math.min(300, studyPendingSeconds + seconds);
    });
  }

  function initStudyTimer() {
    if (!DATA || !DATA.meta || DATA.meta.public_mode) return;
    ['pointerdown', 'pointermove', 'keydown', 'scroll', 'touchstart'].forEach(function (ev) {
      window.addEventListener(ev, markStudyActivity, { passive: true });
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') flushStudyTime(true);
      else markStudyActivity();
      studyLastTick = Date.now();
    });
    window.addEventListener('pagehide', function () { flushStudyTime(true); });
    setInterval(function () {
      const now = Date.now();
      const elapsed = Math.max(0, Math.min(STUDY_TICK_MS, now - studyLastTick)) / 1000;
      if (document.visibilityState === 'visible' && (now - studyLastActivity) <= STUDY_IDLE_MS) {
        studyPendingSeconds += elapsed;
      }
      studyLastTick = now;
      if (studyPendingSeconds >= STUDY_FLUSH_AT) flushStudyTime(false);
    }, STUDY_TICK_MS);
  }

  window.addEventListener('hashchange', function () {
    state.route = parseRoute();
    state.notifOpen = false;
    render(false);
  });

  // ---------- boot ----------
  (function boot() {
    const savedTheme = readLS(LS_THEME, 'light');
    applyTheme(savedTheme === 'dark' ? 'dark' : 'light');
    initStudyTimer();
    render(false);
    if (state.route.name !== 'planning') setTimeout(preloadPlanningStudio, 1100);
    let flash = '';
    try { flash = sessionStorage.getItem('aur_flash_v1') || ''; if (flash) sessionStorage.removeItem('aur_flash_v1'); } catch (e) { /* ignore */ }
    const unread = notifUnreadCount();
    if (flash) setTimeout(function () { toast(flash); }, 250);
    else if (unread > 0) setTimeout(function () { toast('有 ' + unread + ' 条新音乐快讯，点击右上角铃铛查看'); }, 900);
  })();
})();
