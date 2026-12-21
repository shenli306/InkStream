/**
 * 爱丽丝书屋镜像站（alicesw.cc）服务端解析喵~
 *
 * 主站 alicesw.com 的 JSON API 对部分网络不可达，但镜像站 alicesw.cc 是服务端渲染的
 * HTML 站，结构和主站一致：排行榜单 / 详情 / 全部章节 / 正文都能直接抓取。
 * 这里只给 /api/alice 的同源 action 用（Node 运行时，动态 import('jsdom')）：
 *   fetchMirrorRankings  → /rank/?type=<total|day|week|month|new|saves|recommend|complete>&page=N
 *   fetchMirrorBook      → /book/<id>.html + /index/<id>/?page=1..N（50 章/页）
 *   fetchMirrorChapter   → /book/<id>/<cid>.html + _2.html/_3.html…（同一章的分页）
 */
import { cleanChapterLines } from '../shared/textClean';

export const ALICE_MIRROR_BASE = 'https://www.alicesw.cc';

/** 榜单类型（镜像站标签为繁体，这里统一成简体展示） */
export const ALICE_RANK_TYPES: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'total', label: '总榜' },
  { key: 'day', label: '今日榜' },
  { key: 'week', label: '本周榜' },
  { key: 'month', label: '本月榜' },
  { key: 'new', label: '新书榜' },
  { key: 'saves', label: '收藏榜' },
  { key: 'recommend', label: '推荐榜' },
  { key: 'complete', label: '完结榜' },
];

export interface MirrorRankEntry {
  rank: number;
  bookId: string;
  title: string;
  author: string;
  statusLabel: string;
  words: string;
  description: string;
  tags: string[];
  cover: string;
  updatedAt: string;
  metric: string;
  detailUrl: string;
}

export interface MirrorBookInfo {
  id: string;
  title: string;
  author: string;
  statusLabel: string;
  words: string;
  description: string;
  tags: string[];
  cover: string;
  detailUrl: string;
}

export interface MirrorChapterLink {
  title: string;
  url: string;
}

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const TIMEOUT_MS = 12000;
const INDEX_CONCURRENCY = 6;
const MAX_INDEX_PAGES = 600;
const MAX_CHAPTER_SUBPAGES = 30;

async function fetchHtml(url: string): Promise<string> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': DESKTOP_UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9',
          Referer: `${ALICE_MIRROR_BASE}/`,
        },
        signal: ctl.signal,
        cache: 'no-store',
        redirect: 'follow',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      if (!html || html.length < 200) throw new Error('empty body');
      return html;
    } catch (e: any) {
      lastErr = e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`[AliceMirror] 请求失败 ${url}: ${lastErr?.message || lastErr}`);
}

async function loadDocument(html: string): Promise<Document> {
  const { JSDOM } = await import('jsdom');
  return new JSDOM(html).window.document;
}

