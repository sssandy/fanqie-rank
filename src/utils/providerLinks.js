const NOVEL_PROVIDERS = {
  fanqie: {
    name: '番茄小说',
    searchUrl: (title) => `https://fanqienovel.com/search/${encodeURIComponent(title)}`,
  },
  qidian: {
    name: '起点中文网',
    searchUrl: (title) => `https://www.qidian.com/so/${encodeURIComponent(title)}.html`,
  },
  qimao: {
    name: '七猫中文网',
    searchUrl: (title) => `https://www.qimao.com/search/index/?keyword=${encodeURIComponent(title)}`,
  },
  jjwxc: {
    name: '晋江文学城',
    searchUrl: (title) => `https://www.jjwxc.net/search.php?kw=${encodeURIComponent(title)}&t=1`,
  },
  changpei: {
    name: '长佩文学',
    searchUrl: (title) => `https://www.gongzicp.com/novel/search?keyword=${encodeURIComponent(title)}`,
  },
  faloo: {
    name: '飞卢小说',
    searchUrl: (title) => `https://b.faloo.com/l/0/1.html?k=${encodeURIComponent(title)}`,
  },
  zongheng: {
    name: '纵横中文网',
    searchUrl: (title) => `https://search.zongheng.com/s?keyword=${encodeURIComponent(title)}`,
  },
  ciweimao: {
    name: '刺猬猫',
    searchUrl: (title) => `https://www.ciweimao.com/get-search-book-list/0-0-0-0-0-0/全部/${encodeURIComponent(title)}/1`,
  },
  wattpad: {
    name: 'Wattpad',
    searchUrl: (title) => `https://www.wattpad.com/search/${encodeURIComponent(title)}`,
  },
  ridibooks: {
    name: 'Ridibooks',
    searchUrl: (title) => `https://ridibooks.com/search?q=${encodeURIComponent(title)}`,
  },
  kakaopage: {
    name: 'KakaoPage',
    searchUrl: (title) => `https://page.kakao.com/search/result?keyword=${encodeURIComponent(title)}`,
  },
  naverseries: {
    name: 'Naver Series',
    searchUrl: (title) => `https://series.naver.com/search/search.series?t=all&q=${encodeURIComponent(title)}`,
  },
  goodnovel: {
    name: 'GoodNovel',
    searchUrl: (title) => `https://www.goodnovel.com/search?keyword=${encodeURIComponent(title)}`,
  },
  novelupdates: {
    name: 'NovelUpdates',
    searchUrl: (title) => `https://www.novelupdates.com/?s=${encodeURIComponent(title)}`,
  },
  scribblehub: {
    name: 'ScribbleHub',
    searchUrl: (title) => `https://www.scribblehub.com/?s=${encodeURIComponent(title)}&post_type=fictionposts`,
  },
};

const DRAMA_PROVIDERS = {
  hongguo: {
    name: '红果短剧',
    searchUrl: (title) => `https://www.douyin.com/search/${encodeURIComponent(title + ' 红果短剧')}`,
  },
  douyin_manju: {
    name: '抖音AI漫剧',
    searchUrl: (title) => `https://www.douyin.com/search/${encodeURIComponent(title)}`,
  },
  douyin: {
    name: '抖音短剧',
    searchUrl: (title) => `https://www.douyin.com/search/${encodeURIComponent(title)}`,
  },
  pinedrama: {
    name: 'PineDrama',
    searchUrl: (title) => `https://www.google.com/search?q=${encodeURIComponent('PineDrama ' + title)}`,
  },
  baidu_rank: {
    name: '百度短剧榜',
    searchUrl: (title) => `https://www.baidu.com/s?wd=${encodeURIComponent(title + ' 短剧')}`,
  },
  kuaishou: {
    name: '快手星芒',
    searchUrl: (title) => `https://www.kuaishou.com/search/video?searchKey=${encodeURIComponent(title)}`,
  },
};

function isValidHttpUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
}

export function getNovelExternalLink(novel) {
  const pid = String(novel?.provider || novel?.platform || 'fanqie').trim().toLowerCase() || 'fanqie';
  const cfg = NOVEL_PROVIDERS[pid];
  const providerName = String(novel?.providerName || novel?.platformName || cfg?.name || pid).trim();
  const title = String(novel?.title || '').trim();
  const rawUrl = String(novel?.url || '').trim();

  // Treat stored fanqienovel.com/search/... URL on non-fanqie book as missing direct URL
  const isMismatchedFanqieFallback =
    pid !== 'fanqie' && rawUrl.includes('fanqienovel.com/search/');
  const hasDirectUrl = isValidHttpUrl(rawUrl) && !isMismatchedFanqieFallback;

  const url = hasDirectUrl
    ? rawUrl
    : cfg
    ? cfg.searchUrl(title)
    : `https://www.bing.com/search?q=${encodeURIComponent(`${providerName} ${title}`)}`;

  const label = hasDirectUrl ? `直达${providerName}` : `去${providerName}检索`;
  return { url, label, providerName, hasDirectUrl };
}

export function getDramaExternalLink(drama) {
  const pid = String(drama?.provider || drama?.platform || 'hongguo').trim().toLowerCase() || 'hongguo';
  const cfg = DRAMA_PROVIDERS[pid];
  const providerName = String(drama?.providerName || drama?.platformName || cfg?.name || pid).trim();
  const title = String(drama?.title || '').trim();
  const rawUrl = String(drama?.url || '').trim();
  const hasDirectUrl = isValidHttpUrl(rawUrl);

  const url = hasDirectUrl
    ? rawUrl
    : cfg
    ? cfg.searchUrl(title)
    : `https://www.baidu.com/s?wd=${encodeURIComponent(`${providerName} ${title}`)}`;

  const label = hasDirectUrl ? `直达${providerName}` : `去${providerName}检索`;
  return { url, label, providerName, hasDirectUrl };
}
