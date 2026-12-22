/**
 * 爱丽丝书屋主站排行榜（JSON API）服务端解析喵~
 *
 * 2026-12 主站榜单已改版为 Next.js 页面 + 运营位接口（镜像站 alicesw.cc 的 /rank/ 在 Vercel 出口被 403/503 限流，
 * 且主站页面 HTML 已不再包含 bl-book 卡片，旧 HTML 解析全部失效）：
 *   榜单块列表  GET /api/v1/operations/blocks?placement=ranking
 *               → { data:[{ id, title, source, period, periods, item_count, sort_order, is_active }] }
 *   榜单书籍    GET /api/v1/operations/blocks/<blockId>/books?page=&page_size=&period=&guest=1
 *               → { data:{ books:[{ id, book_no, title, author:{ pen_name } | original_author, status,
 *                                   synopsis, tags:[{ name }], cover_url, word_count, view_count,
 *                                   favorite_count, last_chapter_at, updated_at }], page, page_size, period, total, total_pages } }
 *
 * 返回结构与镜像站解析（aliceMirror.ts 的 MirrorRankEntry）保持一致，路由层可无缝回退。
 */
import type { MirrorRankEntry } from './aliceMirror';

const ALICE_BASE = 'https://www.alicesw.com';
const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const TIMEOUT_MS = 8000;
const PAGE_SIZE = 12;
const BLOCKS_TTL_MS = 60_000;

/**
 * 榜单定义（与前端 providers/alicesw.ts 的 RANK_TYPES 对应）。
 * blockId 仅在主站接口缺 title 时兜底匹配用。
 */
export const ALICE_MAIN_RANK_KEYS: ReadonlyArray<{
  key: string;
  label: string;
  title: string;
  blockId: number;
}> = [
  { key: 'rising', label: '飙升榜', title: '飙升榜', blockId: 20 },
  { key: 'hot', label: '热度榜', title: '热度榜', blockId: 18 },
  { key: 'serial', label: '连载榜', title: '连载榜', blockId: 25 },
  { key: 'new', label: '新书榜', title: '新书榜', blockId: 19 },
  { key: 'favorites', label: '收藏榜', title: '收藏榜', blockId: 21 },
  { key: 'words', label: '字数榜', title: '字数榜', blockId: 22 },
];

/** 兼容镜像站时代的旧 key（total/saves/recommend/complete/day/week/month） */
const LEGACY_ALIASES: Record<string, { key: string; period?: string }> = {
  total: { key: 'favorites' },
  saves: { key: 'favorites' },
  complete: { key: 'favorites' },
  recommend: { key: 'hot' },
  day: { key: 'hot', period: 'day' },
  week: { key: 'hot', period: 'week' },
  month: { key: 'hot', period: 'month' },
};

export interface AliceMainRankBlock {
  id: number;
  title: string;
  source: string;
  period: string;
  periods: string[];
  item_count: number;
  sort_order: number;
  is_active: boolean;
}

interface BlocksCache {
  blocks: AliceMainRankBlock[];
  at: number;
}
let blocksCache: BlocksCache | null = null;

const text = (v: unknown): string =>
  String(v ?? '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** ISO 时间 → 北京时间 `YYYY-MM-DD HH:mm`（与旧榜单「更新於 2026-12-21 10:42」同格式） */
export function formatShanghaiTime(iso: string): string {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '';
  const d = new Date(t + 8 * 3600 * 1000);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

/** 字数文案（与镜像站一致：万字保留 1 位小数） */
export function formatWords(count: unknown): string {
  const n = Number(count);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 10000) return `${(n / 10000).toFixed(1)}万字`;
  return `${Math.round(n)}字`;
}

const formatCount = (n: unknown): string => {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v) || v <= 0) return '';
  return v.toLocaleString('en-US');
};

const statusLabelOf = (raw: unknown): string => {
  const s = text(raw).toLowerCase();
  if (s === 'completed' || s === 'finished') return '已完结';
  if (s === 'published' || s === 'serializing' || s === 'ongoing') return '连载中';
  return '';
};

const authorOf = (book: any): string => {
  const pen = text(book?.author?.pen_name);
  if (pen) return pen;
  return text(book?.original_author) || text(book?.author_name) || text(book?.author?.display_name) || '未知';
};

const tagsOf = (book: any): string[] => {
  const raw = Array.isArray(book?.tags) ? book.tags : [];
  const out: string[] = [];
  for (const t of raw) {
    const name = typeof t === 'string' ? text(t) : text(t?.name);
    if (name && !out.includes(name)) out.push(name);
    if (out.length >= 8) break;
  }
  return out;
};

function coverOf(raw: unknown): string {
  const s = text(raw);
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  return `${ALICE_BASE}${s.startsWith('/') ? '' : '/'}${s}`;
}

/** 单本书 JSON → MirrorRankEntry（rank 由页码与站内序号推导） */
export function mapRankBook(book: any, page: number, index: number): MirrorRankEntry | null {
  const id = text(book?.id);
  if (!id) return null;
  const title = text(book?.title);
  if (!title) return null;

  const bookNo = text(book?.book_no) || id;
  const detailUrl = `${ALICE_BASE}/books/${encodeURIComponent(bookNo)}?id=${encodeURIComponent(id)}`;
  const synopsis = text(book?.synopsis);
  const description = synopsis.length > 300 ? `${synopsis.slice(0, 300)}…` : synopsis;
  const statusLabel = statusLabelOf(book?.status);
  const viewMetric = formatCount(book?.view_count);
  const favMetric = formatCount(book?.favorite_count);
  const metric = viewMetric ? `阅读 ${viewMetric}` : favMetric ? `收藏 ${favMetric}` : '';
  const updated = formatShanghaiTime(text(book?.last_chapter_at) || text(book?.updated_at));

  return {
    rank: (Math.max(1, page) - 1) * PAGE_SIZE + index + 1,
    bookId: id,
    title,
    author: authorOf(book),
    statusLabel,
    words: formatWords(book?.word_count),
    description,
    tags: tagsOf(book),
    cover: coverOf(book?.cover_url),
    updatedAt: updated ? `更新于 ${updated}` : '',
    metric,
    detailUrl,
  };
}

