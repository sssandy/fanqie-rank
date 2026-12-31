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

function DramaPoster({ drama, size = 'sm' }) {
  const [failed, setFailed] = useState(false);
  const cls =
    size === 'md'
      ? 'h-[88px] w-16 shrink-0 rounded-lg object-cover shadow-md ring-1 ring-zinc-200/70'
      : 'h-[66px] w-12 shrink-0 rounded-md object-cover shadow-sm ring-1 ring-zinc-200/70';
  if (drama.cover && !failed) {
    return (
      <img
        src={drama.cover}
        alt={drama.title}
        loading="lazy"
        onError={() => setFailed(true)}
        className={cls}
      />
    );
  }
  return <BookCover title={drama.title} author="红果" tone={drama.coverTone} size={size} />;
}

export default function HongguoSection({ user, onRequireSignIn, bookmarks, onToggleBookmark }) {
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
  }, [category, minRating, sortBy]);

  const loadDramas = useCallback(async () => {
    setLoading(true);
    setFetchError('');
    try {
      const params = new URLSearchParams();
      if (category !== '全部') params.set('category', category);
      if (minRating > 0) params.set('minRating', String(minRating));
      if (queryText) params.set('q', queryText);
      params.set('sort', sortBy);
      params.set('page', String(page));
      params.set('pageSize', '50');
      const res = await fetch(`/api/dramas?${params.toString()}`);
      if (!res.ok) throw new Error('获取红果短剧榜单失败');
      const data = await res.json();
      setDramas(data.dramas || []);
      if (data.pagination) setPagination(data.pagination);
      if (data.stats) setStats(data.stats);
    } catch (err) {
      setFetchError(err.message || '网络异常，请稍后重试');
    } finally {
      setLoading(false);
    }
  }, [category, minRating, queryText, sortBy, page]);

  useEffect(() => {
    loadDramas();
  }, [loadDramas]);

  const showPodium =
    page === 1 &&
    sortBy === 'rating' &&
    category === '全部' &&
    minRating === 0 &&
    !queryText &&
    dramas.length >= 3 &&
    Number(dramas[0]?.effectiveRating) > 0;

  return (
    <>
      <section className="flex flex-col justify-between gap-6 pb-7 md:flex-row md:items-end">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-3 py-1 text-xs font-medium text-rose-700 ring-1 ring-inset ring-rose-100">
            <Film className="h-3.5 w-3.5" />
            红果短剧 · 绝对用户评分榜
          </div>
          <h1 className="mt-3 font-serif text-3xl font-bold tracking-tight text-ink sm:text-4xl">
            筛出高口碑必看短剧
          </h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-zinc-500">
            汇总红果短剧真实上榜剧目与评分/热度数据，默认严格按<strong>绝对用户评分从高到低</strong>排列（同分按评分人数与峰值热度降序）。
          </p>
        </div>

        <div className="grid grid-cols-3 gap-3 sm:gap-4 shrink-0">
          <div className="rounded-xl bg-white px-4 py-3 ring-1 ring-zinc-200/70">
            <p className="text-[11px] text-zinc-400">≥9.0 高分</p>
            <p className="mt-0.5 font-serif text-xl font-bold text-tomato-600">
              {stats.totalRatedCount}
            </p>
          </div>
          <div className="rounded-xl bg-white px-4 py-3 ring-1 ring-zinc-200/70">
            <p className="text-[11px] text-zinc-400">上榜剧库</p>
            <p className="mt-0.5 font-serif text-xl font-bold text-ink">
              {stats.totalCatalogCount}
            </p>
          </div>
          <div className="rounded-xl bg-white px-4 py-3 ring-1 ring-zinc-200/70">
            <p className="text-[11px] text-zinc-400">高分均分</p>
            <p className="mt-0.5 font-serif text-xl font-bold text-emerald-700">
              {stats.avgRating ? stats.avgRating.toFixed(2) : '—'}
            </p>
          </div>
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

      {/* TOP 3 Podium */}
      {showPodium && (
        <section className="mb-8 grid gap-4 md:grid-cols-3">
          {dramas.slice(0, 3).map((d, idx) => (
            <div
              key={d.id}
              onClick={() => setSelectedDrama(d)}
              className={`group relative cursor-pointer overflow-hidden rounded-2xl bg-white p-5 ring-1 transition hover:-translate-y-0.5 hover:shadow-lg ${
                idx === 0
                  ? 'ring-amber-300 shadow-md shadow-amber-100/60'
                  : 'ring-zinc-200/80 shadow-sm'
              }`}
            >
              <div className="flex items-start justify-between">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                    idx === 0
                      ? 'bg-amber-400 text-amber-950'
                      : idx === 1
                      ? 'bg-zinc-200 text-zinc-800'
                      : 'bg-orange-100 text-orange-800'
                  }`}
                >
                  TOP {idx + 1}
                </span>
                <div className="text-right">
                  <span className="font-serif text-3xl font-bold leading-none text-tomato-600">
                    {formatScore(d.effectiveRating)}
                  </span>
                  <span className="ml-0.5 text-xs text-zinc-400">分</span>
                </div>
              </div>

              <div className="mt-4 flex gap-3.5">
                <DramaPoster drama={d} size="md" />
                <div className="min-w-0 flex-1">
                  <h2 className="truncate font-serif text-base font-bold text-ink transition group-hover:text-tomato-600">
                    {d.title}
                  </h2>
                  <p className="mt-0.5 text-xs text-zinc-500">
                    {d.category} · {d.eps}集
                  </p>
                  <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-zinc-500">
                    {d.intro}
                  </p>
                  <div className="mt-2.5 flex items-center gap-2 text-[11px] text-zinc-400">
                    <span>{formatBigNum(d.ratingCount)} 人评</span>
                    {d.peakHot > 0 && (
                      <>
                        <span>·</span>
                        <span className="inline-flex items-center gap-0.5 text-rose-500">
                          <Flame className="h-3 w-3" />
                          {formatBigNum(d.peakHot)}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </section>
      )}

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
          <div className="hidden grid-cols-[56px_1fr_110px_110px_110px_44px] items-center border-b border-zinc-100 bg-zinc-50/70 px-5 py-2.5 text-[11px] font-medium text-zinc-400 sm:grid">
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

              return (
                <li
                  key={drama.id}
                  onClick={() => setSelectedDrama(drama)}
                  className="group cursor-pointer px-4 py-4 transition hover:bg-paper/80 sm:grid sm:grid-cols-[56px_1fr_110px_110px_110px_44px] sm:items-center sm:px-5"
                >
                  <div className="mb-2 flex items-center justify-between sm:mb-0 sm:block">
                    <span
                      className={`inline-flex h-7 w-7 items-center justify-center rounded-lg font-serif text-sm font-bold ${
                        drama.rank === 1 && hasScore
                          ? 'bg-amber-400 text-amber-950'
                          : drama.rank === 2 && hasScore
                          ? 'bg-zinc-200 text-zinc-800'
                          : drama.rank === 3 && hasScore
                          ? 'bg-orange-100 text-orange-800'
                          : 'text-zinc-400'
                      }`}
                    >
                      {drama.rank}
                    </span>

                    <div className="flex items-center gap-2 sm:hidden">
                      {hasScore ? (
                        <span className="font-serif text-xl font-bold text-tomato-600">
                          {formatScore(drama.effectiveRating)}
                          <span className="ml-0.5 font-sans text-[11px] font-normal text-zinc-400">
                            分
                          </span>
                        </span>
                      ) : (
                        <span className="rounded bg-zinc-100 px-2 py-0.5 text-[11px] text-zinc-500">
                          待评分
                        </span>
                      )}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleBookmark({ id: bookmarkKey, title: drama.title });
                        }}
                        className="rounded-lg p-1.5 hover:bg-zinc-100"
                        aria-label="收藏"
                      >
                        <Bookmark
                          className={`h-4 w-4 ${
                            bookmarked ? 'fill-amber-500 text-amber-500' : 'text-zinc-400'
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  <div className="flex min-w-0 items-center gap-3.5 pr-3">
                    <DramaPoster drama={drama} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="truncate font-serif text-[15px] font-bold text-ink transition group-hover:text-tomato-600">
                          {drama.title}
                        </h3>
                        {drama.bestRank > 0 && drama.bestRank <= 10 && (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                            最高#{drama.bestRank}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-zinc-500">
                        {drama.category}
                        <span className="mx-1.5 text-zinc-300">·</span>
                        {drama.eps}集
                        {drama.daysOnBoard > 0 && (
                          <span className="ml-1.5 text-[11px] text-zinc-400">
                            在榜{drama.daysOnBoard}天
                          </span>
                        )}
                        {drama.tags?.slice(0, 2).map((t) => (
                          <span key={t} className="ml-1.5 hidden text-[11px] text-zinc-400 lg:inline">
                            #{t}
                          </span>
                        ))}
                      </p>
                      <p className="mt-1 line-clamp-1 text-xs text-zinc-400">{drama.intro}</p>
                      <div className="mt-1.5 flex items-center gap-2 text-[11px] text-zinc-400 sm:hidden">
                        {drama.ratingCount > 0 && <span>{formatBigNum(drama.ratingCount)} 人评</span>}
                        {drama.peakHot > 0 && (
                          <>
                            <span>·</span>
                            <span>热度 {formatBigNum(drama.peakHot)}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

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

                  <div className="hidden text-right text-xs sm:block">
                    <p className="font-medium text-zinc-700">
                      {drama.ratingCount > 0 ? formatBigNum(drama.ratingCount) : '—'}
                    </p>
                    <p className="mt-0.5 text-[11px] text-zinc-400">
                      {drama.communityCount > 0 ? `含${drama.communityCount}站内评` : '人参与评分'}
                    </p>
                  </div>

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
        <p>红果短剧高分榜 · 按用户评分排序，数据更新至 {stats.snapshotDate}</p>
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
        />
      )}
    </>
  );
}
