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

const ALICE_BASE = 'https://www.alicesw.com';
const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const TIMEOUT_MS = 12000;

/** 票据模块级缓存（同一实例内复用，过期前 30s 刷新）喵~ */
let cachedTicket: { token: string; expiresAt: number } | null = null;

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal, cache: 'no-store' });
  } finally {
    clearTimeout(timeoutId);
  }
}

async function getTicket(chapterNo: number): Promise<string> {
  if (cachedTicket && cachedTicket.expiresAt > Date.now() + 30_000) {
    return cachedTicket.token;
  }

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
    throw new Error(`ticket bad response: HTTP ${res.status}`);
  }
  const token = json?.data?.token ?? json?.token;
  if (!res.ok || !token) {
    throw new Error(`ticket failed: HTTP ${res.status}`);
  }
  const expiresIn = Number(json?.data?.expires_in ?? json?.expires_in ?? 300);
  cachedTicket = { token: String(token), expiresAt: Date.now() + Math.max(30, expiresIn) * 1000 };
  return cachedTicket.token;
}

async function fetchChapterJson(chapterNo: number, token: string): Promise<{ status: number; json: any }> {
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
  return { status: res.status, json };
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

      let token = await getTicket(chapterNo);
      let { status, json } = await fetchChapterJson(chapterNo, token);
      // 票据过期 / 无效：清缓存换一张再试一次喵~
      if (status === 401 || status === 403 || (json && json.code && json.code !== 200)) {
        cachedTicket = null;
        token = await getTicket(chapterNo);
        ({ status, json } = await fetchChapterJson(chapterNo, token));
      }
      if (!json || status >= 400) {
        throw new Error(`alice chapter failed: HTTP ${status}`);
      }
      const data = json.data || {};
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
    // 镜像站对数据中心出口常返回 503/403 限流：已做主机回退+重试，这里给出可操作的提示
    const rateLimited = /HTTP 503|HTTP 403|503|403/.test(raw);
    const message = rateLimited && !raw.startsWith('主站：')
      ? `镜像站当前限流（已自动切换主机重试）：${raw}`
      : raw;
    return NextResponse.json(
      { error: message },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
