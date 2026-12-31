#!/usr/bin/env python3
"""
番茄高分榜 · 慢速合规数据清洗与批量导入脚本

用途：
  1. 将你本地整理的 CSV / JSON 书单自动去重、过滤掉 9.0 分以下作品，并生成标准 JSON 导入文件；
  2. 支持按批次、带礼貌间隔（--delay）自动推送到线上网站 API（/api/novels/batch）；
  3. 本脚本严格遵守目标站点访问规范，不包含任何绕过反爬、验证码或字体混淆解码的逻辑。

使用示例：
  # 仅清洗转换本地 CSV -> 标准 JSON（过滤 < 9.0 分）
  python3 scripts/import_novels.py --input books.csv --output clean_books.json

  # 慢速分批上传到线上网站（每批 100 本，每批间隔 3 秒）
  python3 scripts/import_novels.py --input books.csv --upload \\
    --api https://fanqie-top.cloud.run/api/novels/batch \\
    --token "<你的管理员 Firebase ID Token>" \\
    --batch-size 100 --delay 3
"""

import argparse
import csv
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

MIN_RATING = 9.0


def normalize_row(raw: dict) -> dict | None:
    title = str(raw.get("title") or raw.get("书名") or "").strip()
    author = str(raw.get("author") or raw.get("作者") or "").strip()
    rating_raw = raw.get("rating") if raw.get("rating") is not None else raw.get("评分")
    try:
        rating = float(rating_raw)
    except (TypeError, ValueError):
        return None

    if not title or not author or rating < MIN_RATING or rating > 10.0:
        return None

    tags_raw = raw.get("tags") or raw.get("标签") or ""
    if isinstance(tags_raw, list):
        tags = [str(t).strip() for t in tags_raw if str(t).strip()][:4]
    else:
        tags = [t.strip() for t in str(tags_raw).replace("，", ",").replace("/", ",").replace(" ", ",").split(",") if t.strip()][:4]

    def to_int(val, default=0):
        try:
            return max(0, int(round(float(val))))
        except (TypeError, ValueError):
            return default

    is_peak_val = raw.get("isPeak", raw.get("巅峰榜", False))
    is_peak = str(is_peak_val).strip().lower() in ("true", "1", "yes", "是")

    status_raw = str(raw.get("status") or raw.get("状态") or "已完结").strip()
    status = "连载中" if "连载" in status_raw else "已完结"

    return {
        "title": title[:80],
        "author": author[:50],
        "category": str(raw.get("category") or raw.get("分类") or "轻小说").strip(),
        "status": status,
        "rating": round(rating, 2),
        "ratingCount": max(1, to_int(raw.get("ratingCount") or raw.get("评分人数"), 1000)),
        "wordCountWan": to_int(raw.get("wordCountWan") or raw.get("字数万"), 0),
        "readersWan": to_int(raw.get("readersWan") or raw.get("在读万"), 0),
        "tags": tags,
        "isPeak": is_peak,
        "summary": str(raw.get("summary") or raw.get("简介") or "暂无简介").strip()[:400],
    }


def load_records(path: Path) -> list[dict]:
    if path.suffix.lower() == ".json":
        data = json.loads(path.read_text(encoding="utf-8-sig"))
        return data if isinstance(data, list) else [data]
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def upload_batches(items: list[dict], api_url: str, token: str, batch_size: int, delay: float) -> None:
    total_inserted = 0
    total_updated = 0
    total_skipped_low = 0
    total = len(items)

    for i in range(0, total, batch_size):
        chunk = items[i : i + batch_size]
        payload = json.dumps({"novels": chunk}, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(
            api_url,
            data=payload,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {token}",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                body = json.loads(resp.read().decode("utf-8"))
                total_inserted += body.get("inserted", 0)
                total_updated += body.get("updated", 0)
                total_skipped_low += body.get("skippedLowRating", 0)
                print(
                    f"[{i + 1}~{min(i + batch_size, total)}/{total}] "
                    f"新增 {body.get('inserted', 0)}，更新 {body.get('updated', 0)}，"
                    f"库内总数 {body.get('totalInDatabase', '?')}"
                )
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", errors="ignore")
            print(f"上传失败 (HTTP {e.code}): {detail}", file=sys.stderr)
            sys.exit(1)

        if i + batch_size < total and delay > 0:
            time.sleep(delay)

    print(f"全部完成：累计新增 {total_inserted}，更新 {total_updated}，过滤低分 {total_skipped_low}")


def main() -> None:
    parser = argparse.ArgumentParser(description="番茄高分榜 9.0+ 慢速清洗与批量导入工具")
    parser.add_argument("--input", required=True, help="输入 CSV 或 JSON 文件路径")
    parser.add_argument("--output", help="输出清洗后的 JSON 文件路径")
    parser.add_argument("--upload", action="store_true", help="是否分批上传到线上榜单")
    parser.add_argument(
        "--api",
        default="https://fanqie-top.cloud.run/api/novels/batch",
        help="线上批量导入接口 URL",
    )
    parser.add_argument("--token", default="", help="管理员 Firebase ID Token")
    parser.add_argument("--batch-size", type=int, default=100, help="每批上传数量（建议 50~200）")
    parser.add_argument("--delay", type=float, default=3.0, help="每批之间的礼貌间隔秒数")
    args = parser.parse_args()

    raw_rows = load_records(Path(args.input))
    dedup: dict[str, dict] = {}
    dropped = 0
    for r in raw_rows:
        item = normalize_row(r)
        if not item:
            dropped += 1
            continue
        key = f"{item['title'].lower()}__{item['author'].lower()}"
        dedup[key] = item

    clean_items = sorted(
        dedup.values(),
        key=lambda x: (x["rating"], x["ratingCount"]),
        reverse=True,
    )
    print(f"原始记录: {len(raw_rows)} | 过滤(<9.0或无效): {dropped} | 去重后可入榜: {len(clean_items)}")

    if args.output:
        out_path = Path(args.output)
        out_path.write_text(json.dumps(clean_items, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"已写入清洗文件: {out_path}")

    if args.upload:
        if not args.token:
            print("错误：使用 --upload 时必须传入管理员 --token", file=sys.stderr)
            sys.exit(1)
        batch_size = max(1, min(400, args.batch_size))
        upload_batches(clean_items, args.api, args.token, batch_size, max(0.0, args.delay))


if __name__ == "__main__":
    main()
