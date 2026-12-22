import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { INK } from '../theme';

const SIZE = 360;
const C = SIZE / 2;

type StarProps = {
  x: number;
  y: number;
  scale: number;
  opacity: number;
  color: string;
};

const Star: React.FC<StarProps> = ({ x, y, scale, opacity, color }) => (
  <path
    d="M 0 -12 C 2 -3 3 -2 12 0 C 3 2 2 3 0 12 C -2 3 -3 2 -12 0 C -3 -2 -2 -3 0 -12 Z"
    fill={color}
    opacity={opacity}
    transform={`translate(${x} ${y}) scale(${scale})`}
  />
);

/**
 * 搜索中（方案 2）：墨环 + 三颗绕轨道墨滴，2.4 秒无缝循环，360×360 透明底。
 */
export const SearchingInk: React.FC = () => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const t = frame / Math.max(1, durationInFrames); // 0..1
  const ringAngle = t * 360;

  const dots = [0, 1, 2].map((i) => {
    const a = t * Math.PI * 2 + (i * Math.PI * 2) / 3;
    const rr = 54 + Math.sin(t * Math.PI * 2 + i * 1.7) * 7;
    return {
      x: C + Math.cos(a) * rr,
      y: C + Math.sin(a) * rr,
      r: [32, 25, 19][i],
      fill: ['url(#search-pink)', 'url(#search-blue)', 'url(#search-violet)'][i],
    };
  });

  const starAngle = -t * Math.PI * 2;
  const starPulse = 0.75 + Math.sin(t * Math.PI * 2) * 0.25;

  return (
    <AbsoluteFill style={{ backgroundColor: 'transparent' }}>
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
        <defs>
          <linearGradient id="search-ring" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={INK.pink} />
            <stop offset="55%" stopColor={INK.violet} />
            <stop offset="100%" stopColor={INK.blue} />
          </linearGradient>
          <radialGradient id="search-pink" cx="35%" cy="30%" r="75%">
            <stop offset="0%" stopColor="#ffd3ea" />
            <stop offset="100%" stopColor={INK.pink} />
          </radialGradient>
          <radialGradient id="search-blue" cx="35%" cy="30%" r="75%">
            <stop offset="0%" stopColor="#d9f2ff" />
            <stop offset="100%" stopColor={INK.blue} />
          </radialGradient>
          <radialGradient id="search-violet" cx="35%" cy="30%" r="75%">
            <stop offset="0%" stopColor="#b9a8ff" />
            <stop offset="100%" stopColor={INK.violet} />
          </radialGradient>
          <filter id="search-soft" x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="3" />
          </filter>
          <filter id="search-glow" x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="9" />
          </filter>
        </defs>

        {/* 轨道底环 */}
        <circle cx={C} cy={C} r={54} fill="none" stroke="rgba(255,255,255,0.10)" strokeWidth={2} strokeDasharray="3 9" />
        <circle cx={C} cy={C} r={130} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth={3} />

        {/* 主墨环：一段发光圆弧绕圈 */}
        <g transform={`rotate(${ringAngle} ${C} ${C})`}>
          <circle
            cx={C}
            cy={C}
            r={128}
            fill="none"
            stroke="url(#search-ring)"
            strokeWidth={12}
            strokeLinecap="round"
            strokeDasharray="180 624"
            filter="url(#search-glow)"
            opacity={0.85}
          />
          <circle
            cx={C}
            cy={C}
            r={128}
            fill="none"
            stroke="url(#search-ring)"
            strokeWidth={7}
            strokeLinecap="round"
            strokeDasharray="180 624"
          />
        </g>

        {/* 中心墨核 */}
        <circle cx={C} cy={C} r={30} fill={INK.violet} opacity={0.35} filter="url(#search-glow)" />

        {/* 三颗绕行星 */}
        <g filter="url(#search-soft)">
          {dots.map((d, i) => (
            <circle key={i} cx={d.x} cy={d.y} r={d.r} fill={d.fill} />
          ))}
        </g>

        {/* 反方向转的星屑 */}
        <Star
          x={C + Math.cos(starAngle) * 128}
          y={C + Math.sin(starAngle) * 128}
          scale={starPulse * 0.9}
          opacity={0.9}
          color={INK.pinkSoft}
        />
        <Star
          x={C + Math.cos(starAngle + Math.PI) * 128}
          y={C + Math.sin(starAngle + Math.PI) * 128}
          scale={(1.5 - starPulse) * 0.7}
          opacity={0.7}
          color={INK.blueSoft}
        />
      </svg>
    </AbsoluteFill>
  );
};
