import React, { useCallback, useEffect, useState } from 'react';
import {
  Search,
  Star,
  Bookmark,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Film,
  Flame,
  BookOpen,
} from 'lucide-react';
import BookCover from './BookCover.jsx';
import DramaDetailModal from './DramaDetailModal.jsx';

const DRAMA_CATEGORIES = [
  '全部',
  '现代都市',
  '古代玄幻',
  '女性成长',
  '爱情甜宠',
  '成长奋斗',
  '家庭治愈',
  '奇幻脑洞',
  '悬疑反转',
];

function formatScore(val) {
  const n = Number(val) || 0;
  return n.toFixed(2).replace(/0$/, '');
}

function formatBigNum(n) {
  const num = Number(n) || 0;
  if (num >= 100000000) return `${(num / 100000000).toFixed(1)}亿`;
  if (num >= 10000) return `${(num / 10000).toFixed(1)}万`;
  return num.toLocaleString();
}

function DramaPoster({ drama, size = 'list' }) {
  const [failed, setFailed] = useState(false);
  const cls =
    size === 'list'
      ? 'h-[122px] w-[88px] sm:h-[128px] sm:w-[92px] shrink-0 rounded-xl object-cover shadow-md ring-1 ring-zinc-200/70'
      : size === 'md'
      ? 'h-[106px] w-[76px] shrink-0 rounded-lg object-cover shadow-md ring-1 ring-zinc-200/70'
      : 'h-[78px] w-14 shrink-0 rounded-md object-cover shadow-sm ring-1 ring-zinc-200/70';
  if (drama.cover && !failed) {
    return (
      <img
        src={drama.cover}
        alt={drama.title}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={cls}
      />
    );
  }
  return <BookCover title={drama.title} author={drama.providerName || '短剧'} tone={drama.coverTone} size={size} />;
}

