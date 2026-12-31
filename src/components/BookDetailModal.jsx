import React, { useEffect, useState } from 'react';
import { X, Star, Bookmark, ExternalLink, MessageSquare, Check, Sparkles, Film, ArrowRight } from 'lucide-react';
import BookCover from './BookCover.jsx';
import { trackEvent } from '../analytics.js';
import { getNovelExternalLink } from '../utils/providerLinks.js';

export default function BookDetailModal({
  novelId,
  initialNovel,
  onClose,
  user,
  onRequireSignIn,
  isBookmarked,
  onToggleBookmark,
  onReviewSaved,
  onJumpToDrama,
}) {
  const [novel, setNovel] = useState(initialNovel);
  const [reviews, setReviews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [score, setScore] = useState(9.5);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    setNovel(initialNovel);
  }, [novelId, initialNovel]);

  useEffect(() => {
    let active = true;
    async function loadDetail() {
      setLoading(true);
      try {
        const res = await fetch(`/api/novels/${encodeURIComponent(novelId)}`);
        if (!res.ok) throw new Error('加载失败');
        const data = await res.json();
        if (!active) return;
        setNovel(data.novel);
        setReviews(data.reviews || []);
        if (user) {
          const mine = (data.reviews || []).find((r) => r.ownerId === user.uid);
          if (mine) {
            setScore(Number(mine.score) || 9.5);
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
  }, [novelId, user]);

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
      const res = await fetch(`/api/novels/${encodeURIComponent(novelId)}/reviews`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ score: Number(score), comment }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '提交评分失败');
      setNovel(data.novel);
      setReviews((prev) => {
        const others = prev.filter((r) => r.ownerId !== currentUser.uid);
        return [data.review, ...others];
      });
      setFeedback({ type: 'success', text: '评分已保存，榜单排名将同步更新。' });
      trackEvent('submit_review', { novel_id: novelId, novel_title: novel?.title || '', score: Number(score) });
      onReviewSaved(data.novel);
    } catch (err) {
      setFeedback({ type: 'error', text: err.message || '提交失败，请重试' });
    } finally {
      setSubmitting(false);
    }
  }

  if (!novel) return null;

  const externalLink = getNovelExternalLink(novel);
  const hasScore = Number(novel.effectiveRating) > 0;
  const totalRatings = (Number(novel.ratingCount) || 0) + (Number(novel.communityCount) || 0);
  const readsText =
    Number(novel.readsCount) >= 10000
      ? `${(Number(novel.readsCount) / 10000).toFixed(1)}万`
      : Number(novel.readsCount) > 0
      ? Number(novel.readsCount).toLocaleString()
      : `${novel.readersWan || 0}万`;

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
          {/* Header */}
          <div className="flex flex-col gap-5 sm:flex-row">
            <BookCover
              title={novel.title}
              author={novel.author}
              tone={novel.coverTone}
              coverUrl={novel.coverUrl || novel.cover || ''}
              size="lg"
            />
            <div className="min-w-0 flex-1 pr-6">
              <div className="flex flex-wrap items-center gap-2">
                {novel.isPeak && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700 ring-1 ring-inset ring-amber-200">
                    <Sparkles className="h-3 w-3" />
                    巅峰榜精选
                  </span>
                )}
                {novel.channel && novel.channel !== '综合' && (
                  <span className="rounded-full bg-tomato-50 px-2.5 py-0.5 text-xs text-tomato-700">
                    {novel.channel} · {novel.rankBoard || '榜单'}
                  </span>
                )}
                <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs text-zinc-600">
                  {novel.origCategory || novel.category}
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    novel.status === '已完结'
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-sky-50 text-sky-700'
                  }`}
                >
                  {novel.status}
                </span>
              </div>

              <h2 className="mt-2.5 font-serif text-2xl font-bold text-ink">{novel.title}</h2>
              <p className="mt-1 text-sm text-zinc-500">作者：{novel.author}</p>

              {/* Score Card */}
              <div className="mt-4 flex flex-wrap items-end gap-5 rounded-xl bg-paper px-4 py-3 ring-1 ring-zinc-200/70">
                <div>
                  <p className="text-[11px] font-medium text-zinc-500">绝对综合评分</p>
                  {hasScore ? (
                    <div className="mt-0.5 flex items-baseline gap-1">
                      <span className="font-serif text-3xl font-bold text-tomato-600">
                        {Number(novel.effectiveRating).toFixed(2).replace(/0$/, '')}
                      </span>
                      <span className="text-xs text-zinc-400">/ 10</span>
                    </div>
                  ) : (
                    <div className="mt-1">
                      <span className="inline-block rounded-md bg-zinc-200/80 px-2 py-0.5 text-xs font-medium text-zinc-600">
                        待评分（欢迎打分）
                      </span>
                    </div>
                  )}
                </div>
                <div className="h-8 w-px bg-zinc-200" />
                <div className="grid grid-cols-3 gap-4 text-xs">
                  <div>
                    <p className="text-zinc-400">评分人数</p>
                    <p className="mt-0.5 font-semibold text-zinc-800">
                      {totalRatings >= 10000
                        ? `${(totalRatings / 10000).toFixed(1)}万`
                        : totalRatings > 0
                        ? totalRatings.toLocaleString()
                        : '暂无'}
                    </p>
                  </div>
                  <div>
                    <p className="text-zinc-400">在读热度</p>
                    <p className="mt-0.5 font-semibold text-zinc-800">{readsText}</p>
                  </div>
                  <div>
                    <p className="text-zinc-400">全书字数</p>
                    <p className="mt-0.5 font-semibold text-zinc-800">
                      {novel.wordCountWan > 0 ? `${novel.wordCountWan}万字` : '未知'}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                <a
                  href={externalLink.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    trackEvent('click_provider_link', {
                      novel_id: novel.id,
                      novel_title: novel.title,
                      provider: novel.provider || novel.platform || 'fanqie',
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-tomato-600 px-4 py-2 text-xs font-medium text-white transition hover:bg-tomato-700"
                >
                  {externalLink.label}
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
                <button
                  onClick={() => onToggleBookmark(novel)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium ring-1 ring-inset transition ${
                    isBookmarked
                      ? 'bg-amber-50 text-amber-700 ring-amber-300'
                      : 'bg-white text-zinc-700 ring-zinc-200 hover:bg-zinc-50'
                  }`}
                >
                  <Bookmark className={`h-3.5 w-3.5 ${isBookmarked ? 'fill-amber-500 text-amber-500' : ''}`} />
                  {isBookmarked ? '已在书单' : '加入书单'}
                </button>
              </div>
            </div>
          </div>

          {/* Synopsis */}
          <div className="mt-6">
            <h3 className="text-sm font-semibold text-zinc-900">作品简介</h3>
            <p className="mt-2 text-sm leading-relaxed text-zinc-600">{novel.summary}</p>
            {novel.tags?.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {novel.tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-md bg-zinc-100 px-2 py-0.5 text-xs text-zinc-600"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Linked Short Dramas */}
          {Array.isArray(novel.relatedDramas) && novel.relatedDramas.length > 0 && (
            <div className="mt-6 rounded-xl border border-rose-200/70 bg-rose-50/40 p-4">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-rose-800">
                  <Film className="h-4 w-4 text-rose-600" />
                  同名 / 改编短剧（{novel.relatedDramas.length}）
                </h3>
                <span className="text-[11px] text-rose-500">点击直达短剧详情</span>
              </div>
              <div className="mt-3 space-y-2">
                {novel.relatedDramas.map((rd) => (
                  <button
                    key={rd.dramaId || rd.dramaTitle}
                    type="button"
                    onClick={() => onJumpToDrama?.(rd)}
                    className="group flex w-full items-center gap-3 rounded-xl bg-white p-2.5 text-left ring-1 ring-rose-200/70 transition hover:bg-rose-50/60 hover:ring-rose-300"
                  >
                    {rd.coverUrl ? (
                      <img
                        src={rd.coverUrl}
                        alt={rd.dramaTitle}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="h-14 w-10 shrink-0 rounded-md object-cover bg-zinc-100"
                      />
                    ) : (
                      <div className="flex h-14 w-10 shrink-0 items-center justify-center rounded-md bg-rose-100 text-rose-600">
                        <Film className="h-4 w-4" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-serif text-sm font-bold text-ink group-hover:text-rose-700">
                        {rd.dramaTitle || rd.title}
                      </p>
                      <p className="mt-0.5 text-xs text-zinc-500">
                        {rd.platformName || '红果短剧'}
                        {rd.eps > 0 && ` · ${rd.eps}集`}
                        {rd.score > 0 && ` · ${Number(rd.score).toFixed(1)}分`}
                      </p>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white">
                      去看短剧
                      <ArrowRight className="h-3 w-3" />
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Rate & Review */}
          <div className="mt-7 rounded-xl border border-zinc-200/80 bg-paper p-5">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-zinc-900">
                <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
                我要打分（参与绝对评分计算）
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
                <span>1.0 剧毒</span>
                <span>6.0 及格</span>
                <span>8.5 粮草</span>
                <span>10.0 神作</span>
              </div>
              <textarea
                rows={2}
                maxLength={300}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="写一句简短读后感或排雷提示（选填，不超过 300 字）..."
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

          {/* Community Reviews */}
          <div className="mt-6">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-zinc-900">
              <MessageSquare className="h-4 w-4 text-zinc-400" />
              站内读者短评（{reviews.length}）
            </h3>
            {loading ? (
              <p className="mt-3 text-xs text-zinc-400">正在加载评论...</p>
            ) : reviews.length === 0 ? (
              <p className="mt-3 rounded-lg bg-zinc-50 px-4 py-5 text-center text-xs text-zinc-400">
                暂无站内读者短评，快来抢先打分评价吧
              </p>
            ) : (
              <ul className="mt-3 space-y-2.5">
                {reviews.map((r) => (
                  <li
                    key={r.id}
                    className="rounded-xl border border-zinc-100 bg-zinc-50/60 px-4 py-3"
                  >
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
