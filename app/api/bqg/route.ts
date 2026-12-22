import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { createTtlCache, cached } from '@/services/sources/server/memoryCache';

/**
 * 笔趣阁(GUI) 服务端桥接喵~
 *
 * 浏览器端 provider 只调同源的 /api/bqg?action=...，由这里去请求 apibi.cc 的 JSON 接口
 * 并用 node:crypto 生成章节接口需要的 AES 令牌（enaes）：
 *   code = md5('book@token.html').hex
 *   iv   = utf8(code[0..16])   key = utf8(code[16..32])
 *   token = base64( AES-128-CBC/PKCS7( JSON.stringify({ id:Number(bookId), chapterid:Number(cid) }) ) )
 *
 * action:
 *   search   &q=KEYWORD                → { data: [{ id, title, author, intro }] }
 *   book     &id=BOOKID                → { id, title, sortname, author, full, intro, ... }
 *   booklist &id=BOOKID                → { list: [章节标题...] }（chapterid = 下标 + 1）
 *   chapter  &id=BOOKID&cid=CHAPTERID  → { id, chapterid, title, chaptername, txt, ... }
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BQG_API_BASE = 'https://apibi.cc';
const BQG_REFERER = 'https://www.bqg360.cc/';
const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const TIMEOUT_MS = 12000;

// 上游数据变动很慢（书信息、目录几乎不变，章节正文更不变）——加进程内缓存 + single-flight，
// 同一本书的 book/booklist 只打一次上游，章节按 token 缓存，重复下载/重试直接命中喵~
const SEARCH_TTL_MS = 2 * 60 * 1000;
const BOOK_TTL_MS = 10 * 60 * 1000;
const CHAPTER_TTL_MS = 30 * 60 * 1000;
const upstreamCache = createTtlCache<{ text: string; json: any }>(1500);
const upstreamInflight = new Map<string, Promise<{ text: string; json: any }>>();

async function upstreamCached(path: string, ttlMs: number): Promise<{ text: string; json: any }> {
  return cached(upstreamCache, upstreamInflight, path, ttlMs, async () => {
    const text = await upstream(path);
    return { text, json: JSON.parse(text) };
  });
}

function enaes(obj: { id: number; chapterid: number }): string {
  const code = crypto.createHash('md5').update('book@token.html').digest('hex');
  const iv = Buffer.from(code.substring(0, 16), 'utf8');
  const key = Buffer.from(code.substring(16), 'utf8');
  const cipher = crypto.createCipheriv('aes-128-cbc', key, iv);
  return Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]).toString('base64');
}

async function upstream(path: string): Promise<string> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${BQG_API_BASE}${path}`, {
      headers: {
        'User-Agent': DESKTOP_UA,
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        'Referer': BQG_REFERER,
        'Origin': 'https://www.bqg360.cc',
      },
      signal: controller.signal,
      cache: 'no-store',
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`apibi HTTP ${res.status}`);
    if (!text) throw new Error('apibi empty response');
    return text;
  } finally {
    clearTimeout(timeoutId);
  }
}

function toPositiveInt(value: string | null): number | null {
  if (!value) return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const action = sp.get('action') || '';

  try {
    let result: { text: string; json: any };
    let cacheHeaders: Record<string, string> = { 'Cache-Control': 'no-store' };

    if (action === 'search') {
      const q = (sp.get('q') || '').trim();
      if (!q) return NextResponse.json({ error: 'missing q' }, { status: 400 });
      result = await upstreamCached(`/api/search?q=${encodeURIComponent(q)}`, SEARCH_TTL_MS);
      cacheHeaders = { 'Cache-Control': 'public, s-maxage=120, stale-while-revalidate=300' };
    } else if (action === 'book') {
      const id = toPositiveInt(sp.get('id'));
      if (!id) return NextResponse.json({ error: 'missing or invalid id' }, { status: 400 });
      result = await upstreamCached(`/api/book?id=${id}`, BOOK_TTL_MS);
      cacheHeaders = { 'Cache-Control': 'public, s-maxage=600, stale-while-revalidate=1800' };
    } else if (action === 'booklist') {
      const id = toPositiveInt(sp.get('id'));
      if (!id) return NextResponse.json({ error: 'missing or invalid id' }, { status: 400 });
      result = await upstreamCached(`/api/booklist?id=${id}`, BOOK_TTL_MS);
      cacheHeaders = { 'Cache-Control': 'public, s-maxage=600, stale-while-revalidate=1800' };
    } else if (action === 'chapter') {
      const id = toPositiveInt(sp.get('id'));
      const cid = toPositiveInt(sp.get('cid'));
      if (!id || !cid) return NextResponse.json({ error: 'missing or invalid id/cid' }, { status: 400 });
      const token = enaes({ id, chapterid: cid });
      result = await upstreamCached(`/api/chapter?token=${encodeURIComponent(token)}`, CHAPTER_TTL_MS);
      cacheHeaders = { 'Cache-Control': 'public, s-maxage=1800, stale-while-revalidate=3600' };
    } else {
      return NextResponse.json({ error: 'unknown action' }, { status: 400 });
    }

    return NextResponse.json(result.json, {
      headers: cacheHeaders,
    });
  } catch (e: any) {
    return NextResponse.json(
      { error: e?.message || 'bqg upstream failed' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
