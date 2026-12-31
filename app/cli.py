"""Command line interface: python run.py <command>."""

from __future__ import annotations

import argparse
import sys
import time
import traceback
from datetime import date, datetime, timedelta

from . import __version__, library
from .config import settings
from .db import connect, init_db, now_iso


def _print_results(results: list[dict]) -> None:
    for r in results:
        mark = "OK " if r.get("status") == "ok" else "ERR"
        msg = r.get("message") or ""
        print(f"  [{mark}] {r.get('source')}: {r.get('items', 0)} 条 {msg[:160]}")


def scheduled_edition_date(now: datetime) -> date:
    """The edition a scheduled nightly run should produce.

    The scheduler starts at 23:59 Asia/Shanghai. If GitHub or Task Scheduler
    delays the start past midnight, the same nightly run must still produce the
    issue for the day that just began, not skip ahead one more day. Runs after
    noon produce tomorrow's edition; runs after midnight keep today's.
    """
    return now.date() + timedelta(days=1) if now.hour >= 12 else now.date()


def daily_dates(
    now: datetime | None = None,
    *,
    explicit_date: str | None = None,
    scheduled: bool = False,
) -> tuple[date, date]:
    """Return (edition_date, weekly_anchor_date) for one daily run."""
    now = now or settings.now()
    if explicit_date:
        edition = date.fromisoformat(explicit_date)
        return edition, edition
    if scheduled:
        edition = scheduled_edition_date(now)
        # The weekly review belongs to the collection day, not the next-day edition.
        return edition, edition - timedelta(days=1)
    today = now.date()
    return today, today


def cmd_init(args: argparse.Namespace) -> int:
    settings.ensure_dirs()
    init_db()
    print(f"已初始化数据目录：{settings.data_dir}")
    print(f"数据库：{settings.db_path}")
    return 0


def cmd_collect(args: argparse.Namespace) -> int:
    settings.ensure_dirs()
    init_db()
    from .collect import run_collect
    from .events import rebuild_events
    from .notifications import refresh_notifications
    from .signals import rebuild_signals

    conn = connect()
    try:
        print("开始采集数据源 …")
        results = run_collect(conn, skip_news=getattr(args, "skip_news", False))
        _print_results(results)
        n_events = rebuild_events(conn)
        conn.commit()
        n_signals = rebuild_signals(conn)
        conn.commit()
        print(f"事件归并：{n_events} 个事件；榜单信号：{n_signals} 条")
        try:
            notifications = refresh_notifications(conn, use_ai=True)
            print(f"音乐快讯：{len(notifications)} 条（一句话摘要 + 深读标记）")
        except Exception as exc:  # noqa: BLE001 - notification enrichment must not stop collection
            print(f"音乐快讯摘要跳过：{exc}")
        return 0
    finally:
        conn.close()


