/**
 * 爱丽丝书屋书源喵~（2026-12 复核重写）
 *
 * 旧 HTML 抓取（/search?q=、/novel/xxx.html、/other/chapters）已全部失效，站点改为纯 JSON API：
 *   搜索   GET /api/v1/search/books?q=&page=&page_size=10
 *          → { code:0, data:{ items:[{ id, book_no, title, author_name, synopsis, tags, cover_url, is_finished, chapter_count }], total_pages, max_page, ... } }
 *   目录   GET /api/v1/books/<内部 id>/chapters → { data:[{ chapter_no, chapter_number, display_title, title, is_free, status }] }
 *   正文   POST /api/v1/reader/ticket 换票据 → GET /api/v1/chapters/<chapter_no>
 *          content 为空时解 content_encoded（RC4 变体，见 shared/aliceCrypto.ts）
 *
 * 票据签名与 RC4 解码需要服务端完成，浏览器端只调同源路由 /api/alice：
 *   /api/alice?action=search&q=&page=     → 搜索原始 JSON
 *   /api/alice?action=chapters&id=        → 目录原始 JSON
 *   /api/alice?action=chapter&no=         → { ok, chapter_no, title, content }
 *
 * detailUrl 约定：`https://www.alicesw.com/books/<book_no>?id=<内部 id>`
 * （站点页面用 book_no，但目录接口要内部 id，所以把内部 id 存在 query 里）
 *
 * 排行榜单（2026-12 主站改版后走运营位 JSON API）喵~
 *   榜单页 HTML 已不再内嵌 bl-book 卡片，旧选择器全部失效；主站接口：
 *     GET /api/v1/operations/blocks?placement=ranking
 *     GET /api/v1/operations/blocks/<id>/books?page=&page_size=&period=&guest=1
 *   由同源 /api/alice?action=rankings 在服务端请求并映射成统一条目，失败时回退镜像站旧 HTML：
 *     action=rankings&type=&page=   → 榜单页（rising/hot/serial/new/favorites/words；
 *                                      兼容旧 key total/day/week/month/saves/recommend/complete）
 *     action=mirror-book&id=        → 详情 + 全部章节
 *     action=mirror-chapter&id=&cid=→ 章节正文
 *   镜像书籍的 detailUrl 形如 `https://www.alicesw.cc/book/<id>.html`，
 *   章节 url 形如 `https://www.alicesw.cc/book/<id>/<cid>.html`。
 */
import type { Novel, Chapter } from '../../../types';
import type {
  SourceProvider,
  RankingCapability,
  RankingEntry,
  RankingFetchOptions,
  RankingFilters,
  RankingPageData,
  RankingType,
} from '../shared/types';
import { ALICESW_URL, ALICESW_MIRROR_URL } from '../shared/constants';
import { fetchText, proxifyImage } from '../shared/fetcher';
import { isRelevant } from '../shared/relevance';
import { cleanChapterLines, stripHtmlToLines } from '../shared/textClean';
import { buildAliceDefaultCoverDataUrl } from '../shared/aliceCover';

const API = '/api/alice';

/** 目录里的「第X卷 完）」是分卷标记，不是章节喵~ */
const isVolumeMarker = (title: string): boolean => {
  const t = title.replace(/\s+/g, ' ').trim();
  return t.length <= 12 && /^第[一二三四五六七八九十百千0-9]+卷[\s、]*完[）)]?$/.test(t);
};

const cleanTitle = (title: string): string =>
  (title || '')
    .replace(/^\s*\d+\s*[\.\、\:\：\)\]]\s*/, '')
    .replace(/^\s*\d+\s+/, '')
    .replace(/^《\s*/, '')
    .replace(/\s*》$/, '')
    .trim();

const coverUrlOf = (raw: string): string => {
  const s = (raw || '').trim();
  if (!s) return '';
  // /api/v1/media/<hash> → CDN 缩略图（321cdn 在 proxifyImage 白名单里，直接可用）
  const m = s.match(/\/api\/v1\/media\/([A-Za-z0-9_\-]+)$/);
  if (m) return proxifyImage(`https://img.321cdn.com/api/v1/media/t/256/${m[1]}`);
  return proxifyImage(s.startsWith('http') ? s : `${ALICESW_URL}${s.startsWith('/') ? '' : '/'}${s}`);
};