/** type → 榜单块 + 生效周期 */
export function resolveRankBlock(
  type: string,
  blocks: AliceMainRankBlock[],
  periodOverride?: string
): { key: string; block: AliceMainRankBlock; period: string } | null {
  const rawType = text(type).toLowerCase() || 'hot';
  const active = blocks.filter((b) => b && b.is_active !== false);

  // 1) 直接传运营位数字 id
  if (/^\d+$/.test(rawType)) {
    const byId = active.find((b) => Number(b.id) === Number(rawType));
    if (byId) {
      const key = ALICE_MAIN_RANK_KEYS.find((k) => k.blockId === byId.id)?.key || String(byId.id);
      return { key, block: byId, period: pickPeriod(byId, periodOverride) };
    }
  }

  const def = ALICE_MAIN_RANK_KEYS.find((k) => k.key === rawType);
  const alias = LEGACY_ALIASES[rawType];
  const targetKey = def ? def.key : alias ? alias.key : 'hot';
  const targetDef = ALICE_MAIN_RANK_KEYS.find((k) => k.key === targetKey)!;

  // 2) 按标题匹配（连载榜与热度榜 source 同为 hot，不能按 source 区分）
  const byTitle =
    active.find((b) => text(b.title) === targetDef.title) ||
    active.find((b) => text(b.title).replace(/榜单?$/, '') === targetDef.title.replace(/榜$/, ''));
  // 3) 按已知运营位 id 兜底
  const block = byTitle || active.find((b) => Number(b.id) === targetDef.blockId) || null;
  if (!block) return null;

  const preferred = alias?.period || targetDef.key;
  return { key: targetKey, block, period: pickPeriod(block, periodOverride || preferred) };
}

function pickPeriod(block: AliceMainRankBlock, wanted?: string): string {
  const periods = Array.isArray(block.periods) ? block.periods : [];
  const w = text(wanted);
  if (w && periods.includes(w)) return w;
  const own = text(block.period);
  if (own) return own;
  // 字数榜 periods 为空：不传 period
  return '';
}

async function fetchJsonWithTimeout(url: string): Promise<any> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': DESKTOP_UA,
        Referer: `${ALICE_BASE}/rankings`,
      },
      signal: controller.signal,
      cache: 'no-store',
    });
    const body = await res.text();
    if (!res.ok) {
      throw new Error(`[AliceMain] HTTP ${res.status} for ${url.replace(ALICE_BASE, '')}`);
    }
    try {
      return JSON.parse(body);
    } catch {
      throw new Error(`[AliceMain] 非 JSON 响应 for ${url.replace(ALICE_BASE, '')}: ${body.slice(0, 60)}`);
    }
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function fetchMainRankBlocks(force = false): Promise<AliceMainRankBlock[]> {
  if (!force && blocksCache && Date.now() - blocksCache.at < BLOCKS_TTL_MS) {
    return blocksCache.blocks;
  }
  const json = await fetchJsonWithTimeout(`${ALICE_BASE}/api/v1/operations/blocks?placement=ranking`);
  const list: any[] = Array.isArray(json?.data) ? json.data : [];
  const blocks: AliceMainRankBlock[] = list
    .filter((b) => b && b.id != null)
    .map((b) => ({
      id: Number(b.id),
      title: text(b.title),
      source: text(b.source),
      period: text(b.period),
      periods: Array.isArray(b.periods) ? b.periods.map(String) : [],
      item_count: Number(b.item_count) || 0,
      sort_order: Number(b.sort_order) || 0,
      is_active: b.is_active !== false,
    }));
  if (blocks.length === 0) throw new Error('[AliceMain] 榜单块列表为空');
  blocksCache = { blocks, at: Date.now() };
  return blocks;
}

export async function fetchMainRankings(
  type: string,
  page: number,
  period?: string
): Promise<{ type: string; page: number; totalPages: number; entries: MirrorRankEntry[] }> {
  const safePage = Math.max(1, Math.floor(Number(page) || 1));
  const blocks = await fetchMainRankBlocks();
  const resolved = resolveRankBlock(type, blocks, period);
  if (!resolved) {
    throw new Error(`[AliceMain] 未找到榜单运营位：${type}`);
  }
  const { block, period: periodVal } = resolved;
  const qs = new URLSearchParams({
    page: String(safePage),
    page_size: String(PAGE_SIZE),
  });
  if (periodVal) qs.set('period', periodVal);
  qs.set('guest', '1');

  const json = await fetchJsonWithTimeout(
    `${ALICE_BASE}/api/v1/operations/blocks/${block.id}/books?${qs.toString()}`
  );
  const data = json?.data || {};
  const books: any[] = Array.isArray(data.books) ? data.books : [];
  const entries: MirrorRankEntry[] = [];
  books.forEach((book, i) => {
    const entry = mapRankBook(book, safePage, i);
    if (entry) entries.push(entry);
  });
  if (entries.length === 0) {
    throw new Error(`[AliceMain] 榜单「${block.title || block.id}」第 ${safePage} 页没有数据`);
  }
  const totalPages = Math.max(1, Math.floor(Number(data.total_pages ?? data.totalPages) || safePage));
  return {
    type: resolved.key,
    page: safePage,
    totalPages: Math.max(totalPages, safePage),
    entries,
  };
}
