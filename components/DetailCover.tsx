"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';

/** FNV-1a：给没有封面/取不到主色时的暗色书一个稳定的氛围色 */
function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const FALLBACK_AMBIENT = ['#ff4d9e', '#6b4eff', '#34d6ff', '#f7c6dd', '#b8dcfa'];

/**
 * 从封面图采样「氛围色」：只读同源图（/api/...），跨域图直接跳过换哈希色。
 * 采 12×12 像素，按饱和度加权平均并提亮成光晕可用的颜色；失败返回 null。
 */
function sampleCoverColor(url: string): Promise<string | null> {
  const sameOrigin =
    url.startsWith('/') || (typeof window !== 'undefined' && url.startsWith(window.location.origin));
  if (!sameOrigin) return Promise.resolve(null);

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const size = 12;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);
        let r = 0;
        let g = 0;
        let b = 0;
        let weight = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 128) continue;
          const rr = data[i];
          const gg = data[i + 1];
          const bb = data[i + 2];
          const max = Math.max(rr, gg, bb);
          const min = Math.min(rr, gg, bb);
          const sat = max === 0 ? 0 : (max - min) / max;
          const w = 0.25 + sat; // 有彩度的像素权重更高，避免大片白/黑封面把光晕冲成灰色
          r += rr * w;
          g += gg * w;
          b += bb * w;
          weight += w;
        }
        if (weight === 0) return resolve(null);
        let R = r / weight;
        let G = g / weight;
        let B = b / weight;
        const m = Math.max(R, G, B);
        if (m < 40) return resolve(null); // 近乎纯黑封面：交给渐变色兜底更有颜色
        const k = 235 / m; // 提亮成「发光」级别
        R = Math.min(255, Math.round(R * k));
        G = Math.min(255, Math.round(G * k));
        B = Math.min(255, Math.round(B * k));
        resolve(`rgb(${R}, ${G}, ${B})`);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

type Props = {
  title: string;
  coverUrl: string | null;
  /** 用于兜底氛围色哈希的稳定种子（如详情 URL） */
  seed?: string;
  /** 打包完成：在封面外圈播放 Star burst 动画（pack-done.webm，2 秒一次性） */
  celebrate?: boolean;
};

/**
 * 详情页封面（方案 3）：
 * 1) 鼠标跟随 3D 倾斜（只对鼠标指针生效，触摸端不响应）
 * 2) 封面斜向高光周期性扫过（CSS keyframes）
 * 3) 封面背后一圈从封面主色取样的氛围光（取不到则用标题哈希色）
 */
export const DetailCover: React.FC<Props> = ({ title, coverUrl, seed, celebrate = false }) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const [tilt, setTilt] = useState({ x: 0, y: 0 });
  const [hovered, setHovered] = useState(false);
  const [ambient, setAmbient] = useState<string | null>(null);

  const fallbackAmbient = useMemo(() => {
    const hash = hashString(seed || title || 'inkstream');
    return FALLBACK_AMBIENT[hash % FALLBACK_AMBIENT.length];
  }, [seed, title]);

  useEffect(() => {
    let alive = true;
    setAmbient(null);
    if (!coverUrl) return;
    sampleCoverColor(coverUrl).then((color) => {
      if (alive && color) setAmbient(color);
    });
    return () => {
      alive = false;
    };
  }, [coverUrl]);

  const handleMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse') return;
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = (event.clientX - rect.left) / rect.width - 0.5;
    const py = (event.clientY - rect.top) / rect.height - 0.5;
    setTilt({ x: -py * 10, y: px * 12 });
  };

  const handleLeave = () => {
    setHovered(false);
    setTilt({ x: 0, y: 0 });
  };

  const glow = ambient || fallbackAmbient;

  return (
    <div
      className="detail-cover"
      onPointerMove={handleMove}
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse') setHovered(true);
      }}
      onPointerLeave={handleLeave}
    >
      <div
        className="detail-cover__glow"
        style={{
          background: `radial-gradient(circle at 50% 45%, ${glow} 0%, transparent 68%)`,
        }}
        aria-hidden="true"
      />
      <div
        ref={stageRef}
        className="detail-cover__stage"
        style={{
          transform: `rotateX(${tilt.x}deg) rotateY(${tilt.y}deg) scale(${hovered ? 1.03 : 1})`,
        }}
      >
        <div className="detail-cover__face">
          {coverUrl ? (
            <img
              src={coverUrl}
              alt={title}
              width={192}
              height={288}
              className="detail-cover__img"
              draggable={false}
            />
          ) : (
            <span className="detail-cover__fallback" aria-hidden="true">
              书
            </span>
          )}
          <div className="detail-cover__sheen" aria-hidden="true" />
        </div>
      </div>
      {celebrate && (
        <video
          key="celebrate"
          className="detail-cover__burst"
          src="/motion/pack-done.webm"
          autoPlay
          muted
          playsInline
          preload="auto"
          aria-hidden="true"
          tabIndex={-1}
          data-motion="complete"
        />
      )}
    </div>
  );
};
