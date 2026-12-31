import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  Upload,
  Settings,
  ExternalLink,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  BookOpen,
  Film,
  MessageSquare,
  Download,
  Activity,
} from 'lucide-react';

function parseCsvLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseInputText(text) {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : [parsed];
  }
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) throw new Error('CSV 至少需要表头行和一行数据');
  const headers = parseCsvLine(lines[0]).map((h) => h.replace(/^\uFEFF/, '').trim());
  return lines.slice(1).map((line) => {
    const cols = parseCsvLine(line);
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = cols[i] ?? '';
    });
    return obj;
  });
}

const SAMPLE_JSON = `[
  {
    "title": "示例书名",
    "author": "示例作者",
    "category": "悬疑脑洞",
    "status": "已完结",
    "rating": 9.5,
    "ratingCount": 52000,
    "wordCountWan": 180,
    "readersWan": 35,
    "tags": ["悬疑", "智斗"],
    "isPeak": false,
    "summary": "简短作品简介..."
  }
]`;

function CategoryBars({ items, barColor }) {
  const max = Math.max(1, ...items.map((i) => i.count));
  return (
    <div className="space-y-2.5">
      {items.map((item) => (
        <div key={item.name} className="flex items-center gap-3 text-xs">
          <span className="w-16 shrink-0 text-zinc-600">{item.name}</span>
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-zinc-100">
            <div
              className={`h-full rounded-full ${barColor}`}
              style={{ width: `${Math.max(4, (item.count / max) * 100)}%` }}
            />
          </div>
          <span className="w-10 text-right font-medium text-zinc-700">{item.count}</span>
        </div>
      ))}
    </div>
  );
}

