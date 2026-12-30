/**
 * 企划训练场 · 前辈带教
 * Source-attributed learning content and site-derived industry prompts. Every
 * Sony-related item is drawn from the public material already collected by the
 * site; no internal material is represented, and nothing here fetches at runtime.
 */
export const SCHEMA_VERSION = 1;
export const DAY_MS = 24 * 60 * 60 * 1000;

export const LIMITS = Object.freeze({
  weeklyMin: 1,
  weeklyMax: 20,
  weeklyStep: 0.5,
  fieldMax: 8000,
  titleMax: 200,
  briefMax: 1800,
  noteMax: 600,
  reasonMax: 400,
  reflectionMax: 4000,
  messageMax: 1200,
  todoMax: 200,
  bodyMaxBytes: 1024 * 1024,
  maxTasks: 40,
  maxVersions: 10,
  maxTaskReviews: 12,
  maxNegotiations: 10,
  maxTopics: 120,
  maxConversation: 300,
  maxStandups: 200,
  maxWeeklyReviews: 300,
  maxQuizAttempts: 1500,
  maxStageChars: 4000,
});

export const STAGES = [
  {
    id: 'research',
    label: '调研',
    hint: '把公开事实与你的判断分开。至少写 3 条事实，并为每条标注来源与日期。',
    prompts: ['你核对了站内素材里的哪些来源与日期？', '哪条数字、作品或艺人动作直接影响这次企划？', '还有哪些关键假设没有被证实？'],
  },
  {
    id: 'insight',
    label: '洞察',
    hint: '从事实走到听众：谁、在什么场景听、为什么现在愿意点开、收藏、购票或分享。',
    prompts: ['目标听众具体到哪一类人？', '她在什么场景遇到什么阻碍，为什么现在在意？', '你的洞察句如何被事实支撑？'],
  },
  {
    id: 'proposal',
    label: '方案',
    hint: '写清目标、策略取舍、核心创意、渠道与发行节奏。至少给一个备选或放弃理由。',
    prompts: ['要改变哪个行为，核心指标是什么？', '核心策略与取舍是什么？', '创意如何回应听众洞察？'],
  },
  {
    id: 'deliverable',
    label: '交付物',
    hint: '让方案可执行、可验收：发行/传播排期、分工、预算、风险、验收标准与来源清单。',
    prompts: ['第一周先做什么？谁负责？', '最大风险与应对是什么？', '用什么指标验收？'],
  },
];

export const DIRECTIONS = [
  { id: 'release', label: '作品与发行', desc: '签约、选曲、制作、发行与作品定位' },
  { id: 'promotion', label: '宣伝与数字', desc: '媒体露出、SNS、短视频、流媒体与传播节奏' },
  { id: 'live', label: '现场与巡演', desc: '演出、巡演、票务、现场体验与影像作品' },
  { id: 'partnership', label: '跨界与 IP', desc: 'tie-up、制作委员会、品牌合作与海外市场' },
];

export const ROLES = [
  { id: 'ar', label: 'A&R 企划', desc: '作品方向、选曲、制作推进与艺人定位', defaultFocus: 'creative' },
  { id: 'promo', label: '宣伝企划', desc: '媒体、数字推广与发行传播节奏', defaultFocus: 'strategy' },
  { id: 'digital', label: '数字内容企划', desc: '短视频、流媒体、歌单与平台内容', defaultFocus: 'insight' },
  { id: 'producer', label: '项目统筹', desc: '排期、预算、制作委员会与跨团队交付', defaultFocus: 'delivery' },
  { id: 'artist', label: '艺人企划 / 经纪', desc: '艺人长期定位、现场与品牌合作', defaultFocus: 'insight' },
];

export const LEVELS = [
  { id: 'starter', label: '入门探索', years: '0–1 年', depth: 'brief', minStageChars: 20, passScore: 60 },
  { id: 'practitioner', label: '进阶实践', years: '1–3 年', depth: 'standard', minStageChars: 30, passScore: 65 },
  { id: 'owner', label: '独立负责', years: '3 年以上', depth: 'deep', minStageChars: 40, passScore: 70 },
];

export const STYLES = [
  {
    id: 'coach',
    label: '耐心教练',
    desc: '先肯定，再拆步骤；允许试错，但要求每个判断有依据。',
    prefix: '别着急，我们把问题拆开一步步看。',
    suffix: '先完成最小的一步，我会在下一个检查点等你。',
    assignLead: '这次我们把节奏放稳一点。',
    passDelta: -3,
  },
  {
    id: 'director',
    label: '严厉总监',
    desc: '结论先行、标准严格；只盯最关键的短板，追问不留情面。',
    prefix: '先给结论，再给依据，时间不要浪费在铺垫上。',
    suffix: '按上面的顺序执行，完成后把结果放进工作台，我要看到证据。',
    assignLead: '这次只盯一个重点，做到位再谈其他。',
    passDelta: 3,
  },
  {
    id: 'client',
    label: '甲方客户',
    desc: '从生意与投入产出出发，追问价值、投入和可验证的结果。',
    prefix: '从业务结果出发，我先问一句：这件事的投入产出是什么？',
    suffix: '请用可验证的指标和明确的取舍来回答我。',
    assignLead: '我关心的是这件事对业务有什么用。',
    passDelta: 2,
  },
];

export const MENTOR = {
  name: '澪前辈',
  title: '虚拟带教人设 · 索尼音乐企划前辈（女性）',
  bio: '澪是一位在日本音乐厂牌做过多年 A&R、宣伝与艺人企划的资深前辈——这是面向本训练场的虚拟导师人设，并非索尼官方或在职员工。她习惯先核对事实、日期与来源，再谈听众洞察、方案和落地；只引用站内公开素材，不编造索尼内部信息，也不会替你写完整方案，而是布置匹配的任务、追问和评审。',
  boundary: '女性虚拟人设，非索尼音乐娱乐的官方代表或在职员工；所有索尼相关信息仅来自公开来源。',
  welcome: '你好，我是澪。以后企划这边由我带你，欢迎你。',
};

