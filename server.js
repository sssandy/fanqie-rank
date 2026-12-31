import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { initializeApp as initializeAdminApp, getApps } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const configPath = path.join(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8'));

const adminApp = getApps().length
  ? getApps()[0]
  : initializeAdminApp({ projectId: firebaseConfig.projectId });

const adminAuth = getAdminAuth(adminApp);
const firestore = getAdminFirestore(adminApp, firebaseConfig.firestoreDatabaseId);

const app = express();
app.use(express.json({ limit: '5mb' }));

// Built-in gzip compression for API JSON responses > 1 KB
app.use((req, res, next) => {
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!acceptEncoding.includes('gzip')) return next();

  const origJson = res.json.bind(res);
  res.json = (body) => {
    const raw = Buffer.from(JSON.stringify(body), 'utf-8');
    if (raw.length < 1024) return origJson(body);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    const gz = zlib.gzipSync(raw, { level: 6 });
    res.setHeader('Content-Length', String(gz.length));
    return res.end(gz);
  };
  next();
});

const OWNER_EMAIL = String(process.env.OWNER_EMAIL || '').trim();
const GCS_BUCKET = String(process.env.CATALOG_GCS_BUCKET || 'wise-hexagon-h3x0l-catalog').trim();
const GCS_OBJECT = String(process.env.CATALOG_GCS_OBJECT || 'catalog.db.gz').trim();
const LOCAL_DB_PATH = process.env.K_SERVICE ? '/tmp/catalog.db' : path.join(__dirname, 'catalog.db');
const MIN_LIST_RATING = 9.0;

const ALLOWED_CATEGORIES = new Set([
  '悬疑脑洞',
  '都市高武',
  '玄幻仙侠',
  '历史穿越',
  '科幻末世',
  '现言甜宠',
  '古言宅斗',
  '规则怪谈',
  '轻小说',
]);

const ALLOWED_TONES = [
  'crimson', 'obsidian', 'navy', 'emerald', 'indigo', 'slate',
  'amber', 'teal', 'rose', 'plum', 'orange', 'sky', 'sage',
  'bronze', 'charcoal', 'jade', 'cobalt', 'burgundy', 'terracotta', 'forest',
];

function computeEffectiveRating(baseRating, baseCount, communitySum, communityCount) {
  const safeBaseRating = Number(baseRating) || 0;
  const safeBaseCount = Math.max(0, Number(baseCount) || 0);
  const safeCommSum = Number(communitySum) || 0;
  const safeCommCount = Math.max(0, Number(communityCount) || 0);
  const totalCount = safeBaseCount + safeCommCount;
  if (totalCount <= 0) return safeBaseRating > 0 ? Math.round(safeBaseRating * 100) / 100 : 0;
  const score = (safeBaseRating * safeBaseCount + safeCommSum) / totalCount;
  return Math.round(score * 100) / 100;
}

function pickTone(title) {
  let hash = 0;
  const s = String(title || '');
  for (let i = 0; i < s.length; i += 1) {
    hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  }
  return ALLOWED_TONES[hash % ALLOWED_TONES.length];
}

function normalizeCategory(raw) {
  const s = String(raw || '').trim();
  if (ALLOWED_CATEGORIES.has(s)) return s;
  if (/悬疑|脑洞|无限|灵异|推理/.test(s)) return '悬疑脑洞';
  if (/高武|都市|异能|神明|热血|战神|豪门|职场/.test(s)) return '都市高武';
  if (/玄幻|仙侠|修仙|武侠|洪荒|东方/.test(s)) return '玄幻仙侠';
  if (/历史|穿越|架空|大明|三国|科举|朝堂/.test(s)) return '历史穿越';
  if (/科幻|末世|星际|机甲|赛博|游戏体育/.test(s)) return '科幻末世';
  if (/现言|甜宠|言情|校园|年代|娱乐|重生|青春|双男主|快穿/.test(s)) return '现言甜宠';
  if (/古言|宅斗|宫斗|种田|世家|权谋|古风|医术/.test(s)) return '古言宅斗';
  if (/规则|怪谈|恐怖|诡异|惊悚/.test(s)) return '规则怪谈';
  return '轻小说';
}

function stripDramaPrefix(id) {
  return String(id || '').trim().replace(/^hongguo_/, '');
}

function isQuotaError(err) {
  return err?.code === 8 || /quota exceeded|resource_exhausted/i.test(String(err?.message || err?.details || ''));
}

