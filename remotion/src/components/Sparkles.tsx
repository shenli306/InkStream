import React from 'react';
import { random, useCurrentFrame, useVideoConfig } from 'remotion';
import { INK } from '../theme';

type Props = {
  count?: number;
  width: number;
  height: number;
  /** 上升一整轮所需帧数占总时长的比例来源：progress = frame/duration，整数倍频保证循环无缝 */
  rise?: number;
};

/**
 * 向上飘的星屑：在 progress 从 0 到 1 的过程中从底部升到顶部并淡入淡出，循环无跳变。
 */
export const Sparkles: React.FC<Props> = ({ count = 40, width, height, rise = 1 }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const progress = ((frame / Math.max(1, durationInFrames)) * rise) % 1;

  return (
    <g>
      {new Array(count).fill(0).map((_, i) => {
        const bx = random(`sp-x-${i}`) * width;
        const by = random(`sp-y-${i}`) * height;
        const size = 1.2 + random(`sp-s-${i}`) * 2.8;
        const phase = random(`sp-p-${i}`);
        const p = (progress + phase) % 1;
        const y = by - p * height * 0.16;
        const a = Math.sin(Math.PI * p) * (0.35 + random(`sp-a-${i}`) * 0.5);
        const color = i % 3 === 0 ? INK.pinkSoft : i % 3 === 1 ? INK.blueSoft : '#ffffff';
        return <circle key={i} cx={bx} cy={y} r={size} fill={color} opacity={a} />;
      })}
    </g>
  );
};
