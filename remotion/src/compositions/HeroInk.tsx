import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { INK } from '../theme';
import { InkField } from '../components/InkField';
import { Sparkles } from '../components/Sparkles';

const WIDTH = 1920;
const HEIGHT = 1080;

/**
 * 首页 Hero 背景（方案 1）：墨色极光 + 光带 + 星屑，8 秒无缝循环，1920×1080。
 * 作为 <video> 垫在 App 首屏内容后面；暗背景 + 中心偏下光带，文字压在上面仍然清晰。
 */
export const HeroInk: React.FC = () => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const t = (frame / durationInFrames) * Math.PI * 2;

  // 整数倍频的正弦波：t=0 与 t=2π 完全一致，保证循环接缝不可见
  const ribbon = (yBase: number, amp: number, phase: number, speed: number) => {
    const p1 = yBase + Math.sin(t * speed + phase) * amp;
    const p2 = yBase + Math.sin(t * speed + phase + 1.4) * amp * 0.8;
    const p3 = yBase + Math.sin(t * speed + phase + 2.6) * amp;
    return `M -300 ${p1} C 300 ${p1 - amp} 600 ${p2 + amp} 1080 ${p2} S 1700 ${p3 + amp} 2220 ${p3}`;
  };

  return (
    <AbsoluteFill style={{ backgroundColor: INK.bg, overflow: 'hidden' }}>
      <AbsoluteFill
        style={{
          background:
            'radial-gradient(120% 90% at 50% 0%, #1b1040 0%, #0a0618 45%, #05030d 100%)',
        }}
      />
      <InkField
        width={WIDTH}
        height={HEIGHT}
        seed="hero"
        blobCount={7}
        blur={70}
        opacity={0.55}
        palette={[INK.violet, INK.pink, INK.blue, INK.violetDeep, INK.pink]}
      />
      <svg
        width={WIDTH}
        height={HEIGHT}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        style={{ position: 'absolute', inset: 0 }}
      >
        <defs>
          <filter id="hero-ribbon-blur" x="-20%" y="-60%" width="140%" height="220%">
            <feGaussianBlur stdDeviation="46" />
          </filter>
          <linearGradient id="hero-ribbon-1" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={INK.pink} stopOpacity="0" />
            <stop offset="30%" stopColor={INK.pink} />
            <stop offset="70%" stopColor={INK.violet} />
            <stop offset="100%" stopColor={INK.blue} stopOpacity="0" />
          </linearGradient>
          <linearGradient id="hero-ribbon-2" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={INK.blue} stopOpacity="0" />
            <stop offset="40%" stopColor={INK.blue} />
            <stop offset="75%" stopColor={INK.violet} />
            <stop offset="100%" stopColor={INK.pink} stopOpacity="0" />
          </linearGradient>
        </defs>
        {/* 三条横向墨带缓慢摆动，模糊后像极光 */}
        <g filter="url(#hero-ribbon-blur)" style={{ mixBlendMode: 'screen' }}>
          <path
            d={ribbon(430, 82, 0, 1)}
            stroke="url(#hero-ribbon-1)"
            strokeWidth={114}
            fill="none"
            opacity={0.34}
            strokeLinecap="round"
          />
          <path
            d={ribbon(560, 110, 1.7, 2)}
            stroke="url(#hero-ribbon-2)"
            strokeWidth={150}
            fill="none"
            opacity={0.28}
            strokeLinecap="round"
          />
          <path
            d={ribbon(706, 72, 3.1, 1)}
            stroke="url(#hero-ribbon-1)"
            strokeWidth={92}
            fill="none"
            opacity={0.22}
            strokeLinecap="round"
          />
        </g>
        {/* 地平线紫光 */}
        <ellipse
          cx={960}
          cy={1130}
          rx={1100}
          ry={270}
          fill={INK.violet}
          opacity={0.24}
          filter="url(#hero-ribbon-blur)"
        />
        <Sparkles count={48} width={WIDTH} height={HEIGHT} />
      </svg>
      {/* 暗角：保证页面顶部标题和搜索框区域有足够对比度 */}
      <AbsoluteFill
        style={{
          background:
            'radial-gradient(85% 75% at 50% 42%, rgba(5,3,13,0) 38%, rgba(5,3,13,.58) 100%)',
        }}
      />
    </AbsoluteFill>
  );
};