// ---- SQLite + GCS Catalog Engine (0 Firestore reads for list/search/filter!) ----
let catalogDb = null;
let catalogMeta = null;
let catalogLoadPromise = null;

async function getGceAccessToken() {
  const res = await fetch(
    'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
    { headers: { 'Metadata-Flavor': 'Google' } }
  );
  if (!res.ok) throw new Error(`Metadata token fetch failed: HTTP ${res.status}`);
  const data = await res.json();
  return data.access_token;
}

async function downloadCatalogFromGcs(destPath) {
  const t0 = Date.now();
  const token = await getGceAccessToken();
  const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(GCS_BUCKET)}/o/${encodeURIComponent(GCS_OBJECT)}?alt=media`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    throw new Error(`GCS download failed (${GCS_BUCKET}/${GCS_OBJECT}): HTTP ${res.status}`);
  }
  const gzBuf = Buffer.from(await res.arrayBuffer());
  const dbBuf = zlib.gunzipSync(gzBuf);
  const tmpNext = `${destPath}.next`;
  fs.writeFileSync(tmpNext, dbBuf);
  fs.renameSync(tmpNext, destPath);
  console.log(
    `Downloaded ${GCS_OBJECT} (${(gzBuf.length / 1048576).toFixed(2)} MB gz -> ${(dbBuf.length / 1048576).toFixed(2)} MB sqlite) in ${Date.now() - t0}ms`
  );
}

function openSqliteCatalog(dbPath) {
  if (catalogDb) {
    try {
      catalogDb.close();
    } catch {
      // ignore close errors
    }
    catalogDb = null;
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA temp_store = MEMORY; PRAGMA cache_size = -16000;');
  const rows = db.prepare('SELECT key, value FROM meta').all();
  const meta = {};
  for (const r of rows) {
    try {
      meta[r.key] = JSON.parse(r.value);
    } catch {
      meta[r.key] = r.value;
    }
  }
  catalogDb = db;
  catalogMeta = meta;
  return db;
}

async function ensureCatalogDb(forceReload = false) {
  if (!forceReload && catalogDb) return catalogDb;
  if (catalogLoadPromise) return catalogLoadPromise;

  catalogLoadPromise = (async () => {
    try {
      const needDownload = forceReload || !fs.existsSync(LOCAL_DB_PATH);
      if (needDownload && process.env.K_SERVICE) {
        await downloadCatalogFromGcs(LOCAL_DB_PATH);
      } else if (needDownload && !fs.existsSync(LOCAL_DB_PATH)) {
        const localFallback = path.join(__dirname, 'catalog.db');
        if (fs.existsSync(localFallback)) {
          return openSqliteCatalog(localFallback);
        }
        await downloadCatalogFromGcs(LOCAL_DB_PATH);
      }
      return openSqliteCatalog(LOCAL_DB_PATH);
    } finally {
      catalogLoadPromise = null;
    }
  })();

  return catalogLoadPromise;
}

// Kick off background warm load immediately on server boot
ensureCatalogDb().catch((err) => {
  console.error('Initial catalog load failed:', err?.message || err);
});

// ---- Auth middlewares ----
async function verifyBearerToken(req, res, next) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: '请先登录后再操作' });
  }
  const token = authHeader.slice(7).trim();
  if (!token) return res.status(401).json({ error: '无效的登录凭证' });
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;
    return next();
  } catch {
    return res.status(401).json({ error: '登录状态已过期，请重新登录' });
  }
}

function requireOwner(req, res, next) {
  if (!OWNER_EMAIL || !req.user || req.user.email !== OWNER_EMAIL || !req.user.email_verified) {
    return res.status(403).json({ error: '仅管理员账号可使用此功能' });
  }
  return next();
}

// ---- Health ----
app.get('/api/health', async (_req, res) => {
  try {
    await ensureCatalogDb();
    res.json({
      ok: true,
      engine: 'sqlite+gcs',
      novels: catalogMeta?.novel_stats?.totalAllCount || 0,
      dramas: catalogMeta?.drama_stats?.totalCatalogCount || 0,
      builtAt: catalogMeta?.built_at || '',
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err?.message || 'catalog unavailable' });
  }
});

// ---- Novels API (Pure indexed SQLite queries — 0 Firestore reads!) ----
app.get('/api/novels', async (req, res) => {
  try {
    const db = await ensureCatalogDb();
    const view = String(req.query.view || 'all').trim();
    const provider = String(req.query.provider || 'all').trim().toLowerCase();
    const category = String(req.query.category || '全部').trim();
    const channel = String(req.query.channel || '全部').trim();
    const status = String(req.query.status || '全部').trim();
    const minRating = Number(req.query.minRating || (view === 'rated' ? MIN_LIST_RATING : 0));
    const minWordsRaw = Number(req.query.minWords);
    const minWords = Number.isFinite(minWordsRaw) && minWordsRaw > 0 ? minWordsRaw : 0;
    const webOnly = req.query.webOnly === 'true' || req.query.webOnly === '1';
    const q = String(req.query.q || '').trim().toLowerCase();
    const sort = String(req.query.sort || 'rating').trim();
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const pageSize = Math.min(100, Math.max(10, parseInt(String(req.query.pageSize || '20'), 10) || 20));

    const where = [];
    const params = [];

    if (view === 'rated') {
      where.push('effectiveRating >= ?');
      params.push(MIN_LIST_RATING);
    }
    if (provider && provider !== 'all' && provider !== '全部') {
      where.push('provider = ?');
      params.push(provider);
    }
    if (webOnly) {
      where.push('isPublished = 0');
    }
    if (category && category !== '全部') {
      where.push('category = ?');
      params.push(category);
    }
    if (channel && channel !== '全部') {
      where.push('channel = ?');
      params.push(channel);
    }
    if (status && status !== '全部') {
      where.push('status = ?');
      params.push(status);
    }
    if (minRating > 0) {
      where.push('effectiveRating >= ?');
      params.push(minRating);
    }
    if (minWords > 0) {
      where.push('wordCountWan > ?');
      params.push(minWords);
    }
    if (q) {
      where.push('instr(searchText, ?) > 0');
      params.push(q);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    let orderSql = 'ORDER BY effectiveRating DESC, ratingCount DESC, readsCount DESC';
    if (sort === 'ratingCount') {
      orderSql = 'ORDER BY ratingCount DESC, effectiveRating DESC, readsCount DESC';
    } else if (sort === 'readers') {
      orderSql = 'ORDER BY readsCount DESC, effectiveRating DESC';
    } else if (sort === 'wordCount') {
      orderSql = 'ORDER BY wordCountWan DESC, effectiveRating DESC, readsCount DESC';
    }

    const countRow = db.prepare(`SELECT COUNT(*) AS cnt FROM novels ${whereSql}`).get(...params);
    const filteredTotal = Number(countRow?.cnt) || 0;
    const totalPages = Math.max(1, Math.ceil(filteredTotal / pageSize));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * pageSize;

    const rows = db
      .prepare(`SELECT rawJson FROM novels ${whereSql} ${orderSql} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, offset);

    const paged = rows.map((r, idx) => {
      const n = JSON.parse(r.rawJson);
      const rawSummary = String(n.summary || '');
      return {
        ...n,
        summary: rawSummary.length > 140 ? `${rawSummary.slice(0, 140)}…` : rawSummary,
        rank: offset + idx + 1,
      };
    });

    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    res.json({
      novels: paged,
      providers: catalogMeta?.novel_providers || [],
      pagination: { page: safePage, pageSize, filteredTotal, totalPages },
      stats: catalogMeta?.novel_stats || {
        totalCount: 0,
        totalAllCount: 0,
        avgRating: 0,
        completedCount: 0,
        peakCount: 0,
        totalReviews: 0,
      },
    });
  } catch (err) {
    console.error('GET /api/novels error:', err);
    res.status(500).json({ error: '读取榜单失败，请稍后重试' });
  }
});