const text = (v: string | null | undefined): string =>
  (v || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();

const toAbs = (href: string | null | undefined): string => {
  const h = (href || '').trim();
  if (!h) return '';
  try {
    return new URL(h, `${ALICE_MIRROR_BASE}/`).href;
  } catch {
    return '';
  }
};

function getTotalPages(doc: Document): number {
  const input = doc.querySelector('input[name="page"][max]');
  const maxAttr = parseInt(input?.getAttribute('max') || '', 10);
  if (Number.isFinite(maxAttr) && maxAttr > 0) return maxAttr;

  let max = 1;
  doc.querySelectorAll('a[href*="page="]').forEach((a) => {
    const m = (a.getAttribute('href') || '').match(/[?&]page=(\d+)/);
    if (m) max = Math.max(max, parseInt(m[1], 10) || 1);
  });
  if (max > 1) return max;

  const m = text(doc.body?.textContent).match(/1\s*\/\s*(\d+)|\/\s*(\d+)\s*页/);
  if (m) return parseInt(m[1] || m[2], 10) || 1;
  return 1;
}

function collectTags(root: ParentNode): string[] {
  const tags: string[] = [];
  root.querySelectorAll('.bl-tags a').forEach((t) => {
    const s = text(t.textContent);
    if (s && s.length <= 10 && !tags.includes(s)) tags.push(s);
  });
  return tags.slice(0, 8);
}

function parseMeta(metaEl: Element | null): { author: string; statusLabel: string; words: string } {
  const metaText = text(metaEl?.textContent);
  const parts = metaText.split(/\s*·\s*/).map((s) => s.trim()).filter(Boolean);
  const author = text(metaEl?.querySelector('a')?.textContent) || parts[0] || '未知';
  const statusLabel = parts.find((p) => /連載|完結|连载|完结/.test(p)) || '';
  const words = parts.find((p) => /字/.test(p)) || '';
  return { author, statusLabel, words };
}

function parseRankDoc(doc: Document, page: number): { entries: MirrorRankEntry[]; totalPages: number } {
  const articles = Array.from(doc.querySelectorAll('article.bl-book'));
  const seen = new Set<string>();
  const entries: MirrorRankEntry[] = [];
  const fallbackOffset = (Math.max(1, page) - 1) * 12;

  for (const a of articles) {
    const dataId = text(a.getAttribute('data-book-id'));
    const titleAnchor = a.querySelector('h2 a') || a.querySelector('a.bl-cover');
    const href = toAbs(titleAnchor?.getAttribute('href'));
    const bookId = dataId || (href.match(/\/book\/(\d+)\.html/) || [])[1] || '';
    const title = text(a.querySelector('h2 a')?.getAttribute('title')) || text(a.querySelector('h2 a')?.textContent);
    if (!bookId || !title || seen.has(bookId)) continue;
    seen.add(bookId);

    const badge = text(a.querySelector('.rank-order-badge')?.textContent).replace(/[^\d]/g, '');
    const badgeNum = parseInt(badge, 10);
    const rank = Number.isFinite(badgeNum) && badgeNum > 0 ? badgeNum : fallbackOffset + entries.length + 1;

    const { author, statusLabel, words } = parseMeta(a.querySelector('.bl-meta'));
    const intro = text(a.querySelector('.bl-intro')?.textContent) || text(a.querySelector('.ux-book-intro')?.textContent);
    const img = a.querySelector('img.cover-art') || a.querySelector('img');
    const coverRaw = (img?.getAttribute('data-cover-original') || img?.getAttribute('src') || '').trim();

    entries.push({
      rank,
      bookId,
      title,
      author,
      statusLabel,
      words,
      description: intro.length > 300 ? `${intro.slice(0, 300)}…` : intro,
      tags: collectTags(a),
      cover: coverRaw ? toAbs(coverRaw) : '',
      updatedAt: text(a.querySelector('.bl-updated')?.textContent),
      metric: text(a.querySelector('.bl-rank-metric')?.textContent),
      detailUrl: `${ALICE_MIRROR_BASE}/book/${bookId}.html`,
    });
  }

  return { entries, totalPages: getTotalPages(doc) };
}

export async function fetchMirrorRankings(
  type: string,
  page: number
): Promise<{ type: string; page: number; totalPages: number; entries: MirrorRankEntry[] }> {
  const safeType = ALICE_RANK_TYPES.some((t) => t.key === type) ? type : 'total';
  const safePage = Math.max(1, Math.floor(Number(page) || 1));
  const html = await fetchHtml(`${ALICE_MIRROR_BASE}/rank/?type=${safeType}&page=${safePage}`);
  const doc = await loadDocument(html);
  const { entries, totalPages } = parseRankDoc(doc, safePage);
  if (entries.length === 0) {
    throw new Error('[AliceMirror] 榜单页没有解析到书籍（页面结构可能已变）');
  }
  return { type: safeType, page: safePage, totalPages: Math.max(totalPages, safePage), entries };
}

function parseBookInfo(doc: Document, id: string): MirrorBookInfo {
  const h1 = doc.querySelector('h1');
  const title = text(h1?.textContent).replace(/^《\s*/, '').replace(/\s*》$/, '');
  const meta = parseMeta(doc.querySelector('.bl-meta'));
  const description =
    text(doc.querySelector('.bl-intro')?.textContent) ||
    text(doc.querySelector('meta[name="description"]')?.getAttribute('content'));
  const img = doc.querySelector('img.cover-art') || doc.querySelector('img[data-cover-original]');
  const coverRaw = (img?.getAttribute('data-cover-original') || img?.getAttribute('src') || '').trim();
  return {
    id,
    title,
    author: meta.author,
    statusLabel: meta.statusLabel,
    words: meta.words,
    description,
    tags: collectTags(doc),
    cover: coverRaw ? toAbs(coverRaw) : '',
    detailUrl: `${ALICE_MIRROR_BASE}/book/${id}.html`,
  };
}

function parseChapterLinks(doc: Document, bookId: string): MirrorChapterLink[] {
  const out: MirrorChapterLink[] = [];
  const seen = new Set<string>();
  const re = new RegExp(`/book/${bookId}/(\\d+)\\.html$`);
  doc.querySelectorAll(`.chapter-grid a, a[href*="/book/${bookId}/"]`).forEach((a) => {
    const span = a.querySelector('.chapter-title');
    const title = text(span?.getAttribute('title')) || text(span?.textContent);
    const href = toAbs(a.getAttribute('href'));
    if (!title || !re.test(href) || seen.has(href)) return;
    seen.add(href);
    out.push({ title, url: href });
  });
  return out;
}

export async function fetchMirrorBook(
  bookId: string
): Promise<{ book: MirrorBookInfo; chapters: MirrorChapterLink[]; totalPages: number }> {
  const id = String(bookId || '').replace(/\D/g, '');
  if (!id) throw new Error('[AliceMirror] 缺少书号');

  const detailHtml = await fetchHtml(`${ALICE_MIRROR_BASE}/book/${id}.html`);
  const detailDoc = await loadDocument(detailHtml);
  const book = parseBookInfo(detailDoc, id);

  const firstHtml = await fetchHtml(`${ALICE_MIRROR_BASE}/index/${id}/?page=1`);
  const firstDoc = await loadDocument(firstHtml);
  const totalPages = Math.min(MAX_INDEX_PAGES, Math.max(1, getTotalPages(firstDoc)));
  let chapters: MirrorChapterLink[] = parseChapterLinks(firstDoc, id);

  if (totalPages > 1) {
    const pages = Array.from({ length: totalPages - 1 }, (_, i) => i + 2);
    const buckets: MirrorChapterLink[][] = new Array(pages.length);
    let cursor = 0;
    const worker = async () => {
      while (cursor < pages.length) {
        const idx = cursor++;
        const html = await fetchHtml(`${ALICE_MIRROR_BASE}/index/${id}/?page=${pages[idx]}`);
        const doc = await loadDocument(html);
        buckets[idx] = parseChapterLinks(doc, id);
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(INDEX_CONCURRENCY, pages.length) }, () => worker())
    );
    for (const bucket of buckets) {
      if (bucket && bucket.length) chapters = chapters.concat(bucket);
    }
  }

  const seen = new Set<string>();
  chapters = chapters.filter((c) => {
    if (seen.has(c.url)) return false;
    seen.add(c.url);
    return true;
  });
  if (chapters.length === 0) throw new Error('[AliceMirror] 目录为空（页面结构可能已变）');
  return { book, chapters, totalPages };
}

