/**
 * 完本阁书源喵~（jizai22.com，2026-12 复核重写）
 *
 * 站点结构：
 *   搜索  GET /modules/article/search.php?searchkey=<GBK 编码关键词>
 *         → .mySearch 下 每本书 = 一个 <div><img 封面></div> + 一个 <ul>
 *           li1 小说：<a class="b" href="https://www.jizai22.com/info/ID.html">书名</a>
 *           li2 最新：…
 *           li3 作者：XXX
 *           li6 状态：连载|完成
 *         （走同源 /api/gbk-search 把关键词编成 GBK 百分号编码）
 *   详情  /info/ID.html（GB18030）
 *         h1.bookTitle、p.booktag a.red（第 1 个作者）、img.img-thumbnail 封面、p#bookIntro 简介
 *         目录 #list-chapterAll dd a（单页全量，无分页）
 *   正文  /info/ID/CID.html（GB18030）
 *         div#htmlContent 正文（<br /> 分行）；页尾有 ##### 标记与翻页导航（#linkPrev/#linkIndex/#linkNext）
 *         章节标题带 (1/2) 的为拆页章：##### 之后是第二页内容，这里只取 ##### 之前的正文
 *         首行常混入广告（如「更*多`精;彩小*说尽|在．０１bz．第一;*小说*站」），按行滤掉
 */
import type { Novel, Chapter } from '../../../types';
import type { SourceProvider } from '../shared/types';
import { WANBENGE_URL } from '../shared/constants';
import { parseHTML } from '../shared/dom';
import { fetchText, proxifyImage } from '../shared/fetcher';
import { isRelevant } from '../shared/relevance';
import { cleanChapterLines } from '../shared/textClean';

const toAbsolute = (href: string, base: string = WANBENGE_URL): string => {
  try {
    return new URL(href, base).href;
  } catch {
    return href.startsWith('http') ? href : `${WANBENGE_URL}${href.startsWith('/') ? '' : '/'}${href}`;
  }
};

/** 统一把章节链接钉回主域（目录里偶尔混有 www.959e.com 镜像域）喵~ */
const normalizeChapterUrl = (href: string): string => {
  const abs = toAbsolute(href);
  try {
    const u = new URL(abs);
    if (u.pathname.startsWith('/info/')) return `${WANBENGE_URL}${u.pathname}`;
    return abs;
  } catch {
    return abs;
  }
};

const cleanStatus = (raw: string): Novel['status'] => {
  const t = (raw || '').trim();
  if (!t) return 'Unknown';
  if (/完[结本]|已完/.test(t)) return 'Completed';
  if (/连载/.test(t)) return 'Serializing';
  return 'Unknown';
};

