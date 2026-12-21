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
 */
import type { Novel, Chapter } from '../../../types';
import type { SourceProvider } from '../shared/types';
import { ALICESW_URL } from '../shared/constants';
import { fetchText, proxifyImage } from '../shared/fetcher';
import { isRelevant } from '../shared/relevance';
import { cleanChapterLines } from '../shared/textClean';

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
          coverUrl: coverUrlOf(String(item?.cover_url ?? '')),
          tags: Array.isArray(item?.tags) ? item.tags.slice(0, 8).map(String) : [],
          status: item?.is_finished === true ? 'Completed' : item?.is_finished === false ? 'Serializing' : 'Unknown',
          detailUrl,
          chapters: [],
          sourceName: '爱丽丝书屋',
        });
      }
      if (!pr.more) break;
    }

    console.log(`[AliceSw] Total search results: ${results.length}喵~`);
    return results;
  },
  getDetails: async (novel: Novel): Promise<Novel> => {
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
    const m = (chapter.url || '').match(/\/read\/(\d+)/) || (chapter.url || '').match(/\/(\d+)(?:\.html)?$/);
    const chapterNo = m?.[1];
    if (!chapterNo) throw new Error('[AliceSw] 章节链接里没有章节号');

    const json = await fetchJson(`?action=chapter&no=${chapterNo}`);
    const content = typeof json?.content === 'string' ? json.content : '';
    if (!content) throw new Error('[AliceSw] 章节正文为空');

    const lines = cleanChapterLines(content.split(/\r?\n/))
      .map(l => l.trim())
      .filter(l => l.length > 0 && !/^(爱丽丝书屋|alicesw\.com|www\.alicesw\.com)$/i.test(l));
    return lines.join('\n\n');
  },
};
