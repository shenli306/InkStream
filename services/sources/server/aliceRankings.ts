/**
 * 爱丽丝书屋主站排行榜（JSON API）服务端解析喵~
 *
 * 2026-12 主站榜单已改版为 Next.js 页面 + 运营位接口（镜像站 alicesw.cc 的 /rank/ 是旧站数据，
 * 和主站榜单不是同一份，已不再作为回退——回退只会让用户看到「和网站不一样」的榜单）：
 *   榜单块列表  GET /api/v1/operations/blocks?placement=ranking
 *               → { data:[{ id, title, source, period, periods, item_count, sort_order, is_active }] }
 *   榜单书籍    GET /api/v1/operations/blocks/<blockId>/books?page=&page_size=&period=&zh=hans
 *               → { data:{ books:[{ id, book_no, title, author:{ pen_name } | original_author, status,
 *                                   synopsis, tags:[{ name }], cover_url, word_count, view_count,
 *                                   favorite_count, last_chapter_at, updated_at }], page, page_size, period, total, total_pages } }
 *
 * 提速要点：
 *   1) 运营位配置内置快照（STATIC_RANK_BLOCKS，取自 2026-12-22 主站实测），常见请求直接按 id 拉书，
 *      不用先等一次 blocks 列表往返；只有遇到未知 type / books 返回 4xx 时才刷新块列表并重解析。
 *   2) GET books 带一次重试（超时 / 5xx / 429），短退避；4xx 不重试直接走块列表刷新逻辑。
 *   3) 进程内 60s 缓存 + 路由层 s-maxage=60 / stale-while-revalidate，重复访问与同实例连续翻页秒回。
 */
import type { MirrorRankEntry } from './aliceMirror';

const ALICE_BASE = 'https://www.alicesw.com';
const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const TIMEOUT_MS = 10_000;
const RETRY_ATTEMPTS = 2;
const RETRY_DELAY_MS = 300;
const PAGE_SIZE = 12;
const BLOCKS_TTL_MS = 10 * 60_000;
const RANK_TTL_MS = 60_000;
const RANK_CACHE_MAX = 240;

/**
 * 榜单定义（与前端 providers/alicesw.ts 的 RANK_TYPES 对应）。
 * blockId 用于静态配置缺 title 时兜底匹配。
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
  /** 最近一次榜单计算时间（ISO，来自主站 blocks 接口；快照里没有） */
  ranked_at?: string;
  /** 新书榜的「上架 N 天内」阈值 */
  new_book_days?: number;
  /** 连载榜只统计连载中作品（published）；空表示不限 */
  book_status?: string;
  /** 是否只统计原创作品 */
  original_only?: boolean;
}

/**
 * 主站运营位配置快照（GET /api/v1/operations/blocks?placement=ranking 实测）。
 * 站点改版换了块 id 时会在 books 4xx 分支自动刷新覆盖。
 */
const STATIC_RANK_BLOCKS: AliceMainRankBlock[] = [
  { id: 20, title: '飙升榜', source: 'rising', period: 'week', periods: ['day', 'week', 'month'], item_count: 12, sort_order: 5, is_active: true, book_status: '' },
  { id: 18, title: '热度榜', source: 'hot', period: 'week', periods: ['day', 'week', 'month'], item_count: 12, sort_order: 4, is_active: true, book_status: '' },
  { id: 25, title: '连载榜', source: 'hot', period: 'week', periods: ['day', 'week', 'month'], item_count: 12, sort_order: 3, is_active: true, book_status: 'published' },
  { id: 19, title: '新书榜', source: 'new_hot', period: 'week', periods: ['day', 'week', 'month'], item_count: 12, sort_order: 2, is_active: true, book_status: '', new_book_days: 30 },
  { id: 21, title: '收藏榜', source: 'favorites', period: 'total', periods: ['day', 'week', 'month', 'total'], item_count: 12, sort_order: 1, is_active: true, book_status: '' },
  { id: 22, title: '字数榜', source: 'words', period: '', periods: [], item_count: 12, sort_order: 0, is_active: true, book_status: '' },
];

