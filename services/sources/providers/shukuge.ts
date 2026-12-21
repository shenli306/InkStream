/**
 * 书库阁书源喵~（shukuge.com → 详情/目录跳 www.shukuge.info，2026-12 复核重写）
 *
 * 只有 http 可用；https 会落到 nginx 404 喵~
 *
 * 结构：
 *   搜索  GET http://www.shukuge.com/Search?wd=关键词
 *         → .listitem：a.cover>img、.bookdesc>a[title]>h2、p.sp 的 span（作者：/分类：/状态：）、p.desc（最后一个是「简介：…」）
 *   详情  http://www.shukuge.com/book/ID/ （会跳到 http://www.shukuge.info/book/ID/）
 *         → h1 书名、.bookdcover img 封面、.bookdmore p 里有「作者：<a>」「状态：全本 - 已完结」、.bookdtext 简介
 *   目录  /book/ID/index.html → #list>dl>dd>a （链接形如 /book/ID/CID.html）
 *   正文  /book/ID/CID.html → 页面里有**两个** id="content"：
 *         外层那个包着 .bottem1 翻页导航（含 ← → 文本节点），内层那个才是正文；
 *         旧代码 querySelector('#content') 取到外层，导致导航残渣混入 → 这里取不含 .bottem1 的那个
 */
import type { Novel, Chapter } from '../../../types';
import type { SourceProvider } from '../shared/types';
import { SHUKUGE_URL } from '../shared/constants';
import { parseHTML } from '../shared/dom';
import { fetchText, proxifyImage } from '../shared/fetcher';
import { cleanChapterLines } from '../shared/textClean';
import { isRelevant } from '../shared/relevance';

const cleanShukugeTitle = (title: string) => {
  return (title || '')
    .replace(/[（(]\s*txt\s*全集\s*[)）]/ig, '')
    .replace(/\s*(txt\s*全集|TXT\s*全集|TXT全集|全集TXT|全集\s*txt|txt\s*下载|TXT\s*下载|全集\s*下载)\s*$/ig, '')
    .trim();
};

const toAbsolute = (href: string, base: string = SHUKUGE_URL): string => {
  try {
    return new URL(href, base).href;
  } catch {
    return href.startsWith('http') ? href : `${SHUKUGE_URL}${href.startsWith('/') ? '' : '/'}${href}`;
  }
};

const cleanStatus = (raw: string): Novel['status'] => {
  const t = (raw || '').trim();
  if (!t) return 'Unknown';
  if (/完[结本整]|已完/.test(t)) return 'Completed';
  if (/连载/.test(t)) return 'Serializing';
  return 'Unknown';
};

/** 把详情链接归一到 shukuge.com/book/ID/ 形式（去掉 index.html / 尾巴）喵~ */
const normalizeDetailUrl = (raw: string): string => {
  let url = (raw || '').replace(/^https:\/\/(?:www\.)?shukuge\.(?:com|info)/i, SHUKUGE_URL);
  const m = url.match(/\/book\/(\d+)/);
  if (m) return `${SHUKUGE_URL}/book/${m[1]}/`;
  url = url.replace(/index\.html$/i, '');
  return url.endsWith('/') ? url : `${url}/`;
};

const JUNK_KEYWORDS = [
  '书库阁', 'www.', '目录', '上一页', '下一页', '尾页', '首页', '投推荐票', '加入书签',
  'Top', '返回目录', '获取失败', '第阅读记录页', '推荐本书', '举报错误',
];
const NAV_TERMS = ['目录', '上一页', '下一页', '尾页', '首页', 'Top', '阅读记录', '上一章', '下一章', '章节目录'];

const isJunkLine = (line: string): boolean => {
  if (!line) return true;
  if (JUNK_KEYWORDS.some(kw => line.includes(kw))) return true;
  if (line.length < 20) {
    if (NAV_TERMS.some(term => line === term || line.startsWith(`${term} `) || line.endsWith(` ${term}`) || line.includes(` ${term} `))) {
      return true;
    }
    const words = line.split(/\s+/);
    if (words.length > 1 && words.every(w => NAV_TERMS.includes(w) || /^[0-9\-\/]+$/.test(w))) return true;
  }
  return false;
};

