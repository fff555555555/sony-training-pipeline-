# 数据源、解析规则与口径

> 最后核对：2026-12-31（Asia/Shanghai；新增 リスアニ！RSS）。数据源页面结构与第三方站点政策可能随时变化，本项目的解析器按「原始存档 + 可重放」设计，便于修复。

---

## 1. 已接入的数据源

| 源 | 抓取入口 | 采集内容 | 当前实现 |
|---|---|---|---|
| **Billboard JAPAN Hot 100** | `https://www.billboard-japan.com/charts/detail?a=hot100` | 当周 1–100 名：排名、曲名、艺人、前回排名、上榜周数、总合点数、NEW/RE 状态 | 解析 `<tr class="rankN">`；日期来自页面 `[ YYYY/MM/DD 公開]` |
| **Billboard JAPAN Hot Albums** | `https://www.billboard-japan.com/charts/detail?a=hot_albums` | 当周 1–100 名 | 同上 |
| **Billboard JAPAN Daily News** | `https://www.billboard-japan.com/d_news/`（分页 `/d_news/all?page=N`） | 标题、URL、发布时间、摘要、艺人、标签 | 解析 `.d_news__box`；当前每页约 20 条，默认抓 2 页 = 40 条 |
| **リスアニ！RSS** | `https://www.lisani.jp/feed/`（分页 `?paged=N`） | 标题、URL、发布时间、摘要、全文 HTML、分类/作者标签 | 解析 RSS 2.0 的 `item` 与 `content:encoded`；默认抓 2 页 = 20 条；`pubDate` 转 JST。全量文章进入事件层；音乐快讯只放行带音乐标记的条目（过滤纯动画 / WEBTOON 资讯） |
| **Billboard JAPAN 新闻全文** | 选中事件对应的文章页 `/d_news/detail/{id}/2` | 正文段落，用于核对事实与 AI 摘要 | 只在生成日报时对当日选中的索尼/行业案例按需抓取（最多各 2 篇），并回写数据库 |
| **Oricon 周间单曲榜** | `https://www.oricon.co.jp/rank/js/w/` | 1–50 名：排名、曲名、艺人、发售日、推定销量（枚）、最高顺位、发售元（label）、NEW/UP/DOWN 状态 | 页面为 `Shift_JIS`，用 `cp932` 解码；解析 `<section class="box-rank-entry">` |
| **Oricon 周间专辑榜** | `/rank/ja/w/` | 1–44 名（当周在榜数） | 同上 |
| **Oricon 周间数字单曲榜** | `/rank/dis/w/` | 1–49 名：下载数（DL）、配信开始日 | 同上 |
| **Oricon 周间流媒体榜** | `/rank/st/w/` | 1–50 名：再生数（回）、配信开始日 | 同上 |
| **Oricon 周间合算单曲榜** | `/rank/cos/w/` | 1–50 名：换算销量ポイント（PT） | 同上 |
| **Oricon 周间合算专辑榜** | `/rank/coa/w/` | 1–50 名：换算销量ポイント（PT） | 同上 |
| **Oricon 分页** | `/rank/{code}/w/{week_date}/p/{page}/` | 每页 10 条，补充第 11 名之后 | 自动从首页发现分页；本机默认并发 2 线程、请求间隔 ≥1 秒、最多 5 页；GitHub Actions 每榜两个独立 runner：主体抓前 4 页、尾部补第 5 页，单线程、间隔 6 秒 |
| **SME 官方新闻稿** | `https://www.sme.co.jp/pressrelease/news/` | 标题、日期、公司名、详情 URL、正文摘要 | 详情页解析 `<main>` 下段落；最近 8 篇抓正文 |
| **SME 人事・组织公告** | `https://www.sme.co.jp/pressrelease/information/` | 日期、公司名、PDF 链接、标题 | 解析 `.noticeList__item`；PDF 存量档，不自动下载解析（标题+公司已入库） |
| **PR TIMES** | `https://prtimes.jp/index.rdf` | 通用 RDF 中标题/公司/摘要含索尼关键词的发布 | 当前每日 feed 约 200 条；有些天没有索尼相关条目，因此条数可能为 0（正常） |
| **Cocotame（索尼官方媒体）** | `https://cocotame.jp/` | 与音乐企划/职种/营销/案例相关的最新文章标题、URL、日期 | 过滤 `お仕事紹介`、`音楽`、`企画`、`宣伝`、`A&R`、`グッズ`、`ライブ` 等关键词；作为「官方教材」来源 |