/** 周期 key → 站点文案 */
const PERIOD_LABELS: Record<string, string> = { day: '日榜', week: '周榜', month: '月榜', total: '总榜' };
/** 周期 key → 说明文案里的时间说法（与主站排行榜页模块一致） */
const PERIOD_TIME_LABELS: Record<string, string> = { day: '昨日', week: '近 7 天', month: '近 30 天' };
/** 飙升榜各周期的最少净增人数（与主站一致） */
const RISING_MIN: Record<string, number> = { day: 2, week: 3, month: 5 };
/** 站点按 source 给的周期表（块自身没带 periods 时兜底，与主站前端一致） */
const SOURCE_PERIODS: Record<string, string[]> = {
  hot: ['day', 'week', 'month'],
  new_hot: ['day', 'week', 'month'],
  rising: ['day', 'week', 'month'],
  favorites: ['day', 'week', 'month', 'total'],
  words: [],
};
const SOURCE_DEFAULT_PERIOD: Record<string, string> = {
  hot: 'week',
  new_hot: 'week',
  rising: 'week',
  favorites: 'total',
};

export interface AliceMainCategory {
  id: number;
  name: string;
  sort_order: number;
  is_active: boolean;
}

/**
 * 分类快照（GET /api/v1/categories + /rankings 页面初始数据实测，顺序即站点显示顺序）。
 * 站点分类有改动时会在刷新分支被实时列表覆盖。
 */
const STATIC_CATEGORIES: AliceMainCategory[] = [
  { id: 17, name: '校园', sort_order: 0, is_active: true },
  { id: 18, name: '玄幻', sort_order: 0, is_active: true },
  { id: 19, name: '乡村', sort_order: 0, is_active: true },
  { id: 20, name: '都市', sort_order: 0, is_active: true },
  { id: 21, name: '乱伦', sort_order: 0, is_active: true },
  { id: 22, name: '武侠', sort_order: 0, is_active: true },
  { id: 23, name: '系统', sort_order: 0, is_active: true },
  { id: 24, name: '穿越', sort_order: 0, is_active: true },
  { id: 25, name: '科幻', sort_order: 0, is_active: true },
  { id: 27, name: '同人', sort_order: 0, is_active: true },
  { id: 28, name: '奇幻', sort_order: 0, is_active: true },
  { id: 26, name: '明星', sort_order: 13, is_active: true },
  { id: 7, name: '百合', sort_order: 14, is_active: true },
  { id: 4, name: '重口', sort_order: 15, is_active: true },
  { id: 5, name: '反差', sort_order: 16, is_active: true },
  { id: 3, name: '纯爱', sort_order: 17, is_active: true },
  { id: 10, name: '伪娘', sort_order: 20, is_active: true },
  { id: 6, name: '凌辱', sort_order: 21, is_active: true },
  { id: 11, name: '媚黑', sort_order: 22, is_active: true },
  { id: 12, name: 'NTR', sort_order: 23, is_active: true },
  { id: 13, name: '熟女', sort_order: 24, is_active: true },
  { id: 16, name: '言情', sort_order: 25, is_active: true },
  { id: 15, name: '调教', sort_order: 26, is_active: true },
  { id: 30, name: '耽美', sort_order: 27, is_active: true },
  { id: 2, name: '堕落', sort_order: 28, is_active: true },
  { id: 29, name: '经典', sort_order: 29, is_active: true },
  { id: 14, name: '其他', sort_order: 30, is_active: true },
];
const CATEGORIES_TTL_MS = 10 * 60_000;
let categoriesCache: { list: AliceMainCategory[]; at: number } | null = null;

interface BlocksCache {
  blocks: AliceMainRankBlock[];
  at: number;
}
let blocksCache: BlocksCache | null = null;

export interface AliceMainRankingsResult {
  type: string;
  page: number;
  totalPages: number;
  entries: MirrorRankEntry[];
  /** 本次实际生效的周期（day/week/month/total；字数榜为空串） */
  period: string;
  /** 榜单说明（站点榜单页提示条文案） */
  description: string;
  /** 更新节奏文案（实时更新 / 每小时更新 · 更新于 HH:mm） */
  updatedText: string;
}
const rankCache = new Map<string, { at: number; data: AliceMainRankingsResult }>();

