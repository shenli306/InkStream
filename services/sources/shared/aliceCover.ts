/**
 * 爱丽丝书屋「默认封面」生成喵~
 *
 * 主站 2026-12 改版后大量书籍没有 cover_url（接口返回 null），
 * 站点自身在前端用 data-template 渲染一张配色卡片当封面。
 * 这里用同样的 8 套色板生成一张 SVG data URL，作为无封面书籍的兜底封面，
 * 书籍卡片、榜单、详情页、EPUB 打包都能直接用（无需再走 /api/proxy）。
 *
 * 色板与站点 CSS 的 --cover-bg / --cover-text / --cover-accent / --cover-border 一致。
 */

export interface AliceCoverPalette {
  name: string;
  bg: string;
  text: string;
  accent: string;
  border: string;
  shadow: string;
}

export const ALICE_COVER_PALETTES: AliceCoverPalette[] = [
  { name: 'apricot', bg: '#F3EAD8', text: '#423524', accent: '#CDBA9B', border: '#E3D4BA', shadow: 'rgba(66, 53, 36, 0.09)' },
  { name: 'cloud-slate', bg: '#E2E7EE', text: '#2B3542', accent: '#AEBAC9', border: '#CCD4DF', shadow: 'rgba(43, 53, 66, 0.09)' },
  { name: 'deep-ink', bg: '#263240', text: '#ECF0F5', accent: '#637A92', border: '#3B4C60', shadow: 'rgba(0, 0, 0, 0.24)' },
  { name: 'haze-blue', bg: '#DCE8F5', text: '#24374C', accent: '#A1BDDD', border: '#C4D7EC', shadow: 'rgba(36, 55, 76, 0.09)' },
  { name: 'sage', bg: '#DCECE2', text: '#233A2E', accent: '#A0C6B0', border: '#C3DFCE', shadow: 'rgba(35, 58, 46, 0.09)' },
  { name: 'sakura', bg: '#F4E1E6', text: '#4A2B36', accent: '#D5A9B6', border: '#E5CAD1', shadow: 'rgba(74, 43, 54, 0.09)' },
  { name: 'sand-gold', bg: '#EFE6D5', text: '#423622', accent: '#C9B592', border: '#DFD0B7', shadow: 'rgba(66, 54, 34, 0.09)' },
  { name: 'taro', bg: '#E3DDF1', text: '#342B4A', accent: '#B4A7D6', border: '#CFC6E6', shadow: 'rgba(52, 43, 74, 0.09)' },
];

const hashString = (input: string): number => {
  let h = 5381;
  for (let i = 0; i < input.length; i++) {
    h = (((h << 5) + h) + input.charCodeAt(i)) >>> 0;
  }
  return h;
};

/** 按 seed（通常是 book_no / 内部 id）稳定挑一套色板，同一本书每次一致喵~ */
export const pickAliceCoverPalette = (seed: string): AliceCoverPalette => {
  const idx = hashString(seed || 'inkstream') % ALICE_COVER_PALETTES.length;
  return ALICE_COVER_PALETTES[idx];
};

const escapeXml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

/** 估算字符宽度（CJK 1 个字宽，ASCII 0.55 个字宽） */
const charWidth = (ch: string): number => (ch.charCodeAt(0) > 0x2e7f ? 1 : 0.55);

/**
 * 标题折行：最多两行，每行约 8 个字宽，超出用省略号。
 * 卡片宽 104，内边距 12% ≈ 12.5，可用宽 ≈ 79px，字号 10px → 8 个字宽。
 */
const wrapTitle = (title: string, maxUnits = 8, maxLines = 2): string[] => {
  const clean = title.replace(/\s+/g, ' ').trim();
  if (!clean) return ['无题'];
  const lines: string[] = [];
  let cur = '';
  let curW = 0;
  for (const ch of clean) {
    const w = charWidth(ch);
    if (curW + w > maxUnits && cur) {
      lines.push(cur);
      cur = '';
      curW = 0;
      if (lines.length === maxLines) break;
    }
    cur += ch;
    curW += w;
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  // 还有剩余内容 → 最后一行末尾加省略号
  const consumed = lines.join('').length;
  if (consumed < clean.length && lines.length > 0) {
    const last = lines[lines.length - 1];
    lines[lines.length - 1] = `${last.slice(0, Math.max(1, last.length - 1))}…`;
  }
  return lines.length ? lines : ['无题'];
};

/** 生成与站点 .default-book-cover 同款的 104x148 SVG 字符串喵~ */
export const buildAliceDefaultCoverSvg = (title: string, seed?: string): string => {
  const safeTitle = (title || '').trim();
  const palette = pickAliceCoverPalette(seed || safeTitle);
  const lines = wrapTitle(safeTitle);
  const lineHeight = 14;
  const firstY = lines.length >= 2 ? 72 : 79;
  const titleSvg = lines
    .map((line, i) => `<text x="52" y="${firstY + i * lineHeight}" text-anchor="middle" fill="${palette.text}" font-size="10" font-weight="600" font-family="'PingFang SC','Microsoft YaHei','Noto Sans SC','Hiragino Sans GB',sans-serif">${escapeXml(line)}</text>`)
    .join('');

  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="104" height="148" viewBox="0 0 104 148">',
    '<defs>',
    `<linearGradient id="shade" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="${palette.shadow}"/><stop offset="0.14" stop-color="${palette.shadow}" stop-opacity="0"/></linearGradient>`,
    '</defs>',
    `<rect width="104" height="148" fill="${palette.bg}"/>`,
    '<rect width="104" height="148" fill="url(#shade)"/>',
    `<rect x="4.16" y="5.92" width="95.68" height="136.16" rx="3" fill="none" stroke="${palette.border}" stroke-width="1"/>`,
    `<text x="10" y="24" fill="${palette.accent}" font-size="22" font-weight="700" font-family="Georgia,'Songti SC','Noto Serif SC','Times New Roman',serif">“</text>`,
    titleSvg,
    `<text x="93" y="137" text-anchor="end" fill="${palette.accent}" font-size="12" font-weight="700" font-family="Georgia,'Songti SC','Noto Serif SC','Times New Roman',serif">—</text>`,
    '</svg>',
  ].join('');
};

/** 默认封面 → data URL（可直接给 <img src>、fetchBlob、EPUB 用）喵~ */
export const buildAliceDefaultCoverDataUrl = (title: string, seed?: string): string =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(buildAliceDefaultCoverSvg(title, seed))}`;
