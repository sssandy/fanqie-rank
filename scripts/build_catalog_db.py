#!/usr/bin/env python3
"""
Build a compact, indexed SQLite catalog database (catalog.db + catalog.db.gz)
from novels/dramas JSON snapshots (or directly from Firestore with --from-firestore)
and optionally upload catalog.db.gz to Google Cloud Storage.

Usage:
  python3 scripts/build_catalog_db.py --upload
  python3 scripts/build_catalog_db.py --from-firestore --upload
"""
import argparse
import gzip
import json
import os
import shutil
import sqlite3
import subprocess
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_NOVELS = os.path.join(ROOT, "novels_snapshot.json")
DEFAULT_DRAMAS = os.path.join(ROOT, "dramas_snapshot.json")
DEFAULT_DB = os.path.join(ROOT, "catalog.db")
DEFAULT_GZ = os.path.join(ROOT, "catalog.db.gz")
DEFAULT_GCS = "gs://wise-hexagon-h3x0l-catalog/catalog.db.gz"
MIN_LIST_RATING = 9.0

NOVEL_PROVIDER_NAMES = {
    "fanqie": "番茄小说",
    "qidian": "起点中文网",
    "qimao": "七猫中文网",
    "jjwxc": "晋江文学城",
    "changpei": "长佩文学",
    "faloo": "飞卢小说",
    "zongheng": "纵横中文网",
    "ciweimao": "刺猬猫",
    "wattpad": "Wattpad",
    "ridibooks": "Ridibooks",
    "kakaopage": "KakaoPage",
    "naverseries": "Naver Series",
    "goodnovel": "GoodNovel",
    "novelupdates": "NovelUpdates",
    "scribblehub": "ScribbleHub",
}

DRAMA_PROVIDER_NAMES = {
    "hongguo": "红果短剧",
    "douyin_manju": "抖音AI漫剧",
    "douyin": "抖音短剧",
    "pinedrama": "PineDrama",
    "baidu_rank": "百度漫剧榜",
    "kuaishou": "快手星芒",
}

PUBLISHED_ORIG_CATS = {
    "精品小说", "文学经典", "历史", "影视小说", "个人成长",
    "心理", "传记", "科普", "社科", "经管", "童书",
    "散文", "诗歌", "古典文学", "外国文学", "纪实", "艺术", "哲学",
}

ALLOWED_TONES = [
    "crimson", "obsidian", "navy", "emerald", "indigo", "slate",
    "amber", "teal", "rose", "plum", "orange", "sky", "sage",
    "bronze", "charcoal", "jade", "cobalt", "burgundy", "terracotta", "forest",
]


def pick_tone(title: str) -> str:
    h = 0
    for ch in str(title or ""):
        h = (h * 31 + ord(ch)) & 0xFFFFFFFF
    return ALLOWED_TONES[h % len(ALLOWED_TONES)]


def strip_drama_prefix(raw_id: str) -> str:
    s = str(raw_id or "").strip()
    return s[len("hongguo_"):] if s.startswith("hongguo_") else s


def is_published_book(n: dict) -> int:
    if n.get("isPublished") is True:
        return 1
    if n.get("rankBoard") == "精品小说榜":
        return 1
    if str(n.get("origCategory") or "").strip() in PUBLISHED_ORIG_CATS:
        return 1
    tags = n.get("tags") or []
    for t in tags:
        if str(t or "").strip() in ("出版", "精品小说", "文学经典"):
            return 1
    return 0


def norm_novel_provider(n: dict):
    pid = str(n.get("provider") or n.get("platform") or "fanqie").strip().lower() or "fanqie"
    pname = str(n.get("providerName") or NOVEL_PROVIDER_NAMES.get(pid) or pid).strip()
    return pid, pname


def norm_drama_provider(d: dict):
    pid = str(d.get("provider") or d.get("platform") or "hongguo").strip().lower() or "hongguo"
    pname = str(d.get("providerName") or d.get("platformName") or DRAMA_PROVIDER_NAMES.get(pid) or pid).strip()
    return pid, pname


