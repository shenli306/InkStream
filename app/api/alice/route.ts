import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { signTicket, decodeAliceContent, READER_CLIENT } from '../../../services/sources/shared/aliceCrypto';
import { fetchMirrorRankings, fetchMirrorBook, fetchMirrorChapter } from '../../../services/sources/server/aliceMirror';
import { fetchMainRankings } from '../../../services/sources/server/aliceRankings';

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
 *   rankings &type=&page=              → 主站运营位 JSON API（/api/v1/operations/blocks，2026-12 改版），
 *                                       失败时回退镜像站 /rank/ 旧 HTML（alicesw.cc，HTML 渲染）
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

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const action = sp.get('action') || '';

  try {
    if (action === 'search') {
      const q = (sp.get('q') || '').trim();
      const page = Math.max(1, Number(sp.get('page') || 1) || 1);
      if (!q) return NextResponse.json({ error: 'missing q' }, { status: 400 });

      const res = await fetchWithTimeout(
        `${ALICE_BASE}/api/v1/search/books?q=${encodeURIComponent(q)}&page=${page}&page_size=10`,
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
      return NextResponse.json(JSON.parse(text), { headers: { 'Cache-Control': 'no-store' } });
    }

    if (action === 'chapters') {
      const id = Number(sp.get('id') || 0);
      if (!Number.isFinite(id) || id <= 0) {
        return NextResponse.json({ error: 'missing or invalid id' }, { status: 400 });
      }
      const res = await fetchWithTimeout(`${ALICE_BASE}/api/v1/books/${Math.trunc(id)}/chapters`, {
        headers: {
          'Accept': 'application/json',
          'User-Agent': DESKTOP_UA,
          'Referer': `${ALICE_BASE}/books/${Math.trunc(id)}`,
        },
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`alice chapters HTTP ${res.status}`);
      return NextResponse.json(JSON.parse(text), { headers: { 'Cache-Control': 'no-store' } });
    }

    if (action === 'chapter') {
      const no = Number(sp.get('no') || 0);
      if (!Number.isFinite(no) || no <= 0) {
        return NextResponse.json({ error: 'missing or invalid no' }, { status: 400 });
      }
      const chapterNo = Math.trunc(no);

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
      return NextResponse.json(
        {
          ok: true,
          chapter_no: data.chapter_no ?? data.id ?? chapterNo,
          title: data.title ?? data.display_title ?? '',
          content,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (action === 'rankings') {
      const type = (sp.get('type') || 'hot').trim();
      const page = Math.max(1, Number(sp.get('page') || 1) || 1);
      const period = (sp.get('period') || '').trim();
      // 优先主站 JSON API（运营位）：不经过镜像站，Vercel 出口也能用
      try {
        const data = await fetchMainRankings(type, page, period || undefined);
        return NextResponse.json(
          { ok: true, source: 'main', ...data },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      } catch (mainErr: any) {
        // 主站失败（网络不可达 / 块被撤下）→ 回退镜像站旧 HTML 榜单
        // 主站新 key → 镜像站旧 key（镜像站只认 total/day/week/month/new/saves/recommend/complete）
        const mirrorTypeMap: Record<string, string> = {
          hot: 'total', rising: 'total', serial: 'total', words: 'total', favorites: 'saves',
        };
        const mirrorType = mirrorTypeMap[type] || type;
        try {
          const data = await fetchMirrorRankings(mirrorType, page);
          return NextResponse.json(
            { ok: true, source: 'mirror', ...data },
            { headers: { 'Cache-Control': 'no-store' } }
          );
        } catch (mirrorErr: any) {
          throw new Error(
            `主站：${mainErr?.message || mainErr}；镜像站：${mirrorErr?.message || mirrorErr}`
          );
        }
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