export const RUBRIC = [
  { id: 'insight', label: '听众与企划洞察', short: '洞察' },
  { id: 'strategy', label: '策略与资源判断', short: '策略' },
  { id: 'creative', label: '创意与内容表达', short: '创意' },
  { id: 'delivery', label: '执行与项目管理', short: '执行' },
  { id: 'compliance', label: '依据与合规意识', short: '合规' },
  { id: 'defense', label: '答辩与复盘', short: '答辩' },
];

export const KINDS = [
  {
    id: 'launch',
    label: '发行企划',
    desc: '围绕一次发片、出道或新作品公布，完成从听众洞察到发行节奏的完整企划。',
    minutes: { brief: 60, standard: 90, deep: 120 },
    actions: ['为动态里的作品或艺人动作设计一份发行企划', '回答“给谁听、为什么现在听、怎样接住第一波注意力”三个问题'],
    split: [
      { text: '核对动态与公开来源，写下 3 条事实、口径与 1 条判断', weight: 0.25, daysBefore: 4 },
      { text: '写出目标听众、收听场景与核心洞察句', weight: 0.2, daysBefore: 3 },
      { text: '完成作品定位、核心创意、渠道与发行节奏', weight: 0.3, daysBefore: 2 },
      { text: '产出排期分工、预算、风险与验收指标（如试听完成率、收藏率、预约量）', weight: 0.25, daysBefore: 0 },
    ],
    acceptance: ['一句话说清给谁听、为什么现在听', '给出明确的发行节奏与渠道分工', '至少说明一个取舍或备选方案'],
  },
  {
    id: 'campaign',
    label: '整合宣伝',
    desc: '围绕一首歌或一次艺人动作，设计跨渠道、分阶段、可衡量的传播 campaign。',
    minutes: { brief: 70, standard: 100, deep: 130 },
    actions: ['为动态里的作品或艺人动作设计一份整合宣伝 campaign', '把一个传播目标拆成内容、渠道、节奏与指标'],
    split: [
      { text: '梳理动态与公开来源，写清 3 条事实和 1 条待验证假设', weight: 0.25, daysBefore: 4 },
      { text: '写出目标听众、收听场景与洞察句', weight: 0.2, daysBefore: 3 },
      { text: '完成策略、核心创意主张、渠道节奏与预算分配', weight: 0.3, daysBefore: 2 },
      { text: '产出交付物清单、排期分工、风险与验收指标', weight: 0.25, daysBefore: 0 },
    ],
    acceptance: ['有清晰的目标与可衡量指标', '包含至少 3 种渠道或触点及其分工', '说明创意主张与听众洞察的关系'],
  },
  {
    id: 'topic',
    label: '选题速练',
    desc: '把一个公开动态做成有角度的内容选题：快速形成角度、提纲与分发动作。',
    minutes: { brief: 35, standard: 50, deep: 70 },
    actions: ['把一条索尼音乐动态做成有角度的内容选题', '给出内容提纲、分发渠道与衡量方式'],
    split: [
      { text: '核对来源并提炼 3 条事实', weight: 0.35, daysBefore: 2 },
      { text: '确定选题角度与目标读者', weight: 0.25, daysBefore: 1 },
      { text: '写出内容提纲与分发渠道', weight: 0.25, daysBefore: 1 },
      { text: '列出衡量指标与需要核对的合规点', weight: 0.15, daysBefore: 0 },
    ],
    acceptance: ['选题角度一句话可说清', '给出至少 3 个内容要点与分发渠道', '标注引用来源与日期'],
  },
];

export const FOCUS = {
  insight: {
    label: '听众与企划洞察',
    todo: '补强洞察：把【事实】和【判断】分开写，并用一个具体收听或购票场景说清目标听众的动机。',
    acceptance: '洞察部分能区分事实与判断，并写出一个具体听众场景',
    improve: '洞察偏薄：补一个具体听众场景，并写明判断依赖哪条事实。',
    praise: '能把事实与听众场景连起来，洞察有依据。',
  },
  strategy: {
    label: '策略与资源判断',
    todo: '补强策略：写出目标、优先级与取舍，至少给出一个备选方案或放弃理由。',
    acceptance: '方案写出优先级与取舍，并给出至少一个备选或放弃理由',
    improve: '策略偏泛：写出目标、优先级与取舍，并说明为什么先做这件事。',
    praise: '策略聚焦，能说清目标与取舍。',
  },
  creative: {
    label: '创意与内容表达',
    todo: '补强创意：写出单一核心主张，并说明它如何回应听众洞察。',
    acceptance: '有一个单一、可记住的核心主张，并与洞察直接呼应',
    improve: '创意缺少核心主张：用一句话写出 Main Idea，并说明它来自哪条洞察。',
    praise: '创意有单一主张，且与洞察呼应。',
  },
  delivery: {
    label: '执行与项目管理',
    todo: '补强执行：写出排期、负责人、里程碑、预算与最大风险，并完成待办拆分。',
    acceptance: '交付物包含排期、分工、里程碑、预算与风险应对',
    improve: '执行细节不足：补齐排期、负责人、里程碑与风险应对。',
    praise: '执行安排具体，可落地可验收。',
  },
  compliance: {
    label: '依据与合规意识',
    todo: '补强依据：为关键数据标注公开来源、日期与口径；检查绝对化用语和素材授权。',
    acceptance: '关键数据标注公开来源与日期，并完成一次合规风险自查',
    improve: '依据与合规不足：补齐来源、日期与口径，删除无依据的绝对化表述。',
    praise: '来源与合规意识清晰，表述有边界。',
  },
  defense: {
    label: '答辩与复盘',
    todo: '补强答辩：用“结论—依据—取舍—验证”回应追问，并写下复盘反思。',
    acceptance: '答辩回应能给出依据与取舍，并完成复盘反思',
    improve: '答辩偏空：回应追问时给出依据、取舍和验证方式。',
    praise: '答辩有理有据，能正面回应追问。',
  },
};

export const INTERVALS = [1, 3, 7, 14];