app.get('/api/novels/:id', async (req, res) => {
  try {
    const db = await ensureCatalogDb();
    const novelId = String(req.params.id || '').trim();
    if (!novelId || novelId.length > 120) {
      return res.status(400).json({ error: '无效的作品 ID' });
    }
    const row = db.prepare('SELECT rawJson FROM novels WHERE id = ?').get(novelId);
    let novel = row ? JSON.parse(row.rawJson) : null;
    if (!novel) {
      try {
        const doc = await firestore.collection('novels').doc(novelId).get();
        if (doc.exists) novel = { id: doc.id, ...doc.data() };
      } catch (err) {
        if (!isQuotaError(err)) throw err;
      }
    }
    if (!novel) return res.status(404).json({ error: '未找到该作品' });

    let reviews = [];
    try {
      const reviewsSnap = await firestore.collection('reviews').where('novelId', '==', novelId).get();
      reviews = reviewsSnap.docs
        .map((r) => ({ id: r.id, ...r.data() }))
        .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    } catch (err) {
      if (!isQuotaError(err)) throw err;
    }
    res.json({ novel, reviews });
  } catch (err) {
    console.error('GET /api/novels/:id error:', err);
    res.status(500).json({ error: '读取作品详情失败' });
  }
});

app.post('/api/novels', verifyBearerToken, async (req, res) => {
  try {
    const db = await ensureCatalogDb();
    const title = String(req.body?.title || '').trim();
    const author = String(req.body?.author || '').trim();
    const category = normalizeCategory(req.body?.category);
    const status = req.body?.status === '已完结' ? '已完结' : '连载中';
    const wordCountWan = Math.max(1, Math.min(5000, Math.round(Number(req.body?.wordCountWan) || 50)));
    const rating = Math.round(Number(req.body?.rating) * 10) / 10;
    const ratingCount = Math.max(1, Math.min(50000000, Math.round(Number(req.body?.ratingCount) || 1000)));
    const readersWan = Math.max(0, Math.min(10000, Number(req.body?.readersWan) || 10));
    const summary = String(req.body?.summary || '').trim().slice(0, 400);
    const tags = Array.isArray(req.body?.tags)
      ? req.body.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 5)
      : [];

    if (!title || title.length > 60) return res.status(400).json({ error: '书名不能为空且不超过 60 字' });
    if (!author || author.length > 40) return res.status(400).json({ error: '作者名不能为空且不超过 40 字' });
    if (!Number.isFinite(rating) || rating < MIN_LIST_RATING || rating > 10) {
      return res.status(400).json({ error: '仅收录评分 ≥ 9.0 且 ≤ 10.0 的高分作品' });
    }

    const now = new Date().toISOString();
    const ref = firestore.collection('novels').doc();
    const novel = {
      id: ref.id,
      title,
      author,
      provider: 'fanqie',
      providerName: '番茄小说',
      category,
      origCategory: category,
      channel: '综合',
      rankBoard: '读者推荐',
      status,
      wordCountWan,
      rating,
      ratingCount,
      readersWan,
      readsCount: Math.round(readersWan * 10000),
      communitySum: 0,
      communityCount: 0,
      effectiveRating: rating,
      hasRating: true,
      summary: summary || '读者推荐高分作品。',
      tags,
      coverTone: pickTone(title),
      isPeak: false,
      url: `https://fanqienovel.com/search/${encodeURIComponent(title)}`,
      source: '读者投稿',
      createdBy: req.user.uid,
      createdAt: now,
      updatedAt: now,
    };

    await ref.set(novel);

    // Insert directly into local SQLite so it appears immediately without re-scanning Firestore
    const searchText = `${title} ${author} ${category} ${tags.join(' ')}`.toLowerCase();
    db.prepare(
      'INSERT OR REPLACE INTO novels VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
    ).run(
      novel.id, title, author, 'fanqie', '番茄小说', category, category, '综合', status,
      0, 0, rating, ratingCount, novel.readsCount, wordCountWan, searchText, JSON.stringify(novel)
    );

    res.status(201).json({ novel });
  } catch (err) {
    console.error('POST /api/novels error:', err);
    res.status(500).json({ error: '提交作品失败，请稍后重试' });
  }
});

