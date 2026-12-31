import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { initializeApp as initializeAdminApp, getApps } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import { SEED_NOVELS } from './seedData.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const configPath = path.join(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8'));

const catalogPath = path.join(__dirname, 'fanqie_radar_catalog.json');
const RADAR_CATALOG = fs.existsSync(catalogPath)
  ? JSON.parse(fs.readFileSync(catalogPath, 'utf-8'))
  : [];

const hongguoPath = path.join(__dirname, 'hongguo_dramas.json');
const HONGGUO_DATA = fs.existsSync(hongguoPath)
  ? JSON.parse(fs.readFileSync(hongguoPath, 'utf-8'))
  : { sourceTotal: 0, snapshotDate: '', dramas: [] };
const HONGGUO_MAP = new Map((HONGGUO_DATA.dramas || []).map((d) => [d.id, d]));

const novelsSnapshotPath = path.join(__dirname, 'novels_snapshot.json');
const NOVELS_SNAPSHOT = fs.existsSync(novelsSnapshotPath)
  ? JSON.parse(fs.readFileSync(novelsSnapshotPath, 'utf-8'))
  : [];

const dramasSnapshotPath = path.join(__dirname, 'dramas_snapshot.json');
const DRAMAS_SNAPSHOT = fs.existsSync(dramasSnapshotPath)
  ? JSON.parse(fs.readFileSync(dramasSnapshotPath, 'utf-8'))
  : [];

const adminApp = getApps().length
  ? getApps()[0]
  : initializeAdminApp({ projectId: firebaseConfig.projectId });

const adminAuth = getAdminAuth(adminApp);
const db = getAdminFirestore(adminApp, firebaseConfig.firestoreDatabaseId);

const app = express();
app.use(express.json({ limit: '5mb' }));