**当前抓取结果（2026-12-29）**：Billboard 2 榜 ×100；Oricon 6 榜合计 293 条（js 50、ja 44、dis 49、st 50、cos 50、coa 50）；Billboard News 40；SME 40（新闻 20 + 人事 PDF 20）；PR TIMES 0；Cocotame 13。合计 493 条最新榜单条目、94 篇文章（含官方与媒体）。

**2026-12-31 新增来源**：リスアニ！RSS 抓到 20 篇（默认 2 页）；其中 5 篇被识别为索尼相关。纯动画 / WEBTOON 资讯会保留在文章与事件层，但不会进入「最新音乐快讯」的音乐快讯流。

---

## 2. 抓取与解析的技术细节

### 2.1 HTTP 层（`app/http.py`）
- 使用浏览器 User-Agent、`Accept-Language: ja,zh-CN`；支持 gzip/deflate。
- 自动识别响应编码：优先 `Content-Type` 的 charset，其次 HTML `<meta charset>`，再尝试 UTF-8；`Shift_JIS/sjis/ms932` 统一映射为 **`cp932`**（Oricon 常用的「①」等字符可正确解码）。
- 429 / 503 自动等待重试（优先遵守 `Retry-After`；默认重试 2 次，Oricon 采集重试 4 次）；超时/网络错误指数退避。默认超时 25 秒。
- 每次响应保存到 `data/raw/{source}/{日期}_{内容hash}.html|xml`（可用 `SAVE_RAW=false` 关闭）。解析器更新后可以从 raw 重放。

### 2.2 Oricon 的限流与网络
- Oricon 对短时间内来自同一 IP 的请求会返回 **HTTP 429**。本机默认：并发 2、全局请求间隔 1 秒、每页重试 4 次、榜单之间间隔 1.5 秒；可用 `ORICON_WORKERS` / `ORICON_MIN_INTERVAL` / `ORICON_RETRIES` / `ORICON_CHART_PAUSE` / `ORICON_CHARTS` 调整。**GitHub Actions 实测同一 runner 约 4–5 次请求后即开始 429，单纯放慢单 runner 无法解决**，因此云端采用六榜单 × 两段独立 job：`js/ja/dis/st/cos/coa` 每个榜的主体 job 用一个新的 `ubuntu-latest` runner 抓前 4 页（`ORICON_PAGES=4`、`ORICON_WORKERS=1`、`ORICON_MIN_INTERVAL=6`）；尾部 job 用另一个新 runner 只补第 5 页（先请求第 1 页取得周日期，再请求第 5 页，最多 2 次请求）。`scripts/fetch_oricon_artifact.py` 与 `scripts/fetch_oricon_tail.py` 分别写出主体和尾部 JSON artifact；`build` job 的 `scripts/merge_oricon_artifacts.py` 按排名去重合并，随后每日采集以 `ORICON_CHARTS=none` 运行，避免同一 job 再请求 Oricon。
- 在中国大陆部分网络下，`www.oricon.co.jp` 可能被解析到异常地址或超时；开启 VPN / 使用代理可恢复。GitHub Actions 上主体 job 的前 4 页稳定保底 40 条；尾部 job 若第 5 页仍被限流或 artifact 缺失，合并脚本保留前 4 页并记录 `page_errors`，主体 job 仍上传 artifact。某个榜单主体 job 完全失败或 artifact 缺失时，合并脚本记录 `error` 并继续，其它榜单、其它数据源与站点部署不受影响。数据源页会如实记录，不会伪造数据。
- Oricon 页面均为周榜（默认最新周；周次从 canonical URL `/rank/{code}/w/YYYY-MM-DD/` 提取）。每页 10 条，代码自动发现最大分页并按 `ORICON_PAGES` 截断（默认 5 → 前 50；实际在榜不足则更少，例如本周专辑榜 44 条）。

### 2.3 事件归并（`app/events.py`）
- 每条文章先被分类为：`business` 组织/资本、`award` 奖项/荣誉、`tie_up` Tie-up/合作、`tour` 巡演/演出、`chart` 榜单成绩、`release` 作品发行、`media` 媒体/影像、`brand` 品牌/商业、`event` 活动/线下、`knowledge` 官方教材、`other`。
- 分类为关键词规则（顺序：business → tie_up → tour → chart → award → release → media → brand → event）；复杂的长标题可能同时命中多类，已按「更具企划信息量」的顺序优先。
- 归并条件：同一事件类型（或其中一方为 other）、发布日期相差 ≤7 天、标题相似度 ≥0.55，或艺人匹配且相似度 ≥0.30。标题相似度取字符 bigram Jaccard 与 `SequenceMatcher` 比值的较大者；艺人匹配为规范化后的包含关系。
- 归并后选择「官方来源优先、正文更长」的文章作为主来源，生成事件的统一摘要、来源列表、分数、是否索尼相关、是否含官方来源。
- 重建事件时会重新编号，因此编辑稿引用事件建议用 `_picks` 的 **URL 片段**（如 `d_news/detail/168735`），而不是数据库 ID。