const parseWanbengeHTML = (html: string, keyword: string): Novel[] => {
  const doc = parseHTML(html);
  const results: Novel[] = [];
  const seen = new Set<string>();

  // 1) 搜索结果列表：.mySearch ul
  doc.querySelectorAll('.mySearch ul').forEach((ul) => {
    const titleLink = ul.querySelector('li:nth-child(1) a, a.b') as HTMLAnchorElement | null;
    if (!titleLink) return;
    const href = titleLink.getAttribute('href') || '';
    if (!href) return;

    const title = titleLink.textContent?.trim() || '未知';
    const detailUrl = toAbsolute(href);
    if (seen.has(detailUrl)) return;

    const lis = Array.from(ul.querySelectorAll('li'));
    const authorLi = lis.find(li => (li.textContent || '').trim().startsWith('作者'));
    const statusLi = lis.find(li => (li.textContent || '').trim().startsWith('状态'));
    const author = (authorLi?.textContent || '').replace(/^\s*作者[：:]\s*/, '').trim() || '未知';
    const status = cleanStatus((statusLi?.textContent || '').replace(/^\s*状态[：:]\s*/, ''));

    // 封面 div 是 ul 前一个兄弟元素
    const prev = ul.previousElementSibling as HTMLElement | null;
    const coverSrc = prev?.querySelector('img')?.getAttribute('src') || '';
    const coverUrl = coverSrc ? proxifyImage(toAbsolute(coverSrc)) : '';

    if (!isRelevant(title, author, keyword || '')) return;
    seen.add(detailUrl);
    results.push({
      id: detailUrl,
      title,
      author,
      description: '',
      coverUrl,
      tags: [],
      status,
      detailUrl,
      chapters: [],
      sourceName: '完本阁',
    });
  });

  if (results.length > 0) return results;

  // 2) 精确命中会直接跳到详情页（h1.bookTitle + #bookIntro）
  const detailTitle = doc.querySelector('h1.bookTitle')?.textContent?.trim();
  if (detailTitle) {
    const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute('href') || '';
    const detailUrl = canonical ? toAbsolute(canonical) : `${WANBENGE_URL}/info/${'0'}.html`;
    const author = doc.querySelector('.booktag a.red')?.textContent?.trim() || '未知';
    const introEl = doc.querySelector('#bookIntro');
    introEl?.querySelectorAll('img').forEach(img => img.remove());
    const coverSrc = doc.querySelector('img.img-thumbnail')?.getAttribute('src') || '';
    const statusText = Array.from(doc.querySelectorAll('.booktag span, .booktag .blue'))
      .map(el => el.textContent || '')
      .find(t => /连载|完[结本]/.test(t)) || '';

    results.push({
      id: detailUrl,
      title: detailTitle,
      author,
      description: introEl?.textContent?.trim() || '',
      coverUrl: coverSrc ? proxifyImage(toAbsolute(coverSrc)) : '',
      tags: [],
      status: cleanStatus(statusText),
      detailUrl,
      chapters: [],
      sourceName: '完本阁',
    });
  }

  return results;
};

const JUNK_LINE = /(０１\s*bz|01bz|精[;*]?彩小|小说[;*]?站|第一[;*]?小说|www\.|\.com|最新章节|最快更新|无弹窗|加入书签|投推荐票|本章未完|点击下一页|请记住本站|手机用户请|天才一秒记住|完本阁)/i;
const NAV_TERMS = ['目录', '上一页', '下一页', '尾页', '首页', 'Top', '返回目录', '阅读记录', '上一章', '下一章', '章节目录'];

const isJunkLine = (line: string): boolean => {
  if (!line) return true;
  if (JUNK_LINE.test(line)) return true;
  if (line.length < 20) {
    if (NAV_TERMS.some(term => line === term || line.startsWith(`${term} `) || line.endsWith(` ${term}`) || line.includes(` ${term} `))) {
      return true;
    }
    const words = line.split(/\s+/);
    if (words.length > 1 && words.every(w => NAV_TERMS.includes(w) || /^[0-9\-\/]+$/.test(w))) return true;
  }
  return false;
};

