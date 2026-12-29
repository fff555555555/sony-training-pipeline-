"""Temporary probe: compare Oricon accessibility across GitHub hosted runners."""
import platform
import time
import urllib.error
import urllib.request

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "ja,zh-CN;q=0.8,en;q=0.6"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            body = r.read(3000000)
            return r.status, len(body), ("box-rank-entry" in body.decode("cp932", "replace"))
    except urllib.error.HTTPError as exc:
        return exc.code, 0, False
    except Exception as exc:  # noqa: BLE001
        return type(exc).__name__, 0, False


print("RUNNER:", platform.system(), platform.release(), flush=True)
for code in ("ja", "js"):
    status, size, rank = get(f"https://www.oricon.co.jp/rank/{code}/w/")
    print(f"{code} page1 status={status} bytes={size} rank_entry={rank}", flush=True)
    time.sleep(6)
    for page in range(2, 6):
        status, size, rank = get(f"https://www.oricon.co.jp/rank/{code}/w/2026-12-28/p/{page}/")
        print(f"{code} page{page} status={status} bytes={size} rank_entry={rank}", flush=True)
        time.sleep(6)