export const shukugeProvider: SourceProvider = {
  key: 'shukuge',
  name: '书库阁',
  baseUrl: SHUKUGE_URL,
  search: async (keyword: string): Promise<Novel[]> => {
    console.log(`[Shukuge] Searching for: ${keyword}喵~`);
    const results: Novel[] = [];
    const seen = new Set<string>();

    const searchUrl = `${SHUKUGE_URL}/Search?wd=${encodeURIComponent(keyword)}`;
    const html = await fetchText(searchUrl);
    const doc = parseHTML(html);

    doc.querySelectorAll('.listitem').forEach(item => {
      const titleEl = item.querySelector('h2');
      const linkEl = (titleEl?.closest('a') || item.querySelector('.bookdesc a')) as HTMLAnchorElement | null;
      if (!titleEl || !linkEl) return;

      const title = cleanShukugeTitle(titleEl.textContent?.trim() || '');
      const href = linkEl.getAttribute('href') || '';
      if (!title || !href) return;

      const detailUrl = normalizeDetailUrl(toAbsolute(href, searchUrl));
      if (seen.has(detailUrl)) return;

      // 作者 / 状态：p.sp 的 span 文本
      let author = '未知';
      let status: Novel['status'] = 'Unknown';
      item.querySelectorAll('.sp span').forEach(span => {
        const text = (span.textContent || '').trim();
        const authorMatch = text.match(/作者[：:]\s*(.+)/);
        if (authorMatch) author = authorMatch[1].trim();
        if (text.startsWith('状态')) status = cleanStatus(text.replace(/^状态[：:]\s*/, ''));
      });

      const imgEl = item.querySelector('img');
      const coverSrc = imgEl?.getAttribute('src') || '';
      const coverUrl = coverSrc ? proxifyImage(toAbsolute(coverSrc, searchUrl)) : '';

      // 简介：取最后一个 .desc（「简介：…」那段）
      let description = '';
      const descNodes = item.querySelectorAll('.desc');
      for (let i = descNodes.length - 1; i >= 0; i--) {
        const text = (descNodes[i].textContent || '').trim();
        if (!text || text.startsWith('最新章节')) continue;
        description = text.replace(/^简介[：:]\s*/, '').trim();
        break;
      }

      if (!isRelevant(title, author, keyword)) return;
      seen.add(detailUrl);
      results.push({
        id: detailUrl,
        title,
        author,
        coverUrl,
        description,
        tags: [],
        status,
        detailUrl,
        chapters: [],
        sourceName: '书库阁',
      });
    });

    return results;
  },
  getDetails: async (novel: Novel): Promise<Novel> => {
    const detailUrl = normalizeDetailUrl(novel.detailUrl);
    const indexUrl = `${detailUrl}index.html`;

    const detailHtml = await fetchText(detailUrl);
    const detailDoc = parseHTML(detailHtml);

    const titleEl = detailDoc.querySelector('h1');
    if (titleEl?.textContent?.trim()) novel.title = cleanShukugeTitle(titleEl.textContent.trim());

    // 作者：.bookdmore 里「作者：<a>」，退回 a[href*="/zuozhe/"]
    const authorP = Array.from(detailDoc.querySelectorAll('.bookdmore p')).find(p => (p.textContent || '').includes('作者'));
    const authorLink = authorP?.querySelector('a') || detailDoc.querySelector('a[href*="/zuozhe/"]');
    if (authorLink?.textContent?.trim()) novel.author = authorLink.textContent.trim();

    // 状态：.bookdmore p 里的「状态：全本 - 已完结」
    const statusP = Array.from(detailDoc.querySelectorAll('.bookdmore p')).find(p => (p.textContent || '').includes('状态'));
    if (statusP) {
      const st = cleanStatus(statusP.textContent || '');
      if (st !== 'Unknown') novel.status = st;
    }

    const coverImg = detailDoc.querySelector('.bookdcover img') || detailDoc.querySelector('.bookd img');
    const coverSrc = coverImg?.getAttribute('src') || '';
    if (coverSrc) novel.coverUrl = proxifyImage(toAbsolute(coverSrc, detailUrl));

    // 简介在 .bookdtext（h2「小说简介」之后的 p 们）
    const descEl = detailDoc.querySelector('.bookdtext') || detailDoc.querySelector('.bookintro') || detailDoc.querySelector('.intro');
    if (descEl) {
      const clone = descEl.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('h2, script, style').forEach(el => el.remove());
      const text = clone.textContent?.replace(/\s+/g, ' ').trim() || '';
      if (text) novel.description = text;
    }

    // 目录单独一页：/book/ID/index.html 的 #list>dl>dd>a
    const indexHtml = await fetchText(indexUrl);
    const indexDoc = parseHTML(indexHtml);

    const chapters: Chapter[] = [];
    const seenUrls = new Set<string>();
    const pushChapter = (a: Element) => {
      const href = (a.getAttribute('href') || '').trim();
      const title = a.textContent?.trim() || '';
      if (!href || !title) return;
      const fullUrl = toAbsolute(href, indexUrl);
      let pathname = '';
      try {
        pathname = new URL(fullUrl).pathname;
      } catch {
        return;
      }
      // 只收 /book/ID/CID.html 形态的章节链接（详情/目录/推荐位一律不要）
      if (!/^\/book\/\d+\/\d+\.html$/.test(pathname)) return;
      if (seenUrls.has(fullUrl)) return;
      seenUrls.add(fullUrl);
      chapters.push({ number: chapters.length + 1, title, url: fullUrl });
    };

    const listLinks = indexDoc.querySelectorAll('#list dl dd a, #list dd a');
    if (listLinks.length > 0) {
      listLinks.forEach(pushChapter);
    } else {
      indexDoc.querySelectorAll('a[href*="/book/"]').forEach(pushChapter);
    }

    if (chapters.length === 0) throw new Error('未找到章节列表喵~');
    return { ...novel, detailUrl, chapters };
  },
  getChapterContent: async (chapter: Chapter): Promise<string> => {
    const html = await fetchText(chapter.url);
    const doc = parseHTML(html);

    // 页面有两个 #content：外层包着 .bottem1 导航，内层才是正文 → 取不含 .bottem1 的那个（没有就取最后一个）
    const candidates = Array.from(doc.querySelectorAll('#content'));
    const contentEl = candidates.find(el => !el.querySelector('.bottem1, .bottem2, .bottem3')) || candidates[candidates.length - 1];
    if (!contentEl) throw new Error('未找到章节内容喵~');

    contentEl.querySelectorAll('script, a, .bottem1, .bottem2, .bottem3, .bottem, div[style*="display:none"]').forEach(el => el.remove());

    let text = contentEl.innerHTML
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");

    const tempDiv = doc.createElement('div');
    tempDiv.innerHTML = text;
    const cleanText = tempDiv.textContent || '';

    const lines = cleanText.split(/\r?\n/);
    const finalLines = cleanChapterLines(lines).map(l => l.trim()).filter(l => !isJunkLine(l));
    return finalLines.join('\n\n');
  },
};