// Built-in gzip compression for API JSON & static assets (no external dependency)
app.use((req, res, next) => {
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!acceptEncoding.includes('gzip')) return next();

  const origJson = res.json.bind(res);
  res.json = (body) => {
    const raw = Buffer.from(JSON.stringify(body), 'utf-8');
    if (raw.length < 1024) {
      return origJson(body);
    }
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
  'crimson',
  'obsidian',
  'navy',
  'emerald',
  'indigo',
  'slate',
  'amber',
  'teal',
  'rose',
  'plum',
  'orange',
  'sky',
  'sage',
  'bronze',
  'charcoal',
  'jade',
  'cobalt',
  'burgundy',
  'terracotta',
  'forest',
];

function computeEffectiveRating(baseRating, baseCount, communitySum, communityCount) {
  const safeBaseRating = Number(baseRating) || 0;
  const safeBaseCount = Math.max(0, Number(baseCount) || 0);
  const safeCommSum = Number(communitySum) || 0;
  const safeCommCount = Math.max(0, Number(communityCount) || 0);
  const totalCount = safeBaseCount + safeCommCount;
  if (totalCount <= 0) return 0;
  const score = (safeBaseRating * safeBaseCount + safeCommSum) / totalCount;
  return Math.round(score * 100) / 100;
}

function makeBookKey(title, author) {
  return `${String(title || '').trim().toLowerCase()}__${String(author || '').trim().toLowerCase()}`;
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

// In-memory cache + /tmp warm cache to protect Firestore free-tier read quotas & eliminate cold latency
const TMP_NOVELS_CACHE = '/tmp/novels_cache.json';
let cacheNovels = null;
let cacheTimestamp = 0;
let inflightNovelsFetch = null;
const CACHE_TTL_MS = 6 * 60 * 60_000; // 6 hours (refreshed on write/review/admin action)

function isQuotaError(err) {
  return err?.code === 8 || /quota exceeded|resource_exhausted/i.test(String(err?.message || err?.details || ''));
}

function invalidateCache() {
  cacheTimestamp = 0;
}

async function fetchNovelsFromFirestore() {
  if (inflightNovelsFetch) return inflightNovelsFetch;
  inflightNovelsFetch = (async () => {
    try {
      const snap = await db.collection('novels').get();
      let docs;
      if (!snap.empty) {
        docs = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
      } else {
        await ensureSeeded();
        const seededSnap = await db.collection('novels').get();
        docs = seededSnap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
      }
      cacheNovels = docs;
      cacheTimestamp = Date.now();
      try {
        fs.writeFileSync(TMP_NOVELS_CACHE, JSON.stringify(docs));
      } catch {
        // ignore tmp write errors
      }
      return docs;
    } catch (err) {
      if (isQuotaError(err)) {
        // Never downgrade an existing richer in-memory cache
        if (cacheNovels && cacheNovels.length > 0) {
          console.warn('Firestore read quota exceeded during refresh; keeping existing in-memory cache.');
          cacheTimestamp = Date.now();
          return cacheNovels;
        }
        // Try /tmp warm cache next
        if (fs.existsSync(TMP_NOVELS_CACHE)) {
          try {
            const tmpDocs = JSON.parse(fs.readFileSync(TMP_NOVELS_CACHE, 'utf-8'));
            if (Array.isArray(tmpDocs) && tmpDocs.length > 0) {
              console.warn('Firestore read quota exceeded; serving /tmp warm cache.');
              cacheNovels = tmpDocs;
              cacheTimestamp = Date.now();
              return cacheNovels;
            }
          } catch {
            // fall through to bundled snapshot
          }
        }
        if (NOVELS_SNAPSHOT.length > 0) {
          console.warn('Firestore read quota exceeded; serving novels_snapshot.json fallback.');
          cacheNovels = NOVELS_SNAPSHOT;
          cacheTimestamp = Date.now();
          return cacheNovels;
        }
      }
      throw err;
    } finally {
      inflightNovelsFetch = null;
    }
  })();
  return inflightNovelsFetch;
}

async function getAllNovelsCached() {
  if (cacheNovels && cacheNovels.length > 0) {
    return cacheNovels;
  }
  if (fs.existsSync(TMP_NOVELS_CACHE)) {
    try {
      const tmpDocs = JSON.parse(fs.readFileSync(TMP_NOVELS_CACHE, 'utf-8'));
      if (Array.isArray(tmpDocs) && tmpDocs.length > 0) {
        cacheNovels = tmpDocs;
        cacheTimestamp = Date.now();
        return cacheNovels;
      }
    } catch {
      // fall through
    }
  }
  if (NOVELS_SNAPSHOT.length > 0) {
    cacheNovels = NOVELS_SNAPSHOT;
    cacheTimestamp = Date.now();
    return cacheNovels;
  }
  return fetchNovelsFromFirestore();
}

const NOVEL_PROVIDER_NAMES = {
  fanqie: '番茄小说',
  qidian: '起点中文网',
  qimao: '七猫中文网',
  jjwxc: '晋江文学城',
  changpei: '长佩文学',
  faloo: '飞卢小说',
  zongheng: '纵横中文网',
  ciweimao: '刺猬猫',
  wattpad: 'Wattpad',
  ridibooks: 'Ridibooks',
  kakaopage: 'KakaoPage',
  naverseries: 'Naver Series',
  goodnovel: 'GoodNovel',
  novelupdates: 'NovelUpdates',
  scribblehub: 'ScribbleHub',
};

function normalizeNovelProvider(n) {
  const id = String(n?.provider || n?.platform || 'fanqie').trim().toLowerCase() || 'fanqie';
  const name = String(n?.providerName || NOVEL_PROVIDER_NAMES[id] || id).trim();
  return { id, name };
}

function stripDramaPrefix(id) {
  return String(id || '').trim().replace(/^hongguo_/, '');
}

let cachedLinkIndexSource = null;
let cachedLinkIndex = { dramaToNovels: new Map(), fallbackDramas: new Map() };

function getDramaNovelLinkIndex(allNovels) {
  if (cachedLinkIndexSource === allNovels) {
    return cachedLinkIndex;
  }
  const dramaToNovels = new Map();
  const fallbackDramas = new Map();

  for (const n of allNovels || []) {
    const rds = Array.isArray(n.relatedDramas) ? n.relatedDramas : [];
    if (rds.length === 0) continue;
    const p = normalizeNovelProvider(n);
    const novelRef = {
      novelId: n.id,
      title: n.title || '',
      author: n.author || '',
      provider: p.id,
      providerName: p.name,
      effectiveRating: Number(n.effectiveRating) || 0,
      coverUrl: n.coverUrl || n.cover || '',
      coverTone: n.coverTone || pickTone(n.title),
      category: n.origCategory || n.category || '',
      wordCountWan: Number(n.wordCountWan) || 0,
      status: n.status || '',
    };

    for (const rd of rds) {
      const rawId = String(rd?.dramaId || rd?.id || '').trim();
      const normId = stripDramaPrefix(rawId);
      if (!normId) continue;

      const list = dramaToNovels.get(normId) || [];
      if (!list.some((x) => x.novelId === novelRef.novelId)) {
        list.push(novelRef);
        dramaToNovels.set(normId, list);
      }

      if (!HONGGUO_MAP.has(normId) && !fallbackDramas.has(normId)) {
        const title = String(rd.dramaTitle || rd.title || n.title || '').trim();
        const score = Number(rd.score) || 0;
        const bestRank = Number(rd.bestRank);
        fallbackDramas.set(normId, {
          id: normId,
          title,
          cover: rd.coverUrl || rd.cover || '',
          coverTone: pickTone(title),
          category: n.category || '短剧改编',
          provider: String(rd.platform || 'hongguo').trim().toLowerCase() || 'hongguo',
          providerName: String(rd.platformName || '红果短剧').trim(),
          eps: Number(rd.eps) || 0,
          rating: score,
          ratingCount: score > 0 ? 1 : 0,
          peakHot: Number(rd.heatScore) || 0,
          bestRank: Number.isFinite(bestRank) && bestRank > 0 && bestRank < 9000 ? bestRank : 0,
          daysOnBoard: 0,
          intro: n.summary ? `改编自《${n.title}》：${String(n.summary).slice(0, 180)}` : `改编自网文《${n.title}》`,
          tags: Array.isArray(n.tags) ? n.tags.slice(0, 4) : [],
          cast: [],
          likeCount: 0,
          favCount: 0,
          reviewCount: 0,
          newAt: '',
        });
      }
    }
  }

  cachedLinkIndexSource = allNovels;
  cachedLinkIndex = { dramaToNovels, fallbackDramas };
  return cachedLinkIndex;
}

let seedPromise = null;
async function ensureSeeded() {
  if (seedPromise) return seedPromise;
  seedPromise = (async () => {
    try {
      const existingSnap = await db.collection('novels').select('title', 'author').get();
      const existingIds = new Set(existingSnap.docs.map((d) => d.id));
      const existingKeys = new Set(
        existingSnap.docs.map((d) => makeBookKey(d.data().title, d.data().author))
      );

      const now = new Date().toISOString();
      const toWrite = [];

      // 1. Seed curated high-score books if missing
      for (const item of SEED_NOVELS) {
        if ((Number(item.rating) || 0) < MIN_LIST_RATING) continue;
        if (existingIds.has(item.id)) continue;
        const key = makeBookKey(item.title, item.author);
        if (existingKeys.has(key)) continue;
        toWrite.push({
          id: item.id,
          data: {
            title: item.title,
            author: item.author,
            category: item.category,
            channel: '综合',
            rankBoard: item.isPeak ? '巅峰榜' : '口碑榜',
            status: item.status,
            wordCountWan: item.wordCountWan,
            rating: item.rating,
            ratingCount: item.ratingCount,
            readersWan: item.readersWan,
            readsCount: Math.round((item.readersWan || 0) * 10000),
            communitySum: 0,
            communityCount: 0,
            effectiveRating: item.rating,
            hasRating: true,
            summary: item.summary,
            tags: item.tags,
            coverTone: item.coverTone,
            isPeak: Boolean(item.isPeak),
            url: `https://fanqienovel.com/search/${encodeURIComponent(item.title)}`,
            source: '精选参考评分',
            createdBy: 'seed',
            createdAt: now,
            updatedAt: now,
          },
        });
        existingKeys.add(makeBookKey(item.title, item.author));
      }

      // 2. Seed 740 real books from fanqie-radar open snapshot (honest: no fabricated ratings!)
      for (const item of RADAR_CATALOG) {
        if (existingIds.has(item.id)) continue;
        const key = makeBookKey(item.title, item.author);
        if (existingKeys.has(key)) continue;
        toWrite.push({
          id: item.id,
          data: {
            ...item,
            createdBy: 'seed_radar',
            createdAt: now,
            updatedAt: now,
          },
        });
        existingKeys.add(key);
      }

      if (toWrite.length > 0) {
        const CHUNK = 400;
        for (let i = 0; i < toWrite.length; i += CHUNK) {
          const batch = db.batch();
          for (const entry of toWrite.slice(i, i + CHUNK)) {
            batch.set(db.collection('novels').doc(entry.id), entry.data);
          }
          await batch.commit();
        }
        invalidateCache();
        console.log(`Seeded ${toWrite.length} Fanqie novels into Firestore.`);
      }
    } catch (err) {
      seedPromise = null;
      console.error('Seed error:', err);
      throw err;
    }
  })();
  return seedPromise;
}

async function verifyBearerToken(req, res, next) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: '请先登录后再操作' });
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return res.status(401).json({ error: '无效的登录凭证' });
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;
    return next();
  } catch {
    return res.status(401).json({ error: '登录已过期，请重新登录' });
  }
}