export const RULE_CATEGORIES = [
  { id: 'term', label: '术语' },
  { id: 'platform', label: '平台规则' },
  { id: 'compliance', label: '合规约束' },
  { id: 'metric', label: '常见指标' },
  { id: 'industry', label: '行业机制' },
];

const SITE_DATA = (typeof window !== 'undefined' && window.__SITE_DATA__) || {};
const SITE_DIGEST = SITE_DATA.digest || {};
const SITE_DATE = (SITE_DATA.meta && (SITE_DATA.meta.latest_date || SITE_DATA.meta.today)) || '';

export const SOURCES = [
  { id: 'src-general', name: '通用音乐企划与传播方法论', title: '公开教材与行业常识，非索尼内部资料', url: '', date: '' },
  { id: 'src-ad-law', name: '《中华人民共和国广告法》（2021 年修正）', title: '国家法律法规数据库', url: 'https://flk.npc.gov.cn/', date: '2021-04-29' },
  { id: 'src-internet-ad', name: '《互联网广告管理办法》', title: '国家市场监督管理总局（2023 年 5 月 1 日施行）', url: 'https://www.samr.gov.cn/', date: '2023-05-01' },
  { id: 'src-pipl', name: '《中华人民共和国个人信息保护法》', title: '国家法律法规数据库（2021 年 11 月 1 日施行）', url: 'https://flk.npc.gov.cn/', date: '2021-11-01' },
  { id: 'src-minors', name: '《未成年人网络保护条例》', title: '中国政府网（2024 年 1 月 1 日施行）', url: 'https://www.gov.cn/zhengce/', date: '2024-01-01' },
  { id: 'src-copyright', name: '《中华人民共和国著作权法》（2020 年修正）', title: '国家法律法规数据库', url: 'https://flk.npc.gov.cn/', date: '2021-06-01' },
  { id: 'src-sony-code', name: 'Sony Group Code of Conduct（公开）', title: 'Sony Group 官网', url: 'https://www.sony.com/en/SonyInfo/CorporateInfo/Code_of_Conduct/', date: '' },
  { id: 'src-platform-rules', name: '内容平台官方规则中心（公开）', title: '发布前请查阅平台最新版本', url: '', date: '' },
  { id: 'src-oricon', name: 'ORICON 榜单', title: '周间榜单公开页面；引用前核对对象周与统计口径', url: 'https://www.oricon.co.jp/rank/', date: '' },
  { id: 'src-billboard', name: 'Billboard JAPAN', title: 'Hot 100 与 Daily News 公开页面；引用前核对发布日期与口径', url: 'https://www.billboard-japan.com/', date: '' },
  { id: 'src-site', name: '企划训练场 · 站内采集素材', title: '站内日报、事件与榜单的公开来源整理；引用前请点开原文核对', url: '', date: SITE_DATE },
];

export const NEWS = [];
const NEWS_KEYS = new Set();

function cleanDate(value, fallback) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  return fallback || SITE_DATE || new Date().toISOString().slice(0, 10);
}

function clipText(value, max) {
  let text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  if (text.length > max) text = text.slice(0, max - 1) + '…';
  return text;
}

function safeHttp(value) {
  const text = String(value || '').trim();
  return /^https?:\/\//i.test(text) ? text : '';
}

function sourceFor(name, title, url, date) {
  const cleanName = clipText(name || '公开来源', 80);
  const cleanTitle = clipText(title || '', 160);
  const cleanUrl = safeHttp(url);
  const cleanDay = date || '';
  const existing = SOURCES.find(item => (cleanUrl && item.url === cleanUrl) || (item.name === cleanName && item.title === cleanTitle && item.date === cleanDay));
  if (existing) return existing.id;
  const id = 'nsrc-' + (SOURCES.length + 1);
  SOURCES.push({ id, name: cleanName, title: cleanTitle, url: cleanUrl, date: cleanDay });
  return id;
}

const DIRECTION_COPY = {
  release: {
    impact: '作品与发行层面的变化会直接影响选曲、发行节奏和资源分配。对企划来说，重点不是追一波热度，而是判断它能否接成一条可持续的作品线。',
    actions: title => ['为《' + clipText(title, 28) + '》写一页发行定位：给谁听、为什么现在听', '拆解先行配信、发行日与续推期的节奏，列出每个阶段可验证的指标', '找出一个可复用的渠道或合作动作，并说明最大风险'],
    tags: ['作品', '发行'],
  },
  promotion: {
    impact: '热度从哪里来、又被什么渠道接住，决定了宣伝预算该往哪里放。把「被看见」拆成可验证的播放、收藏、分享或购票行为，比争论红不红更有用。',
    actions: title => ['为《' + clipText(title, 28) + '》画一张「曝光 → 试听 → 收藏/分享 → 购票」的行为路径图', '选两个渠道做 A/B 对照，各写一个可验证指标与观察周期', '指出一个可能被高估的数据，并说明还需要什么证据'],
    tags: ['宣伝', '数字', '指标'],
  },
  live: {
    impact: '现场动作既检验艺人当下的动员力，也创造新的内容与收入窗口。企划要同时考虑体验、票务与演出之后的二次传播，而不是只盯开票当天。',
    actions: title => ['围绕《' + clipText(title, 28) + '》设计一套从预热到演出后的体验节奏', '拉出票务、现场与二次传播的 3 个关键指标，并写明口径', '写出一个预算受限时的取舍：砍掉什么、保留什么、为什么'],
    tags: ['现场', '巡演', '体验'],
  },
  partnership: {
    impact: '跨界合作与资本/业务动作，会改变企划能调用的资源边界。先看清对方带来的场景、权益与约束，再判断这是「借势」还是「共建」。',
    actions: title => ['把《' + clipText(title, 28) + '》的利益相关方、资源交换与约束写成一张图', '提出一个对双方都有可验证收益的合作场景，并说明不做什么', '列出最大的品牌、合规或执行风险，以及对应的止损条件'],
    tags: ['跨界', 'IP', '合作'],
  },
};

