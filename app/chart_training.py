"""Generate chart-analysis drills from the latest chart snapshots.

The drills are deliberately built from live data instead of fixed textbook
questions: the user should practise on the same numbers they see on the site.
"""

from __future__ import annotations

from typing import Any

from .normalize import normalize_title

FRAMEWORK = [
    {
        "no": "01",
        "title": "先读口径",
        "prompt": "这张榜统计的是购买、下载、播放，还是综合热度？单位、对象周、覆盖范围是什么？",
        "hint": "口径不同的数字不能直接比大小；先问『它在测什么行为』。",
    },
    {
        "no": "02",
        "title": "再做对照",
        "prompt": "同一首歌在实体、下载、流媒体、合算与综合榜分别处于什么位置？",
        "hint": "一个榜单只给出一个切面；落差本身就是信息。",
    },
    {
        "no": "03",
        "title": "写竞争假设",
        "prompt": "至少写三个互相竞争的解释，而不是急着给一个结论。",
        "hint": "例如核心粉丝集中购买、作品尚未破圈、发行与统计窗口差异。",
    },
    {
        "no": "04",
        "title": "找证据与反证",
        "prompt": "每个假设配一个可见数据；再问什么结果会推翻它。",
        "hint": "把『缺席』当作『本次抓取范围内未出现』，不要当作零。",
    },
    {
        "no": "05",
        "title": "落到动作与校准",
        "prompt": "如果预算只够做一件事，先做什么？用什么指标、在什么时候验证？",
        "hint": "写明代价与失败条件，比『多宣传』有用。",
    },
]