def from_fs_val(v: dict):
    if "stringValue" in v:
        return v["stringValue"]
    if "integerValue" in v:
        return int(v["integerValue"])
    if "doubleValue" in v:
        return float(v["doubleValue"])
    if "booleanValue" in v:
        return bool(v["booleanValue"])
    if "nullValue" in v:
        return None
    if "timestampValue" in v:
        return v["timestampValue"]
    if "arrayValue" in v:
        return [from_fs_val(x) for x in v["arrayValue"].get("values", [])]
    if "mapValue" in v:
        return {k: from_fs_val(val) for k, val in v["mapValue"].get("fields", {}).items()}
    return None


def export_firestore_collection(project: str, database: str, col: str) -> list:
    tok = subprocess.check_output(["gcloud", "auth", "print-access-token"]).decode().strip()
    base = f"https://firestore.googleapis.com/v1/projects/{project}/databases/{database}/documents"
    headers = {"Authorization": f"Bearer {tok}", "x-goog-user-project": project}
    docs = []
    page_token = None
    while True:
        url = f"{base}/{col}?pageSize=300"
        if page_token:
            url += "&pageToken=" + urllib.parse.quote(page_token)
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=30) as r:
            data = json.loads(r.read())
        for d in data.get("documents", []):
            doc_id = d["name"].split("/")[-1]
            obj = {k: from_fs_val(v) for k, v in d.get("fields", {}).items()}
            obj["id"] = doc_id
            docs.append(obj)
        page_token = data.get("nextPageToken")
        if not page_token:
            break
    return docs


