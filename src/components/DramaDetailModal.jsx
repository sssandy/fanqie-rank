import React, { useEffect, useState } from 'react';
import { X, Star, Bookmark, ExternalLink, MessageSquare, Check, Film, Calendar, Flame, Users, BookOpen, ArrowRight } from 'lucide-react';
import BookCover from './BookCover.jsx';
import { trackEvent } from '../analytics.js';
import { getDramaExternalLink } from '../utils/providerLinks.js';

function formatBigNum(n) {
  const num = Number(n) || 0;
  if (num >= 100000000) return `${(num / 100000000).toFixed(2)}亿`;
  if (num >= 10000) return `${(num / 10000).toFixed(1)}万`;
  return num.toLocaleString();
}

export default function DramaDetailModal({
  dramaId,
  initialDrama,
  onClose,
  user,
  onRequireSignIn,
  isBookmarked,
  onToggleBookmark,
  onReviewSaved,
  onJumpToNovel,
}) {
  const [drama, setDrama] = useState(initialDrama);
  const [reviews, setReviews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [score, setScore] = useState(9.2);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [imgErr, setImgErr] = useState(false);

  useEffect(() => {
    setDrama(initialDrama);
    setImgErr(false);
  }, [dramaId, initialDrama]);

  useEffect(() => {
    let active = true;
    async function loadDetail() {
      setLoading(true);
      try {
        const res = await fetch(`/api/dramas/${encodeURIComponent(dramaId)}`);
        if (!res.ok) throw new Error('加载失败');
        const data = await res.json();
        if (!active) return;
        setDrama(data.drama);
        setReviews(data.reviews || []);
        if (user) {
          const mine = (data.reviews || []).find((r) => r.ownerId === user.uid);
          if (mine) {
            setScore(Number(mine.score) || 9.2);
            setComment(mine.comment || '');
          }
        }
      } catch (err) {
        if (active) setFeedback({ type: 'error', text: err.message || '读取详情失败' });
      } finally {
        if (active) setLoading(false);
      }
    }
    loadDetail();
    return () => {
      active = false;
    };
  }, [dramaId, user]);

  async function handleSubmitReview(e) {
    e.preventDefault();
    setFeedback(null);
    let currentUser = user;
    if (!currentUser) {
      currentUser = await onRequireSignIn();
      if (!currentUser) return;
    }
    setSubmitting(true);
    try {
      const idToken = await currentUser.getIdToken();
      const res = await fetch(`/api/dramas/${encodeURIComponent(dramaId)}/reviews`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ score: Number(score), comment }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '提交评分失败');
      setDrama(data.drama);
      setReviews((prev) => {
        const others = prev.filter((r) => r.ownerId !== currentUser.uid);
        return [data.review, ...others];
      });
      setFeedback({ type: 'success', text: '评分已保存，短剧榜单排名已更新。' });
      trackEvent('submit_drama_review', {
        drama_id: dramaId,
        drama_title: drama?.title || '',
        score: Number(score),
      });
      onReviewSaved(data.drama);
    } catch (err) {
      setFeedback({ type: 'error', text: err.message || '提交失败，请重试' });
    } finally {
      setSubmitting(false);
    }
  }

  if (!drama) return null;
  const hasScore = Number(drama.effectiveRating) > 0;
  const externalLink = getDramaExternalLink(drama);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="relative max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          className="absolute right-4 top-4 z-10 rounded-full bg-zinc-100 p-2 text-zinc-500 transition hover:bg-zinc-200 hover:text-zinc-900"
          aria-label="关闭"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="p-6 sm:p-8">
          <div className="flex flex-col gap-5 sm:flex-row">
            {drama.cover && !imgErr ? (
              <img
                src={drama.cover}
                alt={drama.title}
                referrerPolicy="no-referrer"
                onError={() => setImgErr(true)}
                className="h-44 w-32 shrink-0 rounded-xl object-cover shadow-md ring-1 ring-zinc-200/80"
              />
            ) : (
              <BookCover title={drama.title} author={externalLink.providerName} tone={drama.coverTone} size="lg" />
            )}

            <div className="min-w-0 flex-1 pr-6">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700 ring-1 ring-inset ring-rose-200">
                  <Film className="h-3 w-3" />
                  {externalLink.providerName}
                </span>
                {drama.bestRank > 0 && (
                  <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700 ring-1 ring-inset ring-amber-200">
                    历史最高 #{drama.bestRank}
                  </span>
                )}
                <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs text-zinc-600">
                  {drama.category}
                </span>
                {drama.newAt && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-zinc-50 px-2.5 py-0.5 text-xs text-zinc-500 ring-1 ring-inset ring-zinc-200/70">
                    <Calendar className="h-3 w-3" />
                    {drama.newAt}
                  </span>
                )}
              </div>

              <h2 className="mt-2.5 font-serif text-2xl font-bold text-ink">{drama.title}</h2>

              <div className="mt-4 flex flex-wrap items-end gap-5 rounded-xl bg-paper px-4 py-3 ring-1 ring-zinc-200/70">
                <div>
                  <p className="text-[11px] font-medium text-zinc-500">绝对用户评分</p>
                  {hasScore ? (
                    <div className="mt-0.5 flex items-baseline gap-1">
                      <span className="font-serif text-3xl font-bold text-tomato-600">
                        {Number(drama.effectiveRating).toFixed(2).replace(/0$/, '')}
                      </span>
                      <span className="text-xs text-zinc-400">/ 10</span>
                    </div>
                  ) : (
                    <span className="mt-1 inline-block rounded-md bg-zinc-200/80 px-2 py-0.5 text-xs font-medium text-zinc-600">
                      待评分
                    </span>
                  )}
                </div>
                <div className="h-8 w-px bg-zinc-200" />
                <div className="grid grid-cols-3 gap-4 text-xs">
                  <div>
                    <p className="text-zinc-400">评分人数</p>
                    <p className="mt-0.5 font-semibold text-zinc-800">
                      {drama.ratingCount > 0 ? formatBigNum(drama.ratingCount) : '暂无'}
                    </p>
                  </div>
                  <div>
                    <p className="text-zinc-400">峰值热度</p>
                    <p className="mt-0.5 inline-flex items-center gap-0.5 font-semibold text-rose-600">
                      <Flame className="h-3 w-3" />
                      {drama.peakHot > 0 ? formatBigNum(drama.peakHot) : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-zinc-400">集数 / 在榜</p>
                    <p className="mt-0.5 font-semibold text-zinc-800">
                      {drama.eps || 0}集{drama.daysOnBoard > 0 ? ` · ${drama.daysOnBoard}天` : ''}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-zinc-500">
                {drama.likeCount > 0 && <span>点赞 {formatBigNum(drama.likeCount)}</span>}
                {drama.favCount > 0 && <span>收藏 {formatBigNum(drama.favCount)}</span>}
                {drama.reviewCount > 0 && <span>评语 {formatBigNum(drama.reviewCount)}</span>}
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2.5">
                <a
                  href={externalLink.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    trackEvent('click_drama_provider_link', {
                      drama_id: drama.id,
                      drama_title: drama.title,
                      provider: drama.provider || drama.platform || 'hongguo',
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-medium text-white transition hover:bg-rose-700"
                >
                  {externalLink.label}
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
                <button
                  onClick={() => onToggleBookmark(drama)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium ring-1 ring-inset transition ${
                    isBookmarked
                      ? 'bg-amber-50 text-amber-700 ring-amber-300'
                      : 'bg-white text-zinc-700 ring-zinc-200 hover:bg-zinc-50'
                  }`}
                >
                  <Bookmark className={`h-3.5 w-3.5 ${isBookmarked ? 'fill-amber-500 text-amber-500' : ''}`} />
                  {isBookmarked ? '已收藏到追剧单' : '收藏到追剧单'}
                </button>
              </div>
            </div>
          </div>

          <div className="mt-6">
            <h3 className="text-sm font-semibold text-zinc-900">剧情简介</h3>
            <p className="mt-2 text-sm leading-relaxed text-zinc-600">{drama.intro}</p>
            {drama.cast?.length > 0 && (
              <p className="mt-3 flex items-start gap-1.5 text-xs text-zinc-500">
                <Users className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-400" />
                <span>主演：{drama.cast.join('、')}</span>
              </p>
            )}
            {drama.tags?.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {drama.tags.map((tag) => (
                  <span key={tag} className="rounded-md bg-zinc-100 px-2 py-0.5 text-xs text-zinc-600">
                    #{tag}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Linked Web Novels */}
          {Array.isArray(drama.relatedNovels) && drama.relatedNovels.length > 0 && (
            <div className="mt-6 rounded-xl border border-amber-200/80 bg-amber-50/40 p-4">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-amber-900">
                  <BookOpen className="h-4 w-4 text-amber-700" />
                  原著 / 关联网文（{drama.relatedNovels.length}）
                </h3>
                <span className="text-[11px] text-amber-700/80">点击直达小说详情</span>
              </div>
              <div className="mt-3 space-y-2">
                {drama.relatedNovels.map((rn) => (
                  <button
                    key={rn.novelId || rn.title}
                    type="button"
                    onClick={() => onJumpToNovel?.(rn)}
                    className="group flex w-full items-center gap-3 rounded-xl bg-white p-2.5 text-left ring-1 ring-amber-200/80 transition hover:bg-amber-50/60 hover:ring-amber-300"
                  >
                    {rn.coverUrl ? (
                      <img
                        src={rn.coverUrl}
                        alt={rn.title}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="h-14 w-10 shrink-0 rounded-md object-cover bg-zinc-100"
                      />
                    ) : (
                      <div className="flex h-14 w-10 shrink-0 items-center justify-center rounded-md bg-amber-100 text-amber-700">
                        <BookOpen className="h-4 w-4" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-serif text-sm font-bold text-ink group-hover:text-tomato-600">
                        {rn.title}
                      </p>
                      <p className="mt-0.5 text-xs text-zinc-500">
                        {rn.author}
                        {rn.providerName && ` · ${rn.providerName}`}
                        {rn.effectiveRating > 0 && ` · ${Number(rn.effectiveRating).toFixed(1)}分`}
                      </p>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-tomato-600 px-2.5 py-1 text-[11px] font-medium text-white">
                      去看原著
                      <ArrowRight className="h-3 w-3" />
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="mt-7 rounded-xl border border-zinc-200/80 bg-paper p-5">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-zinc-900">
                <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
                我要打分
              </h3>
              <span className="font-serif text-lg font-bold text-tomato-600">
                {Number(score).toFixed(1)} 分
              </span>
            </div>

            <form onSubmit={handleSubmitReview} className="mt-3 space-y-3">
              <input
                type="range"
                min="1"
                max="10"
                step="0.1"
                value={score}
                onChange={(e) => setScore(Number(e.target.value))}
                className="w-full accent-tomato-600"
              />
              <div className="flex justify-between text-[11px] text-zinc-400">
                <span>1.0 避雷</span>
                <span>6.0 可看</span>
                <span>8.5 上头</span>
                <span>10.0 神剧</span>
              </div>
              <textarea
                rows={2}
                maxLength={300}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="写一句简短观后感（选填，不超过 300 字）..."
                className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-800 placeholder:text-zinc-400 focus:border-tomato-500 focus:outline-none focus:ring-2 focus:ring-tomato-100"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-zinc-400">
                  {user ? `将以 ${user.displayName || user.email} 身份提交` : '点击提交时将弹出 Google 登录'}
                </span>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-4 py-2 text-xs font-medium text-white transition hover:bg-zinc-800 disabled:opacity-50"
                >
                  {submitting ? '提交中...' : '提交我的评分'}
                </button>
              </div>
              {feedback && (
                <p
                  className={`flex items-center gap-1.5 text-xs ${
                    feedback.type === 'success' ? 'text-emerald-600' : 'text-tomato-600'
                  }`}
                >
                  {feedback.type === 'success' && <Check className="h-3.5 w-3.5" />}
                  {feedback.text}
                </p>
              )}
            </form>
          </div>

          <div className="mt-6">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-zinc-900">
              <MessageSquare className="h-4 w-4 text-zinc-400" />
              剧友短评（{reviews.length}）
            </h3>
            {loading ? (
              <p className="mt-3 text-xs text-zinc-400">正在加载评论...</p>
            ) : reviews.length === 0 ? (
              <p className="mt-3 rounded-lg bg-zinc-50 px-4 py-5 text-center text-xs text-zinc-400">
                暂无短评，快来抢先评价吧
              </p>
            ) : (
              <ul className="mt-3 space-y-2.5">
                {reviews.map((r) => (
                  <li key={r.id} className="rounded-xl border border-zinc-100 bg-zinc-50/60 px-4 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-zinc-800">{r.authorName}</span>
                      <span className="rounded bg-tomato-50 px-1.5 py-0.5 font-serif text-xs font-bold text-tomato-600">
                        {Number(r.score).toFixed(1)} 分
                      </span>
                    </div>
                    {r.comment && (
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600">{r.comment}</p>
                    )}
                    <p className="mt-1.5 text-[11px] text-zinc-400">
                      {r.updatedAt ? new Date(r.updatedAt).toLocaleDateString('zh-CN') : ''}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
