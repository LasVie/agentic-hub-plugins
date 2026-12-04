"""对本地 HAR 的耗时和等待阶段进行排序，输出脱敏摘要。"""

import argparse
from collections import Counter
from datetime import datetime
import json, math
from pathlib import Path
from urllib.parse import urlsplit
from common import fresh_output, main_guard, save_json

PHASES = {
    "blocked": "队列",
    "dns": "域名解析",
    "connect": "连接（含 TLS）",
    "send": "发送",
    "wait": "等待响应",
    "receive": "接收",
}


def number(v):
    return v if type(v) in (float, int) and math.isfinite(v) and v >= 0 else None


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("har")
    p.add_argument("output")
    a = p.parse_args()
    entries = json.loads(Path(a.har).read_text(encoding="utf-8-sig"))["log"]["entries"]
    if not isinstance(entries, list) or not entries:
        raise ValueError("HAR 缺少非空的 log.entries")
    lines = []
    intervals = []
    hosts = Counter()
    bad = []
    for n, e in enumerate(entries, 1):
        req = e.get("request") or {}
        dur = number(e.get("time"))
        if dur is None:
            bad.append(n)
            continue
        try:
            domain = urlsplit(req.get("url", "")).hostname
        except ValueError:
            domain = None
        host = domain or "未提供主机"
        hosts[host] += 1
        timings = e.get("timings") or {}
        phases = {
            label: v
            for key, label in PHASES.items()
            if (v := number(timings.get(key))) is not None
        }
        top = (
            max(phases, key=phases.get)
            if phases and max(phases.values()) > 0
            else "未知"
        )
        try:
            stamp = datetime.fromisoformat(e["startedDateTime"].replace("Z", "+00:00"))
            if stamp.tzinfo is not None:
                start = stamp.timestamp() * 1000
                if dur > 0:
                    intervals.extend([(start, 1), (start + dur, -1)])
        except (ValueError, TypeError, KeyError, OverflowError):
            pass
        lines.append(
            {
                "请求序号": n,
                "主机": host,
                "状态码": (e.get("response") or {}).get("status"),
                "总耗时毫秒": dur,
                "最长阶段": top,
                "阶段毫秒": phases,
            }
        )
    if not lines:
        raise ValueError("没有具备有效总耗时的请求")
    active = peak = 0
    busy = 0
    last = None
    for ts, delta in sorted(intervals):
        if active and last is not None:
            busy += ts - last
        active += delta
        peak = max(active, peak)
        last = ts
    lines.sort(key=lambda r: (-r["总耗时毫秒"], r["请求序号"]))
    with fresh_output(a.output) as out:
        save_json(
            out / "requests.json",
            {
                "有效请求": len(lines),
                "忽略耗时无效的序号": bad,
                "有效正时长区间数": len(intervals) // 2,
                "峰值并发": peak if intervals else None,
                "可定位区间并集毫秒": round(busy, 2) if intervals else None,
                "主机计数": dict(hosts),
                "慢请求": lines,
            },
        )
        report = [
            "# 网络请求耗时",
            "",
            f"有效请求 {len(lines)} 个。以原 HAR 的请求序号回查前十项。",
            "",
        ] + [
            f"- 请求 {r['请求序号']}，{r['主机']}，{r['总耗时毫秒']:.1f} ms，最长阶段为{r['最长阶段']}。"
            for r in lines[:10]
        ]
        (out / "summary.md").write_text("\n".join(report) + "\n", encoding="utf-8")
    print(f"已核查 {len(lines)} 个请求")


if __name__ == "__main__":
    main_guard(main)