def build_db(novels: list, dramas: list, db_path: str):
    if os.path.exists(db_path):
        os.remove(db_path)

    conn = sqlite3.connect(db_path)
    cur = conn.cursor()
    cur.executescript(
        """
        PRAGMA journal_mode = OFF;
        PRAGMA synchronous = OFF;
        PRAGMA temp_store = MEMORY;

        CREATE TABLE meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE novels (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            author TEXT NOT NULL,
            provider TEXT NOT NULL,
            providerName TEXT NOT NULL,
            category TEXT NOT NULL,
            origCategory TEXT NOT NULL,
            channel TEXT NOT NULL,
            status TEXT NOT NULL,
            isPublished INTEGER NOT NULL,
            isPeak INTEGER NOT NULL,
            effectiveRating REAL NOT NULL,
            ratingCount INTEGER NOT NULL,
            readsCount INTEGER NOT NULL,
            wordCountWan REAL NOT NULL,
            searchText TEXT NOT NULL,
            rawJson TEXT NOT NULL
        );

        CREATE TABLE dramas (
            id TEXT PRIMARY KEY,
            strippedId TEXT NOT NULL,
            title TEXT NOT NULL,
            provider TEXT NOT NULL,
            providerName TEXT NOT NULL,
            platformsPipe TEXT NOT NULL,
            category TEXT NOT NULL,
            tagsPipe TEXT NOT NULL,
            effectiveRating REAL NOT NULL,
            ratingCount INTEGER NOT NULL,
            peakHot REAL NOT NULL,
            likeCount INTEGER NOT NULL,
            newAt TEXT NOT NULL,
            searchText TEXT NOT NULL,
            rawJson TEXT NOT NULL
        );

        CREATE TABLE fallback_dramas (
            strippedId TEXT PRIMARY KEY,
            rawJson TEXT NOT NULL
        );
        """
    )

    # 1. Process novels + build reverse drama->novels index
    drama_to_novels = {}
    fallback_dramas = {}
    novels_by_id = {}
    novel_provider_counts = {}
    novel_cat_counts = {}
    novel_rated_sum = 0.0
    novel_rated_count = 0
    novel_completed = 0
    novel_peak = 0
    novel_total_reviews = 0

    novel_rows = []
    for n in novels:
        nid = str(n.get("id") or "").strip()
        if not nid:
            continue
        pid, pname = norm_novel_provider(n)
        title = str(n.get("title") or "").strip()
        author = str(n.get("author") or "").strip()
        cat = str(n.get("category") or "其他").strip()
        orig_cat = str(n.get("origCategory") or "").strip()
        channel = str(n.get("channel") or "综合").strip()
        status = str(n.get("status") or "").strip()
        eff = float(n.get("effectiveRating") or 0)
        rc = int(n.get("ratingCount") or 0) + int(n.get("communityCount") or 0)
        reads = int(n.get("readsCount") or round(float(n.get("readersWan") or 0) * 10000))
        wc = float(n.get("wordCountWan") or 0)
        pub = is_published_book(n)
        peak = 1 if n.get("isPeak") else 0
        tags = n.get("tags") if isinstance(n.get("tags"), list) else []

        enriched = dict(n)
        enriched["provider"] = pid
        enriched["providerName"] = pname
        novels_by_id[nid] = enriched

        novel_provider_counts.setdefault(pid, {"id": pid, "name": pname, "count": 0})["count"] += 1
        novel_cat_counts[cat] = novel_cat_counts.get(cat, 0) + 1
        if eff >= MIN_LIST_RATING:
            novel_rated_count += 1
            novel_rated_sum += eff
        if status == "已完结":
            novel_completed += 1
        if peak:
            novel_peak += 1
        novel_total_reviews += int(n.get("communityCount") or 0)

        search_text = f"{title} {author} {cat} {orig_cat} {' '.join(str(t) for t in tags)}".lower()
        novel_rows.append((
            nid, title, author, pid, pname, cat, orig_cat, channel, status,
            pub, peak, eff, rc, reads, wc, search_text,
            json.dumps(enriched, ensure_ascii=False, separators=(",", ":")),
        ))

        rds = n.get("relatedDramas") if isinstance(n.get("relatedDramas"), list) else []
        if rds:
            nref = {
                "novelId": nid,
                "title": title,
                "author": author,
                "provider": pid,
                "providerName": pname,
                "effectiveRating": eff,
                "coverUrl": str(n.get("coverUrl") or n.get("cover") or ""),
                "coverTone": str(n.get("coverTone") or pick_tone(title)),
                "category": orig_cat or cat,
                "wordCountWan": wc,
                "status": status,
            }
            for rd in rds:
                raw_did = str(rd.get("dramaId") or rd.get("id") or "").strip()
                norm_did = strip_drama_prefix(raw_did)
                if not norm_did:
                    continue
                lst = drama_to_novels.setdefault(norm_did, [])
                if not any(x["novelId"] == nid for x in lst):
                    lst.append(nref)
                if norm_did not in fallback_dramas:
                    dtitle = str(rd.get("dramaTitle") or rd.get("title") or title).strip()
                    dscore = float(rd.get("score") or 0)
                    br = int(rd.get("bestRank") or 0)
                    dpid = str(rd.get("platform") or "hongguo").strip().lower() or "hongguo"
                    dpname = str(rd.get("platformName") or DRAMA_PROVIDER_NAMES.get(dpid) or "红果短剧").strip()
                    summary = str(n.get("summary") or "")
                    fallback_dramas[norm_did] = {
                        "id": norm_did,
                        "title": dtitle,
                        "cover": str(rd.get("coverUrl") or rd.get("cover") or ""),
                        "coverTone": pick_tone(dtitle),
                        "category": cat or "短剧改编",
                        "provider": dpid,
                        "providerName": dpname,
                        "platforms": [dpid],
                        "eps": int(rd.get("eps") or 0),
                        "rating": dscore,
                        "effectiveRating": dscore,
                        "ratingCount": 1 if dscore > 0 else 0,
                        "communityCount": 0,
                        "hasRating": dscore > 0,
                        "peakHot": float(rd.get("heatScore") or 0),
                        "bestRank": br if 0 < br < 9000 else 0,
                        "daysOnBoard": 0,
                        "intro": f"改编自《{title}》：{summary[:180]}" if summary else f"改编自网文《{title}》",
                        "tags": tags[:4],
                        "cast": [],
                        "likeCount": 0,
                        "favCount": 0,
                        "reviewCount": 0,
                        "newAt": "",
                        "url": str(rd.get("url") or ""),
                    }

    cur.executemany(
        "INSERT INTO novels VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        novel_rows,
    )

    # 2. Process dramas + attach pre-resolved relatedNovels
    drama_provider_counts = {}
    drama_cat_counts = {}
    drama_rated_sum = 0.0
    drama_rated_count = 0
    seen_drama_stripped = set()
    drama_rows = []

    for d in dramas:
        did = str(d.get("id") or "").strip()
        if not did:
            continue
        stripped = strip_drama_prefix(did)
        seen_drama_stripped.add(stripped)
        pid, pname = norm_drama_provider(d)
        title = str(d.get("title") or "").strip()
        rating = float(d.get("score") if d.get("score") is not None else (d.get("rating") or 0))
        rc = int(d.get("ratingCount") or 0)
        peak_hot = float(d.get("heatScore") or d.get("peakHot") or d.get("playCount") or 0)
        br = int(d.get("bestRank") or 0)
        best_rank = br if 0 < br < 9000 else 0
        tags = d.get("tags") if isinstance(d.get("tags"), list) else []
        cast = d.get("cast") if isinstance(d.get("cast"), list) else []
        raw_cat = str(d.get("category") or "").strip()
        cat = raw_cat or (str(tags[0]).strip() if tags else "短剧")
        platforms = (
            [str(x).strip().lower() for x in d["platforms"] if str(x).strip()]
            if isinstance(d.get("platforms"), list) and d["platforms"]
            else [pid]
        )
        if pid not in platforms:
            platforms.append(pid)
        like_count = int(d.get("likeCount") or 0)
        new_at = str(d.get("releaseDate") or d.get("newAt") or d.get("firstSeenDate") or "").strip()
        intro = str(d.get("intro") or "").strip()

        # Merge linked novels from both novel.relatedDramas and drama.sourceNovelId
        linked = []
        seen_nids = set()
        for ref in drama_to_novels.get(did, []) + drama_to_novels.get(stripped, []):
            if ref["novelId"] not in seen_nids:
                seen_nids.add(ref["novelId"])
                linked.append(ref)
        snid = str(d.get("sourceNovelId") or "").strip()
        if snid and snid not in seen_nids:
            m = novels_by_id.get(snid)
            if m:
                mpid, mpname = norm_novel_provider(m)
                linked.append({
                    "novelId": m["id"],
                    "title": m.get("title") or str(d.get("sourceNovelTitle") or ""),
                    "author": m.get("author") or "",
                    "provider": mpid,
                    "providerName": mpname,
                    "effectiveRating": float(m.get("effectiveRating") or 0),
                    "coverUrl": str(m.get("coverUrl") or m.get("cover") or ""),
                    "coverTone": str(m.get("coverTone") or pick_tone(m.get("title"))),
                    "category": str(m.get("origCategory") or m.get("category") or ""),
                    "wordCountWan": float(m.get("wordCountWan") or 0),
                    "status": str(m.get("status") or ""),
                })
            elif d.get("sourceNovelTitle"):
                spid = str(d.get("sourceNovelPlatform") or "fanqie").strip().lower() or "fanqie"
                linked.append({
                    "novelId": snid,
                    "title": str(d.get("sourceNovelTitle")),
                    "author": "",
                    "provider": spid,
                    "providerName": NOVEL_PROVIDER_NAMES.get(spid, spid),
                    "effectiveRating": 0,
                    "coverUrl": "",
                    "coverTone": pick_tone(str(d.get("sourceNovelTitle"))),
                    "category": "",
                    "wordCountWan": 0,
                    "status": "",
                })

        norm_d = {
            "id": did,
            "title": title,
            "cover": str(d.get("coverUrl") or d.get("cover") or "").strip(),
            "coverTone": str(d.get("coverTone") or pick_tone(title)),
            "category": cat,
            "provider": pid,
            "providerName": pname,
            "platforms": platforms,
            "eps": int(d.get("eps") or 0),
            "rating": rating,
            "effectiveRating": round(rating, 2),
            "ratingCount": rc,
            "communityCount": 0,
            "hasRating": rating > 0,
            "peakHot": peak_hot,
            "playCount": int(d.get("playCount") or 0),
            "bestRank": best_rank,
            "daysOnBoard": int(d.get("daysOnBoard") or 0),
            "likeCount": like_count,
            "favCount": int(d.get("favCount") or 0),
            "reviewCount": int(d.get("reviewCount") or 0),
            "intro": intro,
            "tags": tags,
            "cast": cast,
            "newAt": new_at,
            "url": str(d.get("url") or "").strip(),
            "relatedNovels": linked,
            "relatedNovelCount": len(linked),
        }

        drama_provider_counts.setdefault(pid, {"id": pid, "name": pname, "count": 0})["count"] += 1
        drama_cat_counts[cat] = drama_cat_counts.get(cat, 0) + 1
        if rating >= MIN_LIST_RATING:
            drama_rated_count += 1
            drama_rated_sum += rating

        platforms_pipe = "|" + "|".join(platforms) + "|"
        tags_pipe = "|" + "|".join(str(t).strip() for t in tags if str(t).strip()) + "|"
        search_text = f"{title} {cat} {pname} {' '.join(str(t) for t in tags)} {' '.join(str(c) for c in cast)} {intro}".lower()
        drama_rows.append((
            did, stripped, title, pid, pname, platforms_pipe, cat, tags_pipe,
            round(rating, 2), rc, peak_hot, like_count, new_at, search_text,
            json.dumps(norm_d, ensure_ascii=False, separators=(",", ":")),
        ))

    cur.executemany(
        "INSERT INTO dramas VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        drama_rows,
    )

    # 3. Insert fallback dramas (only those not already in dramas table)
    fb_rows = []
    for stripped, fd in fallback_dramas.items():
        if stripped in seen_drama_stripped:
            continue
        linked = drama_to_novels.get(stripped, [])
        fd["relatedNovels"] = linked
        fd["relatedNovelCount"] = len(linked)
        fb_rows.append((stripped, json.dumps(fd, ensure_ascii=False, separators=(",", ":"))))
    cur.executemany("INSERT INTO fallback_dramas VALUES (?,?)", fb_rows)

    # 4. Pre-computed metadata
    novel_providers = sorted(novel_provider_counts.values(), key=lambda x: -x["count"])
    drama_providers = sorted(drama_provider_counts.values(), key=lambda x: -x["count"])
    novel_categories = sorted(
        [{"name": k, "count": v} for k, v in novel_cat_counts.items()],
        key=lambda x: -x["count"],
    )
    drama_categories = sorted(
        [{"name": k, "count": v} for k, v in drama_cat_counts.items()],
        key=lambda x: -x["count"],
    )
    novel_stats = {
        "totalCount": novel_rated_count,
        "totalAllCount": len(novel_rows),
        "avgRating": round(novel_rated_sum / novel_rated_count, 2) if novel_rated_count else 0,
        "completedCount": novel_completed,
        "peakCount": novel_peak,
        "totalReviews": novel_total_reviews,
    }
    drama_stats = {
        "totalRatedCount": drama_rated_count,
        "totalCatalogCount": len(drama_rows),
        "sourceTotal": len(drama_rows),
        "snapshotDate": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "avgRating": round(drama_rated_sum / drama_rated_count, 2) if drama_rated_count else 0,
        "totalReviews": 0,
    }
    meta_entries = {
        "novel_stats": novel_stats,
        "novel_providers": novel_providers,
        "novel_categories": novel_categories,
        "drama_stats": drama_stats,
        "drama_providers": drama_providers,
        "drama_categories": drama_categories,
        "built_at": datetime.now(timezone.utc).isoformat(),
    }
    cur.executemany(
        "INSERT INTO meta VALUES (?,?)",
        [(k, json.dumps(v, ensure_ascii=False, separators=(",", ":"))) for k, v in meta_entries.items()],
    )

    # 5. Create B-tree indexes for instant <2ms filtered pagination
    cur.executescript(
        """
        CREATE INDEX idx_novels_default ON novels(effectiveRating DESC, ratingCount DESC, readsCount DESC);
        CREATE INDEX idx_novels_provider ON novels(provider, isPublished, effectiveRating DESC, ratingCount DESC);
        CREATE INDEX idx_novels_category ON novels(category, effectiveRating DESC);
        CREATE INDEX idx_novels_words ON novels(wordCountWan DESC, effectiveRating DESC);
        CREATE INDEX idx_dramas_default ON dramas(effectiveRating DESC, ratingCount DESC, peakHot DESC);
        CREATE INDEX idx_dramas_provider ON dramas(provider, effectiveRating DESC, ratingCount DESC);
        CREATE INDEX idx_dramas_stripped ON dramas(strippedId);
        CREATE INDEX idx_dramas_hot ON dramas(peakHot DESC, effectiveRating DESC);
        ANALYZE;
        """
    )
    conn.commit()
    conn.close()
    return len(novel_rows), len(drama_rows), len(fb_rows)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--from-firestore", action="store_true", help="Export fresh from Firestore first")
    parser.add_argument("--project", default="wise-hexagon-h3x0l")
    parser.add_argument("--database", default="fanqie-rank-db")
    parser.add_argument("--novels", default=DEFAULT_NOVELS)
    parser.add_argument("--dramas", default=DEFAULT_DRAMAS)
    parser.add_argument("--out-db", default=DEFAULT_DB)
    parser.add_argument("--out-gz", default=DEFAULT_GZ)
    parser.add_argument("--gcs", default=DEFAULT_GCS)
    parser.add_argument("--upload", action="store_true", help="Upload catalog.db.gz to GCS")
    args = parser.parse_args()

    t0 = time.time()
    if args.from_firestore:
        print("Exporting novels & dramas from Firestore...")
        novels = export_firestore_collection(args.project, args.database, "novels")
        dramas = export_firestore_collection(args.project, args.database, "dramas")
    else:
        with open(args.novels, encoding="utf-8") as f:
            novels = json.load(f)
        with open(args.dramas, encoding="utf-8") as f:
            dramas = json.load(f)

    n_cnt, d_cnt, fb_cnt = build_db(novels, dramas, args.out_db)
    with open(args.out_db, "rb") as f_in, gzip.open(args.out_gz, "wb", compresslevel=6) as f_out:
        shutil.copyfileobj(f_in, f_out)

    db_mb = os.path.getsize(args.out_db) / (1024 * 1024)
    gz_mb = os.path.getsize(args.out_gz) / (1024 * 1024)
    print(f"Built {args.out_db} ({db_mb:.2f} MB) -> {args.out_gz} ({gz_mb:.2f} MB) in {time.time()-t0:.1f}s")
    print(f"  novels={n_cnt}, dramas={d_cnt}, fallback_dramas={fb_cnt}")

    if args.upload:
        print(f"Uploading {args.out_gz} -> {args.gcs}...")
        subprocess.check_call([
            "gcloud", "storage", "cp", args.out_gz, args.gcs,
            f"--billing-project={args.project}",
            "--cache-control=no-cache",
        ])
        print("Uploaded successfully!")


if __name__ == "__main__":
    main()
