/**
 * 爱丽丝书屋阅读票据 / 正文解码的纯函数喵~
 *
 * 与 Next 路由解耦，方便复用与单测；不依赖 node: 内置模块。
 */

/** 32-bit FNV-1a（按 UTF-16 低字节）喵~ */
export function fnv1a32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x1000193) >>> 0;
  }
  return h >>> 0;
}

export const toHex = (n: number, width: number) => (n >>> 0).toString(16).padStart(width, '0');

export const READER_CLIENT = 'web-reader-1';

/** 生成阅读票据签名：hex8(a) + hex8(b) 喵~ */
export function signTicket(ts: number, nonce: string, client = READER_CLIENT): string {
  const a = fnv1a32(`nb-rtk-v1:${client}:${ts}:${nonce}`);
  const b = fnv1a32(`nb-rtk-v1#:${nonce}:${ts}:${client}:${(a >>> 0).toString(16)}`);
  return toHex(a, 8) + toHex(b, 8);
}

/**
 * 解开 content_encoded 喵~
 *
 * base64 → RC4(key = utf8 `nb-rs-v1:${nonce}:${token}`)：
 *   KSA 之后先丢弃 256 字节 keystream 再逐字节 XOR → UTF-8 明文。
 *
 * 传入的 encoded 是 base64 字符串；返回 UTF-8 文本。
 */
export function decodeAliceContent(encoded: string, nonce: string, token: string): string {
  const decodeBase64 = (b64: string): Uint8Array => {
    const binary = atob(b64.replace(/\s+/g, ''));
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  };
  const raw = decodeBase64(encoded);
  const key = new TextEncoder().encode(`nb-rs-v1:${nonce}:${token}`);
  const S = new Uint8Array(256);
  for (let i = 0; i < 256; i++) S[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + S[i] + key[i % key.length]) & 255;
    const tmp = S[i];
    S[i] = S[j];
    S[j] = tmp;
  }
  let i = 0;
  j = 0;
  const nextKeystreamByte = () => {
    i = (i + 1) & 255;
    j = (j + S[i]) & 255;
    const tmp = S[i];
    S[i] = S[j];
    S[j] = tmp;
    return S[(S[i] + S[j]) & 255];
  };
  // 先丢弃 256 字节 keystream 喵~
  for (let k = 0; k < 256; k++) nextKeystreamByte();
  const out = new Uint8Array(raw.length);
  for (let k = 0; k < raw.length; k++) {
    out[k] = raw[k] ^ nextKeystreamByte();
  }
  return new TextDecoder('utf-8').decode(out);
}
