import React from 'react';
import { AbsoluteFill, Easing, interpolate, random, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { INK } from '../theme';

const SIZE = 600;
const C = SIZE / 2;

const STAR_PATH =
  'M 0 -12 C 2 -3 3 -2 12 0 C 3 2 2 3 0 12 C -2 3 -3 2 -12 0 C -3 -2 -2 -3 0 -12 Z';

/**
 * 打包完成（方案 2）：一圈粉色/蓝色星屑爆开 + 两圈扩散光环 + 星星弹出，2 秒一次性，600×600 透明底。
 * 中心留空：DOM 里的真实封面压在上面，光环绕着封面炸开。
 */
export const PackDone: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const burst = interpolate(frame, [0, durationInFrames - 8], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });

  const palette = [INK.pink, INK.blue, INK.pinkSoft, INK.blueSoft, INK.violet, INK.gold];

  const particles = new Array(46).fill(0).map((_, i) => {
    const angle = (i / 46) * Math.PI * 2 + (random(`pk-a-${i}`) - 0.5) * 0.22;
    const r0 = 86 + random(`pk-r0-${i}`) * 20;
    const r1 = 196 + random(`pk-r1-${i}`) * 86;
    const radius = r0 + (r1 - r0) * burst;
    const size = (4.5 + random(`pk-s-${i}`) * 6) * (1 - burst * 0.55);
    const delay = random(`pk-d-${i}`) * 6;
    const opacity = interpolate(frame, [delay, delay + 6, 34, durationInFrames], [0, 1, 0.95, 0], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    });
    return {
      x: C + Math.cos(angle) * radius,
      y: C + Math.sin(angle) * radius,
      r: Math.max(0.5, size),
      fill: palette[i % palette.length],
      opacity,
    };
  });

  const rings = [0, 9].map((start, i) => {
    const p = interpolate(frame, [start, start + 42], [0, 1], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.out(Easing.cubic),
    });
    return {
      r: 92 + p * 182,
      opacity: (1 - p) * (i === 0 ? 0.85 : 0.55),
      width: 9 * (1 - p) + 1.2,
      color: i === 0 ? INK.pink : INK.blue,
    };
  });

  const stars = new Array(6).fill(0).map((_, i) => {
    const angle = (i / 6) * Math.PI * 2 + 0.5;
    const radius = 150 + random(`pk-star-r-${i}`) * 80;
    const delay = 10 + random(`pk-star-d-${i}`) * 10;
    const s = spring({ frame: frame - delay, fps, config: { damping: 11, stiffness: 160, mass: 0.7 } });
    const fade = interpolate(frame, [durationInFrames - 18, durationInFrames], [1, 0], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    });
    return {
      x: C + Math.cos(angle) * radius,
      y: C + Math.sin(angle) * radius,
      scale: s * (0.7 + random(`pk-star-s-${i}`) * 0.6),
      fill: i % 2 === 0 ? INK.pinkSoft : INK.blueSoft,
      opacity: fade * s,
      rotate: (1 - s) * 60,
    };
  });

  const coreGlow = interpolate(frame, [0, 8, 22, 44], [0, 0.55, 0.4, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill style={{ backgroundColor: 'transparent' }}>
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
        <defs>
          <filter id="pk-glow" x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="10" />
          </filter>
          <radialGradient id="pk-core" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fff" stopOpacity="0.9" />
            <stop offset="40%" stopColor={INK.pinkSoft} stopOpacity="0.5" />
            <stop offset="100%" stopColor={INK.pink} stopOpacity="0" />
          </radialGradient>
        </defs>

        <circle cx={C} cy={C} r={130} fill="url(#pk-core)" opacity={coreGlow} />

        {rings.map((ring, i) => (
          <circle
            key={i}
            cx={C}
            cy={C}
            r={ring.r}
            fill="none"
            stroke={ring.color}
            strokeWidth={ring.width}
            opacity={ring.opacity}
            filter="url(#pk-glow)"
          />
        ))}

        {particles.map((p, i) => (
          <circle key={i} cx={p.x} cy={p.y} r={p.r} fill={p.fill} opacity={p.opacity} />
        ))}

        {stars.map((s, i) => (
          <path
            key={i}
            d={STAR_PATH}
            fill={s.fill}
            opacity={s.opacity}
            transform={`translate(${s.x} ${s.y}) rotate(${s.rotate}) scale(${s.scale})`}
          />
        ))}
      </svg>
    </AbsoluteFill>
  );
};