def _by_key(charts: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    return {str(c.get("key")): c for c in charts or [] if c.get("key")}


def _fmt_value(entry: dict[str, Any]) -> str:
    value = entry.get("points")
    if value is None or value == "":
        return "—"
    try:
        num = f"{float(value):,.0f}"
    except (TypeError, ValueError):
        num = str(value)
    unit = entry.get("points_unit") or entry.get("points_text") or ""
    return f"{num} {unit}".strip()


def _work(entry: dict[str, Any]) -> str:
    artist = str(entry.get("artist") or "").strip()
    title = str(entry.get("title") or "").strip()
    return f"{artist}《{title}》" if artist else f"《{title}》"


def _norm(text: Any) -> str:
    return normalize_title(str(text or ""))


def _same_work(entry: dict[str, Any], title: Any, artist: Any = None) -> bool:
    if _norm(entry.get("title")) != _norm(title):
        return False
    if artist and _norm(entry.get("artist")) != _norm(artist):
        return False
    return True


def _find_work(entries: list[dict[str, Any]], title: Any, artist: Any = None) -> dict[str, Any] | None:
    target = _norm(title)
    if not target:
        return None
    return next((e for e in entries if _same_work(e, title, artist)), None)


def _contains_title(entries: list[dict[str, Any]], title: Any, artist: Any = None) -> bool:
    target = _norm(title)
    return bool(target) and any(_same_work(e, title, artist) for e in entries)


def _case_metric(charts: list[dict[str, Any]], by: dict[str, dict[str, Any]]) -> dict[str, Any] | None:
    js, dis, st = by.get("oricon:js"), by.get("oricon:dis"), by.get("oricon:st")
    picks = [(js, "Oricon 单曲"), (dis, "Oricon 数字单曲"), (st, "Oricon 流媒体")]
    if any(not c or not c.get("entries") for c, _ in picks):
        return None
    facts: list[str] = []
    rows: list[list[str]] = []
    for chart, label in picks:
        entry = chart["entries"][0]
        rows.append([label, _work(entry), _fmt_value(entry)])
        unit = entry.get("points_text") or entry.get("points_unit") or "单位见原页"
        period = chart.get("period_text") or chart.get("week_date") or "以原始页为准"
        facts.append(f"{label} #1：{_work(entry)} {_fmt_value(entry)}（{unit}；对象周：{period}）")
    focus = dis["entries"][0]
    matches: list[list[str]] = []
    for key, label in [
        ("oricon:st", "Oricon 流媒体"),
        ("oricon:cos", "Oricon 合算单曲"),
        ("billboard_japan:hot100", "Billboard Hot 100"),
    ]:
        chart = by.get(key)
        if not chart:
            continue
        found = _find_work(chart.get("entries") or [], focus.get("title"), focus.get("artist"))
        if found:
            matches.append([label, f"第 {found.get('rank')} 位", _fmt_value(found)])
    tables = [
        {
            "caption": "三个榜首，三种口径",
            "headers": ["榜单", "榜首作品", "本期数据"],
            "rows": rows,
        }
    ]
    if len(matches) >= 2:
        tables.append(
            {
                "caption": f"同一首歌的多张榜 · {_work(focus)}",
                "headers": ["榜单", "位置", "本期数据"],
                "rows": matches,
            }
        )
        facts.append(
            f"数字单曲榜首 {_work(focus)} 在本次抓取中同时出现在："
            + "、".join(f"{m[0]}（{m[1]}）" for m in matches)
        )
    return {
        "id": "chartlab-metric",
        "kind": "chartlab_metric",
        "skill": "口径辨读",
        "title": "三个『第一名』，三种口径",
        "brief": "先把榜读对，再谈谁更红。用同一周的真实榜首，练习区分购买、下载、播放与综合热度。",
        "time_min": 8,
        "difficulty": "基础",
        "facts": facts,
        "tables": tables,
        "steps": [
            "分别写出三张榜首榜在统计什么行为，以及单位（枚 / DL / 回 / PT）。",
            f"解释为什么实体单曲榜首的 {_fmt_value(js['entries'][0])} 与流媒体榜首的 {_fmt_value(st['entries'][0])} 不能直接比较，也不能相加。",
            "挑上面一首跨榜作品，各写一个支持『破圈』与反驳『破圈』的指标。",
        ],
        "question": "上面三张榜的『第一名』分别在统计什么行为？为什么不同单位的数字不能直接比较或相加？再看数字单曲榜首这首作品在其他榜的位置：如果要判断它是否『真的破圈』，你会优先补看哪个指标，为什么？",
        "rubric": [
            "说出至少两种口径的统计行为与单位",
            "没有把不同口径的数字直接比较或相加",
            "给出一个可用于判断『破圈』的补充指标或验证动作",
        ],
        "caveat": "不同榜单的对象周、覆盖范围与单位不同；比较前先核对日期与原始页。",
        "data_note": "以下数值直接取自本次最新快照；跨榜作品按标题+艺人匹配，对象周与单位保留原榜口径。",
    }


def _case_gap(charts: list[dict[str, Any]], by: dict[str, dict[str, Any]]) -> dict[str, Any] | None:
    js, st, dis = by.get("oricon:js"), by.get("oricon:st"), by.get("oricon:dis")
    if not (js and st and dis and js.get("entries") and st.get("entries") and dis.get("entries")):
        return None
    focus = next(
        (
            e
            for e in js["entries"][:10]
            if not _contains_title(st["entries"], e.get("title"), e.get("artist"))
            and not _contains_title(dis["entries"], e.get("title"), e.get("artist"))
        ),
        None,
    )
    if focus is None:
        return None
    cos = by.get("oricon:cos")
    cos_entry = _find_work(cos.get("entries") or [], focus.get("title"), focus.get("artist")) if cos else None
    facts = [
        f"焦点作品：Oricon 单曲第 {focus.get('rank')} 位，{_work(focus)}，{_fmt_value(focus)}。",
        f"按标题+艺人归一化匹配：Oricon 流媒体榜本次抓取前 {len(st['entries'])} 名中"
        + ("出现了同名同艺人条目。" if _contains_title(st["entries"], focus.get("title"), focus.get("artist")) else "没有匹配到同名同艺人条目。"),
        f"按标题+艺人归一化匹配：Oricon 数字单曲榜本次抓取前 {len(dis['entries'])} 名中"
        + ("出现了同名同艺人条目。" if _contains_title(dis["entries"], focus.get("title"), focus.get("artist")) else "没有匹配到同名同艺人条目。"),
    ]
    if cos_entry:
        facts.append(f"Oricon 合算单曲榜：第 {cos_entry.get('rank')} 位，{_fmt_value(cos_entry)}。")
    tables = [
        {
            "caption": "焦点作品 · 实体单曲榜",
            "headers": ["排名", "作品", "本期数据"],
            "rows": [[str(focus.get("rank")), _work(focus), _fmt_value(focus)]],
        },
        {
            "caption": f"流媒体榜本次抓取前 5（共 {len(st['entries'])} 条）",
            "headers": ["排名", "作品", "本期数据"],
            "rows": [[str(e.get("rank")), _work(e), _fmt_value(e)] for e in st["entries"][:5]],
        },
    ]
    return {
        "id": "chartlab-gap",
        "kind": "chartlab_gap",
        "skill": "跨榜落差",
        "title": "实体很强、流媒体不见：先写三个竞争假设",
        "brief": "不要急着说『没破圈』。先用一张实体榜、一张流媒体榜和一张数字榜，练习把落差写成可验证的假设。",
        "time_min": 12,
        "difficulty": "进阶",
        "facts": facts,
        "tables": tables,
        "steps": [
            "先只写事实：排名、单位、对象周，以及哪些榜没有匹配到。",
            "写三个互相竞争的假设（例如核心粉丝集中购买 / 作品尚未破圈 / 发行与统计窗口差异）。",
            "每个假设后写：下周查什么数据、看到什么算验证或推翻。",
            "最后写：预算只够做一件事时，先补哪一环？代价是什么？",
        ],
        "question": "同一首歌在实体单曲榜排名靠前，但在本次抓取的流媒体榜与数字单曲榜里没有匹配到同名同艺人条目。请写三个互相竞争的假设：每个都要引用一个可见数据或机制；再为每个假设写一个下周可执行的验证或推翻检查。最后，若下阶段预算只够做一件事，你会先补哪个渠道？说明代价。",
        "rubric": [
            "三个假设彼此不同，不是同一句话换说法",
            "每个假设都有可观察的验证或推翻方式",
            "区分『本次抓取范围未出现』与『零播放/零销量』",
            "给出渠道取舍并说明代价",
        ],
        "caveat": "这里按标题+艺人归一化匹配；『未出现』可能是未上榜、标题写法/版本不同、艺人表记不同，或不在本次抓取范围。请把它当线索，不要当结论。",
        "data_note": "焦点作品与各榜位置均来自本次最新快照；只对『本次抓取范围』和『同名同艺人』负责，不把它写成『未上榜』或『零播放』。",
    }


def _case_structure(charts: list[dict[str, Any]], by: dict[str, dict[str, Any]]) -> dict[str, Any] | None:
    chart = by.get("oricon:js")
    if not chart or len(chart.get("entries") or []) < 5:
        chart = next(
            (c for c in charts if len(c.get("entries") or []) >= 5 and any(e.get("points") is not None for e in c["entries"])),
            None,
        )
    if not chart:
        return None
    entries = [e for e in chart["entries"] if e.get("points") is not None]
    if len(entries) < 5:
        return None
    total = sum(float(e.get("points") or 0) for e in entries)
    if total <= 0:
        return None
    top10 = entries[:10]
    top1_share = float(top10[0].get("points") or 0) / total
    top10_share = sum(float(e.get("points") or 0) for e in top10) / total
    sony_top10 = sum(1 for e in top10 if e.get("is_sony"))
    sony_all = sum(1 for e in entries if e.get("is_sony"))
    facts = [
        f"{chart.get('name') or '榜单'}（{chart.get('week_date') or ''}）榜首 {_work(top10[0])} 占本次已抓取点数的约 {top1_share:.0%}；Top10 合计约占 {top10_share:.0%}。",
        f"Top10 中索尼系 {sony_top10} 条；已抓取的 {len(entries)} 条中索尼系 {sony_all} 条。",
    ]
    tables = [
        {
            "caption": f"Top 10 与集中度 · {chart.get('name') or ''}",
            "headers": ["排名", "作品", "本期数据", "标签"],
            "rows": [
                [
                    str(e.get("rank")),
                    _work(e),
                    _fmt_value(e),
                    "、".join(x for x in ["索尼系" if e.get("is_sony") else "", e.get("status") or ""] if x),
                ]
                for e in top10
            ],
        }
    ]
    return {
        "id": "chartlab-structure",
        "kind": "chartlab_structure",
        "skill": "榜单结构",
        "title": "榜首占了全榜多少？从集中度看购买结构",
        "brief": "把 Top 10 当作一个分布，而不是十个孤立名次。练习用集中度与索尼系占比读出榜单背后的行为。",
        "time_min": 10,
        "difficulty": "基础",
        "facts": facts,
        "tables": tables,
        "steps": [
            "先读两个数字：榜首占全榜比例、Top10 占比；再数索尼系条数。",
            "判断这张榜更像『核心粉丝的集中购买』还是『持续使用的热度』，引用数字支持。",
            "写一个仅凭这张榜无法证明、需要外部数据验证的判断（例如作品是否破圈）。",
        ],
        "question": "看这张榜的 Top 10 与全榜：点数/销量是集中在少数作品，还是分散？索尼系占了几条？这种结构更像『核心粉丝的集中购买』还是『持续使用的热度』？请引用两个数字；再写一个仅凭这张榜单无法证明、需要外部数据验证的判断。",
        "rubric": [
            "引用集中度或索尼系数量等至少两个事实",
            "区分『榜单结构』与『作品质量/真实热度』",
            "提出一项榜单之外的验证数据",
        ],
        "caveat": "集中度按当前抓取范围内有点数的条目计算；覆盖范围有限，不能外推到整个市场。",
        "data_note": "榜首与 Top10 占比由本次快照中已抓取、有点数的条目直接计算；索尼系为发售元与种子名单辅助识别，需以官方信息核对。",
    }


def _case_momentum(charts: list[dict[str, Any]], by: dict[str, dict[str, Any]]) -> dict[str, Any] | None:
    chart = by.get("billboard_japan:hot100")
    if not chart:
        chart = next(
            (c for c in charts if sum(1 for e in c.get("entries") or [] if e.get("weeks_on_chart")) >= 10),
            None,
        )
    if not chart:
        return None
    entries = [e for e in chart["entries"] if e.get("weeks_on_chart") and e.get("rank")]
    movers = [e for e in entries if (e.get("delta") or 0) > 0]
    climber = max(movers, key=lambda e: (e.get("delta") or 0), default=None)
    long_run = max(
        [e for e in entries if e is not climber and (e.get("rank") or 999) <= 30],
        key=lambda e: e.get("weeks_on_chart") or 0,
        default=None,
    )
    if not climber or not long_run:
        return None
    rows = []
    for label, e in [("本周上升幅度最大", climber), ("Top30 在榜最久", long_run)]:
        rows.append(
            [
                label,
                str(e.get("rank")),
                str(e.get("last_rank") if e.get("last_rank") is not None else "—"),
                f"{'+' if (e.get('delta') or 0) > 0 else ''}{e.get('delta') if e.get('delta') is not None else '—'}",
                str(e.get("weeks_on_chart")),
                _work(e),
            ]
        )
    facts = [
        f"本周上升幅度最大：{_work(climber)}，第 {climber.get('last_rank', '—')} → {climber.get('rank')}，变化 +{climber.get('delta')}，已在榜 {climber.get('weeks_on_chart')} 周。",
        f"Top30 中在榜最久：{_work(long_run)}，第 {long_run.get('rank')}，已在榜 {long_run.get('weeks_on_chart')} 周。",
    ]
    return {
        "id": "chartlab-momentum",
        "kind": "chartlab_momentum",
        "skill": "动能 vs 惯性",
        "title": "上升是动能，还是季节性回潮？",
        "brief": "名次上升不等于新增需求。用两条真实曲线，练习区分新动能、长尾惯性与季节性回潮。",
        "time_min": 10,
        "difficulty": "进阶",
        "facts": facts,
        "tables": [
            {
                "caption": f"两条上升曲线 · {chart.get('name') or ''}（{chart.get('week_date') or ''}）",
                "headers": ["类型", "本期排名", "上期排名", "变化", "在榜周数", "作品"],
                "rows": rows,
            }
        ],
        "steps": [
            "分别给两条曲线写『真实动能』与『惯性 / 季节性回潮』的竞争解释。",
            "指出本周名次、在榜周数这两个指标各自不能证明什么。",
            "给出下周或明年能区分两种解释的两个数据。",
        ],
        "question": "这两条曲线，一条是本周大幅上升的新动能候选，一条是长期在榜的惯性候选。请分别提出『真实动能』与『惯性 / 季节性回潮』的竞争解释；仅凭本周名次为什么无法区分？给出下周或明年能验证的两个数据。",
        "rubric": [
            "为两条曲线各提出至少一个竞争解释",
            "指出名次、在榜周数等指标各自的局限",
            "给出两个可验证的下周或明年数据",
        ],
        "caveat": "单周名次与在榜周数只能说明结果，不能直接说明原因；需要时间序列或外部数据验证。",
        "data_note": "升幅由上期名次与本期的差值计算；在榜周数取快照中的 weeks_on_chart。『新动能 / 惯性』是题目要求比较的假设，不是系统结论。",
    }


def build_chart_training(charts: list[dict[str, Any]]) -> dict[str, Any]:
    """Return the chart-analysis lab payload for the static site."""

    by = _by_key(charts)
    cases: list[dict[str, Any]] = []
    for builder in (_case_metric, _case_gap, _case_structure, _case_momentum):
        case = builder(charts, by)
        if case:
            cases.append(case)
    return {
        "available": bool(cases),
        "method": "读榜五步法：口径 → 对照 → 竞争假设 → 证据与反证 → 取舍与校准",
        "framework": FRAMEWORK,
        "cases": cases,
        "generated_from": [c.get("key") for c in charts or [] if c.get("key")],
    }