function requireOwner(req, res, next) {
  if (!OWNER_EMAIL || !req.user || req.user.email !== OWNER_EMAIL || !req.user.email_verified) {
    return res.status(403).json({ error: '仅管理员账号可使用批量导入功能' });
  }
  return next();
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/api/novels', async (req, res) => {
  try {
    const allNovels = await getAllNovelsCached();

    const ratedNovels = allNovels.filter(
      (n) => (Number(n.effectiveRating) || 0) >= MIN_LIST_RATING
    );
    const totalAllCount = allNovels.length;
    const totalRatedCount = ratedNovels.length;
    const avgRating =
      totalRatedCount > 0
        ? Math.round(
            (ratedNovels.reduce((s, n) => s + (Number(n.effectiveRating) || 0), 0) /
              totalRatedCount) *
              100
          ) / 100
        : 0;
    const completedCount = allNovels.filter((n) => n.status === '已完结').length;
    const peakCount = allNovels.filter((n) => n.isPeak).length;
    const totalReviews = allNovels.reduce((s, n) => s + (Number(n.communityCount) || 0), 0);

    // View mode: 'all' (unified library, default) | 'rated' (strict >= 9.0)
    const view = String(req.query.view || 'all').trim();
    const provider = String(req.query.provider || 'all').trim();
    const category = String(req.query.category || '全部').trim();
    const channel = String(req.query.channel || '全部').trim();
    const status = String(req.query.status || '全部').trim();
    const minRating = Number(req.query.minRating || (view === 'rated' ? MIN_LIST_RATING : 0));
    const minWordsRaw = Number(req.query.minWords);
    const minWords = Number.isFinite(minWordsRaw) && minWordsRaw > 0 ? minWordsRaw : 0;
    const q = String(req.query.q || '').trim().toLowerCase();
    const sort = String(req.query.sort || 'rating').trim();
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const pageSize = Math.min(100, Math.max(10, parseInt(String(req.query.pageSize || '50'), 10) || 50));

    const providerCounts = new Map();
    for (const n of allNovels) {
      const p = normalizeNovelProvider(n);
      const prev = providerCounts.get(p.id) || { id: p.id, name: p.name, count: 0 };
      prev.count += 1;
      providerCounts.set(p.id, prev);
    }
    const providers = Array.from(providerCounts.values()).sort((a, b) => b.count - a.count);

    const PUBLISHED_ORIG_CATS = new Set([
      '精品小说', '文学经典', '历史', '影视小说', '个人成长',
      '心理', '传记', '科普', '社科', '经管', '童书',
      '散文', '诗歌', '古典文学', '外国文学', '纪实', '艺术', '哲学',
    ]);
    const isPublishedBook = (n) => {
      if (n.isPublished === true) return true;
      if (n.rankBoard === '精品小说榜') return true;
      if (PUBLISHED_ORIG_CATS.has(String(n.origCategory || '').trim())) return true;
      const tags = Array.isArray(n.tags) ? n.tags : [];
      return tags.some((t) => ['出版', '精品小说', '文学经典'].includes(String(t || '').trim()));
    };

    const webOnly = req.query.webOnly === 'true' || req.query.webOnly === '1';

    let filtered = view === 'rated' ? [...ratedNovels] : [...allNovels];

    if (provider && provider !== 'all' && provider !== '全部') {
      filtered = filtered.filter((n) => normalizeNovelProvider(n).id === provider);
    }
    if (webOnly) {
      filtered = filtered.filter((n) => !isPublishedBook(n));
    }
    if (category && category !== '全部') {
      filtered = filtered.filter((n) => n.category === category);
    }
    if (channel && channel !== '全部') {
      filtered = filtered.filter((n) => n.channel === channel);
    }
    if (status && status !== '全部') {
      filtered = filtered.filter((n) => n.status === status);
    }
    if (minRating > 0) {
      filtered = filtered.filter((n) => (Number(n.effectiveRating) || 0) >= minRating);
    }
    if (minWords > 0) {
      filtered = filtered.filter((n) => (Number(n.wordCountWan) || 0) > minWords);
    }
    if (q) {
      filtered = filtered.filter((n) => {
        const hay = `${n.title || ''} ${n.author || ''} ${n.category || ''} ${n.origCategory || ''} ${(n.tags || []).join(' ')}`.toLowerCase();
        return hay.includes(q);
      });
    }

    filtered.sort((a, b) => {
      const ra = Number(a.effectiveRating) || 0;
      const rb = Number(b.effectiveRating) || 0;
      const readsA = Number(a.readsCount) || Math.round((Number(a.readersWan) || 0) * 10000);
      const readsB = Number(b.readsCount) || Math.round((Number(b.readersWan) || 0) * 10000);
      if (sort === 'ratingCount') {
        const ca = (Number(a.ratingCount) || 0) + (Number(a.communityCount) || 0);
        const cb = (Number(b.ratingCount) || 0) + (Number(b.communityCount) || 0);
        return cb - ca || rb - ra || readsB - readsA;
      }
      if (sort === 'readers') {
        return readsB - readsA || rb - ra;
      }
      if (sort === 'wordCount') {
        return (Number(b.wordCountWan) || 0) - (Number(a.wordCountWan) || 0) || rb - ra || readsB - readsA;
      }
      // Default: strict absolute rating descending, tie-break by rating count then reads
      if (Math.abs(rb - ra) > 1e-9) return rb - ra;
      const ca = (Number(a.ratingCount) || 0) + (Number(a.communityCount) || 0);
      const cb = (Number(b.ratingCount) || 0) + (Number(b.communityCount) || 0);
      return cb - ca || readsB - readsA;
    });

    const filteredTotal = filtered.length;
    const totalPages = Math.max(1, Math.ceil(filteredTotal / pageSize));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * pageSize;
    const paged = filtered.slice(start, start + pageSize).map((n, idx) => {
      const p = normalizeNovelProvider(n);
      const rawSummary = String(n.summary || '');
      return {
        ...n,
        summary: rawSummary.length > 140 ? `${rawSummary.slice(0, 140)}…` : rawSummary,
        provider: p.id,
        providerName: p.name,
        rank: start + idx + 1,
      };
    });

    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    res.json({
      novels: paged,
      providers,
      pagination: {
        page: safePage,
        pageSize,
        filteredTotal,
        totalPages,
      },
      stats: {
        totalCount: totalRatedCount,
        totalAllCount,
        avgRating,
        completedCount,
        peakCount,
        totalReviews,
      },
    });
  } catch (err) {
    console.error('GET /api/novels error:', err);
    res.status(500).json({ error: '读取榜单失败，请稍后重试' });
  }
});