const text = (v: unknown): string =>
  String(v ?? '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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

function pickPeriod(block: AliceMainRankBlock, wanted?: string): string {
  const periods = Array.isArray(block.periods) ? block.periods : [];
  const w = text(wanted);
  if (w && periods.includes(w)) return w;
  const own = text(block.period);
  if (own) return own;
  // 字数榜 periods 为空：不传 period
  return '';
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

class AliceRankHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'AliceRankHttpError';
    this.status = status;
  }
}

async function fetchJsonOnce(url: string): Promise<any> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        'User-Agent': DESKTOP_UA,
        Referer: `${ALICE_BASE}/rankings`,
      },
      signal: controller.signal,
      cache: 'no-store',
    });
    const body = await res.text();
    if (!res.ok) {
      throw new AliceRankHttpError(res.status, `HTTP ${res.status} for ${url.replace(ALICE_BASE, '')}`);
    }
    try {
      return JSON.parse(body);
    } catch {
      throw new Error(`[AliceMain] 非 JSON 响应 for ${url.replace(ALICE_BASE, '')}: ${body.slice(0, 60)}`);
    }
  } catch (e: any) {
    if (e?.name === 'AbortError') {
      throw new Error(`[AliceMain] timeout(${TIMEOUT_MS}ms) for ${url.replace(ALICE_BASE, '')}`);
    }
    throw e;
  } finally {
    clearTimeout(timeoutId);
  }
}

/** GET JSON，网络错误 / 超时 / 429 / 5xx 重试一次；4xx 直接抛（附带 .status） */
async function fetchJsonWithRetry(url: string, attempts = RETRY_ATTEMPTS): Promise<any> {
  let lastErr: any;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fetchJsonOnce(url);
    } catch (e: any) {
      lastErr = e;
      const status = Number(e?.status) || 0;
      const retryable = status === 0 || status === 408 || status === 429 || status >= 500;
      if (!retryable || i >= attempts - 1) throw e;
      await sleep(RETRY_DELAY_MS * (i + 1));
    }
  }
  throw lastErr ?? new Error('[AliceMain] fetch failed');
}

export async function fetchMainRankBlocks(force = false): Promise<AliceMainRankBlock[]> {
  if (!force && blocksCache && Date.now() - blocksCache.at < BLOCKS_TTL_MS) {
    return blocksCache.blocks;
  }
  const json = await fetchJsonWithRetry(`${ALICE_BASE}/api/v1/operations/blocks?placement=ranking`);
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
      ranked_at: text(b.ranked_at),
      new_book_days: b.new_book_days != null ? Number(b.new_book_days) || 30 : undefined,
      book_status: text(b.book_status),
      original_only: Boolean(b.original_only),
    }));
  if (blocks.length === 0) throw new Error('[AliceMain] 榜单块列表为空');
  blocksCache = { blocks, at: Date.now() };
  return blocks;
}

/** 站点分类列表：实时 /api/v1/categories（10 分钟缓存），失败时回落到内置快照 */
export async function fetchMainCategories(force = false): Promise<AliceMainCategory[]> {
  if (!force && categoriesCache && Date.now() - categoriesCache.at < CATEGORIES_TTL_MS) {
    return categoriesCache.list;
  }
  try {
    const json = await fetchJsonWithRetry(`${ALICE_BASE}/api/v1/categories`);
    const raw: any[] = Array.isArray(json?.data) ? json.data : [];
    const list: AliceMainCategory[] = raw
      .filter((c) => c && c.id != null && c.is_active !== false)
      .map((c) => ({ id: Number(c.id), name: text(c.name), sort_order: Number(c.sort_order) || 0, is_active: true }))
      .filter((c) => c.name);
    if (list.length === 0) throw new Error('[AliceMain] 分类列表为空');
    categoriesCache = { list, at: Date.now() };
    return list;
  } catch {
    return STATIC_CATEGORIES;
  }
}

function statusSuffix(bookStatus?: string): string {
  if (bookStatus === 'published') return ' · 仅统计连载中作品';
  if (bookStatus === 'completed') return ' · 仅统计已完结作品';
  return '';
}

