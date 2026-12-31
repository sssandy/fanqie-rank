import React, { useEffect, useState } from 'react';

const TONE_MAP = {
  crimson: 'from-[#8E1C22] via-[#B42A32] to-[#5E1115] text-[#FCEAEA]',
  obsidian: 'from-[#1F2024] via-[#2F3138] to-[#111215] text-[#F4F4F5]',
  navy: 'from-[#1A2B4C] via-[#253D6B] to-[#0F1B33] text-[#E8EEF9]',
  emerald: 'from-[#134E3A] via-[#1C6B50] to-[#0B3024] text-[#E6F7F1]',
  indigo: 'from-[#2A2861] via-[#3E3A85] to-[#19173D] text-[#ECEBFD]',
  slate: 'from-[#334155] via-[#475569] to-[#1E293B] text-[#F1F5F9]',
  amber: 'from-[#7C4A10] via-[#A16207] to-[#4D2D09] text-[#FEF3C7]',
  teal: 'from-[#155E63] via-[#1E7A80] to-[#0D3A3D] text-[#E6FAFB]',
  rose: 'from-[#882841] via-[#AA3856] to-[#571929] text-[#FDE8EE]',
  plum: 'from-[#5B2358] via-[#7A3276] to-[#3B1539] text-[#F8E8F7]',
  orange: 'from-[#9A3412] via-[#C2410C] to-[#61210B] text-[#FFEDD5]',
  sky: 'from-[#154A6E] via-[#1D6494] to-[#0C2F47] text-[#E0F2FE]',
  sage: 'from-[#3D5A45] via-[#51755B] to-[#26382B] text-[#ECF3EE]',
  bronze: 'from-[#5C3D2E] via-[#7A523E] to-[#3B261C] text-[#F5EBE6]',
  charcoal: 'from-[#27272A] via-[#3F3F46] to-[#18181B] text-[#F4F4F5]',
  jade: 'from-[#1E5649] via-[#287261] to-[#12362E] text-[#E6F5F1]',
  cobalt: 'from-[#1E3A8A] via-[#2549B0] to-[#132559] text-[#DBEAFE]',
  burgundy: 'from-[#5E1929] via-[#7E2438] to-[#3B0E19] text-[#FBE9EE]',
  terracotta: 'from-[#8A3B28] via-[#AB4E38] to-[#592418] text-[#FCECE8]',
  forest: 'from-[#1E3F2E] via-[#2A5740] to-[#12261C] text-[#E7F2EC]',
};

export default function BookCover({
  title = '',
  author = '',
  tone = 'crimson',
  size = 'md',
  coverUrl = '',
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [coverUrl]);

  const palette = TONE_MAP[tone] || TONE_MAP.crimson;
  const imgDims =
    size === 'lg'
      ? 'w-28 h-40 sm:w-32 sm:h-44 rounded-xl shadow-lg'
      : size === 'list'
      ? 'w-[88px] h-[122px] sm:w-[92px] sm:h-[128px] rounded-xl shadow-md'
      : size === 'sm'
      ? 'w-14 h-[78px] rounded-md shadow-sm'
      : 'w-[76px] h-[106px] rounded-lg shadow-md';

  if (coverUrl && !imgFailed) {
    return (
      <img
        src={coverUrl}
        alt={title}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`shrink-0 object-cover bg-zinc-100 ring-1 ring-zinc-200/70 ${imgDims}`}
      />
    );
  }

  const dims =
    size === 'lg'
      ? 'w-28 h-40 sm:w-32 sm:h-44 p-3 rounded-xl shadow-lg'
      : size === 'list'
      ? 'w-[88px] h-[122px] sm:w-[92px] sm:h-[128px] p-2.5 rounded-xl shadow-md'
      : size === 'sm'
      ? 'w-14 h-[78px] p-1.5 rounded-md shadow-sm'
      : 'w-[76px] h-[106px] p-2 rounded-lg shadow-md';

  const titleClass =
    size === 'lg'
      ? 'text-base leading-snug line-clamp-3'
      : size === 'list'
      ? 'text-[13px] sm:text-sm leading-snug line-clamp-3'
      : size === 'sm'
      ? 'text-[10px] leading-tight line-clamp-2'
      : 'text-xs leading-tight line-clamp-3';

  return (
    <div
      className={`relative shrink-0 overflow-hidden bg-gradient-to-br ${palette} ${dims} flex flex-col justify-between select-none ring-1 ring-inset ring-white/15`}
    >
      <div className="pointer-events-none absolute inset-y-0 left-0 w-1.5 bg-black/20" />
      <div className="pointer-events-none absolute right-2 top-2 h-9 w-9 rounded-full border border-white/15" />
      <div className={`relative pl-1 ${size === 'list' ? 'pt-5 sm:pt-1' : ''}`}>
        <p className={`font-serif font-bold tracking-wide ${titleClass}`}>{title}</p>
      </div>
      {size !== 'sm' && (
        <div className="relative pl-1 flex items-center justify-between gap-1">
          <span className={`${size === 'list' ? 'text-[11px]' : 'text-[10px]'} opacity-85 truncate`}>
            {author}
          </span>
        </div>
      )}
    </div>
  );
}
