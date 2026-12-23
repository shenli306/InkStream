import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { signTicket, decodeAliceContent, READER_CLIENT } from '../../../services/sources/shared/aliceCrypto';
import { fetchMirrorBook, fetchMirrorChapter } from '../../../services/sources/server/aliceMirror';
import { fetchMainRankFilters, fetchMainRankings } from '../../../services/sources/server/aliceRankings';
import { createTtlCache, cached } from '../../../services/sources/server/memoryCache';

/**
 * 爱丽丝书屋服务端桥接喵~
 *
 * 站点已改成纯 JSON API（2026-12 实测），浏览器端 provider 只调同源的 /api/alice?action=...：
 *   search   &q=KEYWORD&page=1       → GET /api/v1/search/books?q=&page=&page_size=10
 *   chapters &id=内部书号             → GET /api/v1/books/<id>/chapters
 *   chapter  &no=章节号               → POST /api/v1/reader/ticket 拿票据，
 *                                       GET /api/v1/chapters/<no>（X-Reader-Token / X-Reader-Shield），
 *                                       content 为空时解开 content_encoded（见 shared/aliceCrypto.ts）
 *
 * 排行榜单：
 *   rankings      &type=&page=&period=&category= → 主站运营位 JSON API（/api/v1/operations/blocks，2026-12 改版），
 *                                                 带周期 / 分类筛选，失败直接报错由前端重试
 *   rank_filters  &type=&period=                 → 该榜单可选的周期 + 站点分类列表 + 说明/更新时间文案
 *   mirror-book &id=                   → /book/<id>.html + /index/<id>/?page=1..N
 *   mirror-chapter &id=&cid=           → /book/<id>/<cid>.html 及同章 _n.html 分页
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// 下载整本书时每章都要过一次服务端转发（ticket + chapter），上游偶尔抖动时要退避重试；
// Vercel 默认的短函数超时会把抖动直接判成「下载失败」，这里给足预算喵~
export const maxDuration = 60;

const ALICE_BASE = 'https://www.alicesw.com';
const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const TIMEOUT_MS = 9000;
/** 单次请求最多尝试次数（含首次）喵~ */
const MAX_ATTEMPTS = 3;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** 指数退避 + 抖动：350ms / 700ms / 1400ms 封顶 2.5s 喵~ */
const backoffMs = (attempt: number) =>
  Math.min(2500, 350 * 2 ** Math.max(0, attempt - 1)) + Math.floor(Math.random() * 250);
const isTransientStatus = (status: number) =>
  status === 408 || status === 425 || status === 429 || status >= 500;
const retryAfterMs = (res: Response): number => {
  const raw = res.headers.get('retry-after');
  if (!raw) return 0;
  const sec = Number(raw);
  if (Number.isFinite(sec) && sec > 0) return Math.min(3000, sec * 1000);
  const at = Date.parse(raw);
  return Number.isFinite(at) ? Math.min(3000, Math.max(0, at - Date.now())) : 0;
};

/** 票据模块级缓存（同一实例内复用，过期前 30s 刷新）；并发刷新合并成一次上游请求喵~ */
let cachedTicket: { token: string; expiresAt: number } | null = null;
let ticketInflight: Promise<string> | null = null;

/**
 * 热数据缓存（提速）喵~
 *   搜索 5 分钟、目录 10 分钟、章节正文 60 分钟——
 *   重复搜索、反复点同一本书、整本重下 / 失败重试时，直接命中内存，省掉上游往返喵~
 */
const SEARCH_TTL_MS = 5 * 60_000;
const CHAPTERS_TTL_MS = 10 * 60_000;
const CHAPTER_CONTENT_TTL_MS = 60 * 60_000;
const searchMemoryCache = createTtlCache<any>(300);
const chaptersMemoryCache = createTtlCache<any>(300);
const chapterContentCache = createTtlCache<{ no: number; chapter_no: number; title: string; content: string }>(4000);
const searchInflight = new Map<string, Promise<any>>();
const chaptersInflight = new Map<string, Promise<any>>();
const chapterContentInflight = new Map<string, Promise<{ no: number; chapter_no: number; title: string; content: string }>>();

