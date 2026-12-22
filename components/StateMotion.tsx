"use client";

import React from 'react';

type MotionName = 'searching' | 'empty' | 'complete';

const MOTION: Record<MotionName, { src: string; loop: boolean }> = {
  searching: { src: '/motion/searching-ink.webm', loop: true },
  empty: { src: '/motion/empty-ink.webm', loop: true },
  complete: { src: '/motion/pack-done.webm', loop: false },
};

/**
 * 状态动效（方案 2）：透明底 WebM，由 Remotion 渲染在 public/motion/。
 * searching → 搜索中墨环；empty → 无结果翻页书本；complete → 打包完成星屑爆开。
 * 默认静音自动播放，系统「减弱动态效果」时由 globals.css 的 [data-motion] 规则隐藏。
 */
export const StateMotion: React.FC<{ name: MotionName; className?: string }> = ({ name, className }) => {
  const motion = MOTION[name];
  return (
    <video
      className={className}
      src={motion.src}
      autoPlay
      muted
      loop={motion.loop}
      playsInline
      preload="auto"
      aria-hidden="true"
      tabIndex={-1}
      draggable={false}
      data-motion={name}
    />
  );
};