// Owner-only batch import (deduplicates via local SQLite — 0 Firestore reads!)
app.post('/api/novels/batch', verifyBearerToken, requireOwner, async (req, res) => {
  try {
    const db = await ensureCatalogDb();
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (items.length === 0) return res.status(400).json({ error: '请提供要导入的书单数组 items' });
    if (items.length > 400) return res.status(400).json({ error: '单次批量导入最多 400 条，请分批上传' });

    const findExisting = db.prepare('SELECT id, rawJson FROM novels WHERE lower(title) = ? AND lower(author) = ? LIMIT 1');
    const upsertStmt = db.prepare('INSERT OR REPLACE INTO novels VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');

    const now = new Date().toISOString();
    const batch = firestore.batch();
    let inserted = 0;
    let updated = 0;
    let skipped = 0;

    for (const raw of items) {
      const title = String(raw?.title || '').trim();
      const author = String(raw?.author || '').trim();
      const rating = Math.round(Number(raw?.rating) * 10) / 10;
      if (!title || !author || !Number.isFinite(rating) || rating < MIN_LIST_RATING || rating > 10) {
        skipped += 1;
        continue;
      }
      const category = normalizeCategory(raw?.category);
      const status = raw?.status === '已完结' ? '已完结' : '连载中';
      const wordCountWan = Math.max(1, Math.round(Number(raw?.wordCountWan) || 50));
      const ratingCount = Math.max(1, Math.round(Number(raw?.ratingCount) || 1000));
      const readersWan = Math.max(0, Number(raw?.readersWan) || 10);
      const readsCount = Math.round(readersWan * 10000);
      const summary = String(raw?.summary || '').trim().slice(0, 400);
      const tags = Array.isArray(raw?.tags)
        ? raw.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 5)
        : [];

      const row = findExisting.get(title.toLowerCase(), author.toLowerCase());
      let finalObj;
      if (row) {
        const existing = JSON.parse(row.rawJson);
        const eff = computeEffectiveRating(rating, ratingCount, existing.communitySum || 0, existing.communityCount || 0);
        finalObj = {
          ...existing,
          category,
          status,
          wordCountWan,
          rating,
          ratingCount,
          readersWan,
          readsCount,
          effectiveRating: eff,
          hasRating: true,
          summary: summary || existing.summary || '',
          tags: tags.length > 0 ? tags : existing.tags || [],
          updatedAt: now,
        };
        batch.set(firestore.collection('novels').doc(existing.id), finalObj, { merge: true });
        updated += 1;
      } else {
        const ref = firestore.collection('novels').doc();
        finalObj = {
          id: ref.id,
          title,
          author,
          provider: 'fanqie',
          providerName: '番茄小说',
          category,
          origCategory: category,
          channel: '综合',
          rankBoard: '批量导入',
          status,
          wordCountWan,
          rating,
          ratingCount,
          readersWan,
          readsCount,
          communitySum: 0,
          communityCount: 0,
          effectiveRating: rating,
          hasRating: true,
          summary,
          tags,
          coverTone: pickTone(title),
          isPeak: Boolean(raw?.isPeak),
          url: String(raw?.url || '').trim() || `https://fanqienovel.com/search/${encodeURIComponent(title)}`,
          source: '管理员批量导入',
          createdBy: req.user.uid,
          createdAt: now,
          updatedAt: now,
        };
        batch.set(ref, finalObj);
        inserted += 1;
      }

      const searchText = `${finalObj.title} ${finalObj.author} ${finalObj.category} ${finalObj.origCategory || ''} ${(finalObj.tags || []).join(' ')}`.toLowerCase();
      upsertStmt.run(
        finalObj.id, finalObj.title, finalObj.author, finalObj.provider || 'fanqie',
        finalObj.providerName || '番茄小说', finalObj.category, finalObj.origCategory || '',
        finalObj.channel || '综合', finalObj.status || '', 0, finalObj.isPeak ? 1 : 0,
        finalObj.effectiveRating, (finalObj.ratingCount || 0) + (finalObj.communityCount || 0),
        finalObj.readsCount || 0, finalObj.wordCountWan || 0, searchText, JSON.stringify(finalObj)
      );
    }

    if (inserted + updated > 0) {
      await batch.commit();
    }
    res.json({ ok: true, inserted, updated, skipped });
  } catch (err) {
    console.error('POST /api/novels/batch error:', err);
    res.status(500).json({ error: '批量导入失败，请稍后重试' });
  }
});