export default function HongguoSection({ user, onRequireSignIn, bookmarks, onToggleBookmark, onJumpToNovel }) {
  const [dramas, setDramas] = useState([]);
  const [stats, setStats] = useState({
    totalRatedCount: 0,
    totalCatalogCount: 0,
    sourceTotal: 685306,
    snapshotDate: '2026-12-30',
    avgRating: 0,
    totalReviews: 0,
  });
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState('');

  const [dramaProvider, setDramaProvider] = useState('all');
  const [dramaProviders, setDramaProviders] = useState([]);
  const [category, setCategory] = useState('全部');
  const [minRating, setMinRating] = useState(0);
  const [sortBy, setSortBy] = useState('rating');
  const [searchInput, setSearchInput] = useState('');
  const [queryText, setQueryText] = useState('');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({
    page: 1,
    pageSize: 50,
    filteredTotal: 0,
    totalPages: 1,
  });

  const [selectedDrama, setSelectedDrama] = useState(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setQueryText(searchInput.trim());
      setPage(1);
    }, 200);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    setPage(1);
  }, [dramaProvider, category, minRating, sortBy]);

  const loadDramas = useCallback(async () => {
    setLoading(true);
    setFetchError('');
    try {
      const params = new URLSearchParams();
      if (dramaProvider && dramaProvider !== 'all') params.set('provider', dramaProvider);
      if (category !== '全部') params.set('category', category);
      if (minRating > 0) params.set('minRating', String(minRating));
      if (queryText) params.set('q', queryText);
      params.set('sort', sortBy);
      params.set('page', String(page));
      params.set('pageSize', '20');
      const res = await fetch(`/api/dramas?${params.toString()}`);
      if (!res.ok) throw new Error('获取短剧榜单失败');
      const data = await res.json();
      setDramas(data.dramas || []);
      if (Array.isArray(data.providers)) setDramaProviders(data.providers);
      if (data.pagination) setPagination(data.pagination);
      if (data.stats) setStats(data.stats);
    } catch (err) {
      setFetchError(err.message || '网络异常，请稍后重试');
    } finally {
      setLoading(false);
    }
  }, [dramaProvider, category, minRating, queryText, sortBy, page]);

  useEffect(() => {
    loadDramas();
  }, [loadDramas]);

  return (
    <>
      {/* Secondary Provider Switcher (二级厂商) + Compact Stats */}
      <section className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setDramaProvider('all')}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              dramaProvider === 'all'
                ? 'bg-rose-600 text-white shadow-sm'
                : 'bg-white text-zinc-700 ring-1 ring-inset ring-zinc-200 hover:bg-zinc-50'
            }`}
          >
            全部厂商
          </button>
          {(dramaProviders.length > 0
            ? dramaProviders
            : [{ id: 'hongguo', name: '红果短剧', count: stats.totalCatalogCount }]
          ).map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setDramaProvider(p.id)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                dramaProvider === p.id
                  ? 'bg-rose-600 text-white shadow-sm'
                  : 'bg-white text-zinc-700 ring-1 ring-inset ring-zinc-200 hover:bg-zinc-50'
              }`}
            >
              <span>{p.name}</span>
              {p.count > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] leading-none ${
                    dramaProvider === p.id ? 'bg-white/20 text-white' : 'bg-zinc-100 text-zinc-500'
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
            <strong className="font-serif text-sm text-rose-600">{stats.totalRatedCount}</strong>
          </span>
          <span className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 ring-1 ring-zinc-200/70">
            <span className="text-zinc-400">总数</span>
            <strong className="font-serif text-sm text-ink">{stats.totalCatalogCount}</strong>
          </span>
          <span className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 ring-1 ring-zinc-200/70">
            <span className="text-zinc-400">均分</span>
            <strong className="font-serif text-sm text-emerald-700">
              {stats.avgRating ? stats.avgRating.toFixed(2) : '—'}
            </strong>
          </span>
        </div>
      </section>

      {/* Search */}
      <div className="relative mb-5">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
        <input
          type="text"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="搜索剧名、主演、标签或剧情关键词..."
          className="w-full rounded-full border border-zinc-200 bg-white py-2 pl-10 pr-4 text-sm text-zinc-800 placeholder:text-zinc-400 focus:border-tomato-500 focus:outline-none focus:ring-2 focus:ring-tomato-100"
        />
      </div>

      {/* Filters */}
      <section className="mb-5 space-y-3">
        <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1">
          {DRAMA_CATEGORIES.map((cat) => (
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
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-zinc-400">评分门槛:</span>
            <select
              value={minRating}
              onChange={(e) => setMinRating(Number(e.target.value))}
              className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-xs text-zinc-700 focus:border-tomato-500 focus:outline-none"
            >
              <option value={0}>全部作品</option>
              <option value={9.0}>≥ 9.0 分</option>
            </select>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <ArrowUpDown className="h-3.5 w-3.5 text-zinc-400" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-800 focus:border-tomato-500 focus:outline-none"
            >
              <option value="rating">按绝对评分（默认）</option>
              <option value="peakHot">按峰值热度</option>
              <option value="ratingCount">按评分人数</option>
              <option value="likes">按点赞数</option>
              <option value="newest">按最新上线</option>
            </select>
          </div>
        </div>
      </section>

      {fetchError ? (
        <div className="rounded-2xl bg-white p-10 text-center ring-1 ring-tomato-100">
          <p className="text-sm text-tomato-600">{fetchError}</p>
          <button
            onClick={loadDramas}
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
      ) : dramas.length === 0 ? (
        <div className="rounded-2xl bg-white px-6 py-16 text-center ring-1 ring-zinc-200/70">
          <Film className="mx-auto h-8 w-8 text-zinc-300" />
          <p className="mt-3 text-sm font-medium text-zinc-700">没有符合当前筛选条件的短剧</p>
        </div>
      ) : (
        <section className="overflow-hidden rounded-2xl bg-white ring-1 ring-zinc-200/70 shadow-sm">
          <div className="hidden grid-cols-[52px_1fr_104px_108px_108px_44px] items-center border-b border-zinc-100 bg-zinc-50/70 px-5 py-2.5 text-[11px] font-medium text-zinc-400 sm:grid">
            <span>排名</span>
            <span>短剧信息</span>
            <span className="text-right">绝对评分</span>
            <span className="text-right">评分人数</span>
            <span className="text-right">峰值热度</span>
            <span className="text-center">收藏</span>
          </div>

          <ul className="divide-y divide-zinc-100">
            {dramas.map((drama) => {
              const hasScore = Number(drama.effectiveRating) > 0;
              const bookmarkKey = `hg_${drama.id}`;
              const bookmarked = Boolean(bookmarks[bookmarkKey]);
              const scorePct = hasScore
                ? Math.max(0, Math.min(100, ((Number(drama.effectiveRating) || 0) - 7) / 3 * 100))
                : 0;
              const rankBadgeCls =
                drama.rank === 1 && hasScore
                  ? 'bg-amber-400 text-amber-950'
                  : drama.rank === 2 && hasScore
                  ? 'bg-zinc-200 text-zinc-800'
                  : drama.rank === 3 && hasScore
                  ? 'bg-orange-100 text-orange-800'
                  : 'text-zinc-400';
              const mobileRankBadgeCls =
                drama.rank === 1 && hasScore
                  ? 'bg-amber-400 text-amber-950'
                  : drama.rank === 2 && hasScore
                  ? 'bg-zinc-100 text-zinc-900'
                  : drama.rank === 3 && hasScore
                  ? 'bg-orange-200 text-orange-950'
                  : 'bg-black/65 text-white';

              return (
                <li
                  key={drama.id}
                  onClick={() => setSelectedDrama(drama)}
                  className="group cursor-pointer px-3.5 py-3.5 transition hover:bg-paper/80 active:bg-paper sm:grid sm:grid-cols-[52px_1fr_104px_108px_108px_44px] sm:items-center sm:px-5 sm:py-4"
                >
                  {/* Desktop Rank */}
                  <div className="hidden sm:block">
                    <span
                      className={`inline-flex h-8 w-8 items-center justify-center rounded-lg font-serif text-sm font-bold ${rankBadgeCls}`}
                    >
                      {drama.rank}
                    </span>
                  </div>

                  {/* Poster + Info (mobile-first large poster layout) */}
                  <div className="flex min-w-0 items-stretch gap-3.5 sm:items-center sm:gap-4 sm:pr-4">
                    <div className="relative shrink-0">
                      <DramaPoster drama={drama} size="list" />
                      <span
                        className={`absolute left-1.5 top-1.5 inline-flex min-w-[24px] items-center justify-center rounded-md px-1.5 py-0.5 font-serif text-[11px] font-bold leading-none shadow-sm backdrop-blur-sm sm:hidden ${mobileRankBadgeCls}`}
                      >
                        {drama.rank}
                      </span>
                    </div>

                    <div className="flex min-w-0 flex-1 flex-col justify-between py-0.5">
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <h3 className="line-clamp-2 font-serif text-[15px] font-bold leading-snug text-ink transition group-hover:text-tomato-600 sm:truncate sm:text-base">
                              {drama.title}
                            </h3>
                          </div>

                          {/* Mobile Score + Bookmark */}
                          <div className="flex shrink-0 items-center gap-1 sm:hidden">
                            {hasScore ? (
                              <span className="inline-flex items-baseline gap-0.5 rounded-lg bg-tomato-50 px-1.5 py-0.5 font-serif text-[17px] font-bold leading-tight text-tomato-600">
                                {formatScore(drama.effectiveRating)}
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
                                onToggleBookmark({ id: bookmarkKey, title: drama.title });
                              }}
                              className="-mr-1.5 flex h-8 w-8 items-center justify-center rounded-lg active:bg-zinc-100"
                              aria-label={bookmarked ? '取消收藏' : '收藏'}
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
                          <span>{drama.category}</span>
                          <span className="text-zinc-300">·</span>
                          <span>{drama.eps}集</span>
                          {dramaProvider === 'all' && drama.providerName && (
                            <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-700">
                              {drama.providerName}
                            </span>
                          )}
                          {Array.isArray(drama.relatedNovels) && drama.relatedNovels.length > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onJumpToNovel?.(drama.relatedNovels[0]);
                              }}
                              title={`查看原著网文：${drama.relatedNovels[0].title}`}
                              className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200/90 transition hover:bg-amber-100"
                            >
                              <BookOpen className="h-2.5 w-2.5" />
                              {drama.relatedNovels.length > 1
                                ? `有原著×${drama.relatedNovels.length}`
                                : '有原著网文'}
                            </button>
                          )}
                          {drama.daysOnBoard > 0 && (
                            <span className="text-[11px] text-zinc-400">
                              在榜{drama.daysOnBoard}天
                            </span>
                          )}
                          {drama.bestRank > 0 && drama.bestRank <= 10 && (
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                              最高#{drama.bestRank}
                            </span>
                          )}
                          {drama.tags?.slice(0, 2).map((t) => (
                            <span key={t} className="hidden text-[11px] text-zinc-400 lg:inline">
                              #{t}
                            </span>
                          ))}
                        </div>

                        <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-zinc-500/90">
                          {drama.intro}
                        </p>
                      </div>

                      {/* Mobile Bottom Meta */}
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500 sm:hidden">
                        {drama.peakHot > 0 && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-rose-50 px-1.5 py-0.5 font-medium text-rose-600">
                            <Flame className="h-3 w-3" />
                            {formatBigNum(drama.peakHot)}
                          </span>
                        )}
                        {drama.ratingCount > 0 && (
                          <span className="text-zinc-400">{formatBigNum(drama.ratingCount)} 人评</span>
                        )}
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
                            {formatScore(drama.effectiveRating)}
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

                  {/* Desktop Rating Count */}
                  <div className="hidden text-right text-xs sm:block">
                    <p className="font-medium text-zinc-700">
                      {drama.ratingCount > 0 ? formatBigNum(drama.ratingCount) : '—'}
                    </p>
                    <p className="mt-0.5 text-[11px] text-zinc-400">
                      {drama.communityCount > 0 ? `含${drama.communityCount}站内评` : '人参与评分'}
                    </p>
                  </div>

                  {/* Desktop Peak Hot */}
                  <div className="hidden text-right text-xs sm:block">
                    <p className="inline-flex items-center justify-end gap-0.5 font-medium text-rose-600">
                      {drama.peakHot > 0 ? (
                        <>
                          <Flame className="h-3 w-3" />
                          {formatBigNum(drama.peakHot)}
                        </>
                      ) : (
                        '—'
                      )}
                    </p>
                    <p className="mt-0.5 text-[11px] text-zinc-400">{drama.newAt || '—'}</p>
                  </div>

                  {/* Desktop Bookmark */}
                  <div className="hidden justify-center sm:flex">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleBookmark({ id: bookmarkKey, title: drama.title });
                      }}
                      className="rounded-lg p-1.5 transition hover:bg-zinc-100"
                      aria-label={bookmarked ? '取消收藏' : '收藏'}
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

      {!loading && !fetchError && pagination.totalPages > 1 && (
        <div className="mt-5 flex items-center justify-between rounded-xl bg-white px-4 py-3 text-xs text-zinc-600 ring-1 ring-zinc-200/70">
          <span>
            共 <strong>{pagination.filteredTotal}</strong> 部 · 第 <strong>{pagination.page}</strong> /{' '}
            {pagination.totalPages} 页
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

      <footer className="mt-10 border-t border-zinc-200/70 pt-6 text-center text-xs leading-relaxed text-zinc-400">
        <p>口碑榜 · 小说 / 短剧绝对评分排行榜 · 数据仅供参考</p>
      </footer>

      {selectedDrama && (
        <DramaDetailModal
          dramaId={selectedDrama.id}
          initialDrama={selectedDrama}
          onClose={() => setSelectedDrama(null)}
          user={user}
          onRequireSignIn={onRequireSignIn}
          isBookmarked={Boolean(bookmarks[`hg_${selectedDrama.id}`])}
          onToggleBookmark={(d) => onToggleBookmark({ id: `hg_${d.id}`, title: d.title })}
          onReviewSaved={() => loadDramas()}
          onJumpToNovel={(rn) => {
            setSelectedDrama(null);
            onJumpToNovel?.(rn);
          }}
        />
      )}
    </>
  );
}