export async function fetchMirrorChapter(
  bookId: string,
  chapterId: string
): Promise<{ title: string; content: string }> {
  const id = String(bookId || '').replace(/\D/g, '');
  const cid = String(chapterId || '').replace(/\D/g, '');
  if (!id || !cid) throw new Error('[AliceMirror] 缺少书号或章节号');

  const lines: string[] = [];
  let title = '';
  let sub = 1;
  const visited = new Set<number>([1]);

  for (let guard = 0; guard < MAX_CHAPTER_SUBPAGES; guard++) {
    const url =
      sub === 1
        ? `${ALICE_MIRROR_BASE}/book/${id}/${cid}.html`
        : `${ALICE_MIRROR_BASE}/book/${id}/${cid}_${sub}.html`;
    const html = await fetchHtml(url);
    const doc = await loadDocument(html);

    if (sub === 1) title = text(doc.querySelector('h1')?.textContent);

    const prose = doc.querySelector('#reader-prose .reading-text') || doc.querySelector('.reading-text') || doc.querySelector('#reader-prose');
    if (prose) {
      const ps = Array.from(prose.querySelectorAll('p'));
      if (ps.length) {
        for (const p of ps) {
          const t = text(p.textContent);
          if (t) lines.push(t);
        }
      } else {
        text(prose.textContent).split(/\n+/).forEach((t) => {
          if (t.trim()) lines.push(t.trim());
        });
      }
    }

    const nextHref = doc.querySelector('#linkNext')?.getAttribute('href') || '';
    const m = nextHref.match(new RegExp(`/${cid}_(\\d+)\\.html(?:[?#]|$)`));
    if (!m) break;
    const nextSub = parseInt(m[1], 10);
    if (!nextSub || nextSub <= sub || visited.has(nextSub)) break;
    visited.add(nextSub);
    sub = nextSub;
  }

  const cleaned = cleanChapterLines(lines.map((l) => l.trim())).filter((l) => l.length > 0);
  if (cleaned.length === 0) throw new Error('[AliceMirror] 章节正文为空');
  return { title, content: cleaned.join('\n\n') };
}
