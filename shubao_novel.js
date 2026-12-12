/* 书包小说网 — HentaiPark 小说站点 */
(function () {
  'use strict';

  const BASE = 'https://123.gwqsgs.de';
  const SEARCH_PATH = '/public/api.php';
  const CATEGORIES = [
    { key: 'pstation', label: 'P站小说', id: '1' },
    { key: 'traditional', label: '繁文小说', id: '2' },
    { key: 'short', label: '短篇章节', id: '3' },
  ];

  function clean(value) {
    return Park.html.strip(String(value == null ? '' : value)).replace(/\s+/g, ' ').trim();
  }

  function pageNumber(request) {
    return Math.max(1, Math.floor(Number(request && request.page) || 1));
  }

  function articleId(href) {
    const match = /(?:^|\/)article\.php\?[^#]*\bid=(\d+)/i.exec(String(href || ''));
    return match ? match[1] : '';
  }

  function parseList(html, page) {
    const doc = Park.html.parse(html);
    const items = [];
    const seen = new Set();
    let nodes = [...doc.querySelectorAll('ul.media-list li')];

    if (!nodes.length) {
      nodes = [...doc.querySelectorAll('a[href*="article.php?id="]')]
        .map(anchor => anchor.closest('li') || anchor.parentElement)
        .filter(Boolean);
    }

    for (const node of nodes) {
      const anchor = node.querySelector('a[href*="article.php?id="]');
      if (!anchor) continue;
      const id = articleId(anchor.getAttribute('href'));
      const title = clean(anchor.textContent || anchor.getAttribute('title') || '');
      if (!id || !title || seen.has(id)) continue;
      seen.add(id);

      const summaryNode = node.querySelector('.media-text');
      const dateNode = node.querySelector('.media-info .date');
      const categoryNode = node.querySelector('.media-info .category a');

      items.push({
        id,
        title,
        cover: '',
        description: summaryNode ? clean(summaryNode.textContent) : '',
        category: categoryNode ? clean(categoryNode.textContent) : '',
        date: dateNode ? clean(dateNode.textContent) : '',
        mediaKind: 'novel',
        url: BASE + '/article.php?id=' + id,
      });
    }

    let hasNext = false;
    for (const anchor of doc.querySelectorAll('.pagebar a[href], a[href*="page="]')) {
      const href = anchor.getAttribute('href') || '';
      const match = /[?&]page=(\d+)/.exec(href);
      const label = clean(anchor.textContent);
      if ((match && Number(match[1]) > page) || /下一页|下页|next/i.test(label)) {
        hasNext = true;
        break;
      }
    }
    if (!hasNext && items.length >= 10) hasNext = true;
    return { items, hasNext };
  }

  async function getPage(source, url) {
    const response = await source.http.get(url, { timeout: 25000 });
    if (response.status === 404) throw Park.error('NOT_FOUND', '页面不存在或已被删除');
    source.http.ensureOk(response);
    return String(response.body || '');
  }

  function categoryUrl(category, page) {
    return BASE + '/category.php?cid=' + encodeURIComponent(category.id) +
      (page > 1 ? '&page=' + page : '');
  }

  function searchUrl(keyword, page) {
    return BASE + SEARCH_PATH + '?app=search&q=' + encodeURIComponent(keyword) +
      (page > 1 ? '&page=' + page : '');
  }

  function validateId(value) {
    const id = String(value || '').trim();
    if (!/^\d{1,12}$/.test(id)) throw Park.error('NOT_FOUND', '文章编号无效');
    return id;
  }

  async function articlePage(source, id) {
    const html = await getPage(source, BASE + '/article.php?id=' + encodeURIComponent(id));
    const doc = Park.html.parse(html);
    const titleNode = doc.querySelector('.info-bt h1.title') || doc.querySelector('h1.title');
    const bodyNode = doc.querySelector('.info-zi');
    const title = titleNode ? clean(titleNode.textContent) : '';
    if (!title || !bodyNode) throw Park.error('PARSE', '文章详情结构不完整');
    return { html, doc, title, bodyNode };
  }

  Park.register({
    key: 'shubao_novel',
    name: '书包小说网',
    version: '1.0.0',
    minAppVersion: '0.15.6',
    type: 'novel',
    category: 'novel',
    color: '#8B6A4F',
    language: 'zh-Hans',
    description: '书包小说网的小说搜索、分类浏览与正文阅读。',
    homepage: BASE + '/',
    domains: ['123.gwqsgs.de'],
    network: { mode: 'auto', vpnHint: true },
    browseLayout: 'list',
    linkPatterns: ['123\\.gwqsgs\\.de/article\\.php\\?id=(\\d+)'],
    idPattern: '^\\d{1,12}$',
    defaultFeed: 'pstation',
    feeds: CATEGORIES.map(category => ({
      key: category.key,
      label: category.label,
    })),
    searchHint: '搜索书名或关键词；支持按页加载结果。',

    async feed(key, request) {
      const category = CATEGORIES.find(item => item.key === key);
      if (!category) throw Park.error('CONFIG', '未知小说分类');
      const page = pageNumber(request);
      const parsed = parseList(await getPage(this, categoryUrl(category, page)), page);
      if (!parsed.items.length && page === 1) throw Park.error('PARSE', '分类页未解析到小说条目');
      return { items: parsed.items, page, hasNext: parsed.hasNext };
    },

    async search(request) {
      const keyword = String((request && request.keyword) || '').trim();
      if (!keyword) throw Park.error('CONFIG', '请输入搜索关键词');
      const page = pageNumber(request);
      const parsed = parseList(await getPage(this, searchUrl(keyword, page)), page);
      if (!parsed.items.length && page === 1) throw Park.error('NOT_FOUND', '没有找到匹配的小说');
      return { items: parsed.items, page, hasNext: parsed.hasNext };
    },

    async detail(id) {
      const safeId = validateId(id);
      const result = await articlePage(this, safeId);
      const doc = result.doc;
      const meta = doc.querySelector('meta[name="description"]');
      const description = meta ? clean(meta.getAttribute('content')) : '';
      const authorNode = doc.querySelector('.info-bt .tags a');
      const dateNode = doc.querySelector('.info-bt small span:nth-child(2)');
      const categoryNode = doc.querySelector('.info-bt small span:nth-child(3) a');
      const details = [];
      if (authorNode) details.push('作者：' + clean(authorNode.textContent));
      if (dateNode) details.push('更新：' + clean(dateNode.textContent));
      if (categoryNode) details.push('分类：' + clean(categoryNode.textContent));
      return {
        id: safeId,
        title: result.title,
        cover: '',
        mediaKind: 'novel',
        url: BASE + '/article.php?id=' + safeId,
        description: [details.join(' · '), description].filter(Boolean).join('\n'),
        chapters: null,
        singleChapterId: '_',
      };
    },

    async textChapter(id, chapterId) {
      const safeId = validateId(id);
      if (chapterId && String(chapterId) !== '_') {
        throw Park.error('NOT_FOUND', '这篇文章只有一个正文页面');
      }
      const result = await articlePage(this, safeId);
      const paragraphs = [];
      for (const node of result.bodyNode.querySelectorAll('p')) {
        const text = clean(node.textContent);
        if (text) paragraphs.push(text);
      }
      if (!paragraphs.length) {
        const fallback = clean(result.bodyNode.textContent);
        if (fallback) paragraphs.push(fallback);
      }
      if (!paragraphs.length) throw Park.error('PARSE', '文章正文为空或无法解析');
      return { title: result.title, paragraphs };
    },
  });
})();