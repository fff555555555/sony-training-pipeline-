/**
 * Dependency-free backend-logic check for the built-in mentor studio.
 * Run from the repository root: node scripts/check_planning.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

globalThis.window = { __SITE_DATA__: JSON.parse(fs.readFileSync('site/data.json', 'utf8')) };
const E = await import(pathToFileURL(path.resolve('web/planning-engine.js')).href);
const S = await import(pathToFileURL(path.resolve('web/planning-sources.js')).href);
const assert = (condition, message) => { if (!condition) throw new Error(message); };
// Fixed clock: the simulation RNG is seeded from timestamps, so this keeps the check deterministic.
const now = Date.parse('2026-12-30T12:00:00+08:00');
let state = E.createInitialState(now);
const act = (op, body = {}) => {
  const result = E.handleAction(state, { op, ...body }, now);
  state = result.state;
  return result.result;
};

assert(S.NEWS.length >= 10, 'news feed expected from site data');
assert(S.RULES.length >= 15, 'rule cards expected');
assert(S.SOURCES.every(item => typeof item.name === 'string'), 'sources must have names');
assert(S.NEWS.every(item => S.SOURCE_BY_ID[item.sourceId]), 'every news item needs its source');
assert(S.NEWS.every(item => S.DIRECTION_BY_ID[item.directionId]), 'every news item needs a direction');
assert(Object.keys(S.DIRECTION_BY_ID).length === 4, 'four learning tracks expected');

act('saveProfile', { profile: { directionId: 'promotion', roleId: 'promo', levelId: 'starter', weeklyHours: 5 } });
act('setStyle', { styleId: 'director' });
assert(state.conversation.length === 5, 'onboarding sequence expected after profile save');
assert(state.conversation.every(item => item.tag === 'welcome' && item.event === false), 'onboarding should be welcome-tagged and not enter the work inbox');
assert(state.conversation[0].text.includes('欢迎'), 'first onboarding message should greet the new colleague');
assert(state.conversation[2].text.includes('宣伝与数字') && state.conversation[2].text.includes('宣伝企划') && state.conversation[2].text.includes('5 小时'), 'onboarding should reflect the chosen profile');
assert(state.meta.onboardingAt, 'onboarding delivery should be recorded');

const news = S.NEWS.find(item => item.directionId === 'promotion');
const task = act('newsToTask', { newsId: news.id, kind: 'campaign' }).task;
assert(task.sourceSnapshot && task.sourceSnapshot.title === news.title, 'task should keep a source snapshot');
act('addTodo', { taskId: task.id, text: '补一个可验证指标' });
act('toggleTodo', { taskId: task.id, todoId: state.tasks[0].todos[0].id, done: true });
act('splitTask', { taskId: task.id });
assert(state.tasks[0].todos.some(item => item.todoKind === 'split'), 'split todos expected');

const workbench = {
  research: '公开来源与日期：站内 2026-12-29 的公开报道列出三条事实，其中数据口径仍需判断与核对，并写清出处。',
  insight: '目标听众是通勤时用流媒体歌单发现新歌的年轻人；场景是地铁，痛点是不知道该先听哪一首，动机来自一个具体情绪。',
  proposal: '目标是提升收藏率与完播率；策略聚焦短视频与歌单，取舍是不做线下广告；核心创意主张围绕通勤场景，并用预算与指标约束节奏。',
  deliverable: '排期四周，负责人、里程碑、预算和最大风险都写清；验收标准为收藏率与完播率，执行中每周复盘，并列出所有来源、日期与口径。',
};
act('saveWorkbench', { taskId: task.id, workbench });
const pending = act('submitWork', { taskId: task.id, role: 'boss' }).pending;
assert(pending.questions.length === 3, 'defense should have three questions');
const answers = pending.questions.map((_, index) => '我依据公开来源的数据与事实，因为预算有限所以优先验证收藏率和完播率，设置对照验证假设，并说明风险与取舍，这是第' + (index + 1) + '题的回应。');
const review = act('defendWork', { taskId: task.id, answers }).review;
assert(review.total > 0 && typeof review.passed === 'boolean', 'review should be scored');
assert(state.tasks.find(item => item.id === task.id).versions.length === 1, 'defense should save a version');

const quizRule = S.RULES[0];
act('quizAnswer', { cardId: quizRule.id, option: (quizRule.quiz.answer + 1) % 4, review: false });
assert(state.quiz.wrong[quizRule.id], 'wrong answer should enter spaced review');
const quizResult = act('quizAnswer', { cardId: quizRule.id, option: quizRule.quiz.answer, review: true });
assert(quizResult.correct && state.quiz.wrong[quizRule.id].reviewCount === 1, 'correct review should advance interval');

const topic = act('addTopic', { newsId: news.id, note: '观察 UGC 承接' }).topic;
assert(topic.newsSnapshot, 'topics should keep a snapshot');
const topicTask = act('topicToTask', { topicId: topic.id, kind: 'launch' }).task;
const requested = Date.parse(state.tasks.find(item => item.id === topicTask.id).dueAt) + 5 * 86400000;
const negotiation = act('negotiateDue', { taskId: topicTask.id, dueAt: new Date(requested).toISOString(), reason: '需要额外时间核对公开数据与来源口径' }).negotiation;
assert(negotiation && ['accepted', 'countered', 'declined'].includes(negotiation.status), 'negotiation response expected');
if (negotiation.status === 'countered') {
  act('acceptCounter', { taskId: topicTask.id, negotiationId: negotiation.id });
  assert(Date.parse(state.tasks.find(item => item.id === topicTask.id).dueAt) !== Date.parse(topicTask.dueAt), 'counter DDL should apply');
}

const stood = act('standup', { yesterday: '读完来源', today: '完成洞察', blockers: '时间有点散' }).standup;
assert(stood.reply && stood.reply.length > 20, 'standup should receive a mentor reply');
const savedWeek = act('weeklyReview', { wins: '完成一版', blockers: '指标还不够清楚', nextWeek: '补一组对照' }).weeklyReview;
assert(savedWeek.weekKey === E.weekKeyOf(now), 'weekly review should be saved for this week');
const chat = act('chat', { text: '下一步先做什么' });
assert(chat.mentorMessage && chat.mentorMessage.role === 'mentor', 'mentor reply expected');
act('replaceMentorReply', { messageId: chat.mentorMessage.id, text: 'AI 补充：先完成下一项待办。' });
assert(state.conversation.slice(-1)[0].text.startsWith('AI 补充'), 'AI replacement should update the mentor message');

const view = E.buildView(state, now);
assert(view.capacity.weeks.length === 3, 'capacity should cover three weeks');
assert(view.weekly.submissions >= 1, 'weekly report should count reviews');

// Simulate tomorrow's feed dropping today's news id: saved tasks and topics must retain their source snapshots.
const stale = JSON.parse(JSON.stringify(state));
stale.tasks[0].sourceNewsId = 'gone-news';
stale.tasks[0].sourceSnapshot = { ...stale.tasks[0].sourceSnapshot, id: 'gone-news', title: '旧动态快照' };
stale.topics.push({
  id: 'tp-stale', newsId: 'gone-news', note: '', createdAt: new Date(now).toISOString(), convertedTaskId: null,
  newsSnapshot: { id: 'gone-news', title: '旧动态快照', summary: '摘要', impact: '影响', actions: ['动作'], date: '2026-12-01', directionId: 'release', suggestedKind: 'campaign' },
});
stale.meta.nextTopicSeq = Math.max(Number(stale.meta.nextTopicSeq) || 1, 100);
const reparsed = E.parsePersistedState(stale);
assert(reparsed.tasks[0].sourceSnapshot && reparsed.tasks[0].sourceSnapshot.title === '旧动态快照', 'old task source must survive feed changes');
assert(reparsed.topics.some(item => item.id === 'tp-stale'), 'old topic must survive feed changes');
const converted = E.handleAction(reparsed, { op: 'topicToTask', topicId: 'tp-stale', kind: 'campaign' }, now + 1000);
assert(converted.result.task.sourceSnapshot.title === '旧动态快照', 'stale topic should still convert to a task');

// ---------------------------------------------------------------------------
// Natural work handover simulation
// ---------------------------------------------------------------------------
let sim = E.createInitialState(now);
const simAct = (op, body = {}, t = now) => {
  const output = E.handleAction(sim, { op, ...body }, t);
  sim = output.state;
  return output.result;
};
simAct('saveProfile', { profile: { directionId: 'promotion', roleId: 'promo', levelId: 'practitioner', weeklyHours: 6 } });
const firstHandover = E.nextHandoverAt(sim);
assert(Number.isFinite(firstHandover), 'a handover should be scheduled after setup');
assert(firstHandover - now >= 6 * 3600000 && firstHandover - now <= 72 * 3600000, 'standard handover gap should be 6–72h');
assert(simAct('simulationTick', { manual: false }).ran === false, 'automatic tick must wait for its due time');

const handoverRequest = simAct('chat', { text: '现在有新交接吗？' }, now + 1000);
assert(handoverRequest.handover && handoverRequest.handover.ran, 'chat handover request should run immediately');
assert(handoverRequest.mentorMessage.tag === 'handover', 'empty desk should receive a real new task');
assert(handoverRequest.mentorMessage.event === true, 'proactive handover messages should be marked as inbox events');
assert(sim.tasks.length === 1, 'proactive handover should create a task');
assert(sim.simulation.seq === 1 && sim.simulation.lastKind === 'handover', 'simulation sequence should advance');

// AI rewrites the follow-up prompt, so follow-up state must live in the engine rather than in message text.
const ask = simAct('chat', { text: 'DDL 来不及了，我想申请改期' }, now + 2000);
assert(sim.pendingDue && sim.pendingDue.mode === 'ask', 'asking for a date should persist a pending DDL question');
simAct('replaceMentorReply', { messageId: ask.mentorMessage.id, text: '要改到什么时候？回我具体日期。', ai: true }, now + 2100);
const beforeDue = sim.tasks[0].dueAt;
const firstDate = simAct('chat', { text: '1 月 9 日 21:00' }, now + 3000);
assert(sim.tasks[0].dueAt !== beforeDue, 'short date reply should change the DDL even after AI rewrote the prompt');
assert(firstDate.mentorMessage.text.includes('可以') || firstDate.mentorMessage.text.includes('折中'), 'date reply should be a real negotiation answer');
assert(sim.pendingDue === null, 'accepted extension should clear pendingDue');

const counterAsk = simAct('chat', { text: '延到1月20日' }, now + 4000);
assert(counterAsk.mentorMessage && sim.pendingDue && sim.pendingDue.mode === 'counter', 'short reason + long extension should produce a counter');
simAct('replaceMentorReply', { messageId: counterAsk.mentorMessage.id, text: '我只能给到更小的调整，你看行不行。', ai: true }, now + 4100);
simAct('chat', { text: '好，就按这个日期' }, now + 5000);
const latestNegotiation = sim.tasks[0].negotiation.slice(-1)[0];
assert(latestNegotiation.status === 'accepted' && latestNegotiation.accepted === true, 'short acceptance should still confirm the counter');
assert(sim.pendingDue === null, 'accepting a counter should clear pendingDue');

const progressReply = simAct('chat', { text: '汇报一下当前进度' }, now + 6000).mentorMessage;
assert(progressReply.tag === 'progress', 'progress report intent');
assert(progressReply.event === false, 'user-requested chat replies should not enter the work inbox');
const demoReply = simAct('chat', { text: '这个地方没思路，先示范一下' }, now + 7000).mentorMessage;
assert(demoReply.tag === 'demo', 'demo intent');
assert(demoReply.event === false, 'requested demo replies should not be inbox events');
assert(sim.tasks[0].dueAt !== beforeDue, 'task DDL should hold the negotiated value');

// Walk forward with manual ticks to exercise pressure/scope/demo/checkin variety and scheduling bounds.
const kinds = new Set();
let cursor = now + 8000;
for (let i = 0; i < 14; i += 1) {
  cursor += 4 * 3600000;
  const tick = simAct('simulationTick', { manual: true }, cursor);
  if (!tick.ran) continue;
  kinds.add(tick.kind);
  const gap = Date.parse(tick.nextAt) - cursor;
  assert(gap >= 6 * 3600000 && gap <= 72 * 3600000, 'next standard handover should stay within 6–72h');
}
assert(kinds.has('handover') && kinds.has('pressure') && kinds.has('demo') && kinds.has('checkin'), 'all handover event types should occur: ' + [...kinds].join(','));
const changedTask = sim.tasks.find(item => item.changes.length > 0);
const decisionTask = sim.tasks.find(item => item.decisions.length > 0);
assert(changedTask || decisionTask, 'pressure events should leave a real trace on a task (change, added todo or tradeoff decision)');
if (changedTask) {
  assert(changedTask.todos.some(item => item.todoKind === 'change') || changedTask.changes.some(change => change.kind === 'expedite'), 'pressure should add a requirement or move a DDL');
}
if (decisionTask) {
  assert(decisionTask.decisions.some(item => ['open', 'resolved'].includes(item.status) && item.proposedDueAt), 'tradeoff decisions should carry a proposed date');
}
assert(sim.conversation.some(message => message.role === 'colleague' && message.tag === 'pressure' && message.sender), 'colleagues should sometimes speak directly instead of being relayed');
const checkin = sim.tasks.length ? sim.tasks[0] : null;
assert(checkin && sim.conversation.some(message => ['handover', 'checkin', 'pressure', 'demo'].includes(message.tag)), 'handover conversations should keep typed event tags');

// Pause / resume / pacing.
const paused = simAct('setSimulation', { enabled: false, pace: 'standard' }, cursor + 1000);
assert(paused.simulation.enabled === false && !paused.simulation.nextAt, 'paused simulation should have no next due time');
assert(E.nextHandoverAt(sim) === null, 'paused simulation should return null next time');
assert(simAct('simulationTick', { manual: false }, cursor + 2000).ran === false, 'paused automatic tick must not run');
const busy = simAct('setSimulation', { enabled: true, pace: 'busy' }, cursor + 3000);
assert(busy.simulation.enabled && busy.simulation.pace === 'busy' && busy.simulation.nextAt, 'resumed busy pace should be scheduled');
const busyGap = Date.parse(busy.simulation.nextAt) - (cursor + 3000);
assert(busyGap >= 3 * 3600000 && busyGap <= 24 * 3600000, 'busy gap should be 3–24h');

const reparsedSim = E.parsePersistedState(JSON.parse(JSON.stringify(sim)));
assert(reparsedSim.simulation.pace === 'busy', 'simulation preferences should survive reload');
assert(reparsedSim.tasks.every(item => Array.isArray(item.changes)), 'task change logs should survive reload');
assert(reparsedSim.conversation.every(item => typeof item.event === 'boolean'), 'message event flags should survive reload');
assert(reparsedSim.conversation.some(item => item.event === true && ['handover', 'checkin', 'pressure', 'demo'].includes(item.tag)), 'handover event markers should survive reload for the site inbox');
assert(reparsedSim.conversation.some(item => item.role === 'colleague' && item.sender), 'direct colleague messages should survive reload');
assert(reparsedSim.meta.onboardingAt, 'onboarding marker should survive reload');


// One-time onboarding migration for an existing profile, and the offline first-day reply.
let legacy = E.createInitialState(now);
legacy = E.handleAction(legacy, { op: 'saveProfile', profile: { directionId: 'release', roleId: 'ar', levelId: 'starter', weeklyHours: 4 } }, now).state;
legacy.meta.onboardingAt = null;
legacy.conversation = [{ id: 'msg-1', role: 'mentor', text: '旧版欢迎语', at: new Date(now).toISOString(), tag: 'welcome', ai: false, event: false, sourceIds: [] }];
legacy.meta.nextMessageSeq = 2;
const migrated = E.handleAction(legacy, { op: 'onboardingIntro' }, now + 1000);
assert(migrated.result.onboarding.length === 5, 'legacy profile should receive the five onboarding messages');
assert(migrated.state.conversation.length === 5 && migrated.state.conversation[0].text !== '旧版欢迎语', 'the old single welcome should be replaced instead of duplicated');
const secondIntro = E.handleAction(migrated.state, { op: 'onboardingIntro' }, now + 2000);
assert(secondIntro.result.skipped === true, 'onboarding should only migrate once');
const introReply = E.handleAction(migrated.state, { op: 'chat', text: '我之前在社团做过演出宣传，想试试企划' }, now + 3000);
assert(introReply.result.mentorMessage.text.includes('谢谢你愿意说这些'), 'a personal onboarding reply should get a human first-day answer when AI is offline');

// ---------------------------------------------------------------------------
// Selected extensions: mentee memory, first week, tradeoffs, interviews, style
// ---------------------------------------------------------------------------
let fw = E.createInitialState(now);
const fwAct = (op, body = {}, t = now) => {
  const output = E.handleAction(fw, { op, ...body }, t);
  fw = output.state;
  return output.result;
};
fwAct('saveProfile', { profile: { directionId: 'promotion', roleId: 'promo', levelId: 'starter', weeklyHours: 5 } }, now);
fwAct('setStyle', { styleId: 'coach' }, now + 10);
assert(fw.firstWeek && fw.firstWeek.active, 'a new profile should start the first week');

// Quick prompts during the first week must guide the new-hire steps, not be remembered as personal notes.
let quickState = E.handleAction(E.createInitialState(now), { op: 'saveProfile', profile: { directionId: 'promotion', roleId: 'promo', levelId: 'starter', weeklyHours: 5 } }, now).state;
quickState = E.handleAction(quickState, { op: 'chat', text: '下一步先做什么' }, now + 1000).state;
assert(quickState.mentee.notes.length === 0, 'command-like quick prompts must not be captured as mentee notes');
assert(quickState.conversation.slice(-1)[0].text.includes('新人周先不急着领大题'), 'first-week quick guidance should point to the shadow exercise, not a full task');

const introNote = fwAct('chat', { text: '我之前在社团做过演出宣传，想试试企划' }, now + 2000);
assert(fw.mentee.notes.length === 1 && fw.mentee.notes[0].source === 'onboarding', 'the onboarding answer should be remembered verbatim');
assert(introNote.mentorMessage.text.includes('小档案'), 'the offline onboarding reply should acknowledge the note');
const shadowIssued = fwAct('startShadow', {}, now + 3000);
assert(fw.firstWeek.shadow.status === 'issued' && shadowIssued.mentorMessage.tag === 'firstweek', 'a shadow exercise should be issued');
const shadowAnswer = '事实一：Billboard JAPAN 在 2026-12-29 报道了这首歌的播放数据（来源：Billboard JAPAN）。事实二：同一篇报道提到全曲解禁后的增长。事实三：相关短视频仍在传播。我的判断是：这次增长来自全曲解禁后的使用场景，而不是单次曝光。我还想核实：播放增长是否集中在某个平台。';
const shadowReply = fwAct('chat', { text: shadowAnswer }, now + 4000);
assert(fw.firstWeek.shadow.status === 'done' && fw.firstWeek.shadow.answer, 'a substantive reply should complete the shadow exercise');
assert(shadowReply.mentorMessage.text.includes('不评分'), 'offline shadow feedback should stay light and ungraded');
const firstTask = fwAct('firstWeekTask', {}, now + 5000);
assert(firstTask.task.kind === 'topic' && fw.firstWeek.mini.status === 'issued', 'the first-week deliverable should be a short topic practice');
const fwTask = fw.tasks.find(item => item.id === firstTask.taskId);
fwAct('saveWorkbench', { taskId: fwTask.id, workbench }, now + 6000);
const fwPending = fwAct('submitWork', { taskId: fwTask.id, role: 'reviewer' }, now + 7000).pending;
const fwAnswers = fwPending.questions.map((_, index) => answers[index] || '这是第 ' + (index + 1) + ' 题的回应，有公开来源、判断与取舍。');
const fwReview = fwAct('defendWork', { taskId: fwTask.id, answers: fwAnswers }, now + 8000).review;
assert(fwReview.passed, 'the first-week topic should pass with the test workbench');
assert(!fw.firstWeek.active && fw.firstWeek.finishReason === 'mini', 'passing the mini deliverable should end the first week');
assert(fw.conversation.some(message => message.tag === 'firstweek' && message.text.includes('新人第一周就到这里')), 'the first-week recap should be recorded');

const interview = fwAct('startInterview', { taskId: fwTask.id }, now + 9000).interview;
assert(interview.active && interview.questions.length === 5, 'an interview should start with five questions');
const interviewAnswers = [
  '我做的是一份宣伝与数字方向的选题速练，给通勤时听流媒体的听众看，先让人记住一个场景。',
  '最关键的依据是 Billboard JAPAN 2026-12-29 的公开报道；如果口径不成立，我会先换数据再改角度。',
  '当时我先保首版时间，砍掉次要渠道，因为首发窗口更重要。',
  '如果预算减半，我先保短视频和歌单，砍掉线下投放，用收藏率验证。',
  '我想问团队现在最看重哪个指标，以及新人最容易忽略什么。',
];
interviewAnswers.forEach((text, index) => fwAct('answerInterview', { answer: text }, now + 10000 + index * 1000));
assert(!fw.interview.active && fw.interview.answers.length === 5 && fw.interview.feedback.includes('5 题答完了'), 'five interview answers should produce a local recap');
assert(fw.conversation.some(message => message.tag === 'interview'), 'the interview recap should be written to the conversation');

const dTaskId = fwAct('assignTask', { kind: 'campaign' }, now + 20000).taskId;
let dTask = fw.tasks.find(item => item.id === dTaskId);
const oldDue = new Date(now + 4 * 86400000).toISOString();
const proposedDue = new Date(now + 2 * 86400000).toISOString();
const compromiseDue = new Date(now + 3 * 86400000).toISOString();
dTask.dueAt = oldDue;
dTask.decisions.push({
  id: 'dec-test-1', at: new Date(now + 20000).toISOString(), by: '客户 · 佐藤', text: '客户想提前，但预算和工时不变。',
  beforeDueAt: oldDue, proposedDueAt: proposedDue, compromiseDueAt: compromiseDue,
  status: 'open', chosen: null, reason: '', chosenAt: null,
});
const decision = fwAct('decideTradeoff', { taskId: dTaskId, decisionId: 'dec-test-1', optionId: 'accept', reason: '先保首发窗口，内部重排排期' }, now + 21000).decision;
dTask = fw.tasks.find(item => item.id === dTaskId);
assert(decision.status === 'resolved' && decision.chosen === 'accept' && dTask.dueAt === proposedDue, 'accepting the client date should move the real DDL');
assert(dTask.changes.some(change => change.kind === 'expedite' && change.afterDueAt === proposedDue), 'the tradeoff should be logged as a task change');

const fwReparsed = E.parsePersistedState(JSON.parse(JSON.stringify(fw)));
assert(fwReparsed.mentee.notes.length === 1 && fwReparsed.mentee.notes[0].source === 'onboarding', 'mentee notes should survive reload');
assert(fwReparsed.firstWeek.finishReason === 'mini' && !fwReparsed.firstWeek.active, 'first-week progress should survive reload');
assert(fwReparsed.interview.questions.length === 5 && fwReparsed.interview.feedback, 'the interview record should survive reload');
assert(fwReparsed.tasks.find(item => item.id === dTaskId).decisions.length === 1, 'tradeoff decisions should survive reload');
const savedMentee = fwAct('saveMentee', { mentee: { why: '想让一首歌被对的人听见', background: '社团演出宣传', interest: '短视频宣伝', focus: '洞察' } }, now + 22000).mentee;
assert(savedMentee.why.includes('对的人') && savedMentee.notes.length === 1, 'the profile fields should save without losing notes');
fwAct('removeMenteeNote', { noteId: fw.mentee.notes[0].id }, now + 23000);
assert(fw.mentee.notes.length === 0, 'a remembered note should be deletable');
fwAct('clearMentee', {}, now + 24000);
assert(!fw.mentee.why && !fw.mentee.background && !fw.mentee.notes.length, 'the whole mentee file should be clearable');

let skipped = E.createInitialState(now);
skipped = E.handleAction(skipped, { op: 'saveProfile', profile: { directionId: 'promotion', roleId: 'promo', levelId: 'starter', weeklyHours: 5 } }, now).state;
const skipResult = E.handleAction(skipped, { op: 'skipFirstWeek' }, now + 1000);
assert(!skipResult.state.firstWeek.active && skipResult.state.firstWeek.finishReason === 'skip', 'the first week should be skippable');
assert(skipResult.result.mentorMessage && skipResult.result.mentorMessage.tag === 'firstweek', 'skipping should leave a short mentor note');

const reviewTextForStyle = styleId => {
  let styleState = E.createInitialState(now + 50000);
  const styleAct = (op, body = {}, t = now + 50000) => {
    const output = E.handleAction(styleState, { op, ...body }, t);
    styleState = output.state;
    return output.result;
  };
  styleAct('saveProfile', { profile: { directionId: 'promotion', roleId: 'promo', levelId: 'starter', weeklyHours: 5 } });
  styleAct('setStyle', { styleId });
  const styleTask = styleAct('newsToTask', { newsId: news.id, kind: 'campaign' }).task;
  styleAct('saveWorkbench', { taskId: styleTask.id, workbench });
  const pendingStyle = styleAct('submitWork', { taskId: styleTask.id, role: 'reviewer' }).pending;
  styleAct('defendWork', { taskId: styleTask.id, answers: pendingStyle.questions.map((_, index) => answers[index] || '这是第 ' + (index + 1) + ' 题的回应，有公开来源、判断与取舍。') });
  const message = styleState.conversation.filter(item => item.tag === 'review').slice(-1)[0];
  return message ? message.text : '';
};
const coachReview = reviewTextForStyle('coach');
const directorReview = reviewTextForStyle('director');
const clientReview = reviewTextForStyle('client');
assert(coachReview.startsWith('先别急着改，我看完了。') && coachReview.includes('下一次你想先补哪一处'), 'the coach review should sound like the patient coach');
assert(directorReview.startsWith('结论先放前面：') && directorReview.includes('下一版先改哪一处'), 'the director review should be terse and demanding');
assert(clientReview.startsWith('从投入产出看，我先看结果：') && clientReview.includes('预算只够保一样'), 'the client review should ask about ROI and tradeoffs');
assert(new Set([coachReview, directorReview, clientReview]).size === 3, 'the three review voices should differ');

// Public-web citations attach to the mentor message and survive reload; unsafe or duplicate links are dropped.
const sourceTarget = fw.conversation.filter(message => message.role === 'mentor').slice(-1)[0];
fwAct('replaceMentorReply', {
  messageId: sourceTarget.id, text: '我查了一下公开资料。', ai: true,
  webSources: [
    { title: '示例公开报道', url: 'https://example.com/news', retrievedAt: '2026-12-30' },
    { title: '不安全链接', url: 'javascript:alert(1)', retrievedAt: '2026-12-30' },
    { title: '重复链接', url: 'https://example.com/news', retrievedAt: '2026-12-30' },
  ],
}, now + 25000);
const webMessage = fw.conversation.find(message => message.id === sourceTarget.id);
assert(webMessage.webSources.length === 1 && webMessage.webSources[0].url === 'https://example.com/news', 'web sources should be normalized and attached');
const reparsedWeb = E.parsePersistedState(JSON.parse(JSON.stringify(fw)));
assert(reparsedWeb.conversation.find(message => message.id === sourceTarget.id).webSources[0].retrievedAt === '2026-12-30', 'web sources should survive reload');

console.log('planning engine checks passed:', {
  news: S.NEWS.length,
  rules: S.RULES.length,
  task: task.title.slice(0, 36),
  review: review.total,
  versions: state.tasks.find(item => item.id === task.id).versions.length,
  capacityWeeks: view.capacity.weeks.length,
});