export const wanbengeProvider: SourceProvider = {
  key: 'wanbenge',
  name: '完本阁',
  baseUrl: WANBENGE_URL,
  search: async (keyword: string): Promise<Novel[]> => {
    console.log(`[Wanbenge] Searching for: ${keyword}喵~`);
    // 站点的 searchkey 要 GBK 字节的百分号编码；/api/gbk-search 负责编码并把 GBK 响应原样带回
    const target = `${WANBENGE_URL}/modules/article/search.php?searchkey={keyword}`;
    const gbkUrl = `/api/gbk-search?method=GET&keyword=${encodeURIComponent(keyword)}&target=${encodeURIComponent(target).replace(/%7Bkeyword%7D/i, '{keyword}')}`;
    const html = await fetchText(gbkUrl, undefined, 'gbk');
    const novels = parseWanbengeHTML(html, keyword);
    return novels.filter(n => isRelevant(n.title, n.author, keyword));
  },
  getDetails: async (novel: Novel): Promise<Novel> => {
    const html = await fetchText(novel.detailUrl, undefined, 'gb18030');
    const doc = parseHTML(html);

    const titleEl = doc.querySelector('h1.bookTitle') || doc.querySelector('h1');
    if (titleEl?.textContent?.trim()) novel.title = titleEl.textContent.trim();

    // 第 1 个 a.red 是作者，第 2 个是分类；没有作者链接时退回 p.booktag 的第一个 a
    const redLinks = doc.querySelectorAll('p.booktag a.red, .booktag a.red');
    const authorEl = Array.from(redLinks).find(a => (a.getAttribute('href') || '').includes('author')) || redLinks[0];
    if (authorEl?.textContent?.trim()) novel.author = authorEl.textContent.trim();

    // 状态：.booktag 里含「连载 / 完成 / 完结」的文本
    const statusText = Array.from(doc.querySelectorAll('.booktag span, .booktag .blue, .booktag li'))
      .map(el => el.textContent || '')
      .find(t => /连载|完[结本]/.test(t)) || '';
    if (statusText) novel.status = cleanStatus(statusText);

    // 封面
    const coverImg = doc.querySelector('img.img-thumbnail') || doc.querySelector('img');
    const coverSrc = coverImg?.getAttribute('src') || '';
    if (coverSrc) {
      const abs = toAbsolute(coverSrc);
      if (!abs.includes('nocover')) novel.coverUrl = proxifyImage(abs);
    }

    // 简介（#bookIntro 里内嵌了封面 img，去掉）
    const introEl = doc.querySelector('#bookIntro') || doc.querySelector('.bookintro');
    if (introEl) {
      introEl.querySelectorAll('img').forEach(img => img.remove());
      const text = introEl.textContent?.trim() || '';
      if (text) novel.description = text;
    }

    // 目录：单页 #list-chapterAll dd a
    const chapterItems = doc.querySelectorAll('#list-chapterAll dd a');
    const chapters: Chapter[] = [];
    const seenUrls = new Set<string>();

    chapterItems.forEach((a, index) => {
      const href = (a.getAttribute('href') || '').trim();
      if (!href || href.startsWith('javascript:') || href === '#') return;
      const fullUrl = normalizeChapterUrl(href);
      if (!/\/info\/\d+\/\d+\.html$/.test(new URL(fullUrl).pathname)) return;
      if (seenUrls.has(fullUrl)) return;
      seenUrls.add(fullUrl);
      chapters.push({
        number: chapters.length + 1,
        title: a.textContent?.trim() || `第${index + 1}章`,
        url: fullUrl,
      });
    });

    if (chapters.length === 0) throw new Error('未找到任何章节');
    return { ...novel, chapters };
  },
  getChapterContent: async (chapter: Chapter): Promise<string> => {
    const html = await fetchText(chapter.url, undefined, 'gb18030');
    const doc = parseHTML(html);

    const cDiv = doc.querySelector('#htmlContent') || doc.querySelector('#content') || doc.querySelector('#rtext');
    if (!cDiv) throw new Error('Content div not found');

    // 去掉导航/脚本/隐藏元素
    cDiv.querySelectorAll('a, script, .bottem1, .bottem2, .bottem3, .readPager, p.readPager, div[style*="display:none"]').forEach(el => el.remove());

    // <br> 换行 + 实体解码
    const rawInner = cDiv.innerHTML
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
    const tempDiv = doc.createElement('div');
    tempDiv.innerHTML = rawInner;
    let text = tempDiv.textContent || '';

    // 拆页章：##### 之后是下一分页的内容（本页正文只取标记之前）
    const splitAt = text.indexOf('#####');
    if (splitAt >= 0) text = text.slice(0, splitAt);

    const lines = text.split(/\r?\n/);
    const cleaned = cleanChapterLines(lines).map(l => l.trim()).filter(l => !isJunkLine(l));
    return cleaned.join('\n\n');
  },
};