function classifyDirection(type, title) {
  const text = String(title || '').toLowerCase();
  if (/ライブレポート|ライブ|公演|ツアー|スタジアム|アリーナ|コンサート|フェス|festival|tour\b|\blive\b/.test(text)) return 'live';
  if (/提携|資本|株式|取得|買収|子会社|合弁|共同出資|設立|配給|タイアップ|tie[-_ ]?up|コラボ|パートナー|委員会|ライセンス|キャラクター|映画|アニメ|ゲーム|事業承継/.test(text)) return 'partnership';
  if (/再生数|再生|tiktok|ストリーミング|streaming|チャート|ランキング|ランク|ヒット|バズ|聴かれ方|\bsns\b|ショート|宣伝|キャンペーン|広告/.test(text)) return 'promotion';
  if (/リリース|配信|新曲|アルバム|シングル|ミュージックビデオ|ベスト|収録|楽曲/.test(text)) return 'release';
  if (type === 'tour' || type === 'event') return 'live';
  if (type === 'tie_up') return 'partnership';
  if (type === 'chart') return 'promotion';
  if (type === 'release') return 'release';
  if (type === 'business') return 'partnership';
  return 'release';
}

function suggestedKindFor(direction, type) {
  if (type === 'chart') return 'topic';
  if (direction === 'release' && type === 'release') return 'launch';
  if (type === 'release') return 'launch';
  return 'campaign';
}

function addNews(raw) {
  if (!raw || !raw.title) return;
  const title = clipText(raw.title, 190);
  if (!title) return;
  const url = safeHttp(raw.url);
  const key = title.toLowerCase();
  if (NEWS_KEYS.has('t:' + key) || (url && NEWS_KEYS.has('u:' + url))) return;
  NEWS_KEYS.add('t:' + key);
  if (url) NEWS_KEYS.add('u:' + url);
  const type = String(raw.type || '');
  const directionId = DIRECTION_COPY[raw.directionId] ? raw.directionId : classifyDirection(type, title);
  const copy = DIRECTION_COPY[directionId];
  const date = cleanDate(raw.date, SITE_DATE);
  const sourceId = sourceFor(raw.sourceName, raw.sourceTitle || title, url, date);
  NEWS.push({
    id: raw.id || ('news-site-' + NEWS.length + 1),
    date,
    directionId,
    suggestedKind: ['launch', 'campaign', 'topic'].includes(raw.suggestedKind) ? raw.suggestedKind : suggestedKindFor(directionId, type),
    title,
    summary: clipText(raw.summary || ('站内收录的公开动态。' + (raw.sourceName ? '来源：' + raw.sourceName + '。' : '')), 720),
    relevance: Number.isFinite(raw.relevance) ? Math.max(60, Math.min(100, raw.relevance)) : 88,
    impactLevel: ['高', '中', '低'].includes(raw.impactLevel) ? raw.impactLevel : (directionId === 'promotion' || directionId === 'live' ? '高' : '中'),
    impact: clipText(raw.impact || copy.impact, 520),
    actions: Array.isArray(raw.actions) && raw.actions.length ? raw.actions.slice(0, 3).map(item => clipText(item, 220)) : copy.actions(title),
    sourceId,
    tags: Array.isArray(raw.tags) ? raw.tags.filter(tag => typeof tag === 'string').slice(0, 4) : copy.tags,
  });
}

(function buildNews() {
  const digest = SITE_DIGEST;
  const cs = digest.chart_signal || null;
  if (cs && (cs.headline || cs.title)) {
    const ev = cs.evidence || {};
    addNews({
      id: 'news-chart-' + (ev.week_date || cs.week_date || SITE_DATE) + '-' + (ev.chart_code || cs.code || 'chart'),
      date: ev.week_date || cs.week_date || SITE_DATE,
      directionId: 'promotion', suggestedKind: 'topic', type: 'chart',
      title: cs.headline || cs.title,
      summary: cs.summary_zh || cs.detail || '',
      impact: cs.why_it_matters || '', relevance: 96, impactLevel: '高',
      actions: [cs.question || '这条榜单信号对企划资源分配意味着什么？请写出你的判断与依据。'],
      url: ev.url || cs.url || '', sourceName: cs.chart_name || '公开榜单',
      sourceTitle: cs.headline || cs.title || '', tags: ['榜单', cs.chart_name || 'chart', cs.kind || 'signal'].filter(Boolean),
    });
  }
  const se = digest.sony_event || null;
  if (se && (se.title_zh || se.title_jp)) {
    addNews({
      id: 'news-sony-' + (se.event_id || cleanDate(se.event_date, SITE_DATE)),
      date: se.event_date || se.published_at || SITE_DATE,
      directionId: classifyDirection(se.event_type, (se.title_zh || '') + ' ' + (se.title_jp || '')),
      suggestedKind: se.event_type === 'release' ? 'launch' : 'campaign',
      type: se.event_type || '',
      title: se.title_zh || se.title_jp || '索尼宣发事件',
      summary: se.summary_zh || ('站内收录的索尼宣发事件，来源：' + (se.source_name || '公开来源') + '。'),
      impact: se.significance_zh || '', relevance: 95, impactLevel: '高',
      url: se.url || se.first_url || '', sourceName: se.source_name || '公开来源',
      sourceTitle: se.title_jp || se.title_zh || '', tags: se.tags || ['索尼', se.type_label || '事件'],
    });
  }
  const ind = digest.industry_signal || null;
  if (ind && (ind.title_zh || ind.title_jp)) {
    addNews({
      id: 'news-industry-' + (ind.event_id || cleanDate(ind.event_date, SITE_DATE)),
      date: ind.event_date || ind.published_at || SITE_DATE,
      directionId: classifyDirection(ind.event_type, (ind.title_zh || '') + ' ' + (ind.title_jp || '')),
      suggestedKind: 'campaign', type: ind.event_type || '',
      title: ind.title_zh || ind.title_jp || '行业信号',
      summary: ind.summary_zh || ('站内收录的行业信号，来源：' + (ind.source_name || '公开来源') + '。'),
      impact: ind.lesson_zh || ind.significance_zh || '', relevance: 92, impactLevel: '高',
      url: ind.url || ind.first_url || '', sourceName: ind.source_name || '公开来源',
      sourceTitle: ind.title_jp || ind.title_zh || '', tags: ind.tags || ['行业信号'],
    });
  }
  const blacklist = /役員人事|人事について|死亡事故|お詫び|不祥事|ハラスメント|過労/;
  const events = (Array.isArray(SITE_DATA.events) ? SITE_DATA.events : [])
    .filter(item => item && item.is_sony && item.title && !blacklist.test(item.title))
    .sort((a, b) => String(b.event_date || '').localeCompare(String(a.event_date || '')));
  let added = 0;
  for (const item of events) {
    if (added >= 18 || NEWS.length >= 24) break;
    const before = NEWS.length;
    const src = (Array.isArray(item.sources) && item.sources[0]) || {};
    const artist = Array.isArray(item.artists) && item.artists.length ? item.artists.join('、') : (item.artist || '');
    const title = item.title + (artist ? '（' + artist + '）' : '');
    const summary = clipText('公开事件' + (item.type_label ? ' · ' + item.type_label : '') + '。' + (item.summary || ''), 460);
    addNews({
      id: 'news-event-' + item.id,
      date: item.event_date || src.published_at || SITE_DATE,
      type: item.event_type || '',
      title,
      summary: summary || ('站内收录的索尼相关事件，来源：' + (src.name || '公开来源') + '。'),
      impact: '', relevance: item.event_type === 'business' || item.event_type === 'tour' ? 87 : 89,
      url: item.url || src.url || '', sourceName: src.name || '公开来源',
      sourceTitle: item.title, tags: ['索尼', item.type_label || item.event_type || '动态'].filter(Boolean),
      artist,
    });
    if (NEWS.length > before) added += 1;
  }
  if (!NEWS.length) {
    addNews({
      id: 'news-empty', date: SITE_DATE || new Date().toISOString().slice(0, 10), type: 'topic',
      directionId: 'release', suggestedKind: 'topic', title: '站内还没有可用的公开动态',
      summary: '运行 python run.py daily 更新站内日报后，这里会出现最近采集的索尼音乐动态。',
      impact: '先完成一次站内日报更新，再让前辈依据真实素材出题。', relevance: 60, impactLevel: '中',
      actions: ['先阅读站内已有日报与知识卡', '选一条公开动态写下 3 条事实与来源', '带着日期和来源来找前辈出题'],
      sourceName: '企划训练场 · 站内采集素材', sourceTitle: '待采集提示', tags: ['待采集'],
    });
  }
  NEWS.sort((a, b) => String(b.date).localeCompare(String(a.date)) || b.relevance - a.relevance);
})();