### 2.4 索尼相关识别
- **文章**：标题/摘要/正文（前 2000 字）出现「ソニー・ミュージック」「Sony Music」「アニプレックス」「SACRA MUSIC」「Epic Records」「エピックレコード」「Ki/oon」「キューンミュージック」「ソニー・クリエイティブプロダクツ」「ミュージックレイン」「Ariola Japan」「SME Records」「ソニー・ミュージック〜」等关键词；或 `content/sony_artists.json` 中的艺人/厂牌/公司；或来源本身是 SME 官方稿 / Cocotame（直接标记为索尼相关）。
- **榜单**：Oricon 用「发售元 label」优先判断（如「ソニー・ミュージックレーベルズ」「ソニー・ミュージックレコーズ」「アリオラジャパン」「エピックレコードジャパン」），再结合艺人种子名单。Billboard 榜单没有 label 字段，仅用艺人种子名单。
- **局限**：种子名单不完整，且厂牌/艺人签约关系会变化；非索尼艺人出现在索尼官方媒体文章（如 Cocotame 的行业访谈）也会被正确标为来源相关。『索尼系』标记是辅助线索，不是法律或商业事实的最终判断。你可在 `content/sony_artists.json` 自行增删，下一次 `rebuild_signals`/站点构建即可反映到榜单标记（`signals.refresh_chart_sony_flags`）。

### 2.5 榜单信号（`app/signals.py`）
对每个榜单的最新快照 vs 上一周快照（如存在）计算，生成信号并打分：

| kind | 触发条件 | 默认分数量级 | 它想让你追问 |
|---|---|---|---|
| `physical_driven` | Oricon 单曲前 5、实体销量存在，且同曲未进流媒体前 50 或排名明显靠后（>max(25, 抓取数-10)） | ~42–60 | 核心粉丝集中购买 vs 尚未破圈；下一阶段补流媒体还是现场？ |
| `streaming_driven` | Oricon 流媒体前 3，实体单曲榜 20 名开外或未进前 20 | ~36 | 流媒体热度未转化为实体；SKU 是否还应是重点？ |
| `new_entry_top10` | 新进入榜前 10（Oricon NEW 状态或上期不在榜；Billboard 前回为「-」且上榜周数为 1，或对比上期新出现） | 30–58 | 首发/空降意味着什么？首周之后靠什么留住？ |
| `big_climber` | 名次较上期上升 ≥10 位 | ≥22 | 哪项外部变量导致上升？ |
| `big_drop` | 名次下降 ≥15 位 | ≥18 | 自然回落还是被分流？ |
| `longevity` | 仍在 TOP10 且上榜 ≥12 周 | ≥24 | 长尾来自哪些使用场景？ |
| `sony_momentum` | 标记索尼相关的作品进入前 5 | ≥26 | 制作/宣伝/営業三环各做了什么？ |
| `cross_chart_gap` | Billboard Hot 100 前 20 与 Oricon 合算单曲前 20 同名曲名次差 ≥10，且周次相差 ≤10 天 | ≥28 | 两个口径的差异暴露了什么渠道结构？ |

- 分数为整数/浮点混合的启发式：来源、名次、销量阈值、艺人/索尼相关性、跨榜差距等加权；它们只用于在每日选择时排序与轮换，不是任何官方指标。
- 每天从前 6 个最强信号中按项目起始日期轮换（第 1 天永远显示最强信号）；过去 3 期已用过的信号会被降权（`pick_chart_signal`）。
- **周次对齐**：Billboard Hot 100 的 `week_date` 是公开日（周三，例如 12/23）；Oricon 周榜的 `week_date` 是周一公开日（例如 12/28，对象周 12/14–12/20）。跨榜差距信号只在两者相差 ≤10 天时生成，并且会写出两个周次，避免把不同统计期误当成同一周。