def cmd_daily(args: argparse.Namespace) -> int:
    settings.ensure_dirs()
    init_db()
    edition_date, weekly_date = daily_dates(
        explicit_date=getattr(args, "date", None),
        scheduled=bool(getattr(args, "scheduled", False)),
    )
    target_date = edition_date.isoformat()
    from . import digest, push, site_builder, weekly
    from .collect import run_collect
    from .events import rebuild_events
    from .notifications import refresh_notifications
    from .signals import rebuild_signals

    t0 = time.time()
    conn = connect()
    try:
        if not args.no_collect:
            print("① 采集数据源 …")
            results = run_collect(conn)
            _print_results(results)
        else:
            print("① 跳过采集（--no-collect）")
        print("② 归并事件、检测榜单信号 …")
        n_events = rebuild_events(conn)
        conn.commit()
        n_signals = rebuild_signals(conn)
        conn.commit()
        print(f"   {n_events} 个事件 / {n_signals} 条信号")
        try:
            notifications = refresh_notifications(conn, use_ai=not args.no_ai)
            print(f"   音乐快讯摘要：{len(notifications)} 条（一句话 + 深读标记）")
        except Exception as exc:  # noqa: BLE001 - summaries must not stop the daily pipeline
            print(f"   音乐快讯摘要跳过：{exc}")
        print("③ 生成日报 …")
        print(f"   刊期：{target_date}" + ("（定时任务 · 采集次日刊）" if getattr(args, "scheduled", False) else ""))
        payload = digest.build_digest(conn, target_date, use_ai=not args.no_ai)
        print(f"   {payload.get('title')}")
        print(f"   生成方式：{payload.get('generator')} {payload.get('model') or ''}")
        weekday = weekly_date.weekday()
        has_weekly = weekly.latest_weekly(conn) is not None
        if weekday == 6 or args.weekly or not has_weekly:
            reason = "（首次运行，自动补一份）" if not has_weekly and weekday != 6 and not args.weekly else ""
            print(f"④ 生成周报 …{reason}")
            w = weekly.build_weekly(conn, weekly_date.isoformat(), use_ai=not args.no_ai)
            print(f"   {w.get('week_key')}：{w.get('title')}（{w.get('status')}）")
        else:
            print(f"④ 周报：采集日 {weekly_date.isoformat()} 不是周日，跳过（可用 python run.py weekly 手动生成）")
        site = site_builder.build_site(conn)
        print(f"⑤ 站点已更新：{site}")
        if not args.no_push:
            print("⑥ 推送 …")
            for r in push.push_digest(conn, payload):
                msg = r.get("message", "")
                print(f"   [{r.get('channel')}] {r.get('status')} {msg}")
                if r.get("status") == "skipped" and r.get("text"):
                    print("   （未配置 Telegram，预览前 120 字）", r["text"][:120].replace("\n", " "))
        else:
            print("⑥ 跳过推送（--no-push）")
        print(f"完成，用时 {time.time() - t0:.1f}s。")
        print(f"日报 Markdown：{settings.outbox_dir / (target_date + '.md')}")
        print(f"打开站点：python run.py serve --open")
        return 0
    finally:
        conn.close()


def cmd_weekly(args: argparse.Namespace) -> int:
    settings.ensure_dirs()
    init_db()
    from . import site_builder, weekly

    conn = connect()
    try:
        w = weekly.build_weekly(conn, args.date, use_ai=not args.no_ai)
        site_builder.build_site(conn)
        print(f"周报 {w.get('week_key')} 已生成（{w.get('status')}）：{w.get('title')}")
        print(f"Markdown：{settings.outbox_dir / ('weekly_' + w.get('week_key', '') + '.md')}")
        return 0
    finally:
        conn.close()


def cmd_retract(args: argparse.Namespace) -> int:
    """Remove a specific edition and rebuild the static site."""
    settings.ensure_dirs()
    init_db()
    from . import digest, site_builder

    date_str = args.date or settings.today().isoformat()
    conn = connect()
    try:
        result = digest.retract_digest(conn, date_str, outbox_dir=settings.outbox_dir)
        if result["deleted"]:
            print(f"已撤回报刊：{date_str} · {result['title']}")
        else:
            print(f"没有找到 {date_str} 的日报，无需撤回。")
        if result["outbox_removed"]:
            print(f"已删除 Markdown：{settings.outbox_dir / (date_str + '.md')}")
        site = site_builder.build_site(conn)
        print(f"站点已重建：{site}")
        return 0
    finally:
        conn.close()


def cmd_relabel(args: argparse.Namespace) -> int:
    """Change one edition's visible date without touching its content."""
    settings.ensure_dirs()
    init_db()
    from . import digest, site_builder

    conn = connect()
    try:
        result = digest.relabel_digest(
            conn, args.from_date, args.to_date, outbox_dir=settings.outbox_dir
        )
        print(
            f"已改期：第 {result['issue_no']} 期 · "
            f"{result['from_date']} → {result['to_date']}（{result['weekday_label']}）"
        )
        if result["outbox_renamed"]:
            print(f"Markdown 已移动到：{settings.outbox_dir / (result['to_date'] + '.md')}")
        site = site_builder.build_site(conn)
        print(f"站点已重建：{site}")
        return 0
    finally:
        conn.close()