export const RULES = [
  {
    id: 'r-tam-sam-som', category: 'term', title: 'TAM / SAM / SOM：把“大市场”层层收窄',
    summary: 'TAM（总体可及市场）、SAM（可服务市场）、SOM（可获得市场）是层层收窄的估算，不是同一个“大市场”数字。',
    points: ['TAM：需求存在且技术可触达的全部市场', 'SAM：你的渠道、区域与产品定位真正能服务的部分', 'SOM：在竞争与资源约束下，1–3 年实际能拿到的份额', '估算要写清来源、年份与口径'],
    sourceIds: ['src-general'],
    quiz: {
      question: '团队准备写“日本现场音乐市场 3000 亿日元，我们第一年目标 10%，即 300 亿日元”。最应先修正什么？',
      options: ['把 10% 提高到 20%，让目标更有野心', '从 TAM 逐层估算 SAM 与 SOM，并说明依据', '删掉所有数字，只写愿景', '直接引用竞品的目标'],
      answer: 1,
      explanation: '3000 亿日元通常是 TAM；省略 SAM 与 SOM 的推断会高估可获得收入。先说明口径与依据，再定目标。',
    },
  },
  {
    id: 'r-brief', category: 'term', title: '创意 brief 的五件事',
    summary: '一份好的创意 brief 至少回答：业务目标、目标受众、用户洞察、单一核心主张、成功标准（含预算与时间）。',
    points: ['业务目标：要改变什么行为或指标', '目标受众：具体到人群与场景', '用户洞察：一个真实、有张力的事实', '单一主张：一句话，能记住', '成功标准：预算、时间与衡量方式'],
    sourceIds: ['src-general'],
    quiz: {
      question: 'brief 里把“让更多年轻人喜欢我们的新人歌手”当作目标，最大的问题是什么？',
      options: ['无法衡量，也没有说明要改变什么行为', '洞察太具体', '预算写得太高', '渠道列得太少'],
      answer: 0,
      explanation: '目标需要可衡量、可验收。把“喜欢”拆成具体行为或指标（如试听完成率、收藏、巡演购票意向），brief 才有方向。',
    },
  },
  {
    id: 'r-brand-equity', category: 'term', title: '品牌资产：促销之外还剩下什么',
    summary: '品牌资产是品牌名称、标识、联想与体验带来的额外价值；短期促销能带来销量，但长期品牌建设决定溢价与忠诚。',
    points: ['品牌联想来自一次次一致的体验', '促销能拉动短期销量，过度使用会削弱价格心智', '评估品牌活动要同时看短期指标与长期资产指标', '品牌资产不是玄学：知名度、联想、品质感知、忠诚度都可测量'],
    sourceIds: ['src-general'],
    quiz: {
      question: '季度销量下滑，团队提出“全年只做打折促销”。从品牌资产角度最需要补什么？',
      options: ['只要折扣够深就行', '同时设计能积累品牌联想的内容与体验，并用长期指标评估', '停掉所有用户研究', '把预算全部投给一次直播'],
      answer: 1,
      explanation: '促销解决短期转化，品牌建设解决长期溢价与忠诚。健康的企划需要两者配比并同时衡量。',
    },
  },
  {
    id: 'r-platform-review', category: 'platform', title: '平台审核：给素材留出修改时间',
    summary: '主流内容与广告平台普遍执行素材审核与投放资质要求；涉及功效、对比、金融、医疗、未成年人等主题时审核更严。',
    points: ['预留审核与修改时间，不要卡在发布前一夜才提交', '被拒后按规则修改或补充资质，不通过拆分素材、改字绕过审核', '平台规则会更新，发布前以官方规则中心为准'],
    sourceIds: ['src-platform-rules', 'src-general'],
    quiz: {
      question: '明天上线的主视觉被平台审核驳回。最合适的下一步是？',
      options: ['换同音字或拆图规避审核', '按驳回原因修改素材，必要时补齐资质后重新提交，并预留时间', '换个账号继续发', '直接删掉投放计划'],
      answer: 1,
      explanation: '绕过审核会带来下架、限流甚至账号风险。正确做法是定位驳回原因、修正或申诉，并把审核时间写进排期。',
    },
  },
  {
    id: 'r-platform-ugc', category: 'platform', title: '达人合作内容要让受众辨明广告属性',
    summary: '与达人、用户合作发布带商业目的的推荐内容，应让受众能辨明其广告属性，并遵守平台的广告标识与报备要求。',
    points: ['商业合作内容应显著标明“广告”或平台要求的合作标识', '不能以“真实体验”为名要求达人隐瞒合作关系', '品牌方对合作内容的真实性、素材授权与发布合规负有责任', '不同平台的标识位置与措辞要求不同，发布前核对最新规则'],
    sourceIds: ['src-internet-ad', 'src-platform-rules'],
    quiz: {
      question: '品牌付费请达人发布“真实体验”视频，但要求在文案中不出现任何合作标识。正确判断是？',
      options: ['只要产品真的好，就可以不标注', '存在合规风险：商业合作内容应按平台与法规要求明示', '只在评论区说明即可，文案不用标', '换成品牌自有账号发布就完全没问题'],
      answer: 1,
      explanation: '互联网广告应具有可识别性，付费合作需明示。品牌与达人都不能以“真实体验”为由隐藏商业关系。',
    },
  },
  {
    id: 'r-platform-minors', category: 'platform', title: '面向未成年人的内容与活动',
    summary: '面向未成年人的内容、游戏与营销活动受更严格保护：适龄提示、防沉迷、不过度诱导付费与收集信息是基本要求。',
    points: ['先评估活动是否直接面向未成年人', '避免诱导性付费、连抽与攀比设计', '收集未成年人信息需取得监护人同意并遵循必要原则', '发布前核对平台与法规对未成年人保护的最新要求'],
    sourceIds: ['src-minors', 'src-platform-rules'],
    quiz: {
      question: '偶像团体面向小学生的周边抽卡活动，哪项设计最需要先做合规评估？',
      options: ['限时抽卡 + 连续购买诱导 + 未成年人可大额消费', '在家长可管理的前提下提供健康内容与合理提示', '把活动规则写得更长', '更换活动名称'],
      answer: 0,
      explanation: '抽卡、连续购买诱导与未成年人消费叠加，属于高风险设计。面向未成年人的活动应以保护为前提，并核对平台与法规要求。',
    },
  },
  {
    id: 'r-compliance-absolute', category: 'compliance', title: '广告法：绝对化用语与效果承诺',
    summary: '《广告法》对绝对化用语有明确限制，如“国家级”“最高级”“最佳”等；使用前要评估是否属于禁用情形，效果承诺需有依据。',
    points: ['“最”“第一”“顶级”“国家级”“100%”等表述先打问号', '没有数据支撑的“立刻见效”“永久”等承诺不要写', '引用第三方排名、认证要写明来源与有效期', '合规不是删词游戏：先确认事实与依据是否成立'],
    sourceIds: ['src-ad-law'],
    quiz: {
      question: '为新人巡演写宣传语，哪一句风险最高？',
      options: ['把现场留给真正喜欢音乐的人', '全城第一神级现场，100% 值回票价，绝不后悔', '出道后的第一次专场，三城巡演', '一起把新歌听得更近一点'],
      answer: 1,
      explanation: '“行业第一”“永久”“绝不”属于绝对化与效果承诺表述，缺少依据时风险最高。',
    },
  },
  {
    id: 'r-compliance-evidence', category: 'compliance', title: '事实、数据与判断要分开写',
    summary: '企划里的事实、数据和判断要分开写：事实标注来源、日期与口径；判断说明它依赖哪条事实和假设。',
    points: ['每个关键数据写清：谁发布、什么时间、样本或口径', '不要把假设、推测写成事实', '区分“公开财报信息”与“预测性表述”', '引用第三方研究时核对原始出处，而不是二手转述'],
    sourceIds: ['src-general'],
    quiz: {
      question: '方案写“超过七成用户愿意为订阅付费”。最专业的处理是？',
      options: ['直接当作事实写进结论', '标注调研来源、样本量、时间与问法，并说明可推广范围', '把数字改成“绝大多数”', '删除所有数字'],
      answer: 1,
      explanation: '没有来源与口径的数字不能当作事实。写出处、样本与限制，读者才能判断它是否可信、能否推广。',
    },
  },
  {
    id: 'r-compliance-privacy', category: 'compliance', title: '用户调研中的个人信息边界',
    summary: '《个人信息保护法》要求处理个人信息遵循合法、正当、必要和诚信原则，并取得同意；企划中不要写收集敏感信息的“小聪明”。',
    points: ['只收集与本次研究直接相关的信息', '告知研究目的、范围与保存期限，并取得同意', '不通过私人关系或灰产渠道获取手机号、消费记录等', '调研结果优先匿名化、聚合呈现'],
    sourceIds: ['src-pipl'],
    quiz: {
      question: '用户调研方案里，哪一项最应修改？',
      options: ['匿名收集对颜色的偏好', '告知研究目的并征得同意', '通过私人关系获取用户手机号与消费记录', '说明样本量的局限'],
      answer: 2,
      explanation: '未经同意通过私人关系获取手机号与消费记录，违反合法、正当、必要与知情同意原则。',
    },
  },
  {
    id: 'r-compliance-ip', category: 'compliance', title: '版权、字体与 IP 联名授权',
    summary: '音乐、字体、图片、角色与 IP 联名都涉及著作权或商标授权；二创、AI 生成内容也要核对平台规则与授权范围。',
    points: ['先确认授权范围、渠道、期限与地域，再开始创作', '字体、音乐、图库素材同样需要授权或使用许可', 'IP 联名要经过权利方审批，不做“近似替代”规避', '保留授权凭证与素材来源记录'],
    sourceIds: ['src-copyright', 'src-sony-code'],
    quiz: {
      question: '活动想用热门电影角色做联名海报。首先应该？',
      options: ['先做出来再看效果', '确认 IP 授权范围与期限，并核对字体、音乐、素材授权', '换成相似但不同的角色', '只发在私域，所以不需要授权'],
      answer: 1,
      explanation: '角色、字体、音乐、素材各有权利边界。先确认授权再创作，既避免侵权，也方便后续评审与投放。',
    },
  },
  {
    id: 'r-metric-ctr-cvr', category: 'metric', title: 'CTR 与 CVR：先看分母',
    summary: 'CTR = 点击量 ÷ 曝光量；CVR = 转化量 ÷ 点击量。分母不同，不能混用或随意替换。',
    points: ['CTR 衡量内容或素材的吸引力', 'CVR 衡量落地页与转化路径的效率', 'ROI、ROAS 是投产比概念，需要与收入、成本一起看', '指标要配合目标：品牌活动看心智，效果活动看转化'],
    sourceIds: ['src-general'],
    quiz: {
      question: '某内容曝光 100 万、点击 5 万、下单 2,500。CTR 与 CVR 分别是？',
      options: ['5% 和 5%', '0.5% 和 5%', '5% 和 0.25%', '5% 和 2.5%'],
      answer: 0,
      explanation: 'CTR = 5 万 ÷ 100 万 = 5%；CVR = 2,500 ÷ 5 万 = 5%。',
    },
  },
  {
    id: 'r-metric-arpu', category: 'metric', title: 'ARPU、ARPPU 与付费率',
    summary: 'ARPU 按全部用户（或活跃用户）平均，ARPPU 只按付费用户平均，付费率 = 付费用户 ÷ 活跃用户。',
    points: ['ARPU = 收入 ÷ 活跃用户数', 'ARPPU = 收入 ÷ 付费用户数', '付费率 = 付费用户 ÷ 活跃用户', '报告指标时同时写清统计周期与用户口径'],
    sourceIds: ['src-general'],
    quiz: {
      question: '粉丝俱乐部月收入 100 万元，活跃会员 50 万，其中 5 万付费。哪个说法正确？',
      options: ['ARPPU 约 2 元', 'ARPU 约 2 元，ARPPU 约 20 元，付费率 10%', '付费率是 20%', 'ARPPU 约 10 元'],
      answer: 1,
      explanation: 'ARPU = 100 万 ÷ 50 万 = 2 元；ARPPU = 100 万 ÷ 5 万 = 20 元；付费率 = 5 万 ÷ 50 万 = 10%。',
    },
  },
  {
    id: 'r-metric-incremental', category: 'metric', title: '归因与增量：没有它会不会发生',
    summary: '归因回答“算在谁头上”，增量回答“如果没有它，会不会发生”。评估活动效果时要区分相关性与因果，优先用对照组或提升实验。',
    points: ['大盘、季节、竞品促销都会影响结果', '把活动期增长全部归功于活动，容易高估效果', '预算允许时设置对照组或分渠道实验', '无法做实验时，至少说明干扰因素与判断的不确定性'],
    sourceIds: ['src-general'],
    quiz: {
      question: '新歌宣伝期间流媒体播放上涨 20%，但同期平台整体大盘也涨了 18%。最合理的判断是？',
      options: ['投放一定带来 20% 增长', '大盘是干扰变量，应做对照或增量实验再评估投放效果', '投放完全无效', '把投放预算直接加倍'],
      answer: 1,
      explanation: '大盘同期上涨说明存在干扰变量。需要对照或增量实验，才能把投放的真实贡献从自然增长中分离出来。',
    },
  },
  {
    id: 'r-chart-caliber', category: 'metric', title: '榜单口径：实体销量、流媒体与合算点数不是一回事',
    summary: '同一首歌可以同时出现在实体、流媒体与合算榜上。它们的统计对象和换算方式不同，不能把「第 1」当成同一种热度。',
    points: ['先看榜单类型与对象周：Oricon 周间单曲看推定销量，流媒体榜看播放次数，合算榜按各指标折算点数', '跨榜对照前先核对同名作品、统计周和抓取范围；“前 50 外”只代表本次抓取范围内缺席', '看到“实体强、流媒体弱”时，先提出渠道结构假设，再决定补流媒体还是续推现场', '引用数据时写清来源、对象周与口径'],
    sourceIds: ['src-general', 'src-oricon', 'src-billboard'],
    quiz: {
      question: '某周 Oricon 单曲榜第 1 的歌曲在流媒体榜前 50 中缺席。最合理的解读是？',
      options: ['它没有听众，只是刷榜', '它在实体渠道有集中购买，但本次抓取范围内流媒体热度不足，需要继续查渠道结构', '流媒体榜一定出错了', '合算榜第 1 说明它流媒体也很强'],
      answer: 1,
      explanation: '实体销量、流媒体播放与合算点数是不同口径。正确动作是核对对象周与抓取范围，再把“渠道结构”当作需要验证的假设。',
    },
  },
  {
    id: 'r-tieup', category: 'industry', title: 'Tie-up 与制作委员会：先看权益结构，再谈借势',
    summary: 'Tie-up 是作品与影视、广告、游戏等内容互相借力的机制；制作委员会则把出资、版权、收益与决策拆给多方。',
    points: ['先列清相关方：艺人/厂牌、制作方、播出或平台方，各自提供什么资源、拿到什么权益', '确认可用范围：地区、期限、渠道、素材、是否可二次创作——口头“可以发”不等于授权完整', '区分借势与共建：借势更依赖对方的受众与时间窗口；共建需要持续投入和共同决策', '对外文案不要把协调中的合作写成已官宣'],
    sourceIds: ['src-general', 'src-copyright'],
    quiz: {
      question: '团队想用一部热播动画的角色做联名 MV。最应先确认什么？',
      options: ['先做出来，效果好再谈授权', '确认 IP 方的授权范围、期限、地区、渠道与素材使用权，并核对音乐与影像的权利', '只换一个相似角色，就不用授权', '只在粉丝群发，不需要管授权'],
      answer: 1,
      explanation: 'IP 联名先看授权边界，再开始创作。范围、期限、地区、渠道与可否二创缺一不可，私域传播也不是例外。',
    },
  },
  {
    id: 'r-release-timeline', category: 'industry', title: '发行节奏：先行配信、发行日与续推期各做什么',
    summary: '发行不是一个日期，而是一段时间：预热建立预期，先行配信验证与积累，发行日集中转化，续推期让作品继续被使用。',
    points: ['预热期：用少量信息建立记忆点，目标是预约、关注或“等发行”', '先行配信/发行日：用主打曲或关键内容承接第一波注意力', '续推期：用现场、二创、tie-up、媒体专题或版本扩展延长生命周期', '每一阶段只设 1–2 个主指标，并写清观察窗口与口径'],
    sourceIds: ['src-general', 'src-oricon'],
    quiz: {
      question: '一首新歌在发行首周冲上榜单后播放迅速回落。最应该优先补哪一段？',
      options: ['把发行日的投放预算全部加倍', '设计续推期的内容与渠道动作，例如现场、二创或新的使用场景，并设定观察窗口', '立刻换艺人', '只保留实体特典，停掉所有数字渠道'],
      answer: 1,
      explanation: '首周成绩是起点，不是终点。续推期需要新的使用场景和内容触点，并用观察窗口判断是否止跌。',
    },
  },
  {
    id: 'r-ugc', category: 'industry', title: '二创与 UGC：让歌被使用，而不是只被听见',
    summary: '短视频时代，歌曲的传播常常依靠被人拿来当背景音乐、跳同款舞或做二创。企划要把“使用”设计进发行，而不只是买曝光。',
    points: ['先想清楚歌适合被用来做什么：情绪、场景、动作或挑战，越具体越容易被模仿', '为参与者降低门槛：给出可复制的模板或示范，而不是只放官方 MV', '二创需要素材与音乐授权；官方发起挑战也要看平台规则与标识要求', '衡量指标除了播放量，还要看使用人数、二创数量与从 UGC 回流到官方内容的比例'],
    sourceIds: ['src-general', 'src-copyright', 'src-platform-rules'],
    quiz: {
      question: '一首歌在 TikTok 上出现大量同款舞蹈视频，但官方账号播放增长有限。下一步最合理的企划动作是？',
      options: ['要求平台删除所有二创', '顺势提供官方模板/歌单入口并设计可追踪的回流路径，同时核对素材授权与使用规则', '立刻停止所有官方投放', '把预算全部改买更多开屏广告'],
      answer: 1,
      explanation: 'UGC 的价值需要被承接。与其只买曝光，不如设计官方入口与可追踪的回流路径，同时把授权与平台规则核对清楚。',
    },
  },
  {
    id: 'r-reject', category: 'industry', title: 'A&R 的拒绝：用 Song / Story / Proof 说清为什么不签',
    summary: '不是每首好歌都适合当下签下。把拒绝写清，是把直觉变成可复核判断的训练。',
    points: ['Song：旋律、演唱、编曲或混音是否有可记住、可区分的部分', 'Story：这个艺人现在为什么值得被听见，故事能否被具体表达', 'Proof：有哪些行为或数据信号能支持判断，而不是只看播放量', '三条里若有一条明显不成立，写出缺少的证据和下一步验证方式'],
    sourceIds: ['src-general'],
    quiz: {
      question: '评审会上有人说“这首歌很好听，所以应该签”。按 Song / Story / Proof 框架，最需要补什么？',
      options: ['再听十遍确认好听', '把好听拆成可观察的 Song 依据，并补充 Story（为什么是现在）与 Proof（支持判断的信号）', '直接查竞品有没有签人', '把预算翻倍再决定'],
      answer: 1,
      explanation: '“好听”只是起点。Song 的可观察依据、Story 的时机与 Proof 的支持信号，三者一起才能支撑一个可复核的签约判断。',
    },
  },
];

