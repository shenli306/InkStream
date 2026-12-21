/**
 * 笔趣阁(GUI) 书源喵~（2026-12 复核重写）
 *
 * 旧站 www.bqgicq.cc 已失效（/s?q= 只剩 SPA 壳、/user/search.html 404）。
 * 现在站点搜索/详情/目录/正文全部走 apibi.cc 的 JSON 接口，由同源 Next 路由 /api/bqg 桥接
 * （AES 令牌 enaes 需要 node:crypto，不能放浏览器端）：
 *   /api/bqg?action=search&q=       → [{ id, title, author, intro }]
 *   /api/bqg?action=book&id=        → { id, title, sortname, author, full, intro, ... }
 *   /api/bqg?action=booklist&id=    → { list: [章节标题...] }（chapterid = 下标 + 1）
 *   /api/bqg?action=chapter&id=&cid=→ { id, chapterid, title, chaptername, txt, ... }
 *
 * 封面：https://www.bqg360.cc/bookimg/{id/1000 向下取整}/{id}.jpg
 */
import type { Novel, Chapter } from '../../../types';
import type { SourceProvider } from '../shared/types';
import { BQGUI_URL, BQGUI_COVER_BASE } from '../shared/constants';
import { fetchText, proxifyImage } from '../shared/fetcher';
import { isRelevant } from '../shared/relevance';
import { cleanChapterLines } from '../shared/textClean';

const API = '/api/bqg';

const coverUrlOf = (id: string | number): string => {
  const n = Number(id);
  if (!Number.isFinite(n) || n <= 0) return '';
  return proxifyImage(`${BQGUI_COVER_BASE}/bookimg/${Math.floor(n / 1000)}/${n}.jpg`);
};

/** 从 detailUrl / 章节 url 里取数字（`.../book/40690`、`.../chapter/40690/12`）喵~ */
const parseIds = (url: string): { bookId: string; chapterId: string } => {
  const bookMatch = (url || '').match(/\/book\/(\d+)/);
  const chapMatch = (url || '').match(/\/chapter\/(\d+)\/(\d+)/);
  return {
    bookId: chapMatch?.[1] || bookMatch?.[1] || '',
    chapterId: chapMatch?.[2] || '',
  };
};

const cleanStatus = (full: string): Novel['status'] => {
  const t = (full || '').trim();
  if (/完[结本]|已完/.test(t)) return 'Completed';
  if (/连载/.test(t)) return 'Serializing';
  return 'Unknown';
};

const fetchJson = async (path: string): Promise<any> => {
  const text = await fetchText(`${API}${path}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`[bqgui] 接口返回不是 JSON: ${text.slice(0, 60)}`);
  }
};

/**
 * apibi 的 txt 里混着站群广告行（实测样本）：
 *   「更*多`精;彩小*说尽|在．０１bz．第一;*小说*站」（章首）
 *   「downloadchmdepilernow:（结尾英文忽略即可）」（章尾 / 半空行粘连）
 *   「thisfilewassavedusingueredversionofchmdepiler.」
 * 只按整行形态匹配，不碰正文里偶发的 * ** 等噪声喵~
 */
const AD_LINE_RES: RegExp[] = [
  /０１\s*bz|01\s*bz/i,
  /精[;*`]?彩小[;*]?说/,
  /第一[;*]?小说[;*]?站/,
  /download\s*chmdepiler/i,
  /saved\s*using.*chmdepiler/i,
  /https?:\/\/|www\.[a-z0-9-]+\.[a-z]{2,}/i,
];

const cleanChapterText = (txt: string): string => {
  const lines = cleanChapterLines((txt || '').split(/\r?\n/))
    .map(l => l.trim())
    .filter(l => l.length > 0 && !AD_LINE_RES.some(re => re.test(l)));
  return lines.join('\n\n');
};

export const bqguiProvider: SourceProvider = {
  key: 'bqgui',
  name: '笔趣阁(GUI)',
  baseUrl: BQGUI_URL,
  search: async (keyword: string): Promise<Novel[]> => {
    console.log(`[bqgui] Searching for: ${keyword}喵~`);
    const json = await fetchJson(`?action=search&q=${encodeURIComponent(keyword)}`);
    const list: any[] = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
    const results: Novel[] = [];

    list.forEach((entry: any) => {
      const id = String(entry?.id ?? '').trim();
      const title = String(entry?.title ?? '').trim();
      if (!id || !title) return;
      const author = String(entry?.author ?? '').trim() || '未知';
      if (!isRelevant(title, author, keyword)) return;

      results.push({
        id: `${BQGUI_URL}/book/${id}`,
        title,
        author,
        description: String(entry?.intro ?? '').trim(),
        coverUrl: coverUrlOf(id),
        tags: [],
        status: 'Unknown',
        detailUrl: `${BQGUI_URL}/book/${id}`,
        chapters: [],
        sourceName: '笔趣阁(GUI)',
      });
    });

    return results;
  },
  getDetails: async (novel: Novel): Promise<Novel> => {
    const { bookId } = parseIds(novel.detailUrl);
    if (!bookId) throw new Error('[bqgui] 详情链接里没有书号');

    const [book, booklist] = await Promise.all([
      fetchJson(`?action=book&id=${bookId}`),
      fetchJson(`?action=booklist&id=${bookId}`),
    ]);

    if (book?.title) novel.title = String(book.title).trim();
    if (book?.author) novel.author = String(book.author).trim();
    if (book?.intro) novel.description = String(book.intro).trim();
    if (book?.full) novel.status = cleanStatus(String(book.full));
    if (book?.sortname) novel.tags = [String(book.sortname).trim()].filter(Boolean);
    novel.coverUrl = coverUrlOf(bookId);

    const list: unknown[] = Array.isArray(booklist?.list) ? booklist.list : [];
    const chapters: Chapter[] = list.map((rawTitle, idx) => ({
      number: idx + 1,
      title: String(rawTitle || '').trim() || `第${idx + 1}章`,
      url: `${BQGUI_URL}/chapter/${bookId}/${idx + 1}`,
    }));

    if (chapters.length === 0) throw new Error('[bqgui] 目录为空');
    return { ...novel, detailUrl: `${BQGUI_URL}/book/${bookId}`, chapters };
  },
  getChapterContent: async (chapter: Chapter): Promise<string> => {
    const { bookId, chapterId } = parseIds(chapter.url || '');
    if (!bookId || !chapterId) throw new Error('[bqgui] 章节链接里没有书号/章节号');

    const json = await fetchJson(`?action=chapter&id=${bookId}&cid=${chapterId}`);
    const txt = typeof json?.txt === 'string' ? json.txt : '';
    const content = cleanChapterText(txt);
    if (!content) throw new Error('[bqgui] 章节正文为空');
    return content;
  },
};