def cmd_push(args: argparse.Namespace) -> int:
    init_db()
    from . import push
    from .db import latest_digest

    conn = connect()
    try:
        d = latest_digest(conn, args.date)
        if not d:
            print("还没有日报。请先运行 python run.py daily")
            return 1
        payload = d["payload"]
        results = push.push_digest(conn, payload, dry_run=args.dry)
        for r in results:
            print(f"[{r.get('channel')}] {r.get('status')} {r.get('message', '')}")
            if args.dry and r.get("text"):
                print("\n--- Telegram 预览（HTML 源码）---\n")
                print(r["text"][:4500])
        return 0
    finally:
        conn.close()


def cmd_serve(args: argparse.Namespace) -> int:
    from .server import serve

    serve(port=args.port, host=args.host, open_browser=args.open)
    return 0


def cmd_doctor(args: argparse.Namespace) -> int:
    init_db()
    print("企划训练场 · 环境自检")
    print(f"  Python      : {sys.version.split()[0]} ({sys.executable})")
    print(f"  项目目录    : {settings.root}")
    print(f"  数据库      : {settings.db_path} ({'存在' if settings.db_path.exists() else '不存在'})")
    print(f"  站点目录    : {settings.site_dir} ({'已生成' if (settings.site_dir / 'index.html').exists() else '未生成'})")
    print(f"  时区        : {settings.tz_name} ({settings.tz})")
    r = settings.readiness()
    print(f"  AI 润色     : {'已配置 ' + r['ai_model'] if r['ai'] else '未配置（规则引擎 + 编辑稿兜底）'}")
    print(f"  Telegram    : {'已配置' if r['telegram'] else '未配置'}")
    print(f"  邮件        : {'已配置' if r['email'] else '未配置'}")
    print(f"  Apify       : {'已配置' if r['apify'] else '未配置（本管道默认直连抓取，不依赖 Apify）'}")
    try:
        terms = library.load_terms()
        layers, cards = library.load_knowledge()
        types, exercises = library.load_exercises()
        refs = library.load_references()
        print(f"  内容库      : 日语 {len(terms)} 词 / 知识卡 {len(cards)} 张 / 训练题 {len(exercises)} 道 / 官方参考 {len(refs)} 条")
    except Exception as exc:  # noqa: BLE001
        print(f"  内容库      : 读取失败 {exc}")
    conn = connect()
    try:
        print(f"  入库数据    : 日报 {conn.execute('SELECT COUNT(*) n FROM digests').fetchone()['n']} 期 / 事件 {conn.execute('SELECT COUNT(*) n FROM events').fetchone()['n']} 个 / 榜单快照 {conn.execute('SELECT COUNT(*) n FROM chart_snapshots').fetchone()['n']} 个 / 文章 {conn.execute('SELECT COUNT(*) n FROM articles').fetchone()['n']} 篇")
        rows = conn.execute(
            "SELECT r.* FROM source_runs r JOIN (SELECT source, MAX(id) mid FROM source_runs GROUP BY source) m ON m.mid=r.id ORDER BY r.source"
        ).fetchall()
        print("  最近一次采集：")
        for row in rows:
            status = "OK " if row["status"] == "ok" else "ERR"
            print(f"    [{status}] {row['source']:<24} {row['items']:>4} 条  {str(row['finished_at'])[:19]}  {str(row['message'] or '')[:90]}")
    finally:
        conn.close()
    if args.network:
        print("  网络探针：")
        from .http import fetch
        for name, url in [("Billboard JAPAN", "https://www.billboard-japan.com/charts/detail?a=hot100"),
                          ("ORICON", "https://www.oricon.co.jp/rank/js/w/")]:
            try:
                resp = fetch(url, timeout=12, retries=0)
                print(f"    [OK ] {name} HTTP {resp.status} · {len(resp.data)} bytes")
            except Exception as exc:  # noqa: BLE001
                print(f"    [ERR] {name} {str(exc)[:110]}")
    if not r["ai"]:
        print("  提示：复制 .env.example 为 .env，填入 LLM_API_KEY（DeepSeek）即可启用 AI 润色；不填也能用。")
    if not r["telegram"]:
        print("  提示：在 .env 填入 TELEGRAM_BOT_TOKEN 与 TELEGRAM_CHAT_ID 后，运行 python run.py push 即可推送。")
    return 0


