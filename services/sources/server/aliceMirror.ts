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
import { cleanChapterLines, stripHtmlToLines } from '../shared/textClean';

export const ALICE_MIRROR_BASE = 'https://www.alicesw.cc';

/**
 * 镜像站对数据中心出口（Vercel 等）会间歇性返回 503/403，本机出口则正常。
 * 所以按「主机回退 + 重试退避 + Cookie 回带」的方式抓，主机按可达性依次尝试：
 * www.alicesw.cc → alicesw.cc（301 到 www）→ www.alicesw.com（主站，同一套 HTML 结构）。
 */
const ALICE_MIRROR_HOSTS: string[] = [
  'https://www.alicesw.cc',
  'https://alicesw.cc',
  'https://www.alicesw.com',
];

/** 从镜像站响应里拿到的 Cookie 回带，避免被限流/风控拦 */
const cookieJar = new Map<string, string>();

/** 记住最近一次成功可用的主机，下次优先试它（数据中心出口常对单一主机限流） */
let preferredHostIndex = 0;

function keepCookies(res: Response): void {
  const list =
    typeof (res.headers as any).getSetCookie === 'function'
      ? (res.headers as any).getSetCookie()
      : [res.headers.get('set-cookie')].filter((v): v is string => !!v);
  for (const raw of list) {
    const first = raw.split(';')[0] || '';
    const eq = first.indexOf('=');
    if (eq > 0) cookieJar.set(first.slice(0, eq).trim(), first.slice(eq + 1).trim());
  }
}

function cookieHeader(): string {
  return Array.from(cookieJar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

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
const TIMEOUT_MS = 8000;
const INDEX_CONCURRENCY = 5;
const MAX_INDEX_PAGES = 600;
const MAX_CHAPTER_SUBPAGES = 30;

async function fetchHtml(pathAndQuery: string): Promise<string> {
  const rotated = ALICE_MIRROR_HOSTS.map((_, i) => i)
    .sort((a, b) => {
      const da = Math.abs(a - preferredHostIndex);
      const db = Math.abs(b - preferredHostIndex);
      return da - db;
    })
    .map((i) => `${ALICE_MIRROR_HOSTS[i]}${pathAndQuery}`);
  const headers: Record<string, string> = {
    'User-Agent': DESKTOP_UA,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9',
    Referer: `${ALICE_MIRROR_BASE}/`,
  };
  const cookie = cookieHeader();
  if (cookie) headers.Cookie = cookie;

  const failures: string[] = [];
  for (let round = 0; round < 2; round++) {
    for (const url of rotated) {
      const hostIndex = ALICE_MIRROR_HOSTS.findIndex((h) => url.startsWith(h));
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
      try {
        const res = await fetch(url, {
          headers,
          signal: ctl.signal,
          cache: 'no-store',
          redirect: 'follow',
        });
        if (!res.ok) {
          keepCookies(res);
          failures.push(`${url.replace(/^https?:\/\//, '')} → HTTP ${res.status}`);
          continue;
        }
        keepCookies(res);
        const html = await res.text();
        if (!html || html.length < 200) {
          failures.push(`${url.replace(/^https?:\/\//, '')} → 空响应体`);
          continue;
        }
        if (hostIndex >= 0) preferredHostIndex = hostIndex;
        return html;
      } catch (e: any) {
        failures.push(`${url.replace(/^https?:\/\//, '')} → ${e?.message || e}`);
      } finally {
        clearTimeout(timer);
      }
    }
    if (round < 2) await new Promise((r) => setTimeout(r, 400 * (round + 1)));
  }
  throw new Error(`[AliceMirror] 抓取失败 ${pathAndQuery}：${failures.join('；')}`);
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
  const html = await fetchHtml(`/rank/?type=${safeType}&page=${safePage}`);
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

  const detailHtml = await fetchHtml(`/book/${id}.html`);
  const detailDoc = await loadDocument(detailHtml);
  const book = parseBookInfo(detailDoc, id);

  const firstHtml = await fetchHtml(`/index/${id}/?page=1`);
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
        await new Promise((r) => setTimeout(r, 120)); // 错开抓取，避免被镜像站风控按 IP 限流
        const html = await fetchHtml(`/index/${id}/?page=${pages[idx]}`);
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
    const path =
      sub === 1
        ? `/book/${id}/${cid}.html`
        : `/book/${id}/${cid}_${sub}.html`;
    const html = await fetchHtml(path);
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

  // 镜像页有时把正文当「文本」吐出，textContent 里会留下字面量 <p><img …></p>；
  // 检测到标签就整段按 HTML 剥一遍喵~
  const joined = lines.map((l) => l.trim()).filter((l) => l.length > 0).join('\n');
  const plain = /<\/?[a-z][^>]*>/i.test(joined) ? stripHtmlToLines(joined) : joined.split('\n');
  const cleaned = cleanChapterLines(plain.map((l) => l.trim())).filter((l) => l.length > 0);
  if (cleaned.length === 0) throw new Error('[AliceMirror] 章节正文为空');
  return { title, content: cleaned.join('\n\n') };
}
