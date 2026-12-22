"use client";

import { useEffect, useState } from 'react';

/**
 * 跟随系统「减弱动态效果」设置。
 * SSR 首帧按 false 渲染，mount 后同步真实值；装饰性动效据此降级为静态封面/关闭。
 */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  return reduced;
}