/** 榜单说明文案（与主站排行榜页模块一致） */
export function rankDescription(block: AliceMainRankBlock, period: string): string {
  const time = PERIOD_TIME_LABELS[period] || '近期';
  let base = '';
  switch (block.source) {
    case 'hot':
      base = `按${time}的有效阅读人数、收藏净增和评论人数综合计算，同一读者每本书每天只算一次`;
      break;
    case 'new_hot':
      base = `首次上架 ${block.new_book_days || 30} 天内的新书，按${time}热度排序`;
      break;
    case 'rising':
      base = `${time}收藏净增相对原有收藏的增幅，净增至少 ${RISING_MIN[period] ?? 3} 人才上榜`;
      break;
    case 'favorites': {
      const rawTime = PERIOD_TIME_LABELS[period];
      base = rawTime ? `${rawTime}新加入书架的人数（已扣除移出）` : '累计加入书架的人数';
      break;
    }
    case 'words':
      base = '按作品已发布章节的总字数';
      break;
    case 'readers':
      base = `${time}有效阅读人数，登录读者读满 1 分钟计 1 人，游客按 0.3 折算`;
      break;
    case 'discussed':
      base = `${time}发表评论的人数，至少 2 人才上榜`;
      break;
    case 'quality':
      base = '近 30 天新读者中加入书架的比例，新读者不足 5 人的按热度排在后面';
      break;
    case 'popular':
      base = '作品详情累计打开次数';
      break;
    case 'latest':
      base = '按最近一次发布新章节的时间';
      break;
    case 'newest':
      base = '按作品创建时间';
      break;
    default:
      base = '';
  }
  return `${base}${block.original_only ? ' · 仅统计原创作品' : ''}${statusSuffix(block.book_status)}`;
}

const SH_TIME_FMT = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const SH_DATE_FMT = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit' });

function shDayKey(d: Date | number): string {
  return SH_DATE_FMT.format(d).replace(/[^\d]+/g, '-').replace(/^-+|-+$/g, '');
}

/** 更新节奏文案：实时更新 / 每天更新 / 每小时更新 · 更新于 HH:mm */
export function rankUpdatedText(block: AliceMainRankBlock, period: string, now: number = Date.now()): string {
  if (!PERIOD_TIME_LABELS[period]) return '实时更新';
  if (block.source === 'quality' || period === 'day') return '每天更新';
  const t = block.ranked_at ? Date.parse(block.ranked_at) : NaN;
  if (!Number.isFinite(t)) return '每小时更新';
  const hm = SH_TIME_FMT.format(t);
  const label = shDayKey(t) === shDayKey(now) ? hm : `${shDayKey(t)} ${hm}`;
  return `每小时更新 · 更新于 ${label}`;
}

export interface AliceMainRankFilters {
  /** 解析后的榜单 key（rising/hot/...） */
  type: string;
  title: string;
  /** 该榜默认周期（无周期维度时为空串） */
  period: string;
  periods: { key: string; label: string }[];
  categories: { key: string; label: string }[];
  description: string;
  updatedText: string;
}

/** 榜单筛选项：周期（按运营位）+ 分类（站点分类列表） */
export async function fetchMainRankFilters(type: string, period?: string): Promise<AliceMainRankFilters> {
  const safeType = text(type).toLowerCase() || 'hot';
  const wantPeriod = text(period).toLowerCase() || undefined;
  // 先拉一次实时 blocks（10 分钟缓存）：拿到 ranked_at 让说明条能显示「更新于 HH:mm」，
  // 也顺手预热进程内的块缓存（后续 rankings 请求直接用，不再走静态快照）
  let live: AliceMainRankBlock[] | null = null;
  try {
    live = await fetchMainRankBlocks();
  } catch {
    live = null;
  }
  const fromLive = live ? resolveRankBlock(safeType, live, wantPeriod) : null;
  const resolved = fromLive ?? (await resolveBlockForRequest(safeType, wantPeriod));
  const block = resolved.block;
  const periodKeys = block.periods.length ? block.periods : SOURCE_PERIODS[block.source] ?? [];
  const categories = await fetchMainCategories();
  return {
    type: resolved.key,
    title: block.title,
    period: resolved.period,
    periods: periodKeys.filter((k) => PERIOD_LABELS[k]).map((k) => ({ key: k, label: PERIOD_LABELS[k] })),
    categories: categories.map((c) => ({ key: String(c.id), label: c.name })),
    description: rankDescription(block, resolved.period),
    updatedText: rankUpdatedText(block, resolved.period),
  };
}

