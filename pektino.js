/* Pektino — X(Twitter) 视频排行榜
 * 解析 Next.js Flight SSR 数据；列表与详情均以页面内嵌数据为准。
 */
(function () {
  'use strict';
  const BASE = 'https://pektino.com';
  const LANG = 'en';
  const SORTS = [
    { key: 'favorite', label: '收藏数' },
    { key: 'pv', label: '播放量' },
    { key: 'time', label: '时长' },
    { key: 'created', label: '最新添加' },
  ];
  const RANGES = [
    { key: 'daily', path: '/', label: '日榜' },
    { key: 'weekly', path: 'weekly', label: '周榜' },
    { key: 'monthly', path: 'monthly', label: '月榜' },
    { key: 'all', path: 'all', label: '总榜' },
  ];
  function strip(value) { return Park.html.strip(String(value == null ? '' : value)); }
  function pageNumber(req) { return Math.max(1, Math.floor(Number(req && req.page) || 1)); }
  async function getText(source, url) {
    const response = await source.http.get(url, { headers: { Referer: BASE + '/' }, timeout: 30000 });
    if (response.status === 404) throw Park.error('NOT_FOUND', '页面不存在');
    source.http.ensureOk(response);
    return String(response.body || '');
  }
  function flightText(html) {
    const chunks = [String(html || '')];
    const pattern = /self\.__next_f\.push\(\s*\[\s*1\s*,\s*("(?:\\.|[^"\\])*")\s*\]\s*\)/g;
    let match;
    while ((match = pattern.exec(String(html || ''))) !== null) {
      try { chunks.push(JSON.parse(match[1])); } catch (_) {}
    }
    return chunks.join('\n');
  }
  function balancedJson(text, start, open, close) {
    let depth = 0, quoted = false, escaped = false;
    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') quoted = false;
        continue;
      }
      if (ch === '"') { quoted = true; continue; }
      if (ch === open) depth += 1;
      else if (ch === close && --depth === 0) return text.slice(start, i + 1);
    }
    return '';
  }
  function parsePageData(html) {
    const text = flightText(html), marker = '"initialItems":', at = text.indexOf(marker);
    if (at < 0) return { items: [], total: 0, perPage: 0 };
    const start = text.indexOf('[', at + marker.length);
    if (start < 0) return { items: [], total: 0, perPage: 0 };
    const raw = balancedJson(text, start, '[', ']');
    if (!raw) return { items: [], total: 0, perPage: 0 };
    let items;
    try { items = JSON.parse(raw); } catch (_) { return { items: [], total: 0, perPage: 0 }; }
    const tail = text.slice(start + raw.length, start + raw.length + 500);
    const total = /"initialTotal"\s*:\s*(\d+)/.exec(tail);
    const perPage = /"initialPerPage"\s*:\s*(\d+)/.exec(tail);
    return { items: Array.isArray(items) ? items : [], total: total ? Number(total[1]) : 0,
      perPage: perPage ? Number(perPage[1]) : items.length };
  }
  function recordFromText(text, id) {
    const escapedId = String(id).replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&');
    const match = new RegExp('"url_cd"\\s*:\\s*"' + escapedId + '"').exec(text);
    if (!match) return null;
    const start = text.lastIndexOf('{', match.index);
    if (start < 0) return null;
    const raw = balancedJson(text, start, '{', '}');
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (_) { return null; }
  }
  function recordFromHtml(html, id) {
    const text = flightText(html), page = parsePageData(html);
    return page.items.find(item => String(item.url_cd) === String(id)) || recordFromText(text, id);
  }
  function displayTitle(item) {
    const account = strip(item && item.tweet_account), anime = strip(item && item.anime_title);
    if (anime && account) return anime + ' · @' + account;
    if (anime) return anime;
    if (account) return '@' + account;
    return 'X 视频 ' + String((item && item.url_cd) || '');
  }
  function toCard(item, category) {
    if (!item || !item.url_cd || !item.thumbnail) return null;
    return { id: String(item.url_cd), title: displayTitle(item), cover: String(item.thumbnail),
      coverHeaders: { Referer: BASE + '/' }, category: category, tags: [], mediaKind: 'video' };
  }
  function pageUrl(range, sort, page) {
    const path = range.path === '/' ? '/' : '/' + range.path;
    return BASE + '/' + LANG + path + '?sort=' + encodeURIComponent(sort) + '&page=' + page;
  }
  function sortFeeds() {
    const feeds = [];
    RANGES.forEach(range => SORTS.forEach(sort => feeds.push({
      key: range.key + '_' + sort.key, label: range.label + ' · ' + sort.label,
      options: [], commonFilters: { pages: { range: true } },
    })));
    return feeds;
  }
  function parseMeta(doc, selector) {
    const node = doc.querySelector(selector);
    return node ? strip(node.getAttribute('content') || '') : '';
  }
  function videoQuality(url) {
    const match = /(\d{3,4})x(\d{3,4})/.exec(String(url || ''));
    return match ? Math.max(Number(match[1]), Number(match[2])) : 0;
  }
  Park.register({
    key: 'pektino', name: 'Pektino · X 视频榜', version: '1.0.1', minAppVersion: '0.15.6',
    type: 'video', category: 'adult', color: '#D94A73', language: 'zh-Hans',
    description: 'Pektino 的 X(Twitter) 视频日榜、周榜、月榜与总榜，支持多种排序及直链播放。',
    homepage: BASE + '/en', domains: ['pektino.com'],
    network: { mode: 'native', vpnHint: true },
    imageHeaders: { Referer: BASE + '/' },
    media: { mode: 'native', scope: 'session', origin: BASE, referrerDomains: ['x.com'] },
    linkPatterns: ['pektino\\.com/(?:[a-z]{2}(?:-[A-Z]{2})?/)?movie/([A-Za-z0-9_-]+)'],
    idPattern: '^[A-Za-z0-9_-]{6,}$', defaultFeed: 'weekly_favorite',
    feeds: sortFeeds(),
    searchHint: '在当前四类榜单的首页内容中搜索账号、作品编号或推文链接。',
    async feed(key, req) {
      const parts = String(key || '').split('_');
      const range = RANGES.find(item => item.key === parts[0]);
      const sort = SORTS.find(item => item.key === parts[1]);
      if (!range || !sort) throw Park.error('CONFIG', '未知榜单或排序方式');
      const page = pageNumber(req), html = await getText(this, pageUrl(range, sort.key, page));
      const data = parsePageData(html);
      const items = data.items.map(item => toCard(item, range.label)).filter(Boolean);
      const hasNext = data.total && data.perPage ? page * data.perPage < data.total : data.items.length >= 50;
      if (!items.length && page === 1) throw Park.error('PARSE', '未能从榜单页面解析视频数据');
      return { items: items, hasNext: Boolean(hasNext) };
    },
    async search(req) {
      const keyword = strip(req && req.keyword).toLowerCase();
      if (!keyword) throw Park.error('CONFIG', '请输入搜索关键词');
      const jobs = RANGES.map(async range => {
        const html = await getText(this, pageUrl(range, 'favorite', 1));
        return { range: range, items: parsePageData(html).items };
      });
      const results = await Promise.all(jobs), seen = new Set(), items = [];
      results.forEach(result => result.items.forEach(item => {
        const haystack = [item.url_cd, item.tweet_account, item.tweet_url, item.anime_title]
          .map(value => String(value || '').toLowerCase()).join(' ');
        if (haystack.indexOf(keyword) < 0 || seen.has(String(item.url_cd))) return;
        seen.add(String(item.url_cd));
        const card = toCard(item, result.range.label);
        if (card) items.push(card);
      }));
      if (!items.length) throw Park.error('NOT_FOUND', '当前榜单首页中没有匹配结果');
      return { items: items, hasNext: false };
    },
    async detail(id) {
      const safeId = String(id || '').trim();
      if (!/^[A-Za-z0-9_-]{6,}$/.test(safeId)) throw Park.error('NOT_FOUND', '作品编号无效');
      const url = BASE + '/' + LANG + '/movie/' + encodeURIComponent(safeId);
      const html = await getText(this, url), item = recordFromHtml(html, safeId), doc = Park.html.parse(html);
      const title = item ? displayTitle(item) :
        (parseMeta(doc, 'meta[property="og:title"]') || strip((doc.querySelector('h1') || {}).textContent || ''));
      const cover = item && item.thumbnail ? String(item.thumbnail) : parseMeta(doc, 'meta[property="og:image"]');
      if (!title) throw Park.error('PARSE', '详情页未返回可识别的作品信息');
      const stats = item ? [
        item.time ? '时长：' + item.time + ' 秒' : '',
        item.pv != null ? '播放：' + item.pv : '',
        item.favorite != null ? '收藏：' + item.favorite : '',
        item.tweet_account ? '账号：@' + item.tweet_account : '',
      ].filter(Boolean).join(' · ') : '';
      return { id: safeId, title: title, cover: cover, url: url, category: 'X 视频',
        description: stats || parseMeta(doc, 'meta[name="description"]'), tags: [],
        singleChapterId: '_', thumbnails: cover ? [cover] : [] };
    },
    async videos(id) {
      const safeId = String(id || '').trim();
      if (!/^[A-Za-z0-9_-]{6,}$/.test(safeId)) throw Park.error('NOT_FOUND', '作品编号无效');
      const url = BASE + '/' + LANG + '/movie/' + encodeURIComponent(safeId);
      const html = await getText(this, url), item = recordFromHtml(html, safeId);
      let mediaUrl = item && item.url ? String(item.url) : '';
      if (!mediaUrl) {
        const match = /https?:\\?\/\\?\/[^\s"'<>\\]+\.mp4(?:\?[^\s"'<>\\]*)?/i.exec(flightText(html));
        if (match) mediaUrl = match[0].replace(/\\\//g, '/');
      }
      if (!/^https:\/\//i.test(mediaUrl)) throw Park.error('UNSUPPORTED', '详情页中没有找到可播放的 MP4 地址');
      return [{ label: videoQuality(mediaUrl) ? videoQuality(mediaUrl) + 'p' : 'MP4',
        quality: videoQuality(mediaUrl), url: mediaUrl, headers: { Referer: 'https://x.com/' }, preferred: true }];
    },
  });
})();