### 2.6 信号/数据一致性示例（2026-12-29）
- Oricon 单曲榜（12/28 公开，对象周 12/14–12/20）：超特急《エトランス・フィーバー》第 1，推定销量 776,006 枚；合算单曲第 1，换算ポイント 782,372 PT；同周流媒体榜前 50 未出现该曲。
- Billboard Japan Hot 100（12/23 公开）：同曲第 1，12,448 PT；米津玄師《春が灯り》第 2，10,644 PT。
- 米津玄師《春が灯り》：Oricon 数字单曲第 1（25,857 DL）、Oricon 流媒体第 4（7,114,550 回）、Oricon 合算第 8（34,059 PT）。

---

## 3. 数据局限与已知边界

1. **未抓取范围 ≠ 未上榜**：「未进前 50」仅意味着未进入本次抓取的前 50；Oricon 原始榜单可能还有更后名次。
2. **状态字段**：Oricon 原始状态只有 NEW/UP/DOWN/STAY 等，部分不含具体变动位数；周环比由本地上一周快照对比得出。Billboard 页面自带「前回」与「チャートイン」。
3. **周榜频率**：Oricon 每周更新（一般为周一公开），Billboard 每周三公开；「每日日报」的信号在一周内是同一批周榜数据的轮换视角，而不是每日新榜。新闻源是每日更新的。
4. **PR TIMES**：抓取的是通用 RDF feed；索尼相关条目视当天 feed 而定，可能为 0。
5. **Cocotame**：首页提取的是最新文章链接；只保留关键词命中的条目（当前 13 条），不是全站抓取。
6. **SME 人事公告**：以 PDF 链接与标题入库（公司、日期、标题），未下载解析 PDF 正文。
7. **全文抓取**：Billboard JAPAN 文章在生成日报时按需抓取第 2 页全文；若页面结构变化或网络失败，仍保留列表摘要并在站点标注「原文摘要」。
8. **事实核对**：所有 AI 摘要、中文翻译与信号问答均可能出错。请以每条下方的原文/榜单链接为准；编辑稿（`content/editorial/YYYY-MM-DD.json`）优先于自动文本，便于人工修正。
9. **站点缓存**：本地服务器每次写入练习/进度后会重建 `site/`；静态托管（GitHub Pages）不会实时写回服务器，练习只存储在浏览器本地。

---

## 4. 合规、隐私与礼貌抓取

- 本管道只访问公开可读的榜单、新闻与官方页面，不登录账号、不绕过付费墙/验证码/访问控制。
- 默认请求频率低（Oricon 请求间隔 ≥1 秒，并发 ≤2；其他源顺序抓取），适合个人每日一次更新。请不要提高频率到给来源站点造成压力的程度。
- 原始页面与新闻版权归 Billboard JAPAN、ORICON、Sony Music、PR TIMES、Cocotame 及其作者所有；本项目仅做个人学习与训练用途的摘要与链接，不存储/分发图片或全文供公开转载。公开部署站点前请确认你所在司法辖区的引用与抓取规则。
- 你的训练记录（`data/sony_training.db` 中的 `practice_log`、`card_progress`）不会被默认提交到 Git（见 `.gitignore`）。公开构建请使用 `PUBLIC_SITE=1`，它会剔练习题文本、历史判断、已掌握状态与练习统计；在公开站点上这些内容只保存在访问者的浏览器 `localStorage`。
- API Key 仅从 `.env` 或环境变量读取；站点、日志与 `data.json` 不包含密钥。请勿把 `.env` 提交到公开仓库。
- 若需要将项目用于公开分享或商业用途，请更换为你自己的原创内容与符合授权要求的数据源，并保留来源署名。

---

## 5. 如何修复一个坏掉的解析器

1. 看 `data/raw/{source}/` 下最近的原始文件，确认页面结构是否变化。
2. 用真实样本在 `tests/fixtures/` 写/更新测试，或在 Python REPL 中调用 `parse_*`。
3. 更新 `app/sources/*.py` 中的正则/解析逻辑；运行 `python -m unittest discover -s tests -t . -v`。
4. 如果上次采集已保存 raw，可直接写一个一次性脚本读取 raw 重新解析并调用对应的 `upsert_snapshot` / `save_articles`；不需要重新请求网络。
5. 运行 `python run.py daily --no-collect` 用现有数据库重建事件/信号/日报/站点（`--no-collect` 会跳过网络采集）。

---

*完整数据字段可直接查看 SQLite：`data/sony_training.db`（表：`chart_snapshots`、`chart_entries`、`articles`、`events`、`event_articles`、`signals`、`digests`、`practice_log`、`card_progress`、`weekly_reports`、`source_runs`、`push_log`、`ai_summaries`、`meta`）。*
