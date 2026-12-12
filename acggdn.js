/* 逆次元 / Xpicvid（m.acg.gdn）站点插件
 * 适配对象：帝国CMS 图集站，全站 HTTP Basic 认证，图片走独立 CDN（需 Referer）。
 * 结构来源：2026-12-12 实机保存的 list.html / cat1.html / detail.html / reader.html。
 */
(function () {
  'use strict';

  const BASE = 'https://m.acg.gdn';
  const REFERER = BASE + '/';

  // 分类 ID 来自站内搜索表单的 classid 选项
  const CATEGORIES = [
    { id: 1, label: 'COS' },
    { id: 4, label: '套图' },
    { id: 2, label: 'CG' },
    { id: 3, label: '本子' },
    { id: 9, label: 'A漫' },
    { id: 14, label: '日漫' },
    { id: 15, label: '韩漫' },
  ];

  function text(node) { return Park.html.text(node); }
  function strip(value) { return Park.html.strip(String(value || '')); }

  // URL 安全的 Basic 凭据（支持中文用户名）
  function b64Utf8(value) {
    const bytes = new TextEncoder().encode(String(value));
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }

  // 账号来自「站点设置」里的两项，拼成 HTTP Basic 认证头
  function authHeaders(source) {
    const config = (source && source.config) || {};
    const username = String(config.basicUser || '').trim();
    const password = String(config.basicPassword || '');
    if (!username || !password) {
      throw Park.error('CONFIG', '请先在本站「站点设置」中填写用户名和密码');
    }
    return { Authorization: 'Basic ' + b64Utf8(username + ':' + password) };
  }

  async function getDoc(source, url) {
    const response = await source.http.get(url, { headers: authHeaders(source), timeout: 30000 });
    if (response.status === 401) throw Park.error('CONFIG', '站点拒绝访问，请检查「站点设置」中的用户名和密码');
    if (response.status === 404) throw Park.error('NOT_FOUND', '页面不存在');
    source.http.ensureOk(response);
    return Park.html.parse(response.body);
  }

  function splitId(value) {
    const parts = String(value || '').split('-');
    const classid = parts[0] || '';
    const aid = parts[1] || '';
    if (!/^\d{1,2}$/.test(classid) || !/^\d{1,9}$/.test(aid)) throw Park.error('NOT_FOUND', '作品编号无效');
    return { classid, aid };
  }

  function coverOf(img) {
    if (!img) return '';
    const raw = Park.html.unescape(img.getAttribute('data-src') || img.getAttribute('data-original') || img.getAttribute('src') || '');
    return /^https?:\/\//i.test(raw) ? raw : '';
  }

  // 详情页里的「开始阅读」按钮可能指向另一个作品编号（真正放图的阅读页）
  function readingId(doc) {
    for (const anchor of doc.querySelectorAll('a[href]')) {
      const cls = anchor.getAttribute('class') || '';
      const label = Park.html.strip(anchor.textContent || '');
      if (label.indexOf('开始阅读') < 0 && !/(^|\s)reading(\s|$)/.test(cls)) continue;
      const match = /(?:moehome|moeupup|showinfo)-(\d{1,2})-(\d{1,9})/.exec(anchor.getAttribute('href') || '');
      if (match) return match[1] + '-' + match[2];
    }
    return '';
  }

  // 从阅读页里按顺序取出图片：先认 comic_img，再退回全页扫描
  function collectPages(doc) {
    const pages = [];
    const seen = new Set();
    const push = function (img) {
      const raw = Park.html.unescape(
        img.getAttribute('data-real') || img.getAttribute('data-original') ||
        img.getAttribute('data-src') || img.getAttribute('src') || ''
      ).trim();
      if (!/^https?:\/\//i.test(raw) || seen.has(raw)) return;
      if (/(logo|icon|avatar|qrcode|placeholder|loading|banner|advert)/i.test(raw)) return;
      if (!/\.(jpe?g|png|webp|gif|avif)(\?|#|$)/i.test(raw)) return;
      seen.add(raw);
      const page = { url: raw };
      const ratio = /aspect-ratio:\s*(\d+)\s*\/\s*(\d+)/.exec(img.getAttribute('style') || '');
      if (ratio) {
        page.width = Number(ratio[1]);
        page.height = Number(ratio[2]);
      }
      pages.push(page);
    };

    for (const img of doc.querySelectorAll('img.comic_img')) push(img);
    if (!pages.length) {
      for (const img of doc.querySelectorAll('img')) push(img);
    }
    return pages;
  }

  // 在卡片自身及其最多 3 层祖先里找第一个匹配节点（不同模板层级略有差异）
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

  // 列表项：div.thumb-overlay-albums 里取链接与封面，上层容器里取标题与标签
  function parseItems(doc, fallbackCategory) {
    const items = [];
    const seen = new Set();
    for (const box of doc.querySelectorAll('div.thumb-overlay-albums')) {
      const link = box.querySelector('a[href*="moehome-"], a[href*="showinfo-"]');
      const match = link && /(?:moehome|showinfo)-(\d{1,2})-(\d{1,9})(?:-\d+)?\.html/.exec(link.getAttribute('href') || '');
      if (!match) continue;
      const id = match[1] + '-' + match[2];
      if (seen.has(id)) continue;
      const img = box.querySelector('img');
      const titleNode = findUp(box, '.video-title');
      const title = strip(titleNode ? titleNode.textContent : '') ||
        strip((link && link.getAttribute('title')) || '') ||
        strip((img && (img.getAttribute('title') || img.getAttribute('alt'))) || '');
      const cover = coverOf(img);
      if (!title || !cover) continue;
      const tags = [];
      const tagBox = findUp(box, '.tags');
      if (tagBox) {
        for (const anchor of tagBox.querySelectorAll('a.tag')) {
          const name = strip(anchor.textContent);
          if (name) tags.push(name);
        }
      }
      const categoryNode = box.querySelector('.label-category');
      const category = strip(categoryNode ? categoryNode.textContent : '') || fallbackCategory || '';
      seen.add(id);
      items.push({ id: id, title: title, cover: cover, category: category, tags: tags });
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

  // 站点的「最多观看」排序：帝国CMS 按 onclick 字段排序，等于按播放/浏览次数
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
    if (page > 1) {
      const sid = /searchid=(\d+)/.exec(html);
      if (!sid) return null;
      const more = await source.http.get(BASE + '/e/search/result/?searchid=' + sid[1] + '&page=' + page,
        { headers: authHeaders(source), timeout: 30000 });
      source.http.ensureOk(more);
      html = String(more.body || '');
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
    key: 'acggdn',
    name: '逆次元',
    version: '1.4.0',
    minAppVersion: '0.15.6',
    type: 'comic',
    category: 'gallery',
    color: '#E2564A',
    language: 'zh-Hans',
    description: 'COS、套图、CG、本子与漫画的图集站，支持分类浏览、标签搜索与整套阅读。',
    homepage: REFERER,
    domains: ['m.acg.gdn'],
    network: { mode: 'native', vpnHint: true },
    imageHeaders: { Referer: REFERER },
    linkPatterns: [
      'm\\.acg\\.gdn/moehome-(\\d+-\\d+)\\.html',
      'm\\.acg\\.gdn/showinfo-(\\d+-\\d+)-\\d+\\.html',
    ],
    idPattern: '^\\d{1,2}-\\d{1,9}$',
    defaultFeed: 'c1',

    feeds: CATEGORIES.map(function (category) {
      return {
        key: 'c' + category.id,
        label: category.label,
        options: [],
        commonFilters: { pages: { range: true } },
      };
    }).concat(CATEGORIES.map(function (category) {
      // 每个分类再挂一个按热度排序的标签，方便「看哪个看的人多」
      return {
        key: 'h' + category.id,
        label: category.label + ' · 最多观看',
        options: [],
        commonFilters: { pages: { range: true } },
      };
    })),

    searchHint: '先选分类再搜；选「全部」会并行搜所有分类，稍慢',

    // 搜索面板里的分类下拉：选哪个就在哪个频道里搜，跟网页版一致
    searchFilters: [
      {
        key: 'classid',
        label: '分类',
        type: 'select',
        default: '0',
        values: [{ value: '0', label: '全部' }].concat(CATEGORIES.map(function (category) {
          return { value: String(category.id), label: category.label };
        })),
      },
    ],

    settings: [
      {
        key: 'basicUser',
        label: '站点用户名',
        type: 'text',
        default: '',
      },
      {
        key: 'basicPassword',
        label: '站点密码',
        type: 'password',
        default: '',
      },
    ],

    async feed(key, req) {
      const page = Math.max(1, Math.floor(Number(req && req.page) || 1));
      const hot = key.charAt(0) === 'h';
      let category = null;
      for (const candidate of CATEGORIES) {
        if ((hot ? 'h' : 'c') + candidate.id === key) category = candidate;
      }
      if (!category) throw Park.error('CONFIG', '未知分类');
      const url = hot
        ? hotUrl(category.id, page)
        : BASE + '/listinfo-' + category.id + '-' + (page - 1) + '.html';
      const doc = await getDoc(this, url);
      const items = parseItems(doc, category.label);
      if (!items.length) {
        if (page === 1) throw Park.error('NOT_FOUND', '这个分类暂时没有内容');
        return { items: [], hasNext: false };
      }
      const hasNext = hot ? page - 1 < lastHotPage(doc) : page - 1 < lastListPage(doc, category.id);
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
      let targets = CATEGORIES;
      if (picked && picked !== '0') {
        const one = CATEGORIES.filter(function (category) { return String(category.id) === picked; });
        if (!one.length) throw Park.error('CONFIG', '未知分类');
        targets = one;
      }

      // 站点搜索按频道（classid）分开；只有「全部」才并行发，避免串成十几秒
      const docs = await Promise.all(targets.map(function (category) {
        return searchDoc(self, category.id, keyword, page)
          .then(function (doc) { return { doc: doc, category: category }; })
          .catch(function (error) {
            return { doc: null, category: category, error: error };
          });
      }));
      let failed = 0;
      for (const entry of docs) {
        if (!entry.doc) {
          if (entry.error) failed += 1;
          continue;
        }
        for (const item of parseItems(entry.doc, entry.category.label)) {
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
      const url = BASE + '/moehome-' + parsed.classid + '-' + parsed.aid + '.html';
      const doc = await getDoc(this, url);

      const title = strip((doc.querySelector('h1') || {}).textContent || '');
      if (!title) throw Park.error('PARSE', '作品信息解析失败');

      let cover = '';
      const coverImg = doc.querySelector('img[itemprop="image"]') || doc.querySelector('.owl-item img');
      if (coverImg) {
        const raw = Park.html.unescape(coverImg.getAttribute('data-src') || coverImg.getAttribute('src') || '');
        if (/^https?:\/\//i.test(raw)) cover = raw;
      }
      if (!cover) {
        // 兜底：用阅读页第一张图当封面
        try {
          const readerDoc = await getDoc(this, BASE + '/moeupup-' + parsed.classid + '-' + parsed.aid + '.html');
          const first = readerDoc.querySelector('img.comic_img');
          const raw = first && Park.html.unescape(first.getAttribute('data-real') || first.getAttribute('data-src') || first.getAttribute('src') || '');
          if (raw && /^https?:\/\//i.test(raw)) cover = raw;
        } catch (_) { /* 取不到封面不影响详情展示 */ }
      }

      let description = '';
      for (const node of doc.querySelectorAll('div.p-t-5.p-b-5')) {
        const value = strip(node.textContent);
        if (value.indexOf('敘述') === 0) {
          description = value.replace(/^敘述\s*[:：]\s*/, '');
          break;
        }
      }

      let uploaded = '';
      for (const node of doc.querySelectorAll('p')) {
        const match = /上架日期\s*[:：]\s*(\d{4}-\d{2}-\d{2})/.exec(strip(node.textContent));
        if (match) { uploaded = match[1]; break; }
      }

      // 作品 / 人物 / 标签 三组标签，页面里移动端与桌面端各一份，按内容去重
      const groups = [];
      const seenGroup = new Set();
      for (const block of doc.querySelectorAll('div.tag-block')) {
        const anchors = block.querySelectorAll('a.btn');
        if (!anchors.length) continue;
        const raw = strip(block.textContent);
        // 只认「作品：/人物：/标签：」这种带冒号的分组，侧栏热门标签没有冒号
        const parts = raw.split(/[：:]/);
        if (parts.length < 2) continue;
        const label = parts[0].trim();
        if (!label || label.length > 6) continue;
        const tags = [];
        for (const anchor of anchors) {
          const name = strip(anchor.textContent);
          if (name) tags.push({ name: name, keyword: name });
        }
        if (!tags.length) continue;
        const key = label + '|' + tags.map(function (tag) { return tag.name; }).join(',');
        if (seenGroup.has(key)) continue;
        seenGroup.add(key);
        groups.push({ namespace: 'tag', label: label, tags: tags });
      }

      const categoryNode = doc.querySelector('.label-category') || doc.querySelector('.label-sub');
      const category = strip(categoryNode ? categoryNode.textContent : '');
      const chapterId = readingId(doc);

      const result = {
        id: parsed.classid + '-' + parsed.aid,
        title: title,
        cover: cover,
        url: url,
        category: category,
        uploaded: uploaded,
        description: description,
        tags: groups,
        chapters: null,
        thumbnails: cover ? [cover] : [],
      };
      if (chapterId && chapterId !== result.id) result.singleChapterId = chapterId;
      return result;
    },

    async chapter(id, chapterId) {
      const tried = new Set();

      const pagesOf = async function (source, target) {
        let parsed;
        try { parsed = splitId(target); } catch (_) { return []; }
        for (const path of [
          '/moeupup-' + parsed.classid + '-' + parsed.aid + '.html',
          '/showinfo-' + parsed.classid + '-' + parsed.aid + '-0.html',
        ]) {
          if (tried.has(path)) continue;
          tried.add(path);
          let doc;
          try { doc = await getDoc(source, BASE + path); } catch (_) { continue; }
          const pages = collectPages(doc);
          if (pages.length) return pages;
        }
        return [];
      };

      let pages = [];
      if (chapterId) pages = await pagesOf(this, chapterId);
      if (!pages.length) pages = await pagesOf(this, id);

      if (!pages.length) {
        // 再跟一次详情页的「开始阅读」链接（部分分类的阅读页挂在别的编号上）
        let doc = null;
        try {
          const parsed = splitId(id);
          doc = await getDoc(this, BASE + '/moehome-' + parsed.classid + '-' + parsed.aid + '.html');
        } catch (_) { doc = null; }
        const next = doc ? readingId(doc) : '';
        if (next && next !== id) pages = await pagesOf(this, next);
      }

      if (!pages.length) throw Park.error('PARSE', '阅读页里没有图片，这个作品可能是视频或需要站内权限');
      return { pages: pages };
    },
  });
})();