app.get('/api/novels/:id', async (req, res) => {
  try {
    const novelId = String(req.params.id || '').trim();
    if (!novelId || novelId.length > 100) {
      return res.status(400).json({ error: '无效的作品 ID' });
    }
    const allNovels = await getAllNovelsCached();
    let novel = allNovels.find((n) => n.id === novelId);
    if (!novel) {
      try {
        const doc = await db.collection('novels').doc(novelId).get();
        if (doc.exists) {
          novel = { id: doc.id, ...doc.data() };
        }
      } catch (err) {
        if (!isQuotaError(err)) throw err;
      }
    }
    if (!novel) {
      return res.status(404).json({ error: '未找到该作品' });
    }
    let reviews = [];
    try {
      const reviewsSnap = await db.collection('reviews').where('novelId', '==', novelId).get();
      reviews = reviewsSnap.docs
        .map((r) => ({ id: r.id, ...r.data() }))
        .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    } catch (err) {
      if (!isQuotaError(err)) throw err;
    }
    const p = normalizeNovelProvider(novel);
    res.json({ novel: { ...novel, provider: p.id, providerName: p.name }, reviews });
  } catch (err) {
    console.error('GET /api/novels/:id error:', err);
    res.status(500).json({ error: '读取作品详情失败' });
  }
});

app.post('/api/novels', verifyBearerToken, async (req, res) => {
  try {
    await ensureSeeded();
    const body = req.body || {};
    const title = String(body.title || '').trim();
    const author = String(body.author || '').trim();
    const category = normalizeCategory(body.category);
    const status = body.status === '连载中' ? '连载中' : '已完结';
    const wordCountWan = Number(body.wordCountWan || 0);
    const rating = Number(body.rating);
    const ratingCount = Math.max(1, Math.round(Number(body.ratingCount || 1000)));
    const readersWan = Math.max(0, Number(body.readersWan || 0));
    const summary = String(body.summary || '').trim();
    const rawTags = Array.isArray(body.tags)
      ? body.tags
      : String(body.tags || '')
          .split(/[，,/\s]+/)
          .filter(Boolean);
    const tags = rawTags
      .map((t) => String(t).trim().slice(0, 12))
      .filter(Boolean)
      .slice(0, 4);

    if (!title || title.length > 80) {
      return res.status(400).json({ error: '请填写书名（不超过 80 字）' });
    }
    if (!author || author.length > 50) {
      return res.status(400).json({ error: '请填写作者名（不超过 50 字）' });
    }
    if (!Number.isFinite(rating) || rating < MIN_LIST_RATING || rating > 10) {
      return res.status(400).json({ error: '本榜仅收录 9.0 ~ 10.0 分的作品' });
    }
    if (!summary || summary.length > 400) {
      return res.status(400).json({ error: '请填写简介（不超过 400 字）' });
    }
    if (!Number.isFinite(wordCountWan) || wordCountWan < 0 || wordCountWan > 10000) {
      return res.status(400).json({ error: '字数填写有误' });
    }

    const now = new Date().toISOString();
    const cleanRating = Math.round(rating * 100) / 100;
    const tone = pickTone(title);
    const ref = db.collection('novels').doc();
    const payload = {
      title,
      author,
      category,
      channel: '综合',
      rankBoard: body.isPeak ? '巅峰榜' : '推荐',
      status,
      wordCountWan: Math.round(wordCountWan),
      rating: cleanRating,
      ratingCount,
      readersWan: Math.round(readersWan),
      readsCount: Math.round(readersWan * 10000),
      communitySum: 0,
      communityCount: 0,
      effectiveRating: cleanRating,
      hasRating: true,
      summary,
      tags: tags.length ? tags : [category],
      coverTone: tone,
      isPeak: Boolean(body.isPeak),
      url: `https://fanqienovel.com/search/${encodeURIComponent(title)}`,
      source: '读者投稿',
      createdBy: req.user.uid,
      createdAt: now,
      updatedAt: now,
    };

    await ref.set(payload);
    invalidateCache();
    res.status(201).json({ novel: { id: ref.id, ...payload } });
  } catch (err) {
    console.error('POST /api/novels error:', err);
    res.status(500).json({ error: '添加作品失败，请稍后重试' });
  }
});

