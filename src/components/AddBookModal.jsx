import React, { useState } from 'react';
import { X } from 'lucide-react';

const CATEGORIES = [
  '悬疑脑洞',
  '都市高武',
  '玄幻仙侠',
  '历史穿越',
  '科幻末世',
  '现言甜宠',
  '古言宅斗',
  '规则怪谈',
  '轻小说',
];

export default function AddBookModal({ onClose, user, onRequireSignIn, onCreated }) {
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [category, setCategory] = useState('悬疑脑洞');
  const [status, setStatus] = useState('已完结');
  const [rating, setRating] = useState('9.5');
  const [ratingCount, setRatingCount] = useState('10000');
  const [wordCountWan, setWordCountWan] = useState('120');
  const [readersWan, setReadersWan] = useState('25');
  const [tags, setTags] = useState('');
  const [summary, setSummary] = useState('');
  const [isPeak, setIsPeak] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    let currentUser = user;
    if (!currentUser) {
      currentUser = await onRequireSignIn();
      if (!currentUser) return;
    }

    setSubmitting(true);
    try {
      const idToken = await currentUser.getIdToken();
      const res = await fetch('/api/novels', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          title,
          author,
          category,
          status,
          rating: Number(rating),
          ratingCount: Number(ratingCount),
          wordCountWan: Number(wordCountWan),
          readersWan: Number(readersWan),
          tags,
          summary,
          isPeak,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '提交失败');
      onCreated(data.novel);
      onClose();
    } catch (err) {
      setError(err.message || '提交失败，请重试');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl sm:p-7"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          className="absolute right-4 top-4 rounded-full bg-zinc-100 p-2 text-zinc-500 transition hover:bg-zinc-200 hover:text-zinc-900"
          aria-label="关闭"
        >
          <X className="h-4 w-4" />
        </button>

        <h2 className="font-serif text-xl font-bold text-ink">推荐番茄小说上榜</h2>
        <p className="mt-1 text-xs text-zinc-500">
          收录后会按填写的绝对评分自动参与全站排序。
        </p>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="text-xs font-medium text-zinc-700">书名 *</label>
              <input
                required
                maxLength={80}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：诡秘降临"
                className="mt-1 w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-tomato-500 focus:outline-none focus:ring-2 focus:ring-tomato-100"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-zinc-700">作者 *</label>
              <input
                required
                maxLength={50}
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="作者笔名"
                className="mt-1 w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-tomato-500 focus:outline-none focus:ring-2 focus:ring-tomato-100"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="text-xs font-medium text-zinc-700">分类</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="mt-1 w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm focus:border-tomato-500 focus:outline-none focus:ring-2 focus:ring-tomato-100"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-zinc-700">状态</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="mt-1 w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm focus:border-tomato-500 focus:outline-none focus:ring-2 focus:ring-tomato-100"
              >
                <option value="已完结">已完结</option>
                <option value="连载中">连载中</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div>
              <label className="text-xs font-medium text-zinc-700">番茄评分 (≥9.0) *</label>
              <input
                required
                type="number"
                step="0.01"
                min="9"
                max="10"
                value={rating}
                onChange={(e) => setRating(e.target.value)}
                className="mt-1 w-full rounded-lg border border-zinc-200 px-2.5 py-2 text-sm focus:border-tomato-500 focus:outline-none focus:ring-2 focus:ring-tomato-100"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-zinc-700">评分人数</label>
              <input
                type="number"
                min="1"
                value={ratingCount}
                onChange={(e) => setRatingCount(e.target.value)}
                className="mt-1 w-full rounded-lg border border-zinc-200 px-2.5 py-2 text-sm focus:border-tomato-500 focus:outline-none focus:ring-2 focus:ring-tomato-100"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-zinc-700">字数(万)</label>
              <input
                type="number"
                min="0"
                value={wordCountWan}
                onChange={(e) => setWordCountWan(e.target.value)}
                className="mt-1 w-full rounded-lg border border-zinc-200 px-2.5 py-2 text-sm focus:border-tomato-500 focus:outline-none focus:ring-2 focus:ring-tomato-100"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-zinc-700">在读(万)</label>
              <input
                type="number"
                min="0"
                value={readersWan}
                onChange={(e) => setReadersWan(e.target.value)}
                className="mt-1 w-full rounded-lg border border-zinc-200 px-2.5 py-2 text-sm focus:border-tomato-500 focus:outline-none focus:ring-2 focus:ring-tomato-100"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-medium text-zinc-700">标签（用空格或逗号分隔，最多 4 个）</label>
            <input
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder="例如：群像 智斗 反转 热血"
              className="mt-1 w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-tomato-500 focus:outline-none focus:ring-2 focus:ring-tomato-100"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-zinc-700">简介 *</label>
            <textarea
              required
              rows={3}
              maxLength={400}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="简要介绍核心设定与看点..."
              className="mt-1 w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-tomato-500 focus:outline-none focus:ring-2 focus:ring-tomato-100"
            />
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-zinc-700">
            <input
              type="checkbox"
              checked={isPeak}
              onChange={(e) => setIsPeak(e.target.checked)}
              className="rounded border-zinc-300 text-tomato-600 focus:ring-tomato-500"
            />
            曾入选番茄小说巅峰榜
          </label>

          {error && <p className="text-xs text-tomato-600">{error}</p>}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-4 py-2 text-xs font-medium text-zinc-600 hover:bg-zinc-100"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-tomato-600 px-5 py-2 text-xs font-medium text-white transition hover:bg-tomato-700 disabled:opacity-50"
            >
              {submitting ? '提交中...' : '发布到排行榜'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