app.post('/api/novels/:id/reviews', verifyBearerToken, async (req, res) => {
  try {
    const db = await ensureCatalogDb();
    const novelId = String(req.params.id || '').trim();
    const score = Number(req.body?.score);
    const comment = String(req.body?.comment || '').trim().slice(0, 300);

    if (!novelId || novelId.length > 120) return res.status(400).json({ error: '无效的作品 ID' });
    if (!Number.isFinite(score) || score < 1 || score > 10) {
      return res.status(400).json({ error: '评分必须在 1.0 到 10.0 之间' });
    }

    const cleanScore = Math.round(score * 10) / 10;
    const uid = req.user.uid;
    const authorName = String(req.user.name || req.user.email?.split('@')[0] || '书友').slice(0, 60);
    const now = new Date().toISOString();

    const novelRef = firestore.collection('novels').doc(novelId);
    const reviewRef = firestore.collection('reviews').doc(`${novelId}_${uid}`);

    const result = await firestore.runTransaction(async (tx) => {
      const novelDoc = await tx.get(novelRef);
      if (!novelDoc.exists) return { notFound: true };
      const data = novelDoc.data();
      const prevReviewDoc = await tx.get(reviewRef);

      let communitySum = Number(data.communitySum) || 0;
      let communityCount = Number(data.communityCount) || 0;
      if (prevReviewDoc.exists) {
        const prevScore = Number(prevReviewDoc.data()?.score) || 0;
        communitySum = Math.round((communitySum - prevScore + cleanScore) * 100) / 100;
      } else {
        communitySum = Math.round((communitySum + cleanScore) * 100) / 100;
        communityCount += 1;
      }

      const effectiveRating = computeEffectiveRating(data.rating, data.ratingCount, communitySum, communityCount);
      const reviewPayload = { novelId, ownerId: uid, authorName, score: cleanScore, comment, updatedAt: now };

      tx.set(reviewRef, reviewPayload);
      tx.update(novelRef, {
        communitySum,
        communityCount,
        effectiveRating,
        hasRating: effectiveRating > 0,
        updatedAt: now,
      });

      return {
        novel: {
          id: novelRef.id,
          ...data,
          communitySum,
          communityCount,
          effectiveRating,
          hasRating: effectiveRating > 0,
          updatedAt: now,
        },
        review: { id: reviewRef.id, ...reviewPayload },
      };
    });

    if (result.notFound) return res.status(404).json({ error: '未找到该作品' });

    // Patch single row in local SQLite immediately
    const row = db.prepare('SELECT rawJson FROM novels WHERE id = ?').get(novelId);
    if (row) {
      const merged = { ...JSON.parse(row.rawJson), ...result.novel };
      const totalRc = (Number(merged.ratingCount) || 0) + (Number(merged.communityCount) || 0);
      db.prepare('UPDATE novels SET effectiveRating = ?, ratingCount = ?, rawJson = ? WHERE id = ?').run(
        merged.effectiveRating, totalRc, JSON.stringify(merged), novelId
      );
      result.novel = merged;
    }

    res.json(result);
  } catch (err) {
    console.error('POST /api/novels/:id/reviews error:', err);
    res.status(500).json({ error: '提交评分失败，请稍后重试' });
  }
});

