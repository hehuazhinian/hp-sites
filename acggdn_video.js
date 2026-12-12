/* 逆次元 · 影音（m.acg.gdn 视频频道）站点插件
 * 覆盖：里番(classid 19)、3D(20)、同人动画(21)。
 * 这些内容在站点上是 DPlayer + 直链 MP4（file.xunge.cyou，需 Referer），
 * 所以必须声明 type:'video' 才能播；图集部分由 acggdn.js 负责。
 */
(function () {
  'use strict';

  const BASE = 'https://m.acg.gdn';
  const REFERER = BASE + '/';

  const CHANNELS = [
    { id: 19, label: '里番' },
    { id: 20, label: '3D' },
    { id: 21, label: '同人' },
  ];

  // 只认这三个视频频道，避免图集作品（如 classid 3）混进来点了播不了
  const CLASSES = new Set(CHANNELS.map(function (channel) { return String(channel.id); }));

  function strip(value) { return Park.html.strip(String(value || '')); }

  function b64Utf8(value) {
    const bytes = new TextEncoder().encode(String(value));
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }

  function authHeaders(source) {
    const config = (source && source.config) || {};
    const username = String(config.basicUser || '').trim();
    const password = String(config.basicPassword || '');
    if (!username || !password) {
      throw Park.error('CONFIG', '请先在本站「站点设置」中填写用户名和密码');
    }
    return { Authorization: 'Basic ' + b64Utf8(username + ':' + password) };
  }

  async function getText(source, url) {
    const response = await source.http.get(url, { headers: authHeaders(source), timeout: 30000 });
    if (response.status === 401) throw Park.error('CONFIG', '站点拒绝访问，请检查「站点设置」中的用户名和密码');
    if (response.status === 404) throw Park.error('NOT_FOUND', '页面不存在');
    source.http.ensureOk(response);
    return response.body;
  }

  async function getDoc(source, url) {
    return Park.html.parse(await getText(source, url));
  }

  function splitId(value) {
    const parts = String(value || '').split('-');
    const classid = parts[0] || '';
    const aid = parts[1] || '';
    if (!/^\d{1,2}$/.test(classid) || !/^\d{1,9}$/.test(aid)) throw Park.error('NOT_FOUND', '作品编号无效');
    return { classid, aid };
  }

  function isWorkId(value) {
    return /^\d{1,2}-\d{1,9}$/.test(String(value || ''));
  }

  function findUp(box, selector) {
    let node = box;
    for (let depth = 0; depth < 4 && node; depth += 1) {
      if (node.querySelector) {
        const found = node.querySelector(selector);
        if (found) return found;
      }
      node = node.parentElement;
    }
    return null;
  }

  function coverOf(img) {
    if (!img) return '';
    const raw = Park.html.unescape(img.getAttribute('data-src') || img.getAttribute('data-original') || img.getAttribute('src') || '');
    return /^https?:\/\//i.test(raw) ? raw : '';
  }

  function parseItems(doc, fallbackCategory) {
    const items = [];
    const seen = new Set();
    for (const box of doc.querySelectorAll('div.thumb-overlay-albums')) {
      const link = box.querySelector('a[href*="moehome-"], a[href*="showinfo-"]');
      const match = link && /(?:moehome|showinfo)-(\d{1,2})-(\d{1,9})(?:-\d+)?\.html/.exec(link.getAttribute('href') || '');
      if (!match) continue;
      if (!CLASSES.has(match[1])) continue;
      const id = match[1] + '-' + match[2];
      if (seen.has(id)) continue;
      const img = box.querySelector('img');
      const titleNode = findUp(box, '.video-title');
      const title = strip(titleNode ? titleNode.textContent : '') ||
        strip((link && link.getAttribute('title')) || '') ||
        strip((img && (img.getAttribute('title') || img.getAttribute('alt'))) || '');
      const cover = coverOf(img);
      if (!title || !cover) continue;
      const categoryNode = box.querySelector('.label-category');
      const category = strip(categoryNode ? categoryNode.textContent : '') || fallbackCategory || '';
      seen.add(id);
      items.push({ id: id, title: title, cover: cover, coverHeaders: { Referer: REFERER },
                   category: category, tags: [], mediaKind: 'video' });
    }
    return items;
  }

  function lastListPage(doc, classid) {
    let last = 0;
    const pattern = new RegExp('listinfo-' + classid + '-(\\d+)\\.html');
    for (const anchor of doc.querySelectorAll('a[href*="listinfo-"]')) {
      const match = pattern.exec(anchor.getAttribute('href') || '');
      if (match) last = Math.max(last, Number(match[1]));
    }
    return last;
  }

  // 站点的「最多观看」排序：帝国CMS 按 onclick 字段排序，等于按播放次数
  function hotUrl(classid, page) {
    return BASE + '/e/action/ListInfo.php?page=' + (page - 1) + '&classid=' + classid +
      '&line=60&tempid=13&orderby=onclick&myorder=0';
  }

  function lastHotPage(doc) {
    let last = 0;
    for (const anchor of doc.querySelectorAll('a[href*="ListInfo.php"]')) {
      const match = /[?&]page=(\d+)/.exec(anchor.getAttribute('href') || '');
      if (match) last = Math.max(last, Number(match[1]));
    }
    return last;
  }

  // 从详情页 HTML 里取 DPlayer 的清晰度列表；取不到配对时退回全页扫 .mp4
  function qualityList(html) {
    const list = [];
    const seen = new Set();
    const push = function (label, url, quality) {
      if (!url || seen.has(url)) return;
      seen.add(url);
      // 协议：省略 format 即按直链 MP4 播放；headers 里带 Referer（值属于本站域）
      list.push({ quality: quality || 0, label: label, url: url, headers: { Referer: REFERER } });
    };

    const pattern = /name:\s*['"]([^'"]+)['"]\s*,\s*url:\s*['"](https?:\/\/[^'"]+)['"]/g;
    let hit;
    while ((hit = pattern.exec(html)) !== null) {
      const digits = Number((/(\d{3,4})/.exec(hit[1]) || [])[1] || 0);
      push(hit[1], hit[2], digits);
    }

    if (!list.length) {
      const direct = /https?:\/\/[^'"\s\\)]+\.(?:mp4|m3u8)/g;
      while ((hit = direct.exec(html)) !== null) {
        const url = hit[0];
        const digits = Number((/\/(\d{3,4})\//.exec(url) || [])[1] || 0);
        push(digits ? digits + 'p' : '原画', url, digits);
      }
    }
    return list;
  }

  // 详情页底部「系列」区块（<!-- cs --> ... <!-- cs -->）里的同系列其它集
  function seriesChapters(html, currentId) {
    const chapters = [];
    const seen = new Set();
    const start = html.indexOf('<!-- cs -->');
    if (start === -1) return chapters;
    const end = html.indexOf('<!-- cs -->', start + 5);
    const block = html.slice(start, end === -1 ? start + 20000 : end);
    const pattern = /<a href="[^"]*?(?:moehome|showinfo)-(\d{1,2})-(\d{1,9})(?:-\d+)?\.html"[^>]*>([\s\S]*?)<\/a>/g;
    let hit;
    while ((hit = pattern.exec(block)) !== null) {
      const id = hit[1] + '-' + hit[2];
      if (seen.has(id)) continue;
      const inner = hit[3];
      const durations = [];
      const divPattern = /<div>([^<]*)<\/div>/g;
      let div;
      while ((div = divPattern.exec(inner)) !== null) durations.push(strip(div[1]));
      const img = /<img[^>]+alt="([^"]*)"/.exec(inner);
      const altTitle = img ? strip(img[1]) : '';
      // 短标题在第一个 <div>，时长在最后一个 <div>
      let label = durations[0] || altTitle || id;
      const duration = durations.length > 1 ? durations[durations.length - 1] : '';
      if (duration) label = label + '（' + duration + '）';
      seen.add(id);
      chapters.push({ id: id, title: id === currentId ? '▶ ' + label : label });
    }
    return chapters;
  }

  function metaContent(doc, name) {
    const node = doc.querySelector('meta[name="' + name + '"]');
    return node ? strip(node.getAttribute('content')) : '';
  }

  // 站点搜索是帝国CMS的 POST 表单（/e/search/index.php），不是标签页
  async function searchDoc(source, classid, keyword, page) {
    const form = {
      tempid: '1',
      keyboard: keyword,
      classid: String(classid),
      show: 'title,text,keyboard,ftitle',
      Submit: '',
    };
    const headers = Object.assign(authHeaders(source), {
      Origin: BASE,
      Referer: BASE + '/listinfo-' + classid + '-0.html',
    });
    const response = await source.http.post(BASE + '/e/search/index.php',
      { form: form, headers: headers, timeout: 30000 });
    if (response.status === 401) throw Park.error('CONFIG', '站点拒绝访问，请检查「站点设置」中的用户名和密码');
    source.http.ensureOk(response);
    let html = String(response.body || '');
    // 第一页就是重定向后的结果页；翻页要带上 searchid
    if (page > 1) {
      const sid = /searchid=(\d+)/.exec(html);
      if (!sid) return null;
      html = await getText(source, BASE + '/e/search/result/?searchid=' + sid[1] + '&page=' + page);
    }
    return Park.html.parse(html);
  }

  function hasMorePages(doc) {
    for (const anchor of doc.querySelectorAll('a[href*="searchid="]')) {
      if (/[?&]page=\d+/.test(anchor.getAttribute('href') || '')) return true;
    }
    return false;
  }

  Park.register({
    key: 'acggdnvideo',
    name: '逆次元 · 影音',
    version: '1.7.0',
    minAppVersion: '0.15.6',
    type: 'video',
    category: 'adult',
    color: '#E2564A',
    language: 'zh-Hans',
    description: '逆次元的里番、3D 与同人动画频道，直连 MP4 多清晰度播放。',
    homepage: REFERER,
    domains: ['m.acg.gdn'],
    network: { mode: 'native', vpnHint: true },
    imageHeaders: { Referer: REFERER },
    // 协议规定：实现 videos() 必须声明 media；播放用 scope:'session'，
    // 且不要声明固定 CDN domains（框架按本次返回的确切 URL 授权）。
    // 原生客户端允许带 Referer/Origin，但值必须属于本站声明的域。
    media: { mode: 'native', scope: 'session', origin: BASE },
    linkPatterns: [
      'm\\.acg\\.gdn/moehome-(\\d+-\\d+)\\.html',
      'm\\.acg\\.gdn/showinfo-(\\d+-\\d+)-\\d+\\.html',
    ],
    idPattern: '^\\d{1,2}-\\d{1,9}$',
    defaultFeed: 'c19',

    feeds: CHANNELS.map(function (channel) {
      return {
        key: 'c' + channel.id,
        label: channel.label,
        options: [],
        commonFilters: { pages: { range: true } },
      };
    }).concat(CHANNELS.map(function (channel) {
      // 每个分类再挂一个按热度排序的标签，方便「看哪个看的人多」
      return {
        key: 'h' + channel.id,
        label: channel.label + ' · 最多观看',
        options: [],
        commonFilters: { pages: { range: true } },
      };
    })),

    searchHint: '先选分类再搜；选「全部」会并行搜三个频道，稍慢',

    // 搜索面板里的分类下拉：选哪个就在哪个频道里搜，跟网页版一致
    searchFilters: [
      {
        key: 'classid',
        label: '分类',
        type: 'select',
        default: '0',
        values: [{ value: '0', label: '全部' }].concat(CHANNELS.map(function (channel) {
          return { value: String(channel.id), label: channel.label };
        })),
      },
    ],

    settings: [
      { key: 'basicUser', label: '站点用户名', type: 'text', default: '' },
      { key: 'basicPassword', label: '站点密码', type: 'password', default: '' },
    ],

    async feed(key, req) {
      const page = Math.max(1, Math.floor(Number(req && req.page) || 1));
      const hot = key.charAt(0) === 'h';
      let channel = null;
      for (const candidate of CHANNELS) {
        if ((hot ? 'h' : 'c') + candidate.id === key) channel = candidate;
      }
      if (!channel) throw Park.error('CONFIG', '未知频道');
      const url = hot
        ? hotUrl(channel.id, page)
        : BASE + '/listinfo-' + channel.id + '-' + (page - 1) + '.html';
      const doc = await getDoc(this, url);
      const items = parseItems(doc, channel.label);
      if (!items.length) {
        if (page === 1) throw Park.error('NOT_FOUND', '这个分类暂时没有内容');
        return { items: [], hasNext: false };
      }
      const hasNext = hot ? page - 1 < lastHotPage(doc) : page - 1 < lastListPage(doc, channel.id);
      return { items: items, hasNext: hasNext };
    },

    async search(req) {
      const keyword = strip(req && req.keyword);
      if (!keyword) throw Park.error('CONFIG', '请输入搜索关键词');
      const page = Math.max(1, Math.floor(Number(req && req.page) || 1));
      const merged = [];
      const seen = new Set();
      let hasNext = false;
      const self = this;

      // 用户在搜索面板选的分类（classid）；缺省或 '0' 表示全部
      const picked = String(
        (req && req.filters && req.filters.classid) ||
        (req && req.options && req.options.classid) ||
        '0'
      );
      let targets = CHANNELS;
      if (picked && picked !== '0') {
        const one = CHANNELS.filter(function (channel) { return String(channel.id) === picked; });
        if (!one.length) throw Park.error('CONFIG', '未知分类');
        targets = one;
      }

      // 站点搜索按频道（classid）分开；只有「全部」才并行发，避免串成十几秒
      const docs = await Promise.all(targets.map(function (channel) {
        return searchDoc(self, channel.id, keyword, page)
          .then(function (doc) { return { doc: doc, channel: channel }; })
          .catch(function (error) { return { doc: null, channel: channel, error: error }; });
      }));
      for (const entry of docs) {
        if (!entry.doc) continue;
        for (const item of parseItems(entry.doc, entry.channel.label)) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          merged.push(item);
        }
        if (hasMorePages(entry.doc)) hasNext = true;
      }
      if (!merged.length && page === 1) {
        if (targets.length === 1) {
          throw Park.error('NOT_FOUND', '「{label}」分类里没有搜到「{keyword}」', {
            params: { label: targets[0].label, keyword: keyword },
          });
        }
        throw Park.error('NOT_FOUND', '没有搜到相关内容');
      }
      return { items: merged, hasNext: hasNext };
    },

    async detail(id) {
      const parsed = splitId(id);
      if (!CLASSES.has(parsed.classid)) {
        throw Park.error('UNSUPPORTED', '这条是图集作品，请到「逆次元」站点打开');
      }
      const selfId = parsed.classid + '-' + parsed.aid;
      const url = BASE + '/moehome-' + parsed.classid + '-' + parsed.aid + '.html';
      const html = await getText(this, url);
      const doc = Park.html.parse(html);

      const titleNode = doc.querySelector('h1') ||
        doc.querySelector('h3.big-title-truncate') || doc.querySelector('h4.big-title-truncate');
      const title = strip(titleNode ? titleNode.textContent : '');
      if (!title) throw Park.error('PARSE', '作品信息解析失败');

      let cover = '';
      // 优先用播放器配置里的 pic，这张和列表卡片封面是同一张
      let scriptText = '';
      for (const node of doc.querySelectorAll('script')) scriptText += (node.textContent || '') + '\n';
      const pic = /pic:\s*'([^']+)'/.exec(scriptText) || /pic:\s*"([^"]+)"/.exec(scriptText);
      if (pic && /^https?:\/\//i.test(pic[1])) cover = pic[1];
      if (!cover) {
        for (const img of doc.querySelectorAll('img[data-src], img[src]')) {
          const raw = coverOf(img);
          if (/titlep|\/min\/|\.jpe?g|\.webp|\.png/i.test(raw) && !/(logo|icon|avatar|blank)/i.test(raw)) {
            cover = raw;
            break;
          }
        }
      }
      if (!cover) {
        const meta = doc.querySelector('meta[property="og:image"]');
        if (meta) cover = strip(meta.getAttribute('content'));
      }

      const keywordText = metaContent(doc, 'keywords');
      const tags = keywordText ? keywordText.split(/[,，、]/).map(strip).filter(Boolean).slice(0, 20) : [];
      const description = metaContent(doc, 'description');

      const chapters = seriesChapters(html, selfId);
      const result = {
        id: selfId,
        title: title,
        cover: cover,
        url: url,
        category: (CHANNELS.filter(function (c) { return String(c.id) === parsed.classid; })[0] || {}).label || '',
        description: description,
        tags: tags.length ? [{ namespace: 'tag', label: '标签', tags: tags.map(function (name) { return { name: name }; }) }] : [],
        chapters: chapters.length ? chapters : null,
        singleChapterId: chapters.length ? undefined : '_',
        thumbnails: cover ? [cover] : [],
      };
      return result;
    },

    async videos(id, episodeId) {
      // 右栏选集里点某一集时，episodeId 就是那一集的作品编号
      let targetId = id;
      if (isWorkId(episodeId) && CLASSES.has(String(episodeId).split('-')[0])) targetId = episodeId;
      const parsed = splitId(targetId);
      if (!CLASSES.has(parsed.classid)) {
        throw Park.error('UNSUPPORTED', '这条是图集作品，请到「逆次元」站点打开');
      }
      let list = [];
      for (const path of ['/moehome-' + parsed.classid + '-' + parsed.aid + '.html',
                          '/showinfo-' + parsed.classid + '-' + parsed.aid + '-0.html']) {
        let html = '';
        try { html = await getText(this, BASE + path); } catch (_) { continue; }
        list = qualityList(html);
        if (list.length) break;
      }
      if (!list.length) {
        throw Park.error('UNSUPPORTED', '这个作品页里没有找到可播放的 MP4 地址');
      }
      list.sort(function (a, b) { return (b.quality || 0) - (a.quality || 0); });
      list[0].preferred = true;
      return list;
    },
  });
})();
