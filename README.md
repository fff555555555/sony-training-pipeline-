# 企划训练场 · A&R Field Notes

> 以索尼音乐企划部（音楽企画制作 / A&R）为目标的每日训练管道。  
> **多源采集 → 事件归并 → 规则信号 → AI / 人工编辑 → 每日「3+1」日报 → 预测回执、复利机制与校准 → 本地训练场网站 → 推送。**

这不是一个普通的「音乐新闻聚合器」，而是一个**每日企划练习场**：每天先把一个主任务做完（约 3–10 分钟），其余模块按时间和需要选做；读经过筛选的信号、拆一个索尼案例、学一个来自今日素材的日语词、填一张判断框架卡、写一小段可积累的企划产出。目标不是让你「关注了索尼很久」，而是半年后你能拿出：**我追踪了 X 条索尼动作，写了 Y 份拆解，其中一份让我意识到 Z。**

> 独立个人学习项目，与索尼音乐娱乐（Sony Music Entertainment）无隶属关系。所有新闻、榜单与商标归原权利人。

> **在线站点**：<https://fff555555555.github.io/sony-training-pipeline-/>　·　**GitHub 仓库**：<https://github.com/fff555555555/sony-training-pipeline->

> **第一次使用？** 直接看根目录的 **[交付与使用教程](交付与使用教程.md)**：里面有最终结果、未完成事项清单和逐步操作教程。

### 站点预览

![今日日报 · 创刊号](docs/screenshots/today.png)

| 榜单中心 | 索尼解剖台 |
|---|---|
| ![榜单中心](docs/screenshots/charts.png) | ![索尼解剖台](docs/screenshots/sony.png) |

| 学习库 | 周复盘 | 移动端 |
|---|---|---|
| ![学习库](docs/screenshots/learn.png) | ![周复盘](docs/screenshots/weekly.png) | ![移动端](docs/screenshots/today-mobile.png) |

![深色模式 · 青绿夜色](docs/screenshots/today-dark.png)

![最新快讯 · 铃铛消息提示](docs/screenshots/today-notifications.png)

![深读推荐 · ◆ 深读/分析标记](docs/screenshots/today-notifications-deep.png)

![训练卡 · 反常识 / 25秒前奏 / 动词词频 / 组织追踪](docs/screenshots/drills.png)

![榜单分析 · 读榜五步法与动态练习](docs/screenshots/chartlab.png)

![AI 批改 · 四维评分与思路校准](docs/screenshots/chartlab-review.png)

![今日追问 · 回答区与批改](docs/screenshots/today-answer-review.png)

![指标查询 · 完播率、票务等困难数据怎么查](docs/screenshots/metrics.png)

![企划档案 · 按索尼事件索引的输出](docs/screenshots/dossier.png)

| Song / Story / Proof 功能性聆听 | 事前判断档案表 |
|---|---|
| ![Song / Story / Proof](docs/screenshots/today-ssp.png) | ![事前判断档案](docs/screenshots/dossier-bets.png) |

![每周 A&R 的拒绝](docs/screenshots/weekly-reject.png)

| 预测回执 · 登记入口 | 预测回执 · 事实回执 |
|---|---|
| ![预测回执](docs/screenshots/predictions.png) | ![预测回执卡](docs/screenshots/predictions-receipt.png) |

| 预测回执 · 校准报告 | 今日日报 · 回执入口 |
|---|---|
| ![校准报告](docs/screenshots/predictions-calibration.png) | ![今日日报回执](docs/screenshots/today-prediction.png) |

| 预测回执 · 移动端 | 预测回执 · 深色模式 |
|---|---|
| ![预测回执移动端](docs/screenshots/predictions-mobile.png) | ![预测回执深色模式](docs/screenshots/predictions-dark.png) |

| 多尺度回执时间线 | 表单：证据等级与四层回执 |
|---|---|
| ![多尺度回执时间线](docs/screenshots/predictions-open.png) | ![预测登记表单](docs/screenshots/predictions-form.png) |

| 影子反方 / 日语振り返り / 重来草稿 | 校准仪表盘：置信度曲线与对照 |
|---|---|
| ![影子反方与重来草稿](docs/screenshots/predictions-shadow.png) | ![校准仪表盘](docs/screenshots/predictions-benchmark.png) |

| Miss 档案 | 回执 → 企划案草稿档案 |
|---|---|
| ![Miss 档案](docs/screenshots/predictions-miss.png) | ![重来草稿](docs/screenshots/dossier-rewrite.png) |

| 今日日报 · 每日打卡 | 打卡记录 · 连续天数与 12 周热力图 |
|---|---|
| ![今日打卡](docs/screenshots/checkin-today.png) | ![打卡记录](docs/screenshots/checkin-history.png) |

> 预测回执与打卡截图中的回执 / 备注内容已明确标注为「示例」，仅用于说明界面；交付数据库不保留这些示例。真实使用时，页面从空台账、空的打卡记录开始。

---

## 1. 已为你搭建好的东西（2026-12-29 创刊号状态）