export const NEWS_BY_ID = Object.fromEntries(NEWS.map(item => [item.id, item]));
export const RULE_BY_ID = Object.fromEntries(RULES.map(item => [item.id, item]));
export const SOURCE_BY_ID = Object.fromEntries(SOURCES.map(item => [item.id, item]));
export const DIRECTION_BY_ID = Object.fromEntries(DIRECTIONS.map(item => [item.id, item]));
export const ROLE_BY_ID = Object.fromEntries(ROLES.map(item => [item.id, item]));
export const LEVEL_BY_ID = Object.fromEntries(LEVELS.map(item => [item.id, item]));
export const STYLE_BY_ID = Object.fromEntries(STYLES.map(item => [item.id, item]));
export const KIND_BY_ID = Object.fromEntries(KINDS.map(item => [item.id, item]));

/** Library sent to the browser: quiz answers and explanations stay on the Host. */
export function libraryView() {
  return {
    directions: DIRECTIONS,
    roles: ROLES,
    levels: LEVELS,
    styles: STYLES.map(({ id, label, desc, assignLead }) => ({ id, label, desc, assignLead })),
    mentor: MENTOR,
    stages: STAGES,
    rubric: RUBRIC,
    kinds: KINDS.map(({ id, label, desc, minutes, actions, acceptance }) => ({ id, label, desc, minutes, actions, acceptance })),
    focus: FOCUS,
    categories: RULE_CATEGORIES,
    sources: SOURCES,
    news: NEWS,
    rules: RULES.map(({ quiz, ...card }) => ({
      ...card,
      quiz: { question: quiz.question, options: quiz.options },
    })),
    intervals: INTERVALS,
    limits: LIMITS,
    seedNote: '动态来自本站最近一次日报采集（' + (SITE_DATE || '日期未知') + '），不是实时抓取；页面内容以原始来源为准。',
  };
}
