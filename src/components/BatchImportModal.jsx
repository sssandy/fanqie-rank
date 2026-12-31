import React, { useState } from 'react';
import { X, Upload, CheckCircle2, AlertCircle } from 'lucide-react';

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
  // CSV parsing (header row required)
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

export default function BatchImportModal({ onClose, user, onImported }) {
  const [text, setText] = useState('');
  const [progress, setProgress] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleFileChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setResult(null);
    const content = await file.text();
    setText(content);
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
    setError('');
    setResult(null);
    let items;
    try {
      items = parseInputText(text);
    } catch (err) {
      setError(`解析失败：${err.message}`);
      return;
    }
    if (!items.length) {
      setError('未解析到任何书籍记录');
      return;
    }

    setSubmitting(true);
    try {
      const idToken = await user.getIdToken();
      const CHUNK_SIZE = 200;
      let totalInserted = 0;
      let totalUpdated = 0;
      let totalSkippedLow = 0;
      let totalSkippedInvalid = 0;
      let totalInDb = 0;

      for (let i = 0; i < items.length; i += CHUNK_SIZE) {
        const chunk = items.slice(i, i + CHUNK_SIZE);
        setProgress(`正在导入第 ${i + 1} ~ ${Math.min(i + CHUNK_SIZE, items.length)} / ${items.length} 条...`);
        const res = await fetch('/api/novels/batch', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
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

      setProgress('');
      setResult({
        inserted: totalInserted,
        updated: totalUpdated,
        skippedLowRating: totalSkippedLow,
        skippedInvalid: totalSkippedInvalid,
        totalInDatabase: totalInDb,
      });
      onImported();
    } catch (err) {
      setProgress('');
      setError(err.message || '批量导入失败');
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
        className="relative max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl sm:p-7"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          className="absolute right-4 top-4 rounded-full bg-zinc-100 p-2 text-zinc-500 transition hover:bg-zinc-200 hover:text-zinc-900"
          aria-label="关闭"
        >
          <X className="h-4 w-4" />
        </button>

        <h2 className="font-serif text-xl font-bold text-ink">批量导入书单（管理员）</h2>
        <p className="mt-1 text-xs text-zinc-500">
          支持 JSON 数组或 CSV 格式，单次可粘贴/上传上千条（系统会自动按 200 条/批写入，自动去重并过滤 <strong>9.0 分以下</strong>作品）。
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
            className="rounded-lg px-3 py-2 text-xs font-medium text-tomato-600 ring-1 ring-inset ring-tomato-200 hover:bg-tomato-50"
          >
            下载 CSV 模板
          </button>
          <button
            type="button"
            onClick={() => setText(SAMPLE_JSON)}
            className="rounded-lg px-3 py-2 text-xs font-medium text-zinc-600 ring-1 ring-inset ring-zinc-200 hover:bg-zinc-50"
          >
            填入 JSON 示例
          </button>
        </div>

        <textarea
          rows={10}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="在此粘贴 JSON 数组或 CSV 内容，或点击上方按钮上传文件..."
          className="mt-3 w-full rounded-xl border border-zinc-200 bg-paper px-3.5 py-2.5 font-mono text-xs text-zinc-800 placeholder:text-zinc-400 focus:border-tomato-500 focus:outline-none focus:ring-2 focus:ring-tomato-100"
        />

        {progress && (
          <p className="mt-2 text-xs font-medium text-sky-700">{progress}</p>
        )}

        {error && (
          <div className="mt-3 flex items-start gap-2 rounded-lg bg-tomato-50 px-3.5 py-2.5 text-xs text-tomato-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {result && (
          <div className="mt-3 flex items-start gap-2 rounded-lg bg-emerald-50 px-3.5 py-3 text-xs text-emerald-800">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">导入完成！</p>
              <p className="mt-0.5">
                新增 {result.inserted} 本 · 更新 {result.updated} 本 · 跳过低于9分 {result.skippedLowRating} 本 · 格式无效 {result.skippedInvalid} 本 · 当前库内共 {result.totalInDatabase} 本
              </p>
            </div>
          </div>
        )}

        <div className="mt-5 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-xs font-medium text-zinc-600 hover:bg-zinc-100"
          >
            关闭
          </button>
          <button
            type="button"
            disabled={submitting || !text.trim()}
            onClick={handleImport}
            className="rounded-lg bg-tomato-600 px-5 py-2 text-xs font-medium text-white transition hover:bg-tomato-700 disabled:opacity-50"
          >
            {submitting ? '导入中...' : '开始批量导入'}
          </button>
        </div>
      </div>
    </div>
  );
}