app.post('/api/novels/batch', verifyBearerToken, requireOwner, async (req, res) => {
  try {
    await ensureSeeded();
    const items = Array.isArray(req.body?.novels) ? req.body.novels : null;
    if (!items || items.length === 0) {
      return res.status(400).json({ error: '请提供非空的 novels 数组' });
    }
    if (items.length > 400) {
      return res.status(400).json({ error: '单次最多导入 400 本书，请分批上传' });
    }

    const existingSnap = await db.collection('novels').get();
    const existingByKey = new Map();
    for (const doc of existingSnap.docs) {
      const d = doc.data();
      existingByKey.set(makeBookKey(d.title, d.author), { id: doc.id, data: d });
    }

    const now = new Date().toISOString();
    const batch = db.batch();
    let inserted = 0;
    let updated = 0;
    let skippedLowRating = 0;
    let skippedInvalid = 0;

    for (const raw of items) {
      if (!raw || typeof raw !== 'object') {
        skippedInvalid += 1;
        continue;
      }
      const title = String(raw.title || '').trim().slice(0, 80);
      const author = String(raw.author || '').trim().slice(0, 50);
      const rating = Number(raw.rating);
      if (!title || !author || !Number.isFinite(rating) || rating > 10 || rating < 0) {
        skippedInvalid += 1;
        continue;
      }
      if (rating < MIN_LIST_RATING) {
        skippedLowRating += 1;
        continue;
      }

      const cleanRating = Math.round(rating * 100) / 100;
      const category = normalizeCategory(raw.category);
      const status = String(raw.status || '').includes('连载') ? '连载中' : '已完结';
      const wordCountWan = Math.max(0, Math.round(Number(raw.wordCountWan || 0)));
      const ratingCount = Math.max(1, Math.round(Number(raw.ratingCount || 1000)));
      const readersWan = Math.max(0, Number(raw.readersWan || 0));
      const summary = String(raw.summary || '暂无简介').trim().slice(0, 400);
      const rawTags = Array.isArray(raw.tags)
        ? raw.tags
        : String(raw.tags || '')
            .split(/[，,/\s]+/)
            .filter(Boolean);
      const tags = rawTags
        .map((t) => String(t).trim().slice(0, 12))
        .filter(Boolean)
        .slice(0, 4);

      const key = makeBookKey(title, author);
      const existing = existingByKey.get(key);
      if (existing) {
        const ref = db.collection('novels').doc(existing.id);
        const commSum = Number(existing.data.communitySum) || 0;
        const commCount = Number(existing.data.communityCount) || 0;
        const effectiveRating = computeEffectiveRating(cleanRating, ratingCount, commSum, commCount);
        batch.update(ref, {
          category,
          status,
          wordCountWan: wordCountWan || existing.data.wordCountWan || 0,
          rating: cleanRating,
          ratingCount,
          readersWan: readersWan || existing.data.readersWan || 0,
          readsCount: Math.round((readersWan || existing.data.readersWan || 0) * 10000),
          effectiveRating,
          hasRating: true,
          summary: summary === '暂无简介' ? existing.data.summary || summary : summary,
          tags: tags.length ? tags : existing.data.tags || [category],
          isPeak: Boolean(raw.isPeak ?? existing.data.isPeak),
          updatedAt: now,
        });
        updated += 1;
      } else {
        const ref = db.collection('novels').doc();
        const docData = {
          title,
          author,
          category,
          channel: '综合',
          rankBoard: raw.isPeak ? '巅峰榜' : '批量导入',
          status,
          wordCountWan,
          rating: cleanRating,
          ratingCount,
          readersWan,
          readsCount: Math.round(readersWan * 10000),
          communitySum: 0,
          communityCount: 0,
          effectiveRating: cleanRating,
          hasRating: true,
          summary,
          tags: tags.length ? tags : [category],
          coverTone: pickTone(title),
          isPeak: Boolean(raw.isPeak),
          url: String(raw.url || `https://fanqienovel.com/search/${encodeURIComponent(title)}`),
          source: '批量导入',
          createdBy: req.user.uid,
          createdAt: now,
          updatedAt: now,
        };
        batch.set(ref, docData);
        existingByKey.set(key, { id: ref.id, data: docData });
        inserted += 1;
      }
    }

    if (inserted + updated > 0) {
      await batch.commit();
      invalidateCache();
    }

    res.json({
      ok: true,
      inserted,
      updated,
      skippedLowRating,
      skippedInvalid,
      totalInDatabase: existingByKey.size,
    });
  } catch (err) {
    console.error('POST /api/novels/batch error:', err);
    res.status(500).json({ error: '批量导入失败，请检查数据格式' });
  }
});

