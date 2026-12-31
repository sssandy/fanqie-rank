import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  Search,
  Plus,
  Bookmark,
  Star,
  BookOpen,
  Sparkles,
  LogOut,
  LogIn,
  ArrowUpDown,
  Trophy,
  ExternalLink,
  Upload,
  ChevronLeft,
  ChevronRight,
  Film,
  BarChart3,
} from 'lucide-react';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from './firebase.js';
import BookCover from './components/BookCover.jsx';
import BookDetailModal from './components/BookDetailModal.jsx';
import AddBookModal from './components/AddBookModal.jsx';
import HongguoSection from './components/HongguoSection.jsx';
import DramaDetailModal from './components/DramaDetailModal.jsx';
import AdminPage from './components/AdminPage.jsx';
import { trackEvent } from './analytics.js';

const OWNER_EMAIL = String(import.meta.env.VITE_OWNER_EMAIL || '').trim();

const CATEGORIES = [
  '全部',
  '悬疑脑洞',
  '都市高武',
  '玄幻仙侠',
  '规则怪谈',
  '历史穿越',
  '科幻末世',
  '现言甜宠',
  '古言宅斗',
  '轻小说',
];

function formatScore(val) {
  const n = Number(val) || 0;
  return n.toFixed(2).replace(/0$/, '');
}

function formatWanCount(n) {
  const num = Number(n) || 0;
  if (num >= 10000) return `${(num / 10000).toFixed(1)}万`;
  return num.toLocaleString();
}

