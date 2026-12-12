(() => {
const BASE = 'https://asao.lat';
const AUDIO_EXT = ['mp3', 'm4a', 'wav', 'flac', 'ogg', 'aac', 'opus'];
const VIDEO_EXT = ['mp4', 'm4v', 'webm', 'mkv', 'm3u8'];
const CACHE_TTL = 5 * 60 * 1000;
const LIST_CACHE = new Map();
const WORK_CACHE = new Map();

function decode(value) {
  try { return decodeURIComponent(value); } catch (_) { return String(value || ''); }
}

function basename(path) {
  const parts = String(path || '').split('/');
  return parts[parts.length - 1] || '';
}

function extOf(path) {
  const name = basename(path);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

// 轨道 id 里用到的稳定短哈希（同一 URL 永远同一结果）
function shortHash(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

Park.register({
  key: 'asao', name: 'ASMR耳骚', version: '1.0.0', minAppVersion: '0.14.0',
  type: 'voice', category: 'asmr', color: '#7C5C8A',
  description: '中文 ASMR 音声合集，按作者分组，支持多轨连续播放与全站搜索',
  homepage: BASE, domains: ['asao.lat'],
  network: {mode: 'auto', vpnHint: true},
  media: {mode: 'native', scope: 'session', origin: BASE},
  linkPatterns: ['asao\\.lat/plays/([^/?#]{1,300})'],
  idPattern: '^[A-Za-z0-9%._~-]{1,300}$',
  idExample: '%E9%BE%99%E7%9C%A0%E6%97%85%E7%A4%BE',
  defaultFeed: 'latest',
  feeds: [
    {key: 'latest', label: '最近更新', commonFilters: {pages: {range: true}}},
    {key: 'all', label: '全部合集', commonFilters: {pages: {range: true}}},
  ],
  searchHint: '搜全站 300 多个合集（首次约 2 秒建索引，之后秒出）',

  validId(value) {
    const id = String(value || '');
    if (!/^[A-Za-z0-9%._~-]{1,300}$/.test(id)) throw Park.error('NOT_FOUND', '内容不存在或已被删除');
    const decoded = decode(id);
    if (!decoded || decoded === '.' || decoded === '..' || /[\/\\?#\x00-\x1f\x7f]/.test(decoded)) {
      throw Park.error('NOT_FOUND', '内容不存在或已被删除');
    }
    return id;
  },

  async page(path) {
    const response = await this.http.get(BASE + path);
    if (response.status === 404) throw Park.error('NOT_FOUND', '内容不存在或已被删除');
    if (!response.ok) throw Park.error('HTTP', 'HTTP {status}', {params: {status: response.status}, status: response.status});
    if (response.body.length > 4 * 1024 * 1024) throw Park.error('PARSE', '媒体数据无效');
    return response.body;
  },

  itemOf(link, title, cover) {
    const match = /^\/plays\/([^/?#]+)\/?(?:[?#].*)?$/.exec(link || '');
    if (!match) return null;
    let id;
    try { id = this.validId(match[1]); } catch (_) { return null; }
    const name = String(title || decode(id)).trim();
    if (!name) return null;
    return {id, title: name, cover: cover || '', coverAspect: 1, mediaKind: 'voice'};
  },

  // 解析一页卡片列表；同时给出最大页码，用来判断还有没有下一页
  parseList(body) {
    const doc = Park.html.parse(body);
    const items = [];
    const seen = new Set();
    for (const card of doc.querySelectorAll('div.p-2')) {
      const anchors = card.querySelectorAll('a[href^="/plays/"]');
      if (!anchors.length) continue;
      const link = anchors[0].getAttribute('href') || '';
      const image = card.querySelector('img');
      let title = '';
      for (const anchor of anchors) {
        const text = Park.html.text(anchor).trim();
        if (text) { title = text; break; }
      }
      if (!title && image) title = image.getAttribute('alt') || '';
      const cover = image ? image.getAttribute('src') || '' : '';
      const item = this.itemOf(link, title, /^\/images\/none\.png$/.test(cover) ? '' : cover);
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
    }
    let lastPage = 1;
    for (const anchor of doc.querySelectorAll('a[href]')) {
      const match = /\/(?:plays\/)?page\/(\d+)\/?$/.exec(anchor.getAttribute('href') || '');
      if (match) lastPage = Math.max(lastPage, Number(match[1]));
    }
    return {items, lastPage};
  },

  async listing(key, request) {
    const page = Math.max(1, Math.floor(Number(request && request.page) || 1));
    const base = key === 'all' ? '/plays/' : '/';
    const path = base + (page > 1 ? 'page/' + page + '/' : '');
    const body = await this.page(path);
    const parsed = this.parseList(body);
    if (!parsed.items.length && page === 1) throw Park.error('NOT_FOUND', '这个列表暂时没有内容');
    return {items: parsed.items, page, hasNext: page < parsed.lastPage};
  },

  async feed(key, request) {
    if (key !== 'latest' && key !== 'all') throw Park.error('CONFIG', '未知列表');
    return this.listing(key, request);
  },

  // 站点的搜索就是查 RSS（标题 + 简介里拼起来的音轨名），这里照同样口径做，
  // 好处是一次请求覆盖全部 300 多个合集，也能命中音轨名。
  async searchIndex() {
    const hit = LIST_CACHE.get('rss');
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.items;
    const body = await this.page('/index.xml');
    const items = [];
    const seen = new Set();
    for (const block of body.split('<item>').slice(1)) {
      const title = /<title>([\s\S]*?)<\/title>/.exec(block);
      const link = /<link>([\s\S]*?)<\/link>/.exec(block);
      if (!link) continue;
      const entry = this.itemOf(link[1].trim(), this.unescape(title ? title[1] : ''), '');
      if (!entry || seen.has(entry.id)) continue;
      seen.add(entry.id);
      const description = /<description>([\s\S]*?)<\/description>/.exec(block);
      items.push({...entry, keywords: this.unescape(description ? description[1] : '')});
    }
    if (!items.length) throw Park.error('PARSE', '媒体数据无效');
    LIST_CACHE.set('rss', {at: Date.now(), items});
    return items;
  },

  unescape(text) {
    return String(text || '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
      .replace(/&#0?39;/g, "'").replace(/&#43;/g, '+').replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  },

  async search(request) {
    const keyword = String((request && request.keyword) || '').trim();
    if (!keyword) return {items: [], page: 1, hasNext: false};
    const needle = keyword.toLowerCase();
    const all = await this.searchIndex();
    const items = [];
    for (const entry of all) {
      if (entry.title.toLowerCase().includes(needle) || entry.keywords.toLowerCase().includes(needle)) {
        items.push({id: entry.id, title: entry.title, cover: '', coverAspect: 1, mediaKind: 'voice'});
      }
    }
    if (!items.length) throw Park.error('NOT_FOUND', '没有找到「' + keyword + '」，换个词试试');
    return {items: items.slice(0, 120), page: 1, hasNext: false};
  },

  // 作品页：标题 + 日期 + 全部音轨
  async readWork(id) {
    id = this.validId(id);
    const hit = WORK_CACHE.get(id);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.work;
    const body = await this.page('/plays/' + id + '/');
    const doc = Park.html.parse(body);
    let title = '';
    const heading = doc.querySelector('h1');
    if (heading) title = Park.html.text(heading).trim();
    if (!title) {
      const tag = /<title>([\s\S]*?)<\/title>/i.exec(body);
      title = tag ? tag[1].replace(/\s*-\s*ASMR.*$/, '').trim() : decode(id);
    }
    if (!title) title = decode(id);
    let date = '';
    const time = doc.querySelector('time[datetime]');
    if (time) date = (time.getAttribute('datetime') || '').slice(0, 10);
    const tracks = [];
    const seen = new Set();
    for (const anchor of doc.querySelectorAll('a[href^="/files/"]')) {
      const raw = anchor.getAttribute('href') || '';
      const relative = raw.split('#')[0];
      const name = decode(basename(relative));
      const ext = extOf(name);
      if (!name || seen.has(relative)) continue;
      if (!AUDIO_EXT.includes(ext) && !VIDEO_EXT.includes(ext)) continue;
      seen.add(relative);
      tracks.push({id: id + '/t/' + shortHash(relative), url: BASE + encodeURI(relative), name, ext});
    }
    const work = {id, title, date, tracks};
    WORK_CACHE.set(id, {at: Date.now(), work});
    return work;
  },

  async detail(id, preview) {
    const work = await this.readWork(id);
    if (!work.tracks.length) throw Park.error('UNSUPPORTED', '这个合集里还没有可播放的音轨');
    const parts = ['共 ' + work.tracks.length + ' 个音轨'];
    if (work.date) parts.push('更新于 ' + work.date);
    return {id: work.id, title: work.title, cover: '', coverAspect: 1, mediaKind: 'voice',
      description: parts.join(' · '), url: BASE + '/plays/' + work.id + '/',
      voiceRoot: {id: work.id, name: work.title, type: 'directory'}};
  },

  async voiceDirectory(id, directory, options = {}) {
    const work = await this.readWork(id);
    const page = Math.max(1, Math.floor(Number(options.page) || 1));
    const per = 100;
    const items = work.tracks.slice((page - 1) * per, page * per).map(track => ({
      id: track.id, name: track.name,
      type: AUDIO_EXT.includes(track.ext) ? 'audio' : 'video',
    }));
    return {items, page, total: work.tracks.length, hasNext: page * per < work.tracks.length};
  },

  async videos(id, episodeId) {
    const work = await this.readWork(id);
    const wanted = String(episodeId || '');
    let track = work.tracks.find(value => value.id === wanted);
    if (!track && (wanted === '_' || wanted === work.id || !wanted)) track = work.tracks[0];
    if (!track) throw Park.error('NOT_FOUND', '这条音轨不存在或已删除');
    return [{url: track.url, format: track.ext === 'm3u8' ? 'hls' : track.ext, label: '原画', preferred: true}];
  },
});
})();