def cmd_site(args: argparse.Namespace) -> int:
    init_db()
    from .site_builder import build_site

    conn = connect()
    try:
        site = build_site(conn)
        print(f"站点已构建：{site / 'index.html'}")
        return 0
    finally:
        conn.close()


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="run.py", description="企划训练场 · A&R Field Notes — Sony Music 企划训练管道")
    p.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    sub = p.add_subparsers(dest="command")

    s = sub.add_parser("init", help="初始化数据目录与数据库")
    s.set_defaults(func=cmd_init)

    s = sub.add_parser("collect", help="采集所有数据源并归并事件/信号")
    s.add_argument("--skip-news", action="store_true", help="只抓榜单，不抓新闻")
    s.set_defaults(func=cmd_collect)

    s = sub.add_parser("daily", help="每日主流程：采集 → 归并 → 日报 → 周报(周日) → 站点 → 推送")
    s.add_argument("--date", help="日报日期 YYYY-MM-DD（默认今天）")
    s.add_argument("--scheduled", action="store_true", help="定时任务模式：23:59 运行生成次日刊，周报仍按采集日")
    s.add_argument("--no-collect", action="store_true", help="跳过网络采集，仅用已有数据生成")
    s.add_argument("--no-ai", action="store_true", help="本次不使用 LLM 润色")
    s.add_argument("--no-push", action="store_true", help="不推送 Telegram/邮件")
    s.add_argument("--weekly", action="store_true", help="无论星期几都生成周报")
    s.set_defaults(func=cmd_daily)

    s = sub.add_parser("weekly", help="生成/更新周报并更新站点")
    s.add_argument("--date", help="周报所在日期（默认今天，取该日期所在自然周）")
    s.add_argument("--no-ai", action="store_true")
    s.set_defaults(func=cmd_weekly)

    s = sub.add_parser("retract", help="维护：撤下指定日期的日报并重建站点")
    s.add_argument("--date", required=True, help="要撤下的日报日期 YYYY-MM-DD")
    s.set_defaults(func=cmd_retract)

    s = sub.add_parser("relabel", help="维护：只改某期日报的日期显示并重建站点")
    s.add_argument("--from", dest="from_date", required=True, help="当前日期 YYYY-MM-DD")
    s.add_argument("--to", dest="to_date", required=True, help="新的显示日期 YYYY-MM-DD")
    s.set_defaults(func=cmd_relabel)

    s = sub.add_parser("push", help="推送最新日报到 Telegram / 邮件")
    s.add_argument("--dry", action="store_true", help="只预览，不实际发送")
    s.add_argument("--date", help="指定日期 YYYY-MM-DD")
    s.set_defaults(func=cmd_push)

    s = sub.add_parser("serve", help="启动本地站点（练习记录写入 SQLite）")
    s.add_argument("--port", type=int, default=settings.site_port)
    s.add_argument("--host", default="127.0.0.1")
    s.add_argument("--open", action="store_true", help="启动后自动打开浏览器")
    s.set_defaults(func=cmd_serve)

    s = sub.add_parser("site", help="仅重新构建静态站点")
    s.set_defaults(func=cmd_site)

    s = sub.add_parser("doctor", help="环境与数据源自检")
    s.add_argument("--network", action="store_true", help="顺便测试 Billboard / Oricon 连通性")
    s.set_defaults(func=cmd_doctor)
    return p


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if not getattr(args, "command", None):
        parser.print_help()
        return 0
    try:
        return int(args.func(args) or 0)
    except KeyboardInterrupt:
        print("\n已取消。")
        return 130
    except Exception as exc:  # noqa: BLE001
        print(f"运行失败：{exc}")
        traceback.print_exc()
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