const SEARCH_CACHE_HEADERS = { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' };
const CHAPTERS_CACHE_HEADERS = { 'Cache-Control': 'public, s-maxage=600, stale-while-revalidate=1800' };
const CHAPTER_CACHE_HEADERS = { 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400' };

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal, cache: 'no-store' });
  } finally {
    clearTimeout(timeoutId);
  }
}

async function requestTicket(chapterNo: number): Promise<string> {
  const ts = Math.floor(Date.now() / 1000);
  const nonce = crypto.randomBytes(8).toString('hex');
  const sig = signTicket(ts, nonce);

  const res = await fetchWithTimeout(`${ALICE_BASE}/api/v1/reader/ticket`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Reader-Client': READER_CLIENT,
      'Accept': 'application/json',
      'User-Agent': DESKTOP_UA,
      'Origin': ALICE_BASE,
      'Referer': `${ALICE_BASE}/read/${chapterNo}`,
    },
    body: JSON.stringify({ ts, nonce, sig }),
  });

  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  const token = json?.data?.token ?? json?.token;
  if (!res.ok || !token) {
    const err: any = new Error(`ticket failed: HTTP ${res.status}`);
    err.transient = isTransientStatus(res.status);
    err.retryAfterMs = retryAfterMs(res);
    throw err;
  }
  const expiresIn = Number(json?.data?.expires_in ?? json?.expires_in ?? 300);
  cachedTicket = { token: String(token), expiresAt: Date.now() + Math.max(30, expiresIn) * 1000 };
  return cachedTicket.token;
}

/**
 * 取票据（single-flight）喵~
 * - 缓存有效、且不是调用方手里那张刚被拒的票 → 直接复用；
 * - 否则同一实例内并发调用合并成一次上游请求，避免 4 个并发章节同时 403 时
 *   各自换票、互相覆盖缓存；
 * - 票据接口偶发 5xx/429/超时 → 退避重试。
 */
async function getTicket(chapterNo: number, staleToken?: string): Promise<string> {
  if (
    cachedTicket &&
    cachedTicket.expiresAt > Date.now() + 30_000 &&
    (!staleToken || cachedTicket.token !== staleToken)
  ) {
    return cachedTicket.token;
  }
  if (ticketInflight) return ticketInflight;

  const run = (async () => {
    let lastErr: any = null;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        return await requestTicket(chapterNo);
      } catch (e: any) {
        lastErr = e;
        if (!e?.transient || attempt >= MAX_ATTEMPTS) break;
        await sleep(Math.max(Number(e.retryAfterMs) || 0, backoffMs(attempt)));
      }
    }
    throw lastErr ?? new Error('ticket failed');
  })();

  ticketInflight = run;
  try {
    return await run;
  } finally {
    if (ticketInflight === run) ticketInflight = null;
  }
}