/**
 * 解析 type → 运营位。默认直接命中内置快照（零等待）；
 * 只有传了快照里没有的数字 id 或快照解析不到时才拉实时 blocks 列表。
 */
async function resolveBlockForRequest(
  type: string,
  period?: string
): Promise<{ key: string; block: AliceMainRankBlock; period: string }> {
  const known = blocksCache?.blocks ?? STATIC_RANK_BLOCKS;
  const first = resolveRankBlock(type, known, period);
  const rawType = text(type).toLowerCase();
  const unknownNumeric = /^\d+$/.test(rawType) && !known.some((b) => Number(b.id) === Number(rawType));
  if (first && !unknownNumeric) return first;

  let fresh: AliceMainRankBlock[] | null = null;
  try {
    fresh = await fetchMainRankBlocks(!first || unknownNumeric);
  } catch {
    fresh = null;
  }
  const second = fresh ? resolveRankBlock(type, fresh, period) : null;
  if (second) return second;
  if (first) return first;
  throw new Error(`[AliceMain] 未找到榜单运营位：${type}`);
}

function buildRankBooksUrl(
  block: AliceMainRankBlock,
  periodVal: string,
  page: number,
  categoryVal = ''
): string {
  const qs = new URLSearchParams();
  qs.set('page', String(page));
  qs.set('page_size', String(PAGE_SIZE));
  if (periodVal) qs.set('period', periodVal);
  if (categoryVal) qs.set('category_id', categoryVal);
  qs.set('guest', '1');
  return `${ALICE_BASE}/api/v1/operations/blocks/${block.id}/books?${qs.toString()}`;
}

const isBlockConfigError = (status: number): boolean => status === 400 || status === 404 || status === 410 || status === 422;

export async function fetchMainRankings(
  type: string,
  page: number,
  period?: string,
  category?: string
): Promise<AliceMainRankingsResult> {
  const safePage = Math.max(1, Math.floor(Number(page) || 1));
  const safeType = text(type).toLowerCase() || 'hot';
  const safePeriod = text(period).toLowerCase();
  const safeCategory = /^\d+$/.test(text(category)) ? text(category) : '';
  const cacheKey = `${safeType}:${safePeriod}:${safeCategory}:${safePage}`;

  const hit = rankCache.get(cacheKey);
  if (hit && Date.now() - hit.at < RANK_TTL_MS) {
    return hit.data;
  }

  let resolved = await resolveBlockForRequest(safeType, safePeriod || undefined);
  let json: any;
  try {
    json = await fetchJsonWithRetry(buildRankBooksUrl(resolved.block, resolved.period, safePage, safeCategory));
  } catch (e: any) {
    const status = Number(e?.status) || 0;
    if (!isBlockConfigError(status)) throw e;
    // 运营位配置可能被站点改过：强制刷新块列表，重新解析后再试一次
    const fresh = await fetchMainRankBlocks(true).catch(() => null);
    const retry = fresh ? resolveRankBlock(safeType, fresh, safePeriod || undefined) : null;
    if (!retry) throw e;
    resolved = retry;
    json = await fetchJsonWithRetry(buildRankBooksUrl(retry.block, retry.period, safePage, safeCategory));
  }

  const data = json?.data || {};
  const books: any[] = Array.isArray(data.books) ? data.books : [];
  const entries: MirrorRankEntry[] = [];
  books.forEach((book, i) => {
    const entry = mapRankBook(book, safePage, i);
    if (entry) entries.push(entry);
  });
  // 空结果（某分类下暂无人上榜 / 页码超出范围）是合法响应，返回空页由 UI 显示空态
  const totalPages = Math.max(
    1,
    Math.floor(Number(data.total_pages ?? data.totalPages) || safePage),
    safePage
  );
  const effPeriod = text(data.period).toLowerCase() || resolved.period;
  const result: AliceMainRankingsResult = {
    type: resolved.key,
    page: safePage,
    totalPages,
    entries,
    period: effPeriod,
    description: rankDescription(resolved.block, effPeriod),
    updatedText: rankUpdatedText(resolved.block, effPeriod),
  };

  if (rankCache.size >= RANK_CACHE_MAX) {
    const oldest = [...rankCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) rankCache.delete(oldest[0]);
  }
  rankCache.set(cacheKey, { at: Date.now(), data: result });
  return result;
}