| 模块 | 实现 |
|---|---|
| **数据采集** | Billboard JAPAN Hot 100 / Hot Albums（各 100 条）；Oricon 周间单曲 / 专辑 / 数字单曲 / 流媒体 / 合算单曲 / 合算专辑（6 个榜，各 44–50 条）；Billboard JAPAN Daily News；Sony Music 官方新闻稿（含人事 PDF 公告）；PR TIMES（按索尼关键词过滤）；Cocotame 官方媒体 |
| **原始存档** | 每次 HTML/XML 响应存入 `data/raw/`，解析器修好后可离线重放，不必重抓 |
| **事件级聚合** | 把多篇重复报道归并为一个事件（标题相似度 + 艺人匹配 + 7 天窗口）；当前已归并 **94 篇文章 → 80 个事件**，其中索尼相关 44 个 |
| **榜单信号（规则引擎）** | 自动检测：实体强/流媒体弱、流媒体驱动、新进入 TOP10、大幅上升/下滑、长尾、跨榜差距、索尼强势；当前 **89 条信号** |
| **榜单分析专项练习** | 新增「榜单分析」导航页：从最新 8 个榜单动态生成 4 道题（口径辨读 / 跨榜落差 / 榜单结构 / 动能 vs 惯性），每题提供真实数据表、五步读榜法（口径 → 对照 → 竞争假设 → 证据与反证 → 取舍与校准）、作答步骤与评分标准，配套回答框、保存与批改。**题目数字、占比、升幅与跨榜匹配都由快照直接计算/匹配**，并显示「数据核对」说明；受控数据测试会检查数字随数据变化、同名不同艺人不算同一作品、落差题必须同时缺席两个榜 |
| **答案批改与思路校准** | 每个回答框都有「批改 · 校准」：本地版用 DeepSeek 输出 0–100 分、证据 / 因果 / 取舍 / 校准四维评分、具体缺口、还缺的证据、需检查的假设、反证条件、下一步与参考改写；无 Key / 离线 / 公开静态站自动回退到规则自查（上限 88 分）。点「批改」会先展开 30 秒自评，提交后才进入反馈；自评会与批改指出的最低项对照。批改历史（含自评）保存在 SQLite（`answer_reviews`）或浏览器 `localStorage`。反馈默认按 3 步展开（先看结论 → 只挑一处改 → 现在去做），四维评分、全部依据与参考改写收在「想深入时，再展开完整批改」；第 3 步自动列出最多 3 条可勾选 TODO（如去指标查询、补一句竞争解释、写反证），勾选状态保存在当前浏览器。每条反馈底部保留「追加一句话作答 / 改错」区，内容保存为 `fix_note` / `fixed_at`，不会覆盖原回答 |
| **指标查询 · 困难数据指南** | 主导航新增「指标查询」（`#/metrics`），学习库保留同名标签：9 类困难指标（完播率、流媒体、实体销量、票务/完售、现场动员、Shazam/搜索、SNS/短视频、粉丝会员、公司财务）。每项标明公开程度（公开 / 部分公开 / 平台后台 / 通常非公开），提供公开入口、公开代理指标、可复制的作答模板与「不要这样写」。Today 的 Proof 栏下方还会按当前作品自动生成 10 个搜索入口（Google / YouTube / TikTok / X / Oricon / Billboard / Ticket Pia / eplus / Google Trends / 指标查询） |
| **每日「3+1」日报** | ① 一条榜单信号（含跨榜坐标、证据表、值得追问） ② 一条索尼宣发事件（含企划视角 + 案例解剖四问） ③ 一条行业信号  +1 判断复盘（7 天后自动带回你当时的判断） |
| **输出端 · 判断摩擦** | ① 每日 「Song / Story / Proof」功能性聆听三栏（Song：hook/vocal/arrangement/mix/replay；Story：为什么是现在；Proof：saves/repeat listeners/Shazam/现场等能改变决策的信号） ② 「事前判断档案」表：日期 / 对象 / 判断（一句话） / 后来发生了什么，只有四个字段 ③ 每周「A&R 的拒绝」：三句话说明为什么『不签』，必须落在 Song / Story / Proof 上 ④ 每日「如果我是另一个部门」：宣伝 / 営業 / マネジメント 轮换换位追问 ⑤ Tie-up 的「製作委員会」结构提示：对方不是一家公司，而可能是多方利益结构 |
| **输出端 · 五件套** | ① 每日「10 秒判断」：一句话预测，次日自动带回你的答案并检索后续报道核对 ② 每周「反向企划案」：还原约束 → 预算减半/去掉关键资源后的替代方案 → 取舍 → 验证指标 ③ 产业结构「活地图」：8 个产业链节点，标注每天动作发生的节点、调动的边与下游 ④ 每周日语场景写作（对内/对外/对艺人三场景） ⑤ 「企划档案」页：按索尼真实事件索引全部输出，并把原回答与批改后的改写并列收入「修正档案」，可导出 Markdown |
| **预测—回执—校准闭环** | 新「预测回执」页：登记 `claim / threshold / time_window / falsifiable_if / source_to_check` 等结构化字段 → 每日自动做① 到期扫描（榜单按周次与阈值自动命中 / 未命中 / 无法验证）与② 关键词回扫（只发相关信号轻提醒，不判定）→ 事实回执卡写清证据、差异与下次可改 → 六种状态 `hit / partial / miss / expected_not_happened / unverifiable / expired` → 月度校准报告按类型 / 置信度 / 依据标签 / 时间窗拆分命中率并计算过度自信 → 每条回执自动生成归因 / 反事实 / 下一注三条追问，一键预填下一注。可校准预测少于 10 条时不显示命中率、过度自信曲线和分组比较，只显示计数、原始回执与过程提醒。每条预测登记时必须写 `counter_argument`（反方一句），回执必须写 `one_change`（如果重来只改一处）。登记入口为本地网页表单；Telegram 已按你的决定跳过，因此未实现 Bot `/predict` 命令 |
| **预测复利 · 9 个机制** | ① **多时间尺度回执**：即时信号 / 主回执（通常周榜）/ 月度 / 季度各一层，主判断关闭后追加层仍会继续扫描和人工回执；② **反向预测**：`stance=reverse` 专门写「不会发生 / 会失败」，每周有计数提醒并单独校准；③ **影子反方**：创建时可让 DeepSeek 生成相反判断与理由，无 Key 时用规则反方，回执结果按补集与本人对比；④ **证据等级 A/B/C/D**：登记时写依据等级、回执时可给人工证据定级，校准按等级拆分并提示「是否把 D 级当 A 级」；⑤ **Miss 档案**：独立页面只收未命中回执（含多尺度层），带差异与下次会改；⑥ **回执 → 企划案草稿**：每张回执附「如果重来一次」150 字输入框，自动进入企划档案与导出；⑦ **过度自信曲线**：置信度组 vs 实际调整命中率的可视化仪表盘；⑧ **日语振り返り**：每张回执自动生成一句日语复盘，可朗读 / 复制；⑨ **机械基准**：对同时有榜单位置的预测比较你的严格命中率与「登记日已在阈值内 → 命中」的简单规则 |
| **每日打卡记录** | 今日日报顶部一键打卡，可写一句话备注、重复打卡只更新备注；记录当前连续 / 最长连续 / 本月 / 累计天数、最近 7 天、过去 12 周热力图与按月历史；当天的练习、结构化预测、回执、已掌握卡片自动汇总进打卡档案。新增「打卡记录」主导航页；公开模式自动隐藏。 |
| **成就 · 学习时长** | 新增「成就」页（`#/achievements`，主导航「复盘与档案 → 成就」）：18 项成就分「开始行动 / 持续积累 / 连续坚持 / 学习时长」四组，按完成量或真实学习时长计算；显示已解锁、下一项、进度条与 4 类汇总，今日页顶部也有成就摘要；新解锁时中央弹出带彩屑动画的庆祝卡片（逐个展示、约 5 秒自动关闭，旧成就首次只建立基线不刷屏）。完成量来自打卡、批改、改错、预测回执、已掌握卡片与练习记录；学习时长由前端在页面可见且有操作时自动累计（每 30 秒写入 `study_time`），只对前台活跃时间计数，从本版本上线后开始记录、不倒推过去。公开模式隐藏成就、时长与庆祝弹窗。 |
| **两个学习板块** | 今日日语（70 个专业术语，优先从今日素材中抽取，含注音、释义、例句、追问、朗读） + 今日知识卡（24 张，按四层判断框架组织）；今日页的日语追问与知识卡应用都配了回答区和批改 |
| **职业训练** | 15 道日常训练题，按 趋势观察 / 受众拆解 / 资源拼图 / 判断复盘 / 周整合 轮换；每天一个 10–20 分钟的微小可交付产出。另有独立的榜单分析专项 4 题 |
| **训练卡 · 每日 / 每周 / 每月** | 新增「训练卡」页面（Today Hero 的「今日训练卡」，也可访问 `#/drills`）：① 反常识信号（`rank_delta > 0` 且 `stream_delta <= 0`，需要连续两周快照，不硬造信号）② 25秒前奏承诺 ③ 新闻稿动词词频（発表 / 決定 / 解禁 / 予告 / 公開 / 投じる）④ 官方稿 vs 媒体报道 ⑤ 事件时间线（首发源 → 后续补充）⑥ 8 项宣发物料清单（可勾选保存）⑦ 未发生事件观察 ⑧ 预测「反方一句」⑨ 回执「如果重来只改一处」⑩ 日语语气梯度 ⑪ 日语动词搭配 ⑫ 术语误用检测 ⑬ 面试素材标签 ⑭ 5分钟现场观察 ⑮ 组织变动轻追踪 ⑯ 数字单位敏感度 |
| **周复盘** | 每周日自动汇总：本周信号、索尼动作、行业信号、学到的日语与知识卡、练习统计；并给出 150 字「索尼观察」整合任务。**首次运行或数据库里还没有任何周报时会自动补一份**，避免新环境或云端缓存出现空的周报页；之后仍只在周日更新 |
| **本地网站** | 薄荷绿 × 浅天蓝的清新编辑风格 + 深青绿 Hero 的响应式站点：今日日报 / 榜单中心 / 榜单分析 / 索尼解剖台 / 学习库 / 指标查询 / 企划档案 / 预测回执 / 打卡记录 / 成就 / 周复盘 / 往期 / 数据源，另有从 Today Hero / 周复盘进入的 **训练卡** 页与从预测页进入的 **Miss 档案** 隐藏视图；主导航收束为「今日训练 / 学与练 / 复盘与档案 / 资料与工具」四组，原有页面保留在分组菜单与页脚。今日只推荐一个主任务，其余模块折叠为「全部今日模块（可选）」并显示真实合计用时。支持深浅色、搜索、只看索尼系、朗读（浏览器 TTS）、打印/存 PDF |
| **最新音乐快讯** | 页头铃铛带未读数字角标，点开是 12 条最新短讯（**AI 一句话中文摘要** / 分类 / 来源 / 相对时间 / 原文链接）；今日日报顶部还有横向快讯条。**只保留音乐层面**：作品发行、音乐榜单、巡演现场、tie-up 合作为主，配以音乐媒体 / 奖项 / 音乐动向；书籍榜单、企业人事与资本动作、演员选秀、非音乐事故等不会进入通知。**每条消息显示一句中文摘要**：摘要由 AI 在 `daily` / `collect` 阶段批量生成并缓存到 `notification_cache`，打开面板不重复调用 AI；没有 Key 或 AI 失败时回退为原文首句并标注「原文摘要」。**深读/分析帖用 ◆ 和「深读 · 分析」标签突出**，普通快讯用 ●（标题中的专题系列/分析关键词 + 官方媒体识别，普通发售、巡演公告不误标）。每条消息仍独立记录已读 / 未读；旧版时间戳自动迁移。 |
| **练习档案** | 在本地站点里写下的判断、案例笔记、练习、日语句子追问、知识卡应用、索尼案例问题、行业问题、周整合，以及每一条批改记录（`answer_reviews`）都写入 SQLite；「已掌握」进度也会保存。离线/公开站点则自动退回浏览器本地存储；公开构建会剔除批改与个人作答 |
| **推送** | Telegram Bot + 邮件（SMTP）+ 本地 Markdown outbox；未配置任何 Key 时安全跳过并如实标注，不会报错中断 |
| **调度** | 一键脚本；Windows 计划任务脚本；macOS/Linux crontab 脚本；GitHub Actions 每日 21:00（北京时间）自动运行并部署 GitHub Pages |
| **零依赖** | 只用 Python 标准库（3.9+ 即可）；不需要 `pip install` 任何第三方包。开发环境 Python 3.15；测试 56 项全部通过 |

