import React from 'react';
import { random, useCurrentFrame, useVideoConfig } from 'remotion';
import { INK } from '../theme';

type Props = {
  width: number;
  height: number;
  /** 随机种子：同一 seed 每次渲染的墨团位置一致（同书同动画） */
  seed: string;
  blobCount?: number;
  blur?: number;
  opacity?: number;
  palette?: readonly string[];
};

/**
 * 缓慢呼吸的墨团背景：所有运动都是整数倍频的正弦，首尾帧严格衔接，可无缝循环。
 */
export const InkField: React.FC<Props> = ({
  width,
  height,
  seed,
  blobCount = 6,
  blur = 80,
  opacity = 0.5,
  palette = [INK.violet, INK.pink, INK.blue, INK.violetDeep, INK.pinkSoft],
}) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const t = (frame / Math.max(1, durationInFrames)) * Math.PI * 2;
  const minSide = Math.min(width, height);

  const blobs = new Array(blobCount).fill(0).map((_, i) => {
    const rx = random(`${seed}-x-${i}`);
    const ry = random(`${seed}-y-${i}`);
    const rs = random(`${seed}-s-${i}`);
    const rp = random(`${seed}-p-${i}`);
    const rk = random(`${seed}-k-${i}`);
    const baseX = (0.1 + rx * 0.8) * width;
    const baseY = (0.1 + ry * 0.8) * height;
    const range = (0.06 + rp * 0.08) * minSide;
    const freq = rk > 0.5 ? 1 : 2;
    const x = baseX + Math.cos(t * freq + rp * Math.PI * 2) * range;
    const y = baseY + Math.sin(t * freq + rx * Math.PI * 2) * range;
    const r = (0.16 + rs * 0.2) * minSide;
    return { x, y, r, color: palette[i % palette.length] };
  });

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      style={{ position: 'absolute', inset: 0 }}
    >
      <defs>
        <filter id={`ink-blur-${seed}`} x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation={blur} />
        </filter>
      </defs>
      <g filter={`url(#ink-blur-${seed})`} opacity={opacity}>
        {blobs.map((b, i) => (
          <circle key={i} cx={b.x} cy={b.y} r={b.r} fill={b.color} />
        ))}
      </g>
    </svg>
  );
};