// ---- Dramas API (Pure indexed SQLite queries — 0 Firestore reads!) ----
app.get('/api/dramas', async (req, res) => {
  try {
    const db = await ensureCatalogDb();
    const provider = String(req.query.provider || 'all').trim().toLowerCase();
    const category = String(req.query.category || '全部').trim();
    const minRating = Number(req.query.minRating || 0);
    const q = String(req.query.q || '').trim().toLowerCase();
    const sort = String(req.query.sort || 'rating').trim();
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const pageSize = Math.min(100, Math.max(10, parseInt(String(req.query.pageSize || '20'), 10) || 20));

    const where = [];
    const params = [];

    if (provider && provider !== 'all' && provider !== '全部') {
      where.push('(provider = ? OR instr(platformsPipe, ?) > 0)');
      params.push(provider, `|${provider}|`);
    }
    if (category && category !== '全部') {
      where.push('(category = ? OR instr(tagsPipe, ?) > 0)');
      params.push(category, `|${category}|`);
    }
    if (minRating > 0) {
      where.push('effectiveRating >= ?');
      params.push(minRating);
    }
    if (q) {
      where.push('instr(searchText, ?) > 0');
      params.push(q);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    let orderSql = 'ORDER BY effectiveRating DESC, ratingCount DESC, peakHot DESC';
    if (sort === 'peakHot') {
      orderSql = 'ORDER BY peakHot DESC, effectiveRating DESC';
    } else if (sort === 'ratingCount') {
      orderSql = 'ORDER BY ratingCount DESC, effectiveRating DESC';
    } else if (sort === 'likes') {
      orderSql = 'ORDER BY likeCount DESC, effectiveRating DESC';
    } else if (sort === 'newest') {
      orderSql = 'ORDER BY newAt DESC, effectiveRating DESC';
    }

    const countRow = db.prepare(`SELECT COUNT(*) AS cnt FROM dramas ${whereSql}`).get(...params);
    const filteredTotal = Number(countRow?.cnt) || 0;
    const totalPages = Math.max(1, Math.ceil(filteredTotal / pageSize));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * pageSize;

    const rows = db
      .prepare(`SELECT rawJson FROM dramas ${whereSql} ${orderSql} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, offset);

    const paged = rows.map((r, idx) => {
      const d = JSON.parse(r.rawJson);
      const rawIntro = String(d.intro || '');
      return {
        ...d,
        intro: rawIntro.length > 140 ? `${rawIntro.slice(0, 140)}…` : rawIntro,
        rank: offset + idx + 1,
      };
    });

    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    res.json({
      dramas: paged,
      providers: catalogMeta?.drama_providers || [],
      pagination: { page: safePage, pageSize, filteredTotal, totalPages },
      stats: catalogMeta?.drama_stats || {
        totalRatedCount: 0,
        totalCatalogCount: 0,
        sourceTotal: 0,
        snapshotDate: '',
        avgRating: 0,
        totalReviews: 0,
      },
    });
  } catch (err) {
    console.error('GET /api/dramas error:', err);
    res.status(500).json({ error: '读取短剧榜单失败，请稍后重试' });
  }
});

app.get('/api/dramas/:id', async (req, res) => {
  try {
    const db = await ensureCatalogDb();
    const rawId = String(req.params.id || '').trim();
    const strippedId = stripDramaPrefix(rawId);

    const row =
      db.prepare('SELECT rawJson FROM dramas WHERE id = ? OR strippedId = ? LIMIT 1').get(rawId, strippedId) ||
      db.prepare('SELECT rawJson FROM fallback_dramas WHERE strippedId = ? LIMIT 1').get(strippedId);

    if (!row) return res.status(404).json({ error: '未找到该短剧' });
    const base = JSON.parse(row.rawJson);
    const reviewKeyId = stripDramaPrefix(base.id);

    let reviews = [];
    try {
      const reviewsSnap = await firestore.collection('reviews').where('novelId', '==', `hg_${reviewKeyId}`).get();
      reviews = reviewsSnap.docs
        .map((r) => ({ id: r.id, ...r.data() }))
        .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    } catch (err) {
      if (!isQuotaError(err)) throw err;
    }

    const commSum = reviews.reduce((s, r) => s + (Number(r.score) || 0), 0);
    const commCount = reviews.length;
    const effectiveRating = computeEffectiveRating(base.rating, base.ratingCount, commSum, commCount);
    const drama = {
      ...base,
      effectiveRating,
      ratingCount: (Number(base.ratingCount) || 0) + commCount,
      communityCount: commCount,
      hasRating: effectiveRating > 0,
    };

    res.json({ drama, reviews });
  } catch (err) {
    console.error('GET /api/dramas/:id error:', err);
    res.status(500).json({ error: '读取短剧详情失败' });
  }
});

app.post('/api/dramas/:id/reviews', verifyBearerToken, async (req, res) => {
  try {
    const db = await ensureCatalogDb();
    const rawId = String(req.params.id || '').trim();
    const strippedId = stripDramaPrefix(rawId);

    const row =
      db.prepare('SELECT id, rawJson FROM dramas WHERE id = ? OR strippedId = ? LIMIT 1').get(rawId, strippedId);
    if (!row) return res.status(404).json({ error: '未找到该短剧' });

    const base = JSON.parse(row.rawJson);
    const score = Number(req.body?.score);
    const comment = String(req.body?.comment || '').trim().slice(0, 300);
    if (!Number.isFinite(score) || score < 1 || score > 10) {
      return res.status(400).json({ error: '评分必须在 1.0 到 10.0 之间' });
    }

    const cleanScore = Math.round(score * 10) / 10;
    const uid = req.user.uid;
    const authorName = String(req.user.name || req.user.email?.split('@')[0] || '剧友').slice(0, 60);
    const now = new Date().toISOString();
    const reviewKeyId = stripDramaPrefix(base.id);
    const keyId = `hg_${reviewKeyId}`;
    const reviewRef = firestore.collection('reviews').doc(`${keyId}_${uid}`);
    const reviewPayload = { novelId: keyId, ownerId: uid, authorName, score: cleanScore, comment, updatedAt: now };

    await reviewRef.set(reviewPayload);

    const reviewsSnap = await firestore.collection('reviews').where('novelId', '==', keyId).get();
    const commSum = reviewsSnap.docs.reduce((s, d) => s + (Number(d.data().score) || 0), 0);
    const commCount = reviewsSnap.docs.length;
    const effectiveRating = computeEffectiveRating(base.rating, base.ratingCount, commSum, commCount);
    const updatedDrama = {
      ...base,
      effectiveRating,
      ratingCount: (Number(base.ratingCount) || 0) + commCount,
      communityCount: commCount,
      hasRating: effectiveRating > 0,
    };

    db.prepare('UPDATE dramas SET effectiveRating = ?, ratingCount = ?, rawJson = ? WHERE id = ?').run(
      effectiveRating, updatedDrama.ratingCount, JSON.stringify(updatedDrama), row.id
    );

    res.json({ drama: updatedDrama, review: { id: reviewRef.id, ...reviewPayload } });
  } catch (err) {
    console.error('POST /api/dramas/:id/reviews error:', err);
    res.status(500).json({ error: '提交短剧评分失败，请稍后重试' });
  }
});

// ---- Owner-only Admin Backend endpoints ----
app.get('/api/admin/stats', verifyBearerToken, requireOwner, async (_req, res) => {
  try {
    await ensureCatalogDb();
    let totalSampled = 0;
    let recentReviews = [];
    let reviewsQuotaLimited = false;
    try {
      const reviewsSnap = await firestore.collection('reviews').limit(30).get();
      totalSampled = reviewsSnap.size;
      recentReviews = reviewsSnap.docs
        .map((doc) => ({ id: doc.id, ...doc.data() }))
        .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
        .slice(0, 15);
    } catch (err) {
      if (isQuotaError(err)) {
        reviewsQuotaLimited = true;
      } else {
        throw err;
      }
    }

    const ns = catalogMeta?.novel_stats || {};
    const ds = catalogMeta?.drama_stats || {};

    res.json({
      gaMeasurementId: 'G-5J5984H8XN',
      reviewsQuotaLimited,
      catalogBuiltAt: catalogMeta?.built_at || '',
      novels: {
        total: ns.totalAllCount || 0,
        rated9Plus: ns.totalCount || 0,
        completed: ns.completedCount || 0,
        categories: catalogMeta?.novel_categories || [],
      },
      dramas: {
        total: ds.totalCatalogCount || 0,
        rated9Plus: ds.totalRatedCount || 0,
        sourceTotal: ds.sourceTotal || ds.totalCatalogCount || 0,
        snapshotDate: ds.snapshotDate || '',
        categories: catalogMeta?.drama_categories || [],
      },
      reviews: {
        totalSampled,
        recent: recentReviews,
      },
    });
  } catch (err) {
    console.error('GET /api/admin/stats error:', err);
    res.status(500).json({ error: '读取后台统计数据失败' });
  }
});

// Re-download latest catalog.db.gz from GCS and hot-swap SQLite cleanly
app.post('/api/admin/refresh-cache', verifyBearerToken, requireOwner, async (_req, res) => {
  try {
    await ensureCatalogDb(true);
    res.json({
      ok: true,
      novelsCount: catalogMeta?.novel_stats?.totalAllCount || 0,
      dramasCount: catalogMeta?.drama_stats?.totalCatalogCount || 0,
      builtAt: catalogMeta?.built_at || '',
      refreshedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error('POST /api/admin/refresh-cache error:', err);
    res.status(500).json({ error: '刷新 GCS 目录数据库失败，请稍后重试' });
  }
});

// Serve built frontend static files with gzip compression & long-term immutable caching for hashed assets
const distDir = path.join(__dirname, 'dist');
if (fs.existsSync(distDir)) {
  const staticGzipCache = new Map();
  const MIME_MAP = {
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.json': 'application/json; charset=utf-8',
  };

  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    if (!acceptEncoding.includes('gzip')) return next();

    const rel = req.path === '/' ? 'index.html' : req.path.replace(/^\/+/, '');
    const ext = path.extname(rel).toLowerCase();
    if (!MIME_MAP[ext]) return next();

    const fullPath = path.resolve(distDir, rel);
    if (!fullPath.startsWith(distDir + path.sep) && fullPath !== path.join(distDir, 'index.html')) {
      return next();
    }
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) return next();

    let gz = staticGzipCache.get(fullPath);
    if (!gz) {
      gz = zlib.gzipSync(fs.readFileSync(fullPath), { level: 6 });
      staticGzipCache.set(fullPath, gz);
    }
    res.setHeader('Content-Type', MIME_MAP[ext]);
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    if (req.path.startsWith('/assets/')) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=60');
    }
    res.setHeader('Content-Length', String(gz.length));
    return res.end(gz);
  });

  app.use(
    express.static(distDir, {
      setHeaders: (res, filePath) => {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    })
  );
  app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ error: 'API not found' });
    }
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const port = Number(process.env.PORT) || 8080;
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
app.listen(port, host, () => {
  console.log(`Koubei Rank server (SQLite+GCS) listening at http://localhost:${port}`);
});