**创刊号（2026-12-29 · 第 1 期）已基于真实数据完成**，站点里可以直接阅读。首期的编辑稿主题：

- **榜单信号**：超特急《エトランス・フィーバー》Oricon 单曲第 1（推定销量 776,006 枚）、合算单曲第 1（782,372 PT），但流媒体前 50 缺席——两种热度、两种渠道结构。
- **索尼案例**：`=LOVE` 如何把一首 TikTok 爆款接成「新曲承接、旧曲复利」的飞轮（Billboard JAPAN〈2026年の聴かれ方〉，2026-12-28）。
- **行业信号**：Ado 把同一场日产体育场演唱会，做成 LIVE Blu-ray＆DVD、影院限定《劇音版》与新曲 ABEMA 主题歌三个窗口。

> 没有配置 AI Key 也没有关系：创刊号是**人工编辑稿**，事实全部来自当日采集到的原文与榜单；之后每天优先用 DeepSeek 润色，没有 Key 时自动用规则引擎生成，站点会如实标注生成方式。

---

## 2. 30 秒开始使用

### Windows（推荐）

1. 双击项目根目录的 **`start.bat`**（需要 Python 3.9+，可从 [python.org](https://www.python.org/downloads/) 安装并勾选 *Add python.exe to PATH*）。
2. 浏览器会自动打开 `http://127.0.0.1:8765/`。
3. 从「今日日报」开始，按卡片顺序阅读、填写、保存。
4. 下次更新日报：双击 **`update_now.bat`**（或命令行 `python run.py daily`）。

### 命令行（Windows / macOS / Linux 通用）

```bash
python run.py doctor          # 环境与数据源自检
python run.py daily           # 采集 → 归并 → 日报 → 周日周报 → 站点 → 推送
python run.py serve --open    # 启动本地站点并打开浏览器
```

首次运行如果还没有数据，直接执行 `python run.py daily` 即可；本项目已经预生成了 2026-12-29 的真实数据，你可以立刻先看站点。

> 打开站点时请通过 `python run.py serve`（而不是直接双击 `site/index.html`）：本地服务器能让你的练习与 **AI 批改**真正写入 SQLite。直接打开 HTML 或部署到 GitHub Pages 时，练习、进度与批改会保存到浏览器 `localStorage`；批改按钮会使用规则自查，不调用 AI。

---

## 3. 每天怎么用（10–15 分钟训练法）

| 步骤 | 板块 | 时间 | 你要做的事 |
|---|---|---|---|
| ① | **榜单信号** | 4 min | 读跨榜坐标与问题；在「我的判断」写下 2–4 句可被反驳的判断（附依据） |
| ② | **索尼宣发事件** | 5 min | 先读原文与企划视角；用四问解剖；在「我的案例笔记」写一句「如果是我会…」；「把问题带走」下也有专门回答区 |
| ③ | **行业信号** | 3 min | 读别人的动作；在「行业信号追问」回答区写下判断；在「我的启发」写一个能搬进自己处境的第一步 |
| ④ | **+1 判断复盘** | 2 min | 如果 7 天前的判断回来了：对照新证据写「被验证 / 被推翻 / 无法判断」；否则先去写今日判断 |
| ⑤ | **今日日语 × 知识卡 × 练习** | 5–10 min | 听一遍发音、读例句；回答日语追问；把知识卡填进今天的案例；完成今日练习题并保存 |
| ⑥ | **榜单分析专项** | 8–12 min | 进入「榜单分析」页，按五步法选 1 题作答；点「批改 · 校准」看四维反馈，再按「下一步」改写一次 |
| ⑦ | **查数据 / 指标查询** | 按需 | 打开主导航或学习库的「指标查询」，先在 Proof 栏或指南里判断数据可得性；用当前作品搜索入口查公开入口，查不到就用代理指标并标注「代理 / 待核对」 |
| ⑧ | **训练卡** | 按需 | 打开 Today Hero 的「今日训练卡」：先看反常识 / 动词词频 / 数字量级；每周做 25秒前奏、8项清单、5分钟现场观察；每月看组织变动与面试标签 |
| 周日 | **周复盘** | 20 min | 回看本周信号与术语，完成 150–250 字「索尼观察」，形成可展示素材 |

更详细的训练方法、四问框架、判断力循环、如何把产出用于 ES/面试，见 [`docs/PLAYBOOK.md`](docs/PLAYBOOK.md)。  
你分享的原会话已完整整理为 [`docs/SOURCE_CONVERSATION.md`](docs/SOURCE_CONVERSATION.md)，可以作为项目需求与训练方法的源头文档。

---

## 4. 命令一览

| 命令 | 作用 |
|---|---|
| `python run.py init` | 初始化数据目录与 SQLite |
| `python run.py collect [--skip-news]` | 采集所有数据源，归并事件、检测榜单信号 |
| `python run.py daily [--date YYYY-MM-DD] [--no-collect] [--no-ai] [--no-push] [--weekly]` | 每日主流程：采集 → 归并 → 日报 →（周日）周报 → 构建站点 → 推送 |
| `python run.py weekly [--date YYYY-MM-DD] [--no-ai]` | 生成/更新该日期所在周的周报并更新站点 |
| `python run.py push [--dry] [--date YYYY-MM-DD]` | 推送最新（或指定日期）日报到 Telegram / 邮件；`--dry` 只预览 |
| `python run.py serve [--port 8765] [--host 127.0.0.1] [--open]` | 启动本地站点；练习与进度写入 SQLite |
| `python run.py site` | 仅重新构建静态站点 |
| `python run.py doctor [--network]` | 环境、内容库、数据源最近状态、网络连通性自检 |
| `python -m unittest discover -s tests -t . -v` | 运行 56 项离线测试（也可双击 `tests.bat`） |

`run.py` 的等价写法：`python -m app <command>`。

---

## 5. 配置 API Key（全部可选，不填也能完整使用）

复制模板并编辑：

```bash
copy .env.example .env      # Windows
cp .env.example .env        # macOS / Linux
```

`.env` 已被 `.gitignore` 忽略，不会被提交。所有配置只保存在本机；GitHub Actions 中则保存在仓库 Secrets。

### 5.1 DeepSeek（让每天自动生成中文摘要与追问）

1. 打开 [platform.deepseek.com](https://platform.deepseek.com/) 注册并登录。
2. 控制台 → API keys → 创建密钥（`sk-...`）。
3. 写入 `.env`：`LLM_API_KEY=sk-...`（也兼容 `DEEPSEEK_API_KEY`）。
4. 默认使用 `https://api.deepseek.com`、模型 `deepseek-chat`；可通过 `LLM_BASE_URL` / `LLM_MODEL` 改成任意 OpenAI 兼容接口（如 OneAPI、OpenRouter、Claude 兼容网关）。

**没有配置时**：不调用网络 LLM，日报由规则模板（或人工编辑稿）生成；站点顶栏会标注「人工编辑稿」/「规则引擎」。运行 `python run.py daily --no-ai` 可在本次强制跳过 AI。

> 安全提醒：AI 只被要求基于已采集素材润色；但任何 LLM 仍可能出错。站内每条摘要都附来源链接，事实请以原文为准。

### 5.2 Telegram（手机接收每日推送）

1. 在 Telegram 中搜索 **@BotFather** → 发送 `/newbot`，得到 `123456:ABC-...` 形式的 token。
2. 给你的 Bot 发一条消息（如 `hi`），浏览器打开：  
   `https://api.telegram.org/bot<TOKEN>/getUpdates`，在返回 JSON 中找 `"chat":{"id": 一串数字}`。
3. 写入 `.env`：`TELEGRAM_BOT_TOKEN=...`、`TELEGRAM_CHAT_ID=...`。
4. 测试：`python run.py push --dry` 先预览 HTML 源文，再 `python run.py push` 真正发送。

### 5.3 邮件（可选）

在 `.env` 填写 `SMTP_HOST`、`SMTP_PORT`、`SMTP_USER`、`SMTP_PASSWORD`、`SMTP_FROM`、`DIGEST_TO_EMAIL`（`SMTP_USE_SSL=true` 默认 465 端口；如用 STARTTLS 设为 `false` 并通常用 587）。

### 5.4 Apify（可选，非必需）

本管道默认**直连公开页面**抓取，不依赖 Apify。只有你希望用托管 Actor 作为 Oricon 备用通道时，才需要在 `.env` 填 `APIFY_TOKEN`、`APIFY_ORICON_ACTOR=jpmarketdata/oricon-japan-chart-checker`（当前版本的 Oricon 采集器优先直连；保留配置项用于后续扩展）。

---

## 6. 自动运行

### 6.1 Windows 任务计划程序

> 本机已注册 `AurFieldNotesDaily`（每天 21:00），无需重复操作。以下步骤用于在新电脑上重装或修改时间。

1. 右键 PowerShell → **以管理员身份运行**（如不使用管理员，也可以注册为当前用户任务）。
2. 执行：

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\register_task_windows.ps1 -Time "21:00"
   ```

   脚本只注册任务，不会顺带运行其他操作；`-RunNow` 可立即触发一次。
3. 日志在 `logs/daily.log`；删除任务：`Unregister-ScheduledTask -TaskName 'AurFieldNotesDaily'`。

> 需要电脑在 21:00 处于开机/联网状态；睡眠中的任务会在恢复后尽快补跑（`StartWhenAvailable`）。如果想电脑关机也能跑，用下面的 GitHub Actions。

### 6.2 macOS / Linux crontab

```bash
bash scripts/setup_cron.sh              # 只打印 crontab 行
bash scripts/setup_cron.sh --install    # 写入当前用户 crontab（每天 13:00 UTC = 21:00 北京）
```

### 6.3 GitHub Actions + GitHub Pages（电脑关机也能跑）

本项目已在 **Public** 仓库 `fff555555555/sony-training-pipeline-` 上线：GitHub Actions 已成功运行，Pages 已部署。训练档案、预测、打卡与回执不会提交，公开构建会自动脱敏。下面是通用步骤，便于换仓库或重建：

1. 新建仓库 → 在 **Settings → Secrets and variables → Actions** 添加：
   - `LLM_API_KEY`（或 `DEEPSEEK_API_KEY`）
   - `TELEGRAM_BOT_TOKEN`、`TELEGRAM_CHAT_ID`
   - 可选：`SMTP_HOST`、`SMTP_PORT`、`SMTP_USER`、`SMTP_PASSWORD`、`SMTP_FROM`、`DIGEST_TO_EMAIL`
2. 在 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。
3. 推送 `main` 分支；在 **Actions** 里手动运行一次 **Daily Sony Training Pipeline** 验证。
4. 之后每天 UTC 13:00（北京 21:00）自动运行：采集 → 生成日报/周报 → 推送 → 部署 `site/` 到 Pages。

工作流文件：[`.github/workflows/daily.yml`](.github/workflows/daily.yml)。它已经处理了：

- `PUBLIC_SITE=1`：**公开构建绝不包含**你的练习文本、过去判断、已掌握进度、练习统计、每日打卡与连续记录、结构化预测台账、多尺度回执、影子反方、回执与校准报告，也会剔除日报里的预测回执 / 待回执列表和昨日判断答案；这些在公开页面只保存在访问者浏览器本地。
- GitHub Actions 的 Oricon 采集采用**六榜单 × 两段独立 job**：每个榜的主体 job 用新 runner 抓前 4 页（40 条，单线程、请求间隔 6 秒），尾部 job 用另一个全新 runner 只补第 5 页（先取周日期再抓该页，最多 2 次请求）；这样每个 runner 都低于 Oricon 约 4–5 次请求的 IP 限流。共 12 个矩阵 job 各自上传 JSON artifact，`build` job 把每榜主体与尾部按排名去重合并进缓存训练库，再运行每日流水线（主采集设置 `ORICON_CHARTS=none` 跳过重复的 Oricon 请求）。测试在合并与采集之后运行；某个尾部 job 失败时仍保留前 4 页 40 条，某个榜单主体 job 失败或缺失 artifact 时，其余榜单、其它数据源和站点部署继续，数据源页会如实标记。
- 训练数据库（SQLite）通过 Actions Cache 在运行之间传递，**不会提交到仓库**。缓存可能被 GitHub 清理；如需长期可靠的档案，请把 `data/sony_training.db` 另行备份到本机或加密位置。`data/outbox/` 中的 Markdown 日报是纯公开内容，可另行保存。
- `.gitignore` 默认忽略 `.env`、`data/sony_training.db*`、`data/raw/`、`site/` 与 `data/outbox/`；`site/` 由 Actions 每次重新构建并作为 Pages artifact 部署。

---

## 7. 数据源与口径（必读）

完整说明见 [`docs/DATA_SOURCES.md`](docs/DATA_SOURCES.md)。三条最重要的原则：

1. **不同榜单口径不可混用**：Oricon 单曲榜 = 推定实体销量（枚）；数字单曲榜 = 下载数（DL）；流媒体榜 = 再生数（回）；合算榜 = 换算ポイント（PT）；Billboard Japan Hot 100 = 综合多种指标的总合点数。跨榜差距本身是信号，不是错误。
2. **Oricon 的编码与网络**：页面是 `Shift_JIS`（代码用 `cp932` 解码）；服务器会按 IP 限流（HTTP 429），本项目已内置请求节流、重试与失败降级。在中国大陆网络通常需要开启 VPN/代理。GitHub Actions 上实测同一 runner 约 4–5 次请求后开始 429，因此云端把每个榜拆成「前 4 页」和「第 5 页」两个独立 runner 分别抓取，再合并 artifact；前 4 页是稳定保底（40 条），尾部页失败时数据源页会如实显示，不会伪造数据。
3. **「未上榜」的边界**：Oricon 周榜每页 10 条，当前最多抓 5 页（前 50 名）。「未进入前 50」只表示未进入**本次抓取范围**，不是「没有播放」。站点文案与信号问题均按此表述。

---

## 8. 项目结构

```text
sony-training-pipeline/
├─ run.py                       # 统一命令入口
├─ start.bat / update_now.bat   # Windows 一键启动 / 一键更新
├─ .env.example                 # 配置模板（Key 等）
├─ requirements.txt             # 零第三方依赖（仅占位）
├─ app/
│  ├─ config.py                 # .env、路径、时区、开关
│  ├─ http.py                   # 带 UA / 重试 / 429 退避 / 编码识别的抓取层
│  ├─ db.py                     # SQLite 架构与会话
│  ├─ normalize.py              # 文本清洗、事件分类、索尼识别、相似度、打分
│  ├─ sources/
│  │  ├─ billboard.py           # Billboard JAPAN 榜单解析
│  │  ├─ oricon.py              # Oricon 六榜（Shift_JIS + 分页 + 限流重试）
│  │  └─ news.py                # Billboard News / SME / PR TIMES / Cocotame
│  ├─ events.py                 # 多篇报道 → 事件归并
│  ├─ signals.py                # 榜单信号规则引擎
│  ├─ library.py                # 日语 / 知识卡 / 训练题轮换
│  ├─ ai.py                     # DeepSeek / OpenAI 兼容层 + 降级
│  ├─ digest.py                 # 每日「3+1」+ 学习卡的编辑引擎
│  ├─ weekly.py                 # 周复盘
│  ├─ chart_training.py         # 从最新榜单生成榜单分析专项题
│  ├─ coaching.py               # 答案批改、四维评分与思路校准
│  ├─ notifications.py          # 音乐快讯摘要、缓存与深读分类
│  ├─ training.py               # 每日/每周/每月训练卡与反常识规则
│  ├─ predictions.py            # 预测台账 + 多尺度/影子/基准扫描 + 校准统计
│  ├─ checkins.py               # 每日打卡、连续天数、热力图与活动汇总
│  ├─ achievements.py           # 18 项成就规则、学习时长与统计
│  ├─ push.py                   # Telegram / 邮件 / 预览
│  ├─ site_builder.py           # 静态站点构建（含公开模式脱敏）
│  ├─ server.py                 # 本地 HTTP 服务 + 练习/进度/预测回执 API
│  └─ cli.py                    # 命令实现
├─ content/
│  ├─ japanese_terms.json       # 70 个专业日语术语
│  ├─ knowledge_cards.json      # 24 张知识卡（四层）
│  ├─ exercises.json            # 15 道训练题（五类）
│  ├─ reference_sources.json    # 17 个官方参考入口
│  ├─ metric_guide.json         # 困难指标查询指南（公开程度、入口、代理、模板）
│  ├─ jp_style.json             # 日语语气、动词搭配与易混术语
│  ├─ sony_artists.json         # 索尼系艺人/厂牌种子名单（可改）
│  └─ editorial/
│     ├─ 2026-12-29.json        # 创刊号人工编辑稿（可当模板）
│     └─ weekly_2026-W53.json   # 创刊周周报综述
├─ templates/index.html         # 站点外壳
├─ web/styles.css · app.js      # 前端样式与交互
├─ tests/                       # 56 项离线测试 + 真实页面夹具
├─ scripts/                     # 计划任务 / cron / 启动脚本 / Oricon artifact 抓取与合并
├─ .github/workflows/daily.yml  # GitHub Actions 每日流水线 + Pages
├─ data/                        # SQLite、raw 存档、outbox（自动生成）
├─ site/                        # 构建出的站点（自动生成）
└─ docs/
   ├─ PLAYBOOK.md               # 训练方法手册（四问、3+1、学习法）
   └─ DATA_SOURCES.md           # 数据源、解析与口径细节
```

---

## 9. 如何做出属于你自己的版本

### 9.1 编辑当天的编辑稿（最高杠杆）

复制 `content/editorial/2026-12-29.json` 为 `content/editorial/YYYY-MM-DD.json`，填写你想强调的 `headline` / `summary_zh` / `why_it_matters` / `question`、案例解剖、日语卡与练习。当天 `python run.py daily` 会自动合并该文件并标记 `generator=editorial`，**人工稿优先于 AI 与规则引擎**。

- 可以用 `"_picks": {"sony_event_url": "d_news/detail/168735", "industry_event_id": 193}` 指定事件；URL 片段比数据库 ID 稳定，事件重建后仍能命中。
- 可用 `"jp_card": {"id": "jp-saisei", ...}`、`"knowledge_card": {"id": "k-l1-value-chain", ...}`、`"practice": {"id": "ex-audience-1", ...}` 覆盖当日选卡。

### 9.2 增加内容与术语

直接编辑 `content/*.json`：`japanese_terms.json` 的 `terms`、`knowledge_cards.json` 的 `cards`、`exercises.json` 的 `items`。每个字段都有示例；保持合法 JSON 即可。`content/sony_artists.json` 可增删索尼系艺人、厂牌与公司名，下一次 `collect` / `signals` 开始时会对榜单重新打标。

### 9.3 修改信号规则

`app/signals.py` 中每个信号类型都是一个独立分支（物理/流媒体错位、新进 TOP10、大幅升降、长尾、跨榜差距、索尼强势、反常识：排名升而流媒体不升）。调整分数、阈值或问题措辞即可；`KIND_WHY` 中的解释在 `app/digest.py`。

### 9.4 换成其他 LLM

`LLM_BASE_URL` + `LLM_MODEL` + `LLM_API_KEY` 即可接入任何 OpenAI 兼容的 `/chat/completions` 接口。若服务不支持 `response_format={"type":"json_object"}`，`app/ai.py` 会自动退回非 JSON 模式再解析。

### 9.5 增加新的数据源

在 `app/sources/` 写一个 `collect_*`，解析出统一文章结构（source / source_kind / url / title / summary / body / published_at / artists / tags / company），在 `app/sources/news.py` 的 `collect_all_news` 注册即可复用事件归并、日报、站点与推送。榜单源参考 `billboard.py` 的 `upsert_snapshot`。

---

## 10. 测试

```bash
python -m unittest discover -s tests -t . -v
```

- 56 项测试：解析器（用 2026-12-29 抓取的真实 HTML 夹具）、文本/分类/相似度逻辑、事件归并、信号检测、日报编辑、周报、推送渲染与 dry-run、站点数据与构建、公开模式脱敏、本地服务器 API（练习/进度/预测回执/影子与多尺度层/每日打卡/批改）、预测引擎（到期待回执、关键词轻提醒、人工判定、六种状态、多时间尺度独立扫描、反向立场、证据等级、影子对照、机械基准、日语复盘、校准统计与幂等回调）、训练卡（8 项清单、25秒前奏、5分钟观察、数字量级、术语组、面试标签在公开模式隐藏、反常识规则）、**预测新增字段**（`counter_argument` 必填、`expected_not_happened` 回执、`one_change` 写入主回执与回调）、成就与学习时长（18 项规则、时长累计与边界校验、公开模式隐藏）、打卡引擎（连续 / 最长连续、重复打卡、撤销、活动汇总）、通知音乐分类（书籍榜单 / 企业人事资本 / 非音乐选秀过滤）、通知摘要缓存与深读分类（标题专题识别、普通公告不误标、M!LK 等带感叹号名称不被截断）、榜单分析题生成与事实校验（数字/占比/升幅随快照变化、跨榜按标题+艺人匹配、同名不同艺人不算同一作品）、指标查询数据完整性（完播率/票务状态、公开入口、代理指标与模板）、答案批改与四维校准（规则回退、持久化、最新记录覆盖与历史保留）。
- 测试会在临时目录复制数据库，不会改动你的真实训练记录；网络未被 mock 的部分全部跳过，可在无 VPN 的 CI 中运行。
- 前端另有无头浏览器巡检（CDP）覆盖 13 条已有路由（含榜单分析页与指标查询页）、保存练习、切换榜单/搜索/只看索尼、学习库切页与「已掌握」切换、主题切换、往期查看，以及「榜单分析 4 题 → 作答 → AI 批改 / 刷新后保留 / 离线规则回退」「每日日语追问 → 批改」「指标查询 9 卡 → Proof 搜索入口 → 指标模板」等流程；本轮补测训练卡页（14 张卡、8 项清单、回答框）、预测回执新增字段表单、三步批改流程与成就页（18 项、今日摘要与 30 秒自动计时）；无控制台异常。

---

## 11. 常见问题（FAQ）

**Q：Oricon 抓取超时 / 报 429 怎么办？**  
A：本地开启 VPN 后重试 `python run.py daily`。429 是站点按 IP 限流；本机默认并发 2 / 间隔 1 秒。GitHub Actions 上每个 Oricon 榜使用两个全新 runner：主体 job 抓前 4 页（40 条），尾部 job 只补第 5 页（最多 2 次请求，拿到第 41 名之后）；合并后为前 50 名。上传 artifact 后在 `build` job 合并进训练库，主采集跳过 Oricon 以免重复请求。若尾部页仍失败，保留前 4 页 40 条并记录 `page_errors`；Billboard、新闻源和站点部署继续；到「数据源」页可以看到每个榜的真实状态。运行 `python run.py doctor --network` 可看连通性。

**Q：没有 DeepSeek Key 能用吗？**  
A：能，而且完整可用。日报仍会生成（规则引擎或人工编辑稿），站点/推送/周报都正常；只是文案少了 AI 润色与翻译。首期创刊号就是人工编辑稿。

**Q：批改在哪里能用？公开站能用吗？**  
A：本地版（`python run.py serve` 打开的站点）会把答案和批改写入 SQLite，并调用 DeepSeek 做 AI 批改。GitHub Pages 是静态公开版，没有服务器，答案 / 批改只保存在当前浏览器；「批改 · 校准」会改用离线规则自查（检查证据、因果、取舍、校准四个维度，分数上限 88，不会假称 AI）。若想要 AI 批改，用本地版即可；公开站点不会上传你的答案。

**Q：完播率、票务精确销量查不到怎么办？**  
A：不要编。打开主导航「指标查询」（`#/metrics`，学习库也保留同名标签）：每个指标都标明公开程度。完播率通常是 YouTube Studio / TikTok Studio 等创作者后台指标，普通观众查不到；票务页通常只公开售票阶段、席种与「予定枚数終了 / 完売 / 追加公演」，精确售票张数与销售额常不公开。每项都有公开入口、代理指标和可复制的作答模板；Today 的 Proof 栏下方也会自动生成当前作品的搜索入口。按「指标名 + 来源 + 口径 + 代理/待核对」来写，不要把代理指标冒充真实数据。

**Q：为什么某天某个榜显示「抓取失败」？**  
A：在站点「数据源」页可以看到每个源最近一次运行的状态、条数与原因；系统设计为**部分失败继续运行**，已成功的源照常生成日报。下次运行会自动补抓。

**Q：为什么榜单信号有时说「未进前 50」而不是「没上榜」？**  
A：因为 Oricon 周榜分页只抓取前若干名（默认最多 5 页 = 前 50）。我们只就**已抓取范围**下结论，避免把「未进前 50」误写成「全网无播放」。

**Q：如何清理 / 备份我的训练记录？**  
A：所有练习与进度在 `data/sony_training.db`。备份该文件即可；想从头开始可移走或删除它（会丢失练习记录与历史日报，但 raw 与 content 仍在，可重新生成）。在公开站点（GitHub Pages）上练习只存在当前浏览器，清除浏览器站点数据即可重置。

**Q：公开部署会把我的笔记发出去吗？**  
A：不会。`PUBLIC_SITE=1`（GitHub Actions 默认）会把练习文本、判断、已掌握状态、练习统计、每日打卡 / 连续记录、成就与学习时长统计、周报中的练习统计、预测台账 / 回执 / 校准报告、批改答案与批改结果（`answer_reviews`），以及日报里嵌套的预测回执与个人判断答案全部剔除；公开站点的「预测回执」「打卡记录」页会明确提示仅在本地使用。如果不设置 `PUBLIC_SITE` 而把站点公开托管，需自行确认隐私。

**Q：时区 / 日期不对？**  
A：默认 `APP_TZ=Asia/Shanghai`。日报日期以北京时间为准；Oricon/Billboard 周次按各自原始日期展示（Billboard 12/23、Oricon 12/28 等），不会强行合并成一个「周」。

**Q：可以商业使用或公开转载抓取内容吗？**  
A：本项目仅为你个人学习训练使用。新闻、榜单、图片、商标归原权利人；公开部署前请自行评估转载与抓取条款，保持低频访问、不绕过登录/付费墙。不要将本项目的 AI 摘要直接当作商业发布内容。

---

## 12. 来源与致谢

本项目源于你分享的 DeepSeek 会话：从「抓取 Billboard Japan Hot 100 / Oricon / 宣发报道并总结」出发，逐步加入每日推送、索尼深度解剖、音乐企划职业素质训练、专业日语与行业知识板块。所有训练框架（3+1、案例四问、四层知识结构、日语从素材里长出来、周日 150 字整合）均来自那份会话的讨论，并由本项目落地为可运行的工程。

官方参考入口（详见 [`content/reference_sources.json`](content/reference_sources.json)）：

- Sony Music 官方新闻稿：<https://www.sme.co.jp/pressrelease/news/>
- Cocotame「音楽企画制作（A&R）」：<https://cocotame.jp/series/119640/>
- Cocotame「音楽宣伝」：<https://cocotame.jp/series/119310/>
- Billboard JAPAN：<https://www.billboard-japan.com/charts/>
- ORICON NEWS ランキング：<https://www.oricon.co.jp/rank/>

---

*Version 1.0.0 · 生成于 2026-12-29 · 仅供个人学习与训练使用。*
