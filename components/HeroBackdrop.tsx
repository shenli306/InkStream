"use client";

import React from 'react';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';

/**
 * 首页 Hero 背景（方案 1）：Remotion 渲染的 8 秒无缝循环墨色极光，fixed 垫在最底层。
 * - 首页空态（dim=false）全亮；有内容时压暗到 .38，保证文字可读
 * - 系统开启「减弱动态效果」时只显示静态海报（hero-poster.webp），不自动播放视频
 */
export const HeroBackdrop: React.FC<{ dim?: boolean }> = ({ dim = false }) => {
  const reduced = usePrefersReducedMotion();

  return (
    <div aria-hidden="true" className={`hero-backdrop${dim ? ' is-dim' : ''}`}>
      {reduced ? (
        <img
          className="hero-backdrop__media"
          src="/motion/hero-poster.webp"
          alt=""
          width={1920}
          height={1080}
          draggable={false}
        />
      ) : (
        <video
          className="hero-backdrop__media"
          src="/motion/hero-ink.webm"
          poster="/motion/hero-poster.webp"
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          tabIndex={-1}
          data-motion="hero"
        />
      )}
      <div className="hero-backdrop__veil" />
    </div>
  );
};