const fetchJson = async (path: string): Promise<any> => {
  const text = await fetchText(`${API}${path}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`[AliceSw] 接口返回不是 JSON: ${text.slice(0, 60)}`);
  }
};

const statusFromLabel = (label: string): Novel['status'] => {
  const s = (label || '').trim();
  if (/完結|完结|completed|finished/i.test(s)) return 'Completed';
  if (/連載|连载|serial|ongoing/i.test(s)) return 'Serializing';
  return 'Unknown';
};

/** 正整数字段（章节数/字数）：缺失或 <=0 时返回 undefined 喵~ */
const positiveInt = (v: unknown): number | undefined => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
};

/** 非负整数字段（阅读/收藏）：0 也保留喵~ */
const nonNegativeInt = (v: unknown): number | undefined => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined;
};

/** 爱丽丝书屋排行榜单（主站运营位 JSON API 2026-12 改版；标签统一简体） */
const RANK_TYPES: RankingType[] = [
  { key: 'rising', label: '飙升榜' },
  { key: 'hot', label: '热度榜' },
  { key: 'serial', label: '连载榜' },
  { key: 'new', label: '新书榜' },
  { key: 'favorites', label: '收藏榜' },
  { key: 'words', label: '字数榜' },
];

/** 筛选项缓存（按榜单 key；失败不缓存，下次访问自动重试） */
const rankFiltersCache = new Map<string, Promise<RankingFilters>>();

const toOptions = (raw: any): { key: string; label: string }[] =>
  (Array.isArray(raw) ? raw : [])
    .map((x: any) => ({ key: String(x?.key ?? '').trim(), label: String(x?.label ?? '').trim() }))
    .filter((x: { key: string; label: string }) => x.key && x.label);

const rankings: RankingCapability = {
  types: RANK_TYPES,
  fetchPage: async (type: string, page: number, options?: RankingFetchOptions): Promise<RankingPageData> => {
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const qs = new URLSearchParams({ action: 'rankings', type, page: String(safePage) });
    const period = String(options?.period ?? '').trim();
    const category = String(options?.category ?? '').trim();
    if (period) qs.set('period', period);
    if (category) qs.set('category', category);
    const json = await fetchJson(`?${qs.toString()}`);
    if (json && json.ok === false) throw new Error(String(json.error || '[AliceSw] 榜单加载失败'));
    const rawEntries: any[] = Array.isArray(json?.entries) ? json.entries : [];
    const entries: RankingEntry[] = [];
    rawEntries.forEach((raw, i) => {
      const bookId = String(raw?.bookId ?? '').trim();
      const title = cleanTitle(String(raw?.title ?? ''));
      if (!bookId || !title) return;
      const detailUrl = String(raw?.detailUrl || `${ALICESW_MIRROR_URL}/book/${bookId}.html`);
      const statusLabel = String(raw?.statusLabel ?? '').trim();
      entries.push({
        rank: Number(raw?.rank) || i + 1,
        novel: {
          id: detailUrl,
          title,
          author: String(raw?.author ?? '').trim() || '未知',
          description: String(raw?.description ?? '').trim(),
          coverUrl: coverUrlOf(String(raw?.cover ?? '')) || buildAliceDefaultCoverDataUrl(title, bookId),
          tags: Array.isArray(raw?.tags) ? raw.tags.slice(0, 6).map(String) : [],
          status: statusFromLabel(statusLabel),
          detailUrl,
          chapters: [],
          sourceName: '爱丽丝书屋',
        },
        statusLabel,
        words: String(raw?.words ?? '').trim(),
        metric: String(raw?.metric ?? '').trim(),
        updatedAt: String(raw?.updatedAt ?? '').trim(),
      });
    });
    // 空结果（某分类下暂无上榜作品 / 页码超出范围）是合法响应，交给 UI 显示空态
    return {
      entries,
      page: Number(json?.page) || safePage,
      totalPages: Math.max(1, Number(json?.totalPages) || 1),
      period: typeof json?.period === 'string' && json.period ? json.period : undefined,
      description: typeof json?.description === 'string' && json.description ? json.description : undefined,
      updatedText: typeof json?.updatedText === 'string' && json.updatedText ? json.updatedText : undefined,
    };
  },
  getFilters: (type: string): Promise<RankingFilters> => {
    const key = String(type || '').toLowerCase();
    let p = rankFiltersCache.get(key);
    if (!p) {
      p = fetchJson(`?action=rank_filters&type=${encodeURIComponent(type)}`).then((json) => {
        if (json && json.ok === false) throw new Error(String(json.error || '[AliceSw] 榜单筛选项加载失败'));
        const periods = toOptions(json?.periods);
        const defaultPeriod = String(json?.period ?? '').trim();
        return {
          defaultPeriod: periods.some((x) => x.key === defaultPeriod) ? defaultPeriod : periods[0]?.key ?? '',
          periods,
          categories: toOptions(json?.categories),
        };
      });
      p.catch(() => {
        if (rankFiltersCache.get(key) === p) rankFiltersCache.delete(key);
      });
      rankFiltersCache.set(key, p);
    }
    return p;
  },
};

export const aliceswProvider: SourceProvider = {
  key: 'alicesw',
  name: '爱丽丝书屋',
  baseUrl: ALICESW_URL,
  search: async (keyword: string): Promise<Novel[]> => {
    console.log(`[AliceSw] Searching for: ${keyword}喵~`);

    // 搜索接口单页 10 条，并发抓 1~3 页（与旧版一致）喵~
    const pageResults = await Promise.all([1, 2, 3].map(async (page) => {
      try {
        const json = await fetchJson(`?action=search&q=${encodeURIComponent(keyword)}&page=${page}`);
        const data = json?.data || {};
        const items: any[] = Array.isArray(data.items) ? data.items : [];
        const totalPages = Number(data.total_pages ?? data.max_page ?? 1);
        return { page, items, more: items.length >= 10 && page < totalPages };
      } catch (e) {
        console.warn(`[AliceSw] page ${page} failed: ${e}`);
        return { page, items: [] as any[], more: false };
      }
    }));

    const results: Novel[] = [];
    const seen = new Set<string>();
    for (const pr of pageResults.sort((a, b) => a.page - b.page)) {
      for (const item of pr.items) {
        const internalId = String(item?.id ?? '').trim();
        const bookNo = String(item?.book_no ?? '').trim();
        const rawTitle = String(item?.title ?? '').trim();
        const title = cleanTitle(rawTitle);
        if (!internalId || !title) continue;

        const author = String(item?.author_name ?? item?.original_author ?? '').trim() || '未知';
        const detailUrl = `${ALICESW_URL}/books/${bookNo || internalId}?id=${encodeURIComponent(internalId)}`;
        if (seen.has(detailUrl)) continue;
        if (!isRelevant(title, author, keyword)) continue;
        seen.add(detailUrl);

        results.push({
          id: detailUrl,
          title,
          author,
          description: String(item?.synopsis ?? '').trim(),
          coverUrl: coverUrlOf(String(item?.cover_url ?? '')) || buildAliceDefaultCoverDataUrl(title, bookNo || internalId),
          tags: Array.isArray(item?.tags) ? item.tags.slice(0, 8).map(String) : [],
          status: item?.is_finished === true ? 'Completed' : item?.is_finished === false ? 'Serializing' : 'Unknown',
          detailUrl,
          chapters: [],
          sourceName: '爱丽丝书屋',
          // 搜索接口自带的统计信息：章节数 / 字数 / 最后更新 / 人气 / 收藏，卡片上直接展示喵~
          chapterCount: positiveInt(item?.chapter_count),
          wordCount: positiveInt(item?.word_count),
          lastChapterAt: String(item?.last_chapter_at ?? '').trim() || undefined,
          updatedAt: String(item?.updated_at ?? '').trim() || undefined,
          viewCount: nonNegativeInt(item?.view_count),
          favoriteCount: nonNegativeInt(item?.favorite_count),
        });
      }
      if (!pr.more) break;
    }

    console.log(`[AliceSw] Total search results: ${results.length}喵~`);
    return results;
  },
  getDetails: async (novel: Novel): Promise<Novel> => {
    // 镜像站（alicesw.cc）书籍：服务端抓目录，返回全部章节喵~
    const mirrorMatch = (novel.detailUrl || '').match(/alicesw\.cc\/book\/(\d+)\.html/);
    if (mirrorMatch) {
      const bookId = mirrorMatch[1];
      const json = await fetchJson(`?action=mirror-book&id=${bookId}`);
      const list: any[] = Array.isArray(json?.chapters) ? json.chapters : [];
      const chapters: Chapter[] = [];
      const seenUrls = new Set<string>();
      list.forEach((c: any) => {
        const url = String(c?.url ?? '').trim();
        const title = String(c?.title ?? '').trim();
        if (!url || !title || seenUrls.has(url)) return;
        seenUrls.add(url);
        chapters.push({ number: chapters.length + 1, title, url });
      });
      if (chapters.length === 0) throw new Error('[AliceSw] 镜像目录为空');
      const book = json?.book || {};
      return {
        ...novel,
        title: novel.title || String(book.title ?? '').trim(),
        author: novel.author && novel.author !== '未知' ? novel.author : String(book.author ?? '').trim() || '未知',
        description: novel.description || String(book.description ?? '').trim(),
        coverUrl: novel.coverUrl || coverUrlOf(String(book.cover ?? '')) || buildAliceDefaultCoverDataUrl(novel.title || String(book.title ?? ''), bookId),
        tags: novel.tags && novel.tags.length ? novel.tags : Array.isArray(book.tags) ? book.tags.slice(0, 6).map(String) : [],
        status: novel.status !== 'Unknown' ? novel.status : statusFromLabel(String(book.statusLabel ?? '')),
        chapters,
      };
    }

    let internalId = '';
    try {
      const u = new URL(novel.detailUrl);
      internalId = u.searchParams.get('id') || '';
      if (!internalId) {
        const m = u.pathname.match(/\/(\d+)/);
        internalId = m ? m[1] : '';
      }
    } catch {
      internalId = '';
    }
    if (!internalId) throw new Error('[AliceSw] 详情链接里没有内部书号');

    const json = await fetchJson(`?action=chapters&id=${encodeURIComponent(internalId)}`);
    const list: any[] = Array.isArray(json?.data) ? json.data : [];

    const chapters: Chapter[] = [];
    const seen = new Set<string>();
    list.forEach((c: any) => {
      const chapterNo = String(c?.chapter_no ?? '').trim();
      const title = String(c?.display_title ?? c?.title ?? '').trim();
      if (!chapterNo || !title) return;
      if (c?.status && c.status !== 'published') return;
      if (isVolumeMarker(title)) return;
      if (seen.has(chapterNo)) return;
      seen.add(chapterNo);
      chapters.push({
        number: chapters.length + 1,
        title,
        url: `${ALICESW_URL}/read/${chapterNo}`,
      });
    });

    if (chapters.length === 0) throw new Error('[AliceSw] 目录为空');
    return { ...novel, chapters };
  },
  getChapterContent: async (chapter: Chapter): Promise<string> => {
    // 镜像站章节：服务端抓取并合并同一章的分页（_2.html/_3.html…）喵~
    const mirror = (chapter.url || '').match(/alicesw\.cc\/book\/(\d+)\/(\d+)(?:_\d+)?\.html/);
    if (mirror) {
      const json = await fetchJson(`?action=mirror-chapter&id=${mirror[1]}&cid=${mirror[2]}`);
      const raw = typeof json?.content === 'string' ? json.content : '';
      if (!raw) throw new Error('[AliceSw] 镜像章节正文为空');
      // 镜像正文已是纯文本；万一带了 HTML 标签，先剥干净再入库喵~
      const content = /<\/?[a-z][^>]*>/i.test(raw) ? stripHtmlToLines(raw).join('\n\n') : raw;
      return content;
    }

    const m = (chapter.url || '').match(/\/read\/(\d+)/) || (chapter.url || '').match(/\/(\d+)(?:\.html)?$/);
    const chapterNo = m?.[1];
    if (!chapterNo) throw new Error('[AliceSw] 章节链接里没有章节号');

    const json = await fetchJson(`?action=chapter&no=${chapterNo}`);
    const raw = typeof json?.content === 'string' ? json.content : '';
    if (!raw) throw new Error('[AliceSw] 章节正文为空');

    // 主站接口返回的是 HTML（<p>…</p><p><img src="/api/v1/media/…"></p>），
    // 先剥标签 + 丢图片段落，再走通用残渣清洗喵~
    const plain = stripHtmlToLines(raw);
    const lines = cleanChapterLines(plain)
      .map(l => l.trim())
      .filter(l => l.length > 0 && !/^(爱丽丝书屋|alicesw\.com|www\.alicesw\.com)$/i.test(l));
    return lines.join('\n\n');
  },
  rankings,
};