export default function App() {
  const [user, setUser] = useState(null);
  const [authPopupError, setAuthPopupError] = useState(false);
  const [novels, setNovels] = useState([]);
  const [stats, setStats] = useState({
    totalCount: 0,
    totalAllCount: 0,
    avgRating: 0,
    completedCount: 0,
    peakCount: 0,
    totalReviews: 0,
  });
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState('');

  // Channel, Provider & Filters
  const [activePlatform, setActivePlatform] = useState('novel');
  const [novelProvider, setNovelProvider] = useState('fanqie');
  const [novelProviders, setNovelProviders] = useState([]);
  const [channel, setChannel] = useState('全部');
  const [category, setCategory] = useState('全部');
  const [status, setStatus] = useState('全部');
  const [minRating, setMinRating] = useState(0);
  const [minWords, setMinWords] = useState(0);
  const [wordFilterMode, setWordFilterMode] = useState('all');
  const [customMinWords, setCustomMinWords] = useState('');
  const [webOnly, setWebOnly] = useState(true);
  const [sortBy, setSortBy] = useState('rating');
  const [searchInput, setSearchInput] = useState('');
  const [queryText, setQueryText] = useState('');
  const [onlyBookmarks, setOnlyBookmarks] = useState(false);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({
    page: 1,
    pageSize: 20,
    filteredTotal: 0,
    totalPages: 1,
  });

  // User bookmarks map (novelId -> true)
  const [bookmarks, setBookmarks] = useState({});

  // Modals
  const [selectedNovel, setSelectedNovel] = useState(null);
  const [selectedDrama, setSelectedDrama] = useState(null);
  const [showAddModal, setShowAddModal] = useState(false);

  const handleJumpToDrama = useCallback((rd) => {
    if (!rd) return;
    const normId = String(rd.dramaId || rd.id || '').trim().replace(/^hongguo_/, '');
    if (!normId) return;
    setSelectedNovel(null);
    setOnlyBookmarks(false);
    setActivePlatform('drama');
    setSelectedDrama({
      id: normId,
      title: rd.dramaTitle || rd.title || '',
      cover: rd.coverUrl || rd.cover || '',
      eps: Number(rd.eps) || 0,
      effectiveRating: Number(rd.score) || 0,
      peakHot: Number(rd.heatScore) || 0,
      providerName: rd.platformName || '红果短剧',
      category: rd.category || '短剧',
      intro: '',
    });
  }, []);

  const handleJumpToNovel = useCallback((rn) => {
    if (!rn) return;
    const nid = String(rn.novelId || rn.id || '').trim();
    if (!nid) return;
    setSelectedDrama(null);
    setOnlyBookmarks(false);
    setActivePlatform('novel');
    setSelectedNovel({
      id: nid,
      title: rn.title || '',
      author: rn.author || '',
      coverUrl: rn.coverUrl || '',
      coverTone: rn.coverTone || 'crimson',
      effectiveRating: Number(rn.effectiveRating) || 0,
      category: rn.category || '',
      wordCountWan: Number(rn.wordCountWan) || 0,
      status: rn.status || '',
      providerName: rn.providerName || '',
      summary: '',
    });
  }, []);

  // Redirect 127.0.0.1 -> localhost for Google Sign-In
  useEffect(() => {
    const u = new URL(window.location.href);
    if (u.hostname === '127.0.0.1') {
      u.hostname = 'localhost';
      window.location.replace(u.toString());
    }
  }, []);

  // Auth listener + scoped bookmarks listener
  useEffect(() => {
    let unsubBookmarks = null;
    const unsubAuth = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      if (unsubBookmarks) {
        unsubBookmarks();
        unsubBookmarks = null;
      }
      if (!currentUser) {
        setBookmarks({});
        return;
      }
      const q = query(
        collection(db, 'bookmarks'),
        where('ownerId', '==', currentUser.uid)
      );
      unsubBookmarks = onSnapshot(
        q,
        (snap) => {
          const map = {};
          snap.forEach((d) => {
            const data = d.data();
            if (data?.novelId) map[data.novelId] = true;
          });
          setBookmarks(map);
        },
        (err) => {
          try {
            handleFirestoreError(err, OperationType.LIST, 'bookmarks');
          } catch {
            // logged cleanly
          }
        }
      );
    });
    return () => {
      unsubAuth();
      unsubBookmarks?.();
    };
  }, []);

  const handleSignIn = useCallback(async () => {
    setAuthPopupError(false);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      return cred.user;
    } catch (err) {
      if (
        err?.code === 'auth/popup-blocked' ||
        err?.code === 'auth/popup-closed-by-user' ||
        err?.code === 'auth/cancelled-popup-request' ||
        err?.code === 'auth/unauthorized-domain'
      ) {
        setAuthPopupError(true);
      }
      return null;
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    await signOut(auth);
    setOnlyBookmarks(false);
  }, []);

  // Debounce search input
  useEffect(() => {
    const t = setTimeout(() => {
      setQueryText(searchInput.trim());
      setPage(1);
    }, 200);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    setPage(1);
  }, [novelProvider, channel, category, status, minRating, minWords, webOnly, sortBy]);

  const loadNovels = useCallback(async () => {
    setLoading(true);
    setFetchError('');
    try {
      const params = new URLSearchParams();
      params.set('view', 'all');
      if (novelProvider && novelProvider !== 'all') params.set('provider', novelProvider);
      if (channel !== '全部') params.set('channel', channel);
      if (category !== '全部') params.set('category', category);
      if (status !== '全部') params.set('status', status);
      if (minRating > 0) params.set('minRating', String(minRating));
      if (minWords > 0) params.set('minWords', String(minWords));
      if (webOnly) params.set('webOnly', 'true');
      if (queryText) params.set('q', queryText);
      params.set('sort', sortBy);
      params.set('page', String(page));
      params.set('pageSize', '20');

      const res = await fetch(`/api/novels?${params.toString()}`);
      if (!res.ok) throw new Error('获取榜单数据失败');
      const data = await res.json();
      setNovels(data.novels || []);
      if (Array.isArray(data.providers)) setNovelProviders(data.providers);
      if (data.pagination) setPagination(data.pagination);
      if (data.stats) setStats(data.stats);
    } catch (err) {
      setFetchError(err.message || '网络异常，请稍后刷新重试');
    } finally {
      setLoading(false);
    }
  }, [novelProvider, channel, category, status, minRating, minWords, webOnly, queryText, sortBy, page]);

  useEffect(() => {
    loadNovels();
  }, [loadNovels]);

  async function handleToggleBookmark(novel) {
    let currentUser = user;
    if (!currentUser) {
      currentUser = await handleSignIn();
      if (!currentUser) return;
    }
    const bookmarkRef = doc(db, 'bookmarks', `${currentUser.uid}_${novel.id}`);
    try {
      if (bookmarks[novel.id]) {
        await deleteDoc(bookmarkRef);
        trackEvent('toggle_bookmark', { novel_id: novel.id, novel_title: novel.title, action: 'remove' });
      } else {
        await setDoc(bookmarkRef, {
          novelId: novel.id,
          ownerId: currentUser.uid,
          title: novel.title,
          createdAt: new Date().toISOString(),
        });
        trackEvent('toggle_bookmark', { novel_id: novel.id, novel_title: novel.title, action: 'add' });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `bookmarks/${currentUser.uid}_${novel.id}`);
    }
  }

  const displayedNovels = useMemo(() => {
    if (!onlyBookmarks) return novels;
    return novels.filter((n) => bookmarks[n.id]);
  }, [novels, onlyBookmarks, bookmarks]);

  const isOwner = Boolean(OWNER_EMAIL && user && user.email === OWNER_EMAIL);

  const standaloneUrl = typeof window !== 'undefined' ? window.location.href : '#';

  return (
    <div className="min-h-screen bg-paper text-ink">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 border-b border-zinc-200/70 bg-paper/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => {
              if (activePlatform === 'admin') setActivePlatform('novel');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="flex items-center gap-2.5 shrink-0 text-left"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-tomato-600 to-rose-600 text-white shadow-sm">
              <Trophy className="h-5 w-5" />
            </div>
            <div>
              <span className="block font-serif text-lg font-bold leading-none tracking-tight text-ink">
                口碑榜
              </span>
              <span className="mt-0.5 block text-[11px] text-zinc-500">
                小说 · 短剧绝对评分
              </span>
            </div>
          </button>

          <div className="relative hidden max-w-sm flex-1 md:block">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="搜书名、作者或标签..."
              className="w-full rounded-full border border-zinc-200 bg-white py-1.5 pl-9 pr-4 text-sm text-zinc-800 placeholder:text-zinc-400 focus:border-tomato-500 focus:outline-none focus:ring-2 focus:ring-tomato-100"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={async () => {
                if (!onlyBookmarks && !user) {
                  const u = await handleSignIn();
                  if (!u) return;
                }
                setOnlyBookmarks((v) => !v);
              }}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ring-1 ring-inset transition ${
                onlyBookmarks
                  ? 'bg-amber-50 text-amber-700 ring-amber-300'
                  : 'bg-white text-zinc-700 ring-zinc-200 hover:bg-zinc-50'
              }`}
            >
              <Bookmark className={`h-3.5 w-3.5 ${onlyBookmarks ? 'fill-amber-500 text-amber-500' : ''}`} />
              <span className="hidden sm:inline">我的书单</span>
              {Object.keys(bookmarks).length > 0 && (
                <span className="rounded-full bg-amber-100 px-1.5 text-[10px] font-semibold text-amber-800">
                  {Object.keys(bookmarks).length}
                </span>
              )}
            </button>

            {isOwner && (
              <button
                onClick={() => setActivePlatform((v) => (v === 'admin' ? 'novel' : 'admin'))}
                className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium ring-1 ring-inset transition ${
                  activePlatform === 'admin'
                    ? 'bg-ink text-white ring-ink'
                    : 'bg-white text-zinc-700 ring-zinc-200 hover:bg-zinc-50'
                }`}
              >
                <BarChart3 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">管理后台</span>
              </button>
            )}

            <button
              onClick={() => setShowAddModal(true)}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-tomato-600 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-tomato-700 sm:px-3.5"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">推荐新书</span>
              <span className="sm:hidden">投稿</span>
            </button>

            {user ? (
              <button
                onClick={handleSignOut}
                title={`退出登录 (${user.email})`}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 ring-1 ring-inset ring-zinc-200 transition hover:bg-zinc-50"
              >
                <span className="hidden max-w-[90px] truncate lg:inline">
                  {user.displayName || user.email?.split('@')[0]}
                </span>
                <LogOut className="h-3.5 w-3.5 text-zinc-500" />
              </button>
            ) : (
              <button
                onClick={handleSignIn}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-ink px-3 py-1.5 text-xs font-medium text-white transition hover:bg-zinc-800 sm:gap-1.5 sm:px-3.5"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>登录</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {authPopupError && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-xs text-amber-800">
          登录弹窗被拦截？请{' '}
          <a
            href={standaloneUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-0.5 font-semibold underline"
          >
            在新标签页中打开并登录
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      )}

      <main className="mx-auto max-w-6xl px-4 pb-16 pt-6 sm:px-6">
        {activePlatform === 'admin' && isOwner ? (
          <AdminPage
            user={user}
            onBack={() => setActivePlatform('novel')}
            onDataChanged={() => loadNovels()}
          />
        ) : (
        <>
        {/* Primary Channel Switcher (一级频道：小说 / 短剧) */}
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="grid w-full grid-cols-2 rounded-2xl bg-white p-1 ring-1 ring-zinc-200/80 shadow-sm sm:inline-flex sm:w-auto sm:grid-cols-none">
            <button
              type="button"
              onClick={() => setActivePlatform('novel')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-5 py-2 text-sm font-semibold transition ${
                activePlatform === 'novel'
                  ? 'bg-ink text-white shadow-sm'
                  : 'text-zinc-600 hover:bg-zinc-50 hover:text-ink'
              }`}
            >
              <BookOpen className="h-4 w-4" />
              <span>小说</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActivePlatform('drama');
                setOnlyBookmarks(false);
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-5 py-2 text-sm font-semibold transition ${
                activePlatform === 'drama'
                  ? 'bg-ink text-white shadow-sm'
                  : 'text-zinc-600 hover:bg-zinc-50 hover:text-ink'
              }`}
            >
              <Film className="h-4 w-4" />
              <span>短剧</span>
            </button>
          </div>
          <p className="hidden text-xs text-zinc-400 sm:block">
            按绝对用户评分排序 · 同分按评分人数降序
          </p>
        </div>

        {activePlatform === 'drama' ? (
          <HongguoSection
            user={user}
            onRequireSignIn={handleSignIn}
            bookmarks={bookmarks}
            onToggleBookmark={handleToggleBookmark}
            onJumpToNovel={handleJumpToNovel}
          />
        ) : (
        <>
        {/* Secondary Provider Switcher (二级厂商) + Compact Stats */}
        <section className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setNovelProvider('all')}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                novelProvider === 'all'
                  ? 'bg-tomato-600 text-white shadow-sm'
                  : 'bg-white text-zinc-700 ring-1 ring-inset ring-zinc-200 hover:bg-zinc-50'
              }`}
            >
              全部厂商
            </button>
            {(novelProviders.length > 0
              ? novelProviders
              : [{ id: 'fanqie', name: '番茄小说', count: stats.totalAllCount || stats.totalCount }]
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setNovelProvider(p.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                  novelProvider === p.id
                    ? 'bg-tomato-600 text-white shadow-sm'
                    : 'bg-white text-zinc-700 ring-1 ring-inset ring-zinc-200 hover:bg-zinc-50'
                }`}
              >
                <span>{p.name}</span>
                {p.count > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] leading-none ${
                      novelProvider === p.id ? 'bg-white/20 text-white' : 'bg-zinc-100 text-zinc-500'
                    }`}
                  >
                    {p.count.toLocaleString()}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="flex shrink-0 items-center gap-3 text-xs text-zinc-500">
            <span className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 ring-1 ring-zinc-200/70">
              <span className="text-zinc-400">≥9.0</span>
              <strong className="font-serif text-sm text-tomato-600">{stats.totalCount}</strong>
            </span>
            <span className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 ring-1 ring-zinc-200/70">
              <span className="text-zinc-400">总数</span>
              <strong className="font-serif text-sm text-ink">
                {stats.totalAllCount || stats.totalCount}
              </strong>
            </span>
            <span className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 ring-1 ring-zinc-200/70">
              <span className="text-zinc-400">均分</span>
              <strong className="font-serif text-sm text-emerald-700">
                {stats.avgRating ? stats.avgRating.toFixed(2) : '—'}
              </strong>
            </span>
          </div>
        </section>

        {/* Mobile Search */}
        <div className="relative mb-5 md:hidden">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="搜书名、作者或标签..."
            className="w-full rounded-full border border-zinc-200 bg-white py-2 pl-9 pr-4 text-sm text-zinc-800 placeholder:text-zinc-400 focus:border-tomato-500 focus:outline-none focus:ring-2 focus:ring-tomato-100"
          />
        </div>

        {/* Filter Toolbar */}
        <section className="mb-5 space-y-3">
          <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                onClick={() => setCategory(cat)}
                className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                  category === cat
                    ? 'bg-ink text-white shadow-sm'
                    : 'bg-white text-zinc-600 ring-1 ring-inset ring-zinc-200 hover:bg-zinc-50'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white px-4 py-2.5 ring-1 ring-zinc-200/70">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <div className="flex items-center gap-1 rounded-lg bg-zinc-100 p-0.5">
                {['全部', '已完结', '连载中'].map((s) => (
                  <button
                    key={s}
                    onClick={() => setStatus(s)}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      status === s ? 'bg-white text-ink shadow-sm' : 'text-zinc-500 hover:text-zinc-800'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 rounded-lg bg-zinc-100 p-0.5">
                {['全部', '男频', '女频'].map((ch) => (
                  <button
                    key={ch}
                    onClick={() => setChannel(ch)}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      channel === ch ? 'bg-white text-ink shadow-sm' : 'text-zinc-500 hover:text-zinc-800'
                    }`}
                  >
                    {ch}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-zinc-400">评分门槛:</span>
                <select
                  value={minRating}
                  onChange={(e) => setMinRating(Number(e.target.value))}
                  className="rounded-lg border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-700 focus:border-tomato-500 focus:outline-none"
                >
                  <option value={0}>全部作品</option>
                  <option value={9.0}>≥ 9.0 分</option>
                </select>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-zinc-400">字数:</span>
                <select
                  value={wordFilterMode}
                  onChange={(e) => {
                    const mode = e.target.value;
                    setWordFilterMode(mode);
                    if (mode === 'all') {
                      setMinWords(0);
                      setCustomMinWords('');
                    } else if (mode === 'custom') {
                      const val = Number(customMinWords);
                      if (Number.isFinite(val) && val > 0) {
                        setMinWords(val);
                      }
                    } else {
                      const num = Number(mode);
                      setMinWords(num);
                    }
                  }}
                  aria-label="字数筛选"
                  className="rounded-lg border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-700 focus:border-tomato-500 focus:outline-none"
                >
                  <option value="all">全部字数</option>
                  <option value="50">&gt; 50 万字</option>
                  <option value="100">&gt; 100 万字</option>
                  <option value="200">&gt; 200 万字</option>
                  <option value="custom">自定义</option>
                </select>

                {wordFilterMode === 'custom' && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const val = Number(customMinWords);
                      setMinWords(Number.isFinite(val) && val > 0 ? val : 0);
                    }}
                    className="flex items-center gap-1"
                  >
                    <span className="text-zinc-400">&gt;</span>
                    <input
                      type="number"
                      min="1"
                      step="any"
                      value={customMinWords}
                      onChange={(e) => setCustomMinWords(e.target.value)}
                      placeholder="如 150"
                      aria-label="自定义最小字数（万字）"
                      className="w-20 rounded-lg border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-700 placeholder:text-zinc-400 focus:border-tomato-500 focus:outline-none"
                    />
                    <span className="text-zinc-400">万字</span>
                    <button
                      type="submit"
                      className="rounded-lg bg-tomato-600 px-2 py-1 text-xs font-medium text-white transition hover:bg-tomato-700"
                    >
                      筛选
                    </button>
                  </form>
                )}
              </div>

              <button
                type="button"
                onClick={() => setWebOnly((v) => !v)}
                aria-pressed={webOnly}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium ring-1 ring-inset transition ${
                  webOnly
                    ? 'bg-tomato-600 text-white ring-tomato-600'
                    : 'bg-white text-zinc-700 ring-zinc-200 hover:bg-zinc-50'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    webOnly ? 'bg-white' : 'bg-zinc-300'
                  }`}
                />
                只看网文
              </button>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <ArrowUpDown className="h-3.5 w-3.5 text-zinc-400" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-800 focus:border-tomato-500 focus:outline-none"
              >
                <option value="rating">按绝对评分（默认）</option>
                <option value="ratingCount">按评分人数</option>
                <option value="readers">按在读热度</option>
                <option value="wordCount">按字数规模</option>
              </select>
            </div>
          </div>
        </section>

        {/* Leaderboard List */}
        {fetchError ? (
          <div className="rounded-2xl bg-white p-10 text-center ring-1 ring-tomato-100">
            <p className="text-sm text-tomato-600">{fetchError}</p>
            <button
              onClick={loadNovels}
              className="mt-3 rounded-lg bg-tomato-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-tomato-700"
            >
              重新加载
            </button>
          </div>
        ) : loading ? (
          <div className="space-y-3">
            {[1, 2, 3, 4, 5].map((n) => (
              <div key={n} className="h-24 animate-pulse rounded-2xl bg-zinc-200/60" />
            ))}
          </div>
        ) : displayedNovels.length === 0 ? (
          <div className="rounded-2xl bg-white px-6 py-16 text-center ring-1 ring-zinc-200/70">
            <BookOpen className="mx-auto h-8 w-8 text-zinc-300" />
            <p className="mt-3 text-sm font-medium text-zinc-700">
              {onlyBookmarks ? '你的书单里还没有收藏作品' : '没有符合当前筛选条件的作品'}
            </p>
            <p className="mt-1 text-xs text-zinc-400">
              {onlyBookmarks
                ? '点击任意书籍详情页的“加入书单”即可收藏到这里'
                : '试试切换分类、降低评分门槛，或点击右上角推荐新书'}
            </p>
          </div>
        ) : (
          <section className="overflow-hidden rounded-2xl bg-white ring-1 ring-zinc-200/70 shadow-sm">
            <div className="hidden grid-cols-[52px_1fr_104px_108px_108px_44px] items-center border-b border-zinc-100 bg-zinc-50/70 px-5 py-2.5 text-[11px] font-medium text-zinc-400 sm:grid">
              <span>排名</span>
              <span>作品信息</span>
              <span className="text-right">绝对评分</span>
              <span className="text-right">评分人数</span>
              <span className="text-right">字数 / 状态</span>
              <span className="text-center">收藏</span>
            </div>

            <ul className="divide-y divide-zinc-100">
              {displayedNovels.map((book) => {
                const totalRaters = (Number(book.ratingCount) || 0) + (Number(book.communityCount) || 0);
                const hasScore = Number(book.effectiveRating) > 0;
                const readsTotal = Number(book.readsCount) || Math.round((Number(book.readersWan) || 0) * 10000);
                const bookmarked = Boolean(bookmarks[book.id]);
                const scorePct = hasScore
                  ? Math.max(0, Math.min(100, ((Number(book.effectiveRating) || 0) - 8) / 2 * 100))
                  : 0;
                const rankBadgeCls =
                  book.rank === 1
                    ? 'bg-amber-400 text-amber-950'
                    : book.rank === 2
                    ? 'bg-zinc-200 text-zinc-800'
                    : book.rank === 3
                    ? 'bg-orange-100 text-orange-800'
                    : 'text-zinc-400';
                const mobileRankBadgeCls =
                  book.rank === 1
                    ? 'bg-amber-400 text-amber-950'
                    : book.rank === 2
                    ? 'bg-zinc-100 text-zinc-900'
                    : book.rank === 3
                    ? 'bg-orange-200 text-orange-950'
                    : 'bg-black/65 text-white';

                return (
                  <li
                    key={book.id}
                    onClick={() => setSelectedNovel(book)}
                    className="group cursor-pointer px-3.5 py-3.5 transition hover:bg-paper/80 active:bg-paper sm:grid sm:grid-cols-[52px_1fr_104px_108px_108px_44px] sm:items-center sm:px-5 sm:py-4"
                  >
                    {/* Desktop Rank */}
                    <div className="hidden sm:block">
                      <span
                        className={`inline-flex h-8 w-8 items-center justify-center rounded-lg font-serif text-sm font-bold ${rankBadgeCls}`}
                      >
                        {book.rank}
                      </span>
                    </div>

                    {/* Cover + Info (mobile-first large cover layout) */}
                    <div className="flex min-w-0 items-stretch gap-3.5 sm:items-center sm:gap-4 sm:pr-4">
                      <div className="relative shrink-0">
                        <BookCover
                          title={book.title}
                          author={book.author}
                          tone={book.coverTone}
                          coverUrl={book.coverUrl || book.cover || ''}
                          size="list"
                        />
                        <span
                          className={`absolute left-1.5 top-1.5 inline-flex min-w-[24px] items-center justify-center rounded-md px-1.5 py-0.5 font-serif text-[11px] font-bold leading-none shadow-sm backdrop-blur-sm sm:hidden ${mobileRankBadgeCls}`}
                        >
                          {book.rank}
                        </span>
                      </div>

                      <div className="flex min-w-0 flex-1 flex-col justify-between py-0.5">
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <h3 className="line-clamp-2 font-serif text-[15px] font-bold leading-snug text-ink transition group-hover:text-tomato-600 sm:truncate sm:text-base">
                                {book.title}
                              </h3>
                            </div>

                            {/* Mobile Score + Bookmark */}
                            <div className="flex shrink-0 items-center gap-1 sm:hidden">
                              {hasScore ? (
                                <span className="inline-flex items-baseline gap-0.5 rounded-lg bg-tomato-50 px-1.5 py-0.5 font-serif text-[17px] font-bold leading-tight text-tomato-600">
                                  {formatScore(book.effectiveRating)}
                                  <span className="font-sans text-[10px] font-normal text-tomato-500/80">
                                    分
                                  </span>
                                </span>
                              ) : (
                                <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] text-zinc-500">
                                  待评分
                                </span>
                              )}
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleBookmark(book);
                                }}
                                className="-mr-1.5 flex h-8 w-8 items-center justify-center rounded-lg active:bg-zinc-100"
                                aria-label={bookmarked ? '取消收藏' : '加入书单'}
                              >
                                <Bookmark
                                  className={`h-4 w-4 ${
                                    bookmarked ? 'fill-amber-500 text-amber-500' : 'text-zinc-400'
                                  }`}
                                />
                              </button>
                            </div>
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-zinc-500">
                            <span>{book.author}</span>
                            <span className="text-zinc-300">·</span>
                            <span>{book.origCategory || book.category}</span>
                            {novelProvider === 'all' && book.providerName && (
                              <span className="rounded bg-tomato-50 px-1.5 py-0.5 text-[10px] font-medium text-tomato-700">
                                {book.providerName}
                              </span>
                            )}
                            {Array.isArray(book.relatedDramas) && book.relatedDramas.length > 0 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleJumpToDrama(book.relatedDramas[0]);
                                }}
                                title={`查看同名/改编短剧：${book.relatedDramas[0].dramaTitle || book.relatedDramas[0].title}`}
                                className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700 ring-1 ring-inset ring-rose-200/90 transition hover:bg-rose-100"
                              >
                                <Film className="h-2.5 w-2.5" />
                                {book.relatedDramas.length > 1
                                  ? `有短剧×${book.relatedDramas.length}`
                                  : '有短剧'}
                              </button>
                            )}
                            {book.isPeak && (
                              <span className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                                <Sparkles className="h-2.5 w-2.5" />
                                巅峰榜
                              </span>
                            )}
                            {book.tags?.slice(0, 2).map((t) => (
                              <span key={t} className="hidden text-[11px] text-zinc-400 lg:inline">
                                #{t}
                              </span>
                            ))}
                          </div>

                          <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-zinc-500/90">
                            {book.summary}
                          </p>
                        </div>

                        {/* Mobile Bottom Meta */}
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500 sm:hidden">
                          {book.wordCountWan > 0 && (
                            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-medium text-zinc-600">
                              {book.wordCountWan}万字
                            </span>
                          )}
                          <span
                            className={`rounded px-1.5 py-0.5 font-medium ${
                              book.status === '已完结'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-sky-50 text-sky-700'
                            }`}
                          >
                            {book.status}
                          </span>
                          <span className="text-zinc-400">
                            {totalRaters > 0
                              ? `${formatWanCount(totalRaters)} 人评`
                              : `${formatWanCount(readsTotal)} 在读`}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Desktop Absolute Rating */}
                    <div className="hidden text-right sm:block">
                      {hasScore ? (
                        <>
                          <div className="inline-flex items-baseline justify-end gap-0.5">
                            <Star className="mr-0.5 h-3.5 w-3.5 self-center fill-amber-400 text-amber-400" />
                            <span className="font-serif text-xl font-bold text-tomato-600">
                              {formatScore(book.effectiveRating)}
                            </span>
                          </div>
                          <div className="ml-auto mt-1 h-1 w-16 overflow-hidden rounded-full bg-zinc-100">
                            <div
                              className="h-full rounded-full bg-tomato-500"
                              style={{ width: `${scorePct}%` }}
                            />
                          </div>
                        </>
                      ) : (
                        <span className="inline-block rounded-md bg-zinc-100 px-2 py-1 text-[11px] font-medium text-zinc-500">
                          待评分
                        </span>
                      )}
                    </div>

                    {/* Desktop Rating Count / Reads */}
                    <div className="hidden text-right text-xs sm:block">
                      {totalRaters > 0 ? (
                        <>
                          <p className="font-medium text-zinc-700">{formatWanCount(totalRaters)}</p>
                          <p className="mt-0.5 text-[11px] text-zinc-400">
                            {book.communityCount > 0 ? `含${book.communityCount}站内评` : '人参与评分'}
                          </p>
                        </>
                      ) : (
                        <>
                          <p className="font-medium text-zinc-700">{formatWanCount(readsTotal)}</p>
                          <p className="mt-0.5 text-[11px] text-zinc-400">在读热度</p>
                        </>
                      )}
                    </div>

                    {/* Desktop Word count & status */}
                    <div className="hidden text-right text-xs sm:block">
                      <p className="font-medium text-zinc-700">
                        {book.wordCountWan > 0 ? `${book.wordCountWan} 万字` : `${formatWanCount(readsTotal)} 在读`}
                      </p>
                      <span
                        className={`mt-0.5 inline-block text-[11px] font-medium ${
                          book.status === '已完结' ? 'text-emerald-600' : 'text-sky-600'
                        }`}
                      >
                        {book.status}
                      </span>
                    </div>

                    {/* Desktop Bookmark */}
                    <div className="hidden justify-center sm:flex">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleBookmark(book);
                        }}
                        className="rounded-lg p-1.5 transition hover:bg-zinc-100"
                        aria-label={bookmarked ? '取消收藏' : '加入书单'}
                      >
                        <Bookmark
                          className={`h-4 w-4 ${
                            bookmarked ? 'fill-amber-500 text-amber-500' : 'text-zinc-300 group-hover:text-zinc-400'
                          }`}
                        />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {/* Pagination */}
        {!loading && !fetchError && !onlyBookmarks && pagination.totalPages > 1 && (
          <div className="mt-5 flex items-center justify-between rounded-xl bg-white px-4 py-3 text-xs text-zinc-600 ring-1 ring-zinc-200/70">
            <span>
              共 <strong>{pagination.filteredTotal}</strong> 本 · 第{' '}
              <strong>{pagination.page}</strong> / {pagination.totalPages} 页
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={pagination.page <= 1}
                onClick={() => {
                  setPage((p) => Math.max(1, p - 1));
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 font-medium ring-1 ring-inset ring-zinc-200 transition hover:bg-zinc-50 disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                上一页
              </button>
              <button
                type="button"
                disabled={pagination.page >= pagination.totalPages}
                onClick={() => {
                  setPage((p) => Math.min(pagination.totalPages, p + 1));
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 font-medium ring-1 ring-inset ring-zinc-200 transition hover:bg-zinc-50 disabled:opacity-40"
              >
                下一页
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Footer note */}
        <footer className="mt-10 border-t border-zinc-200/70 pt-6 text-center text-xs leading-relaxed text-zinc-400">
          <p>口碑榜 · 小说 / 短剧绝对评分排行榜 · 数据仅供参考</p>
        </footer>
        </>
        )}
        </>
        )}
      </main>

      {/* Modals */}
      {selectedNovel && (
        <BookDetailModal
          novelId={selectedNovel.id}
          initialNovel={selectedNovel}
          onClose={() => setSelectedNovel(null)}
          user={user}
          onRequireSignIn={handleSignIn}
          isBookmarked={Boolean(bookmarks[selectedNovel.id])}
          onToggleBookmark={handleToggleBookmark}
          onReviewSaved={() => loadNovels()}
          onJumpToDrama={handleJumpToDrama}
        />
      )}

      {selectedDrama && (
        <DramaDetailModal
          dramaId={selectedDrama.id}
          initialDrama={selectedDrama}
          onClose={() => setSelectedDrama(null)}
          user={user}
          onRequireSignIn={handleSignIn}
          isBookmarked={Boolean(bookmarks[`hg_${selectedDrama.id}`])}
          onToggleBookmark={(d) => handleToggleBookmark({ id: `hg_${d.id}`, title: d.title })}
          onReviewSaved={() => {}}
          onJumpToNovel={handleJumpToNovel}
        />
      )}

      {showAddModal && (
        <AddBookModal
          onClose={() => setShowAddModal(false)}
          user={user}
          onRequireSignIn={handleSignIn}
          onCreated={() => loadNovels()}
        />
      )}
    </div>
  );
}
