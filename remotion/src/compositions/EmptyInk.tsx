import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { INK } from '../theme';

const W = 560;
const H = 420;

/**
 * 搜索无结果（方案 2）：透明的翻开书本线稿 + 蒸腾墨滴 + 星屑，4 秒无缝循环，560×420。
 * 文案由 React 页面用 DOM 渲染在下面，视频只负责氛围。
 */
export const EmptyInk: React.FC = () => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const t = frame / Math.max(1, durationInFrames); // 0..1
  const wave = Math.sin(t * Math.PI * 2);
  const pageScale = 1 + wave * 0.018;

  // 书页上的行：右页镜像
  const lines = [0, 1, 2, 3].map((i) => 190 + i * 30);

  // 蒸腾的墨滴
  const drops = [0, 1, 2, 3, 4].map((i) => {
    const p = (t + i * 0.2) % 1;
    return {
      x: 280 + (i - 2) * 36 + Math.sin((p + i * 0.13) * Math.PI * 2) * 8,
      y: 136 - p * 96,
      r: 4.5 + (i % 3) * 2.4,
      opacity: Math.sin(Math.PI * p) * 0.85,
      fill: ['#ff8ec4', '#8fd9ff', '#b39bff', '#ffb7dd', '#7fd0ff'][i],
    };
  });

  return (
    <AbsoluteFill style={{ backgroundColor: 'transparent' }}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
        <defs>
          <linearGradient id="empty-stroke" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={INK.pinkSoft} />
            <stop offset="50%" stopColor="#cdb9ff" />
            <stop offset="100%" stopColor={INK.blueSoft} />
          </linearGradient>
          <linearGradient id="empty-page-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.07" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0.01" />
          </linearGradient>
          <filter id="empty-glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="14" />
          </filter>
          <filter id="empty-soft" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="1.2" />
          </filter>
        </defs>

        {/* 地面光晕 */}
        <ellipse cx={280} cy={338} rx={186} ry={20} fill={INK.violet} opacity={0.28} filter="url(#empty-glow)" />
        <ellipse
          cx={280}
          cy={338}
          rx={186}
          ry={20}
          fill="none"
          stroke="rgba(255,255,255,0.14)"
          strokeWidth={2}
          strokeDasharray="2 10"
        />

        {/* 底光：书本背后的柔光 */}
        <ellipse cx={280} cy={232} rx={150} ry={86} fill={INK.violet} opacity={0.1 + (wave * 0.5 + 0.5) * 0.05} filter="url(#empty-glow)" />

        <g filter="url(#empty-soft)">
          {/* 左页 */}
          <g transform={`translate(280 0) scale(${1 - (pageScale - 1)} 1) translate(-280 0)`}>
            <path
              d="M 280 156 C 240 134 192 132 144 144 L 144 294 C 192 282 240 284 280 304 Z"
              fill="url(#empty-page-fill)"
              stroke="url(#empty-stroke)"
              strokeWidth={6}
              strokeLinejoin="round"
            />
            {lines.map((y, i) => (
              <path
                key={`l-${i}`}
                d={`M 276 ${y + 4} C 244 ${y - 12} 204 ${y - 12} 168 ${y - 2}`}
                fill="none"
                stroke="rgba(233,230,247,0.42)"
                strokeWidth={4}
                strokeLinecap="round"
                strokeDasharray="40 10"
                strokeDashoffset={-((t * 150 + i * 22) % 50)}
              />
            ))}
          </g>
          {/* 右页 */}
          <g transform={`translate(280 0) scale(${pageScale} 1) translate(-280 0)`}>
            <path
              d="M 280 156 C 320 134 368 132 416 144 L 416 294 C 368 282 320 284 280 304 Z"
              fill="url(#empty-page-fill)"
              stroke="url(#empty-stroke)"
              strokeWidth={6}
              strokeLinejoin="round"
            />
            {lines.map((y, i) => (
              <path
                key={`r-${i}`}
                d={`M 284 ${y + 4} C 316 ${y - 12} 356 ${y - 12} 392 ${y - 2}`}
                fill="none"
                stroke="rgba(233,230,247,0.42)"
                strokeWidth={4}
                strokeLinecap="round"
                strokeDasharray="40 10"
                strokeDashoffset={-((t * 150 + i * 22 + 25) % 50)}
              />
            ))}
          </g>
          {/* 书脊 */}
          <path d="M 280 156 L 280 304" stroke="url(#empty-stroke)" strokeWidth={5} strokeLinecap="round" opacity={0.85} />
        </g>

        {/* 蒸腾墨滴 */}
        {drops.map((d, i) => (
          <circle key={i} cx={d.x} cy={d.y} r={d.r} fill={d.fill} opacity={d.opacity} />
        ))}

        {/* 两颗脉动星屑 */}
        <path
          d="M 0 -10 C 1.6 -2.5 2.5 -1.6 10 0 C 2.5 1.6 1.6 2.5 0 10 C -1.6 2.5 -2.5 1.6 -10 0 C -2.5 -1.6 -1.6 -2.5 0 -10 Z"
          fill={INK.pinkSoft}
          transform={`translate(438 96) scale(${0.85 + wave * 0.22})`}
          opacity={0.85}
        />
        <path
          d="M 0 -10 C 1.6 -2.5 2.5 -1.6 10 0 C 2.5 1.6 1.6 2.5 0 10 C -1.6 2.5 -2.5 1.6 -10 0 C -2.5 -1.6 -1.6 -2.5 0 -10 Z"
          fill={INK.blueSoft}
          transform={`translate(122 116) scale(${0.85 - wave * 0.22})`}
          opacity={0.8}
        />
      </svg>
    </AbsoluteFill>
  );
};