app.post('/api/novels/:id/reviews', verifyBearerToken, async (req, res) => {
  try {
    await ensureSeeded();
    const novelId = String(req.params.id || '').trim();
    const score = Number(req.body?.score);
    const comment = String(req.body?.comment || '').trim().slice(0, 300);

    if (!novelId || novelId.length > 100) {
      return res.status(400).json({ error: '无效的作品 ID' });
    }
    if (!Number.isFinite(score) || score < 1 || score > 10) {
      return res.status(400).json({ error: '评分必须在 1.0 到 10.0 之间' });
    }
    const cleanScore = Math.round(score * 10) / 10;
    const uid = req.user.uid;
    const authorName = String(req.user.name || req.user.email?.split('@')[0] || '书友').slice(0, 60);
    const now = new Date().toISOString();

    const novelRef = db.collection('novels').doc(novelId);
    const reviewRef = db.collection('reviews').doc(`${novelId}_${uid}`);

    const result = await db.runTransaction(async (tx) => {
      const novelDoc = await tx.get(novelRef);
      if (!novelDoc.exists) {
        return { notFound: true };
      }
      const reviewDoc = await tx.get(reviewRef);
      const data = novelDoc.data();
      let communitySum = Number(data.communitySum) || 0;
      let communityCount = Number(data.communityCount) || 0;

      if (reviewDoc.exists) {
        const prevScore = Number(reviewDoc.data().score) || 0;
        communitySum = communitySum - prevScore + cleanScore;
      } else {
        communitySum += cleanScore;
        communityCount += 1;
      }

      const effectiveRating = computeEffectiveRating(
        data.rating,
        data.ratingCount,
        communitySum,
        communityCount
      );

      const reviewPayload = {
        novelId,
        ownerId: uid,
        authorName,
        score: cleanScore,
        comment,
        updatedAt: now,
      };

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

    if (result.notFound) {
      return res.status(404).json({ error: '未找到该作品' });
    }

    if (Array.isArray(cacheNovels) && result.novel?.id) {
      const idx = cacheNovels.findIndex((n) => n.id === result.novel.id);
      if (idx >= 0) {
        cacheNovels[idx] = { ...cacheNovels[idx], ...result.novel };
      }
    }
    res.json(result);
  } catch (err) {
    console.error('POST /api/novels/:id/reviews error:', err);
    res.status(500).json({ error: '提交评分失败，请稍后重试' });
  }
});

// ---- Multi-provider Short Drama leaderboard routes (Firestore `dramas` + HONGGUO_DATA fallback) ----
const TMP_DRAMAS_CACHE = '/tmp/dramas_cache.json';
let cacheDramas = null;
let cacheDramasTimestamp = 0;
let inflightDramasFetch = null;
let dramaAggCache = null;
let dramaAggTimestamp = 0;

const DRAMA_PROVIDER_NAMES = {
  hongguo: '红果短剧',
  douyin_manju: '抖音AI漫剧',
  douyin: '抖音短剧',
  pinedrama: 'PineDrama',
  baidu_rank: '百度短剧榜',
  kuaishou: '快手星芒',
};

function normalizeDramaProvider(d) {
  const id = String(d?.provider || d?.platform || 'hongguo').trim().toLowerCase() || 'hongguo';
  const name = String(d?.providerName || d?.platformName || DRAMA_PROVIDER_NAMES[id] || id).trim();
  return { id, name };
}

function normalizeFirestoreDrama(rawDocId, d) {
  const id = String(rawDocId || d?.id || '').trim();
  const p = normalizeDramaProvider(d);
  const title = String(d?.title || '').trim();
  const rating = Number(d?.score ?? d?.rating) || 0;
  const ratingCount = Number(d?.ratingCount) || 0;
  const peakHot = Number(d?.heatScore ?? d?.peakHot ?? d?.playCount) || 0;
  const rawBest = Number(d?.bestRank);
  const bestRank = Number.isFinite(rawBest) && rawBest > 0 && rawBest < 9000 ? rawBest : 0;
  const tags = Array.isArray(d?.tags) ? d.tags : [];
  const rawCat = String(d?.category || '').trim();
  const category = rawCat || (tags[0] ? String(tags[0]).trim() : '短剧');
  const platforms = Array.isArray(d?.platforms)
    ? d.platforms.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)
    : [p.id];

  return {
    id,
    title,
    cover: String(d?.coverUrl || d?.cover || '').trim(),
    coverTone: String(d?.coverTone || pickTone(title)),
    category,
    provider: p.id,
    providerName: p.name,
    platforms,
    eps: Number(d?.eps) || 0,
    rating,
    ratingCount,
    peakHot,
    playCount: Number(d?.playCount) || 0,
    bestRank,
    daysOnBoard: Number(d?.daysOnBoard) || 0,
    likeCount: Number(d?.likeCount) || 0,
    favCount: Number(d?.favCount) || 0,
    reviewCount: Number(d?.reviewCount) || 0,
    intro: String(d?.intro || '').trim(),
    tags,
    cast: Array.isArray(d?.cast) ? d.cast : [],
    newAt: String(d?.releaseDate || d?.newAt || d?.firstSeenDate || '').trim(),
    url: String(d?.url || '').trim(),
    sourceNovelId: String(d?.sourceNovelId || '').trim(),
    sourceNovelTitle: String(d?.sourceNovelTitle || '').trim(),
    sourceNovelPlatform: String(d?.sourceNovelPlatform || '').trim(),
  };
}

function invalidateDramaCache() {
  cacheDramasTimestamp = 0;
  dramaAggCache = null;
  dramaAggTimestamp = 0;
}

async function fetchDramasFromFirestore() {
  if (inflightDramasFetch) return inflightDramasFetch;
  inflightDramasFetch = (async () => {
    try {
      const snap = await db.collection('dramas').get();
      if (!snap.empty) {
        const docs = snap.docs.map((doc) => normalizeFirestoreDrama(doc.id, doc.data()));
        cacheDramas = docs;
        cacheDramasTimestamp = Date.now();
        try {
          fs.writeFileSync(TMP_DRAMAS_CACHE, JSON.stringify(docs));
        } catch {
          // ignore tmp write errors
        }
        return docs;
      }
      const fallback = (HONGGUO_DATA.dramas || []).map((d) => normalizeFirestoreDrama(d.id, d));
      cacheDramas = fallback;
      cacheDramasTimestamp = Date.now();
      return fallback;
    } catch (err) {
      if (isQuotaError(err)) {
        if (cacheDramas && cacheDramas.length > 0) {
          console.warn('Firestore read quota exceeded during dramas refresh; keeping in-memory cache.');
          cacheDramasTimestamp = Date.now();
          return cacheDramas;
        }
        if (fs.existsSync(TMP_DRAMAS_CACHE)) {
          try {
            const tmpDocs = JSON.parse(fs.readFileSync(TMP_DRAMAS_CACHE, 'utf-8'));
            if (Array.isArray(tmpDocs) && tmpDocs.length > 0) {
              console.warn('Firestore read quota exceeded on dramas; serving /tmp warm cache.');
              cacheDramas = tmpDocs;
              cacheDramasTimestamp = Date.now();
              return cacheDramas;
            }
          } catch {
            // fall through
          }
        }
        const fallback = (HONGGUO_DATA.dramas || []).map((d) => normalizeFirestoreDrama(d.id, d));
        console.warn('Firestore read quota exceeded on dramas; serving hongguo_dramas.json fallback.');
        cacheDramas = fallback;
        cacheDramasTimestamp = Date.now();
        return fallback;
      }
      throw err;
    } finally {
      inflightDramasFetch = null;
    }
  })();
  return inflightDramasFetch;
}

async function getAllDramasCached() {
  if (cacheDramas && cacheDramas.length > 0) {
    return cacheDramas;
  }
  if (fs.existsSync(TMP_DRAMAS_CACHE)) {
    try {
      const tmpDocs = JSON.parse(fs.readFileSync(TMP_DRAMAS_CACHE, 'utf-8'));
      if (Array.isArray(tmpDocs) && tmpDocs.length > 0) {
        cacheDramas = tmpDocs;
        cacheDramasTimestamp = Date.now();
        return cacheDramas;
      }
    } catch {
      // fall through
    }
  }
  if (DRAMAS_SNAPSHOT.length > 0) {
    cacheDramas = DRAMAS_SNAPSHOT.map((d) => normalizeFirestoreDrama(d.id, d));
    cacheDramasTimestamp = Date.now();
    return cacheDramas;
  }
  return fetchDramasFromFirestore();
}

async function getDramaAggregates() {
  const now = Date.now();
  if (dramaAggCache && now - dramaAggTimestamp < CACHE_TTL_MS) {
    return dramaAggCache;
  }
  try {
    const snap = await db
      .collection('reviews')
      .where('novelId', '>=', 'hg_')
      .where('novelId', '<', 'hg`')
      .get();
    const agg = new Map();
    for (const doc of snap.docs) {
      const r = doc.data();
      const dramaId = String(r.novelId || '').slice(3);
      if (!dramaId) continue;
      const prev = agg.get(dramaId) || { sum: 0, count: 0 };
      prev.sum += Number(r.score) || 0;
      prev.count += 1;
      agg.set(dramaId, prev);
    }
    dramaAggCache = agg;
    dramaAggTimestamp = now;
    return agg;
  } catch (err) {
    if (isQuotaError(err)) {
      console.warn('Firestore read quota exceeded on drama reviews; serving base catalog scores.');
      dramaAggCache = new Map();
      dramaAggTimestamp = now;
      return dramaAggCache;
    }
    throw err;
  }
}

function decorateDrama(base, aggMap) {
  const stripped = stripDramaPrefix(base.id);
  const a = aggMap.get(base.id) || aggMap.get(stripped) || { sum: 0, count: 0 };
  const baseRating = Number(base.rating) || 0;
  const baseCount = Number(base.ratingCount) || 0;
  const totalCount = baseCount + a.count;
  const effectiveRating =
    totalCount > 0
      ? Math.round(((baseRating * baseCount + a.sum) / totalCount) * 100) / 100
      : baseRating > 0
      ? Math.round(baseRating * 100) / 100
      : 0;
  return {
    ...base,
    effectiveRating,
    ratingCount: totalCount,
    communityCount: a.count,
    hasRating: effectiveRating > 0,
  };
}

function resolveLinkedNovelsForDrama(drama, dramaToNovels, novelsById) {
  const list = [];
  const seen = new Set();
  const addRef = (ref) => {
    if (!ref || !ref.novelId || seen.has(ref.novelId)) return;
    seen.add(ref.novelId);
    list.push(ref);
  };
  for (const ref of dramaToNovels.get(drama.id) || []) addRef(ref);
  for (const ref of dramaToNovels.get(stripDramaPrefix(drama.id)) || []) addRef(ref);

  if (drama.sourceNovelId && !seen.has(drama.sourceNovelId)) {
    const matched = novelsById.get(drama.sourceNovelId);
    if (matched) {
      const p = normalizeNovelProvider(matched);
      addRef({
        novelId: matched.id,
        title: matched.title || drama.sourceNovelTitle || '',
        author: matched.author || '',
        provider: p.id,
        providerName: p.name,
        effectiveRating: Number(matched.effectiveRating) || 0,
        coverUrl: matched.coverUrl || matched.cover || '',
        coverTone: matched.coverTone || pickTone(matched.title),
        category: matched.origCategory || matched.category || '',
        wordCountWan: Number(matched.wordCountWan) || 0,
        status: matched.status || '',
      });
    } else if (drama.sourceNovelTitle) {
      const pid = String(drama.sourceNovelPlatform || 'fanqie').trim().toLowerCase() || 'fanqie';
      addRef({
        novelId: drama.sourceNovelId,
        title: drama.sourceNovelTitle,
        author: '',
        provider: pid,
        providerName: NOVEL_PROVIDER_NAMES[pid] || pid,
        effectiveRating: 0,
        coverUrl: '',
        coverTone: pickTone(drama.sourceNovelTitle),
        category: '',
        wordCountWan: 0,
        status: '',
      });
    }
  }
  return list;
}

app.get('/api/dramas', async (req, res) => {
  try {
    const [rawDramas, aggMap, allNovels] = await Promise.all([
      getAllDramasCached(),
      getDramaAggregates(),
      getAllNovelsCached().catch(() => []),
    ]);
    const allDramas = rawDramas.map((d) => decorateDrama(d, aggMap));
    const ratedDramas = allDramas.filter((d) => d.effectiveRating >= MIN_LIST_RATING);
    const totalCount = ratedDramas.length;
    const avgRating =
      totalCount > 0
        ? Math.round((ratedDramas.reduce((s, d) => s + d.effectiveRating, 0) / totalCount) * 100) / 100
        : 0;
    const totalReviews = allDramas.reduce((s, d) => s + (d.communityCount || 0), 0);

    const provider = String(req.query.provider || 'all').trim().toLowerCase();
    const category = String(req.query.category || '全部').trim();
    const minRating = Number(req.query.minRating || 0);
    const q = String(req.query.q || '').trim().toLowerCase();
    const sort = String(req.query.sort || 'rating').trim();
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const pageSize = Math.min(100, Math.max(10, parseInt(String(req.query.pageSize || '20'), 10) || 20));

    const providerCounts = new Map();
    for (const d of allDramas) {
      const p = normalizeDramaProvider(d);
      const prev = providerCounts.get(p.id) || { id: p.id, name: p.name, count: 0 };
      prev.count += 1;
      providerCounts.set(p.id, prev);
    }
    const providers = Array.from(providerCounts.values()).sort((a, b) => b.count - a.count);

    let filtered = allDramas;
    if (provider && provider !== 'all' && provider !== '全部') {
      filtered = filtered.filter(
        (d) =>
          normalizeDramaProvider(d).id === provider ||
          (Array.isArray(d.platforms) && d.platforms.includes(provider))
      );
    }
    if (category && category !== '全部') {
      filtered = filtered.filter(
        (d) => d.category === category || (Array.isArray(d.tags) && d.tags.includes(category))
      );
    }
    if (minRating > 0) {
      filtered = filtered.filter((d) => d.effectiveRating >= minRating);
    }
    if (q) {
      filtered = filtered.filter((d) => {
        const hay = `${d.title || ''} ${d.category || ''} ${d.providerName || ''} ${(d.tags || []).join(' ')} ${(d.cast || []).join(' ')} ${d.intro || ''}`.toLowerCase();
        return hay.includes(q);
      });
    }

    filtered.sort((a, b) => {
      if (sort === 'peakHot') {
        return (b.peakHot || 0) - (a.peakHot || 0) || b.effectiveRating - a.effectiveRating;
      }
      if (sort === 'ratingCount') {
        return (b.ratingCount || 0) - (a.ratingCount || 0) || b.effectiveRating - a.effectiveRating;
      }
      if (sort === 'likes') {
        return (b.likeCount || 0) - (a.likeCount || 0) || b.effectiveRating - a.effectiveRating;
      }
      if (sort === 'newest') {
        return String(b.newAt || '').localeCompare(String(a.newAt || '')) || b.effectiveRating - a.effectiveRating;
      }
      // Default: strict absolute rating desc -> rating count desc -> peak hot desc
      if (Math.abs(b.effectiveRating - a.effectiveRating) > 1e-9) {
        return b.effectiveRating - a.effectiveRating;
      }
      if ((b.ratingCount || 0) !== (a.ratingCount || 0)) {
        return (b.ratingCount || 0) - (a.ratingCount || 0);
      }
      return (b.peakHot || 0) - (a.peakHot || 0);
    });

    const { dramaToNovels } = getDramaNovelLinkIndex(allNovels);
    const novelsById = new Map(allNovels.map((n) => [n.id, n]));

    const filteredTotal = filtered.length;
    const totalPages = Math.max(1, Math.ceil(filteredTotal / pageSize));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * pageSize;
    const paged = filtered.slice(start, start + pageSize).map((d, idx) => {
      const p = normalizeDramaProvider(d);
      const rawIntro = String(d.intro || '');
      const linkedNovels = resolveLinkedNovelsForDrama(d, dramaToNovels, novelsById);
      return {
        ...d,
        intro: rawIntro.length > 140 ? `${rawIntro.slice(0, 140)}…` : rawIntro,
        provider: p.id,
        providerName: p.name,
        relatedNovels: linkedNovels,
        relatedNovelCount: linkedNovels.length,
        rank: start + idx + 1,
      };
    });

    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    res.json({
      dramas: paged,
      providers,
      pagination: { page: safePage, pageSize, filteredTotal, totalPages },
      stats: {
        totalRatedCount: totalCount,
        totalCatalogCount: allDramas.length,
        sourceTotal: Math.max(HONGGUO_DATA.sourceTotal || 0, allDramas.length),
        snapshotDate: HONGGUO_DATA.snapshotDate || '',
        avgRating,
        totalReviews,
      },
    });
  } catch (err) {
    console.error('GET /api/dramas error:', err);
    res.status(500).json({ error: '读取短剧榜单失败，请稍后重试' });
  }
});

app.get('/api/dramas/:id', async (req, res) => {
  try {
    const rawId = String(req.params.id || '').trim();
    const strippedId = stripDramaPrefix(rawId);
    const [allDramas, allNovels] = await Promise.all([
      getAllDramasCached().catch(() => []),
      getAllNovelsCached().catch(() => []),
    ]);
    const { dramaToNovels, fallbackDramas } = getDramaNovelLinkIndex(allNovels);
    const novelsById = new Map(allNovels.map((n) => [n.id, n]));

    let base =
      allDramas.find((d) => d.id === rawId || d.id === strippedId || stripDramaPrefix(d.id) === strippedId) ||
      HONGGUO_MAP.get(rawId) ||
      HONGGUO_MAP.get(strippedId) ||
      fallbackDramas.get(strippedId);
    if (!base) return res.status(404).json({ error: '未找到该短剧' });

    const reviewKeyId = stripDramaPrefix(base.id);
    let reviews = [];
    try {
      const reviewsSnap = await db.collection('reviews').where('novelId', '==', `hg_${reviewKeyId}`).get();
      reviews = reviewsSnap.docs
        .map((r) => ({ id: r.id, ...r.data() }))
        .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    } catch (err) {
      if (!isQuotaError(err)) throw err;
    }
    const sum = reviews.reduce((s, r) => s + (Number(r.score) || 0), 0);
    const count = reviews.length;
    const tempAgg = new Map([[base.id, { sum, count }], [reviewKeyId, { sum, count }]]);
    const linkedNovels = resolveLinkedNovelsForDrama(base, dramaToNovels, novelsById);
    res.json({
      drama: {
        ...decorateDrama(base, tempAgg),
        relatedNovels: linkedNovels,
        relatedNovelCount: linkedNovels.length,
      },
      reviews,
    });
  } catch (err) {
    console.error('GET /api/dramas/:id error:', err);
    res.status(500).json({ error: '读取短剧详情失败' });
  }
});

app.post('/api/dramas/:id/reviews', verifyBearerToken, async (req, res) => {
  try {
    const rawId = String(req.params.id || '').trim();
    const strippedId = stripDramaPrefix(rawId);
    const allDramas = await getAllDramasCached().catch(() => []);
    const base =
      allDramas.find((d) => d.id === rawId || d.id === strippedId || stripDramaPrefix(d.id) === strippedId) ||
      HONGGUO_MAP.get(rawId) ||
      HONGGUO_MAP.get(strippedId);
    if (!base) return res.status(404).json({ error: '未找到该短剧' });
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
    const reviewRef = db.collection('reviews').doc(`${keyId}_${uid}`);
    const reviewPayload = {
      novelId: keyId,
      ownerId: uid,
      authorName,
      score: cleanScore,
      comment,
      updatedAt: now,
    };
    await reviewRef.set(reviewPayload);
    invalidateDramaCache();

    const reviewsSnap = await db.collection('reviews').where('novelId', '==', keyId).get();
    const sum = reviewsSnap.docs.reduce((s, d) => s + (Number(d.data().score) || 0), 0);
    const count = reviewsSnap.docs.length;
    const tempAgg = new Map([[base.id, { sum, count }], [reviewKeyId, { sum, count }]]);
    res.json({
      drama: decorateDrama(base, tempAgg),
      review: { id: reviewRef.id, ...reviewPayload },
    });
  } catch (err) {
    console.error('POST /api/dramas/:id/reviews error:', err);
    res.status(500).json({ error: '提交短剧评分失败，请稍后重试' });
  }
});

// ---- Owner-only Admin Backend endpoints ----
app.get('/api/admin/stats', verifyBearerToken, requireOwner, async (_req, res) => {
  try {
    const [allNovels, rawDramas, dramaAgg] = await Promise.all([
      getAllNovelsCached(),
      getAllDramasCached(),
      getDramaAggregates(),
    ]);
    const allDramas = rawDramas.map((d) => decorateDrama(d, dramaAgg));

    const novelCats = {};
    for (const n of allNovels) {
      const c = n.category || '其他';
      novelCats[c] = (novelCats[c] || 0) + 1;
    }
    const dramaCats = {};
    for (const d of allDramas) {
      const c = d.category || '其他';
      dramaCats[c] = (dramaCats[c] || 0) + 1;
    }

    let totalSampled = 0;
    let recentReviews = [];
    let reviewsQuotaLimited = false;
    try {
      const reviewsSnap = await db.collection('reviews').limit(30).get();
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

    res.json({
      gaMeasurementId: 'G-5J5984H8XN',
      reviewsQuotaLimited,
      novels: {
        total: allNovels.length,
        rated9Plus: allNovels.filter((n) => (Number(n.effectiveRating) || 0) >= MIN_LIST_RATING).length,
        completed: allNovels.filter((n) => n.status === '已完结').length,
        categories: Object.entries(novelCats)
          .map(([name, count]) => ({ name, count }))
          .sort((a, b) => b.count - a.count),
      },
      dramas: {
        total: allDramas.length,
        rated9Plus: allDramas.filter((d) => d.effectiveRating >= MIN_LIST_RATING).length,
        sourceTotal: HONGGUO_DATA.sourceTotal || allDramas.length,
        snapshotDate: HONGGUO_DATA.snapshotDate || '',
        categories: Object.entries(dramaCats)
          .map(([name, count]) => ({ name, count }))
          .sort((a, b) => b.count - a.count),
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

app.post('/api/admin/refresh-cache', verifyBearerToken, requireOwner, async (_req, res) => {
  try {
    invalidateCache();
    invalidateDramaCache();
    const [novels, dramas] = await Promise.all([
      fetchNovelsFromFirestore(),
      fetchDramasFromFirestore(),
    ]);
    res.json({
      ok: true,
      novelsCount: novels.length,
      dramasCount: dramas.length,
      refreshedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error('POST /api/admin/refresh-cache error:', err);
    res.status(500).json({ error: '刷新缓存失败，请稍后重试' });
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
  console.log(`Fanqie Rank server listening at http://localhost:${port}`);
});