async function fetchChapterJson(
  chapterNo: number,
  token: string
): Promise<{ status: number; json: any; retryAfterMs: number }> {
  const res = await fetchWithTimeout(`${ALICE_BASE}/api/v1/chapters/${chapterNo}`, {
    headers: {
      'Accept': 'application/json',
      'X-Reader-Token': token,
      'X-Reader-Shield': '1',
      'User-Agent': DESKTOP_UA,
      'Origin': ALICE_BASE,
      'Referer': `${ALICE_BASE}/read/${chapterNo}`,
    },
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  let waitMs = 0;
  const retryAfter = res.headers.get('retry-after');
  if (retryAfter) {
    const sec = Number(retryAfter);
    if (Number.isFinite(sec) && sec > 0) waitMs = Math.min(3000, sec * 1000);
    else {
      const at = Date.parse(retryAfter);
      if (Number.isFinite(at)) waitMs = Math.min(3000, Math.max(0, at - Date.now()));
    }
  }
  return { status: res.status, json, retryAfterMs: waitMs };
}

/** 拉取并解出一章正文（带票据刷新 + 退避重试），结果交给 loadChapterContent 缓存喵~ */
async function fetchChapterContent(
  chapterNo: number
): Promise<{ no: number; chapter_no: number; title: string; content: string }> {
  // 上游偶发 429/5xx/超时/断连 → 退避重试；票据失效（403 READER_TICKET_REQUIRED）→ 立刻换票再试。
  // 下载整本书时每章失败都会计入「[失败N]」，所以瞬时故障尽量在服务端吃掉喵~
  let token = await getTicket(chapterNo);
  let data: any = null;
  let lastFailure = 'unknown';
  let ticketRefreshes = 0;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let status = 0;
    let json: any = null;
    let retryAfter = 0;
    let netErr: any = null;
    try {
      ({ status, json, retryAfterMs: retryAfter } = await fetchChapterJson(chapterNo, token));
    } catch (e: any) {
      netErr = e;
    }

    if (netErr) {
      const reason = netErr?.name === 'AbortError' ? 'timeout' : (netErr?.message || 'network');
      lastFailure = `network error: ${reason}`;
      if (attempt < MAX_ATTEMPTS) {
        await sleep(backoffMs(attempt));
        continue;
      }
      break;
    }

    const code = json && typeof json === 'object' ? json.code : undefined;
    const codeOk =
      code === undefined || code === null || Number(code) === 200 || Number(code) === 0;
    if (status < 400 && codeOk) {
      data = json?.data || {};
      break;
    }

    // 票据过期 / 被拒：换一张票再试（每次请求最多换 2 次，避免死循环）喵~
    // 只有「确实是票据问题」才换票：403 但文案是章节被锁 / 不存在时换票也没用，重试纯属浪费喵~
    const codeText = `${String(code ?? '')} ${String(json?.error ?? '')}`;
    const explicitNonTicket =
      code !== undefined && code !== null && !/ticket|reader|token|访问阅读|正常访问/i.test(codeText);
    const ticketRejected =
      !explicitNonTicket && (status === 401 || status === 403 || (code !== undefined && !codeOk));
    if (ticketRejected && ticketRefreshes < 2) {
      ticketRefreshes++;
      lastFailure = `HTTP ${status} ${json?.error || code || ''}`.trim();
      token = await getTicket(chapterNo, token);
      attempt--; // 换票不算一次重试
      continue;
    }

    lastFailure = `HTTP ${status} ${json?.error || code || ''}`.trim();
    // 限流 / 上游 5xx / 408：退避后重试；其他 4xx（章节被锁、404 等）重试也没用，直接结束喵~
    if (isTransientStatus(status) && attempt < MAX_ATTEMPTS) {
      await sleep(Math.max(retryAfter || 0, backoffMs(attempt)));
      continue;
    }
    break;
  }

  if (!data) {
    throw new Error(`alice chapter failed (${lastFailure})`);
  }

  let content = typeof data.content === 'string' ? data.content : '';
  if (!content && data.content_encoded && data.content_nonce) {
    content = decodeAliceContent(String(data.content_encoded), String(data.content_nonce), token);
  }
  if (!content) {
    throw new Error('alice chapter locked or empty');
  }
  return {
    no: chapterNo,
    chapter_no: data.chapter_no ?? data.id ?? chapterNo,
    title: data.title ?? data.display_title ?? '',
    content,
  };
}

/** 读正文章节缓存 → 没有就单飞拉取（并发同章只打一次上游）喵~ */
async function loadChapterContent(chapterNo: number) {
  return cached(chapterContentCache, chapterContentInflight, String(chapterNo), CHAPTER_CONTENT_TTL_MS, () =>
    fetchChapterContent(chapterNo)
  );
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const action = sp.get('action') || '';

  try {
    if (action === 'search') {
      const q = (sp.get('q') || '').trim();
      const page = Math.max(1, Number(sp.get('page') || 1) || 1);
      // 站点搜索接口支持 page_size（实测 10/20/30/50 都生效）；前端用 page_size=30 一次拿回原来 3 页的量喵~
      const pageSize = Math.min(50, Math.max(1, Math.floor(Number(sp.get('page_size') || 10) || 10)));
      if (!q) return NextResponse.json({ error: 'missing q' }, { status: 400 });

      const cacheKey = `${q.toLowerCase()}|${page}|${pageSize}`;
      const json = await cached(searchMemoryCache, searchInflight, cacheKey, SEARCH_TTL_MS, async () => {
        const res = await fetchWithTimeout(
          `${ALICE_BASE}/api/v1/search/books?q=${encodeURIComponent(q)}&page=${page}&page_size=${pageSize}`,
          {
            headers: {
              'Accept': 'application/json',
              'User-Agent': DESKTOP_UA,
              'Referer': `${ALICE_BASE}/search?q=${encodeURIComponent(q)}`,
            },
          }
        );
        const text = await res.text();
        if (!res.ok) throw new Error(`alice search HTTP ${res.status}`);
        return JSON.parse(text);
      });
      return NextResponse.json(json, { headers: SEARCH_CACHE_HEADERS });
    }

    if (action === 'chapters') {
      const id = Number(sp.get('id') || 0);
      if (!Number.isFinite(id) || id <= 0) {
        return NextResponse.json({ error: 'missing or invalid id' }, { status: 400 });
      }
      const bookId = Math.trunc(id);
      const json = await cached(chaptersMemoryCache, chaptersInflight, String(bookId), CHAPTERS_TTL_MS, async () => {
        const res = await fetchWithTimeout(`${ALICE_BASE}/api/v1/books/${bookId}/chapters`, {
          headers: {
            'Accept': 'application/json',
            'User-Agent': DESKTOP_UA,
            'Referer': `${ALICE_BASE}/books/${bookId}`,
          },
        });
        const text = await res.text();
        if (!res.ok) throw new Error(`alice chapters HTTP ${res.status}`);
        return JSON.parse(text);
      });
      return NextResponse.json(json, { headers: CHAPTERS_CACHE_HEADERS });
    }

    if (action === 'chapter') {
      const no = Number(sp.get('no') || 0);
      if (!Number.isFinite(no) || no <= 0) {
        return NextResponse.json({ error: 'missing or invalid no' }, { status: 400 });
      }
      const chapterNo = Math.trunc(no);
      const result = await loadChapterContent(chapterNo);
      return NextResponse.json(
        {
          ok: true,
          chapter_no: result.chapter_no,
          title: result.title,
          content: result.content,
        },
        { headers: CHAPTER_CACHE_HEADERS }
      );
    }

    if (action === 'chapter_batch') {
      // 整本下载提速：浏览器一次请求带一批章节号（≤32），服务端并发拉取后整批返回喵~
      // 原来的做法是每章一次浏览器→Vercel 函数往返，1500 章就是 1500 次调用开销；
      // 批量后调用次数降为 1/16，并复用票据 + 命中正文缓存喵~
      const raw = (sp.get('nos') || '').split(',').map((s) => Number(s.trim()));
      const nos = Array.from(
        new Set(raw.filter((n) => Number.isFinite(n) && n > 0).map((n) => Math.trunc(n)))
      ).slice(0, 32);
      if (nos.length === 0) {
        return NextResponse.json({ error: 'missing or invalid nos' }, { status: 400 });
      }
      const chapters: { no: number; chapter_no: number; title: string; content: string }[] = [];
      const failed: { no: number; error: string }[] = [];
      // 上游从 Vercel 出口访问时并发容忍度低（24 路并发时整批全挂）：
      // 服务端并发从 8 降到 3，并设 25s 截止线——到点还没开始的章节直接标失败返回，
      // 保证一批能在 60s 函数上限内把已经拿到的正文交回去，缺的由前端本批单章兜底喵~
      const BATCH_WORKERS = Math.min(3, nos.length);
      const deadline = Date.now() + 25_000;
      let next = 0;
      const worker = async () => {
        while (next < nos.length) {
          const no = nos[next++];
          if (Date.now() > deadline) {
            failed.push({ no, error: 'batch deadline exceeded' });
            continue;
          }
          try {
            chapters.push(await loadChapterContent(no));
          } catch (e: any) {
            failed.push({ no, error: e?.message || String(e) });
          }
        }
      };
      await Promise.all(Array.from({ length: BATCH_WORKERS }, () => worker()));
      const order = new Map(nos.map((n, i) => [n, i]));
      chapters.sort((a, b) => (order.get(a.no) ?? 0) - (order.get(b.no) ?? 0));
      return NextResponse.json({ ok: true, chapters, failed }, { headers: { 'Cache-Control': 'no-store' } });
    }

    if (action === 'rankings') {
      const type = (sp.get('type') || 'hot').trim();
      const page = Math.max(1, Math.floor(Number(sp.get('page') || 1) || 1));
      const period = (sp.get('period') || '').trim();
      const category = (sp.get('category') || '').trim();
      // 只走主站 JSON API（运营位）。镜像站 alicesw.cc 的 /rank/ 是旧站的另一份榜单，
      // 回退过去会显示「和网站不一样」的榜单，所以主站失败就直接报错，让前端重试。
      try {
        const data = await fetchMainRankings(type, page, period || undefined, category || undefined);
        return NextResponse.json(
          { ok: true, source: 'main', ...data },
          // 站点每 5 分钟刷新榜单：CDN 缓存 60s，期间后台再验证 300s，重复访问直接命中边缘节点
          { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } }
        );
      } catch (mainErr: any) {
        throw new Error(`榜单加载失败：${mainErr?.message || mainErr}`);
      }
    }

    if (action === 'rank_filters') {
      const type = (sp.get('type') || 'hot').trim();
      const period = (sp.get('period') || '').trim();
      try {
        const data = await fetchMainRankFilters(type, period || undefined);
        return NextResponse.json(
          { ok: true, ...data },
          // 分类/周期是站点配置级数据，变化很慢：CDN 缓存 10 分钟，再验证 30 分钟
          { headers: { 'Cache-Control': 'public, s-maxage=600, stale-while-revalidate=1800' } }
        );
      } catch (err: any) {
        throw new Error(`榜单筛选项加载失败：${err?.message || err}`);
      }
    }

    if (action === 'mirror-book') {
      const id = (sp.get('id') || '').trim();
      if (!/^\d+$/.test(id)) {
        return NextResponse.json({ error: 'missing or invalid id' }, { status: 400 });
      }
      const data = await fetchMirrorBook(id);
      return NextResponse.json({ ok: true, ...data }, { headers: { 'Cache-Control': 'no-store' } });
    }

    if (action === 'mirror-chapter') {
      const id = (sp.get('id') || '').trim();
      const cid = (sp.get('cid') || '').trim();
      if (!/^\d+$/.test(id) || !/^\d+$/.test(cid)) {
        return NextResponse.json({ error: 'missing or invalid id/cid' }, { status: 400 });
      }
      const data = await fetchMirrorChapter(id, cid);
      return NextResponse.json(
        { ok: true, title: data.title, content: data.content },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    return NextResponse.json({ error: 'unknown action' }, { status: 400 });
  } catch (e: any) {
    const raw = e?.message || 'alice upstream failed';
    return NextResponse.json(
      { error: raw },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
