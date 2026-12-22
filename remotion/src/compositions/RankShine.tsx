import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { INK } from '../theme';

export type RankShineProps = {
  colorA: string;
  colorB: string;
};

export const rankShineDefaults: RankShineProps = {
  colorA: '#ffd66b',
  colorB: '#ffb347',
};

const SIZE = 320;
const C = SIZE / 2;

/**
 * 榜单前三名徽章流光（方案 3）：320×320 透明底，3 秒无缝循环，垫在排名数字后面。
 * 一个旋转圆角方环 + 一个反向虚线环 + 两颗轨道星屑；颜色由 props 决定（1 金 / 2 粉蓝 / 3 铜蓝）。
 */
export const RankShine: React.FC<RankShineProps> = ({ colorA, colorB }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const t = frame / Math.max(1, durationInFrames); // 0..1
  const angle = t * 360;
  const pulse = 0.5 + 0.5 * Math.sin(t * Math.PI * 2);

  const ringX = 86;
  const ringY = 86;
  const ringSize = 148;

  const star1 = t * Math.PI * 2;
  const star2 = t * Math.PI * 4; // 两圈：整数倍频，循环无缝

  return (
    <AbsoluteFill style={{ backgroundColor: 'transparent' }}>
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
        <defs>
          <linearGradient id="rank-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={colorA} />
            <stop offset="55%" stopColor={colorB} />
            <stop offset="100%" stopColor={colorA} stopOpacity="0.35" />
          </linearGradient>
          <radialGradient id="rank-core" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={colorA} stopOpacity="0.42" />
            <stop offset="100%" stopColor={colorA} stopOpacity="0" />
          </radialGradient>
          <filter id="rank-glow" x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="5" />
          </filter>
        </defs>

        {/* 背光呼吸 */}
        <circle cx={C} cy={C} r={116} fill="url(#rank-core)" opacity={0.2 + pulse * 0.14} />

        {/* 外圈细环 */}
        <circle cx={C} cy={C} r={146} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth={2} />

        {/* 主环：旋转的圆角方环 + 柔光副本 */}
        <g transform={`rotate(${angle} ${C} ${C})`}>
          <rect
            x={ringX}
            y={ringY}
            width={ringSize}
            height={ringSize}
            rx={46}
            fill="none"
            stroke="url(#rank-grad)"
            strokeWidth={12}
            strokeLinecap="round"
            strokeDasharray="236 92"
            filter="url(#rank-glow)"
            opacity={0.55}
          />
          <rect
            x={ringX}
            y={ringY}
            width={ringSize}
            height={ringSize}
            rx={46}
            fill="none"
            stroke="url(#rank-grad)"
            strokeWidth={11}
            strokeLinecap="round"
            strokeDasharray="236 92"
          />
        </g>

        {/* 反向虚线环 */}
        <g transform={`rotate(${-angle * 1.5} ${C} ${C})`}>
          <circle
            cx={C}
            cy={C}
            r={112}
            fill="none"
            stroke={colorB}
            strokeWidth={3.5}
            strokeLinecap="round"
            strokeDasharray="10 26"
            opacity={0.6}
          />
        </g>

        {/* 两颗轨道星屑 */}
        <path
          d="M 0 -9 C 1.4 -2.2 2.2 -1.4 9 0 C 2.2 1.4 1.4 2.2 0 9 C -1.4 2.2 -2.2 1.4 -9 0 C -2.2 -1.4 -1.4 -2.2 0 -9 Z"
          fill="#ffffff"
          opacity={0.9}
          transform={`translate(${C + Math.cos(star1) * 118} ${C + Math.sin(star1) * 118}) scale(${0.8 + pulse * 0.35})`}
        />
        <path
          d="M 0 -9 C 1.4 -2.2 2.2 -1.4 9 0 C 2.2 1.4 1.4 2.2 0 9 C -1.4 2.2 -2.2 1.4 -9 0 C -2.2 -1.4 -1.4 -2.2 0 -9 Z"
          fill={colorA}
          opacity={0.85}
          transform={`translate(${C + Math.cos(star2 + Math.PI) * 132} ${C + Math.sin(star2 + Math.PI) * 132}) scale(${0.7 + (1 - pulse) * 0.3})`}
        />

        {/* 底角淡闪 */}
        <circle cx={C} cy={C} r={4} fill={INK.ink} opacity={0.6} />
      </svg>
    </AbsoluteFill>
  );
};