export default function AdminPage({ user, onBack, onDataChanged }) {
  const [tab, setTab] = useState('analytics');
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cacheMsg, setCacheMsg] = useState('');

  // Batch import state
  const [importText, setImportText] = useState('');
  const [importProgress, setImportProgress] = useState('');
  const [importResult, setImportResult] = useState(null);
  const [importError, setImportError] = useState('');
  const [importing, setImporting] = useState(false);

  const loadStats = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/admin/stats', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '加载后台数据失败');
      setStats(data);
    } catch (err) {
      setError(err.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  async function handleRefreshCache() {
    setCacheMsg('');
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/admin/refresh-cache', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('刷新失败');
      setCacheMsg('缓存已刷新，前台与后台数据已同步。');
      await loadStats();
      onDataChanged?.();
    } catch (err) {
      setCacheMsg(err.message || '刷新失败');
    }
  }

  async function handleFileChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError('');
    setImportResult(null);
    setImportText(await file.text());
  }

  function handleDownloadTemplate() {
    const header = 'title,author,category,status,rating,ratingCount,wordCountWan,readersWan,tags,isPeak,summary\n';
    const row = '示例书名,示例作者,悬疑脑洞,已完结,9.5,52000,180,35,悬疑 智斗,false,作品简介示例\n';
    const blob = new Blob(['\uFEFF' + header + row], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'fanqie_import_template.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleImport() {
    setImportError('');
    setImportResult(null);
    let items;
    try {
      items = parseInputText(importText);
    } catch (err) {
      setImportError(`解析失败：${err.message}`);
      return;
    }
    if (!items.length) {
      setImportError('未解析到任何书籍记录');
      return;
    }

    setImporting(true);
    try {
      const token = await user.getIdToken();
      const CHUNK_SIZE = 200;
      let totalInserted = 0;
      let totalUpdated = 0;
      let totalSkippedLow = 0;
      let totalSkippedInvalid = 0;
      let totalInDb = 0;

      for (let i = 0; i < items.length; i += CHUNK_SIZE) {
        const chunk = items.slice(i, i + CHUNK_SIZE);
        setImportProgress(`正在导入第 ${i + 1} ~ ${Math.min(i + CHUNK_SIZE, items.length)} / ${items.length} 条...`);
        const res = await fetch('/api/novels/batch', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ novels: chunk }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || '导入失败');
        totalInserted += data.inserted || 0;
        totalUpdated += data.updated || 0;
        totalSkippedLow += data.skippedLowRating || 0;
        totalSkippedInvalid += data.skippedInvalid || 0;
        totalInDb = data.totalInDatabase || totalInDb;
      }

      setImportProgress('');
      setImportResult({
        inserted: totalInserted,
        updated: totalUpdated,
        skippedLowRating: totalSkippedLow,
        skippedInvalid: totalSkippedInvalid,
        totalInDatabase: totalInDb,
      });
      loadStats();
      onDataChanged?.();
    } catch (err) {
      setImportProgress('');
      setImportError(err.message || '批量导入失败');
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200/80 pb-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 ring-1 ring-inset ring-zinc-200 transition hover:bg-zinc-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回前台
          </button>
          <div>
            <h1 className="font-serif text-xl font-bold text-ink">站点管理后台</h1>
            <p className="text-xs text-zinc-500">仅管理员（{user.email}）可见</p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleRefreshCache}
          className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-zinc-800"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          刷新缓存与统计
        </button>
      </div>

      {cacheMsg && (
        <div className="rounded-xl bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800 ring-1 ring-inset ring-emerald-200">
          {cacheMsg}
        </div>
      )}

      {/* Sub Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'analytics', label: '数据看板', icon: BarChart3 },
          { id: 'import', label: '批量导入', icon: Upload },
          { id: 'system', label: '系统概览', icon: Settings },
        ].map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition ${
              tab === id
                ? 'bg-ink text-white shadow-sm'
                : 'bg-white text-zinc-600 ring-1 ring-inset ring-zinc-200 hover:bg-zinc-50'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl bg-zinc-200/60" />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-2xl bg-white p-8 text-center text-sm text-tomato-600 ring-1 ring-tomato-100">
          {error}
        </div>
      ) : (
        <>
          {tab === 'analytics' && stats && (
            <div className="space-y-6">
              {/* GA4 Quick Access Card */}
              <div className="flex flex-col justify-between gap-4 rounded-2xl bg-gradient-to-br from-zinc-900 to-zinc-800 p-6 text-white shadow-md md:flex-row md:items-center">
                <div>
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                    <Activity className="h-3 w-3" />
                    Google Analytics 4 已接入 · {stats.gaMeasurementId}
                  </div>
                  <h2 className="mt-2 font-serif text-xl font-bold">实时访问与用户行为看板</h2>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-300">
                    已上报事件：`page_view`、`click_fanqie_link`、`toggle_bookmark`、`submit_review`、`submit_drama_review`。点击右侧直达 GA4 查看实时在线人数、来源渠道与停留时长。
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 shrink-0">
                  <a
                    href="https://analytics.google.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-zinc-900 transition hover:bg-zinc-100"
                  >
                    打开 GA4 看板
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>

              {/* KPI Cards */}
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <div className="rounded-2xl bg-white p-5 ring-1 ring-zinc-200/70">
                  <div className="flex items-center gap-1.5 text-xs text-zinc-500">
                    <BookOpen className="h-3.5 w-3.5 text-tomato-500" />
                    番茄小说总库
                  </div>
                  <p className="mt-2 font-serif text-3xl font-bold text-ink">{stats.novels.total}</p>
                  <p className="mt-1 text-[11px] text-zinc-400">
                    ≥9.0 高分 {stats.novels.rated9Plus} 本 · 完结 {stats.novels.completed} 本
                  </p>
                </div>
                <div className="rounded-2xl bg-white p-5 ring-1 ring-zinc-200/70">
                  <div className="flex items-center gap-1.5 text-xs text-zinc-500">
                    <Film className="h-3.5 w-3.5 text-rose-500" />
                    红果短剧上榜库
                  </div>
                  <p className="mt-2 font-serif text-3xl font-bold text-ink">{stats.dramas.total}</p>
                  <p className="mt-1 text-[11px] text-zinc-400">
                    ≥9.0 高分 {stats.dramas.rated9Plus} 部
                  </p>
                </div>
                <div className="rounded-2xl bg-white p-5 ring-1 ring-zinc-200/70">
                  <div className="flex items-center gap-1.5 text-xs text-zinc-500">
                    <MessageSquare className="h-3.5 w-3.5 text-emerald-500" />
                    站内评价总数
                  </div>
                  <p className="mt-2 font-serif text-3xl font-bold text-ink">
                    {stats.reviews.totalSampled}
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-400">含小说与短剧实时短评</p>
                </div>
                <div className="rounded-2xl bg-white p-5 ring-1 ring-zinc-200/70">
                  <div className="flex items-center gap-1.5 text-xs text-zinc-500">
                    <BarChart3 className="h-3.5 w-3.5 text-amber-500" />
                    GA4 衡量 ID
                  </div>
                  <p className="mt-2 font-mono text-base font-bold text-ink">
                    {stats.gaMeasurementId}
                  </p>
                  <p className="mt-1 text-[11px] text-emerald-600">状态：已启用上报</p>
                </div>
              </div>

              {/* Category Distributions */}
              <div className="grid gap-5 md:grid-cols-2">
                <div className="rounded-2xl bg-white p-6 ring-1 ring-zinc-200/70">
                  <h3 className="mb-4 text-sm font-semibold text-ink">番茄小说分类分布</h3>
                  <CategoryBars items={stats.novels.categories} barColor="bg-tomato-500" />
                </div>
                <div className="rounded-2xl bg-white p-6 ring-1 ring-zinc-200/70">
                  <h3 className="mb-4 text-sm font-semibold text-ink">红果短剧分类分布</h3>
                  <CategoryBars items={stats.dramas.categories} barColor="bg-rose-500" />
                </div>
              </div>

              {/* Recent Reviews */}
              <div className="rounded-2xl bg-white p-6 ring-1 ring-zinc-200/70">
                <h3 className="mb-3 text-sm font-semibold text-ink">最新站内评价动态</h3>
                {stats.reviews.recent.length === 0 ? (
                  <p className="py-6 text-center text-xs text-zinc-400">暂无用户评价</p>
                ) : (
                  <ul className="divide-y divide-zinc-100">
                    {stats.reviews.recent.map((r) => (
                      <li key={r.id} className="flex items-start justify-between gap-4 py-3 text-xs">
                        <div className="min-w-0">
                          <span className="font-medium text-zinc-800">{r.authorName}</span>
                          <span className="ml-2 text-zinc-400">
                            {String(r.novelId || '').startsWith('hg_') ? '红果短剧' : '番茄小说'} ·{' '}
                            {r.novelId}
                          </span>
                          {r.comment && <p className="mt-1 text-zinc-600">{r.comment}</p>}
                        </div>
                        <div className="shrink-0 text-right">
                          <span className="rounded bg-tomato-50 px-1.5 py-0.5 font-serif font-bold text-tomato-600">
                            {Number(r.score).toFixed(1)} 分
                          </span>
                          <p className="mt-1 text-[11px] text-zinc-400">
                            {r.updatedAt ? new Date(r.updatedAt).toLocaleString('zh-CN') : ''}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {tab === 'import' && (
            <div className="rounded-2xl bg-white p-6 ring-1 ring-zinc-200/70">
              <h2 className="font-serif text-lg font-bold text-ink">批量导入番茄小说书单</h2>
              <p className="mt-1 text-xs text-zinc-500">
                支持 JSON 数组或 CSV 文件，系统自动按 200 本/批写入 Firestore，按「书名 + 作者」去重并自动过滤 9.0 分以下作品。
              </p>

              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-zinc-100 px-3.5 py-2 text-xs font-medium text-zinc-800 transition hover:bg-zinc-200">
                  <Upload className="h-3.5 w-3.5" />
                  选择 CSV / JSON 文件
                  <input type="file" accept=".csv,.json,.txt" className="hidden" onChange={handleFileChange} />
                </label>
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-medium text-tomato-600 ring-1 ring-inset ring-tomato-200 hover:bg-tomato-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  下载 CSV 模板
                </button>
                <button
                  type="button"
                  onClick={() => setImportText(SAMPLE_JSON)}
                  className="rounded-lg px-3 py-2 text-xs font-medium text-zinc-600 ring-1 ring-inset ring-zinc-200 hover:bg-zinc-50"
                >
                  填入 JSON 示例
                </button>
              </div>

              <textarea
                rows={10}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder="在此粘贴 JSON 数组或 CSV 内容，或点击上方按钮上传文件..."
                className="mt-3 w-full rounded-xl border border-zinc-200 bg-paper px-3.5 py-2.5 font-mono text-xs text-zinc-800 placeholder:text-zinc-400 focus:border-tomato-500 focus:outline-none focus:ring-2 focus:ring-tomato-100"
              />

              {importProgress && <p className="mt-2 text-xs font-medium text-sky-700">{importProgress}</p>}

              {importError && (
                <div className="mt-3 flex items-start gap-2 rounded-lg bg-tomato-50 px-3.5 py-2.5 text-xs text-tomato-700">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{importError}</span>
                </div>
              )}

              {importResult && (
                <div className="mt-3 flex items-start gap-2 rounded-lg bg-emerald-50 px-3.5 py-3 text-xs text-emerald-800">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <p className="font-semibold">导入完成！</p>
                    <p className="mt-0.5">
                      新增 {importResult.inserted} 本 · 更新 {importResult.updated} 本 · 跳过低于9分{' '}
                      {importResult.skippedLowRating} 本 · 格式无效 {importResult.skippedInvalid} 本 · 当前库内共{' '}
                      {importResult.totalInDatabase} 本
                    </p>
                  </div>
                </div>
              )}

              <div className="mt-4 flex justify-end">
                <button
                  type="button"
                  disabled={importing || !importText.trim()}
                  onClick={handleImport}
                  className="rounded-lg bg-tomato-600 px-5 py-2 text-xs font-medium text-white transition hover:bg-tomato-700 disabled:opacity-50"
                >
                  {importing ? '导入中...' : '开始批量导入'}
                </button>
              </div>
            </div>
          )}

          {tab === 'system' && stats && (
            <div className="rounded-2xl bg-white p-6 ring-1 ring-zinc-200/70 space-y-4 text-sm">
              <h2 className="font-serif text-lg font-bold text-ink">系统与数据源概览</h2>
              <dl className="divide-y divide-zinc-100 text-xs">
                <div className="flex justify-between py-2.5">
                  <dt className="text-zinc-500">管理员账号</dt>
                  <dd className="font-medium text-ink">{user.email}</dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-zinc-500">Google Analytics 4 衡量 ID</dt>
                  <dd className="font-mono font-medium text-ink">{stats.gaMeasurementId}</dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-zinc-500">红果短剧快照日期</dt>
                  <dd className="font-medium text-ink">{stats.dramas.snapshotDate || '—'}</dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-zinc-500">红果源全库数量</dt>
                  <dd className="font-medium text-ink">
                    {Number(stats.dramas.sourceTotal).toLocaleString()} 部（上榜精选 {stats.dramas.total} 部）
                  </dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-zinc-500">番茄小说库内数量</dt>
                  <dd className="font-medium text-ink">
                    {stats.novels.total} 本（≥9.0 高分 {stats.novels.rated9Plus} 本）
                  </dd>
                </div>
              </dl>
            </div>
          )}
        </>
      )}
    </div>
  );
}
