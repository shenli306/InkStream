import React from 'react';
import { AbsoluteFill, Img, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { INK } from '../theme';
import { InkField } from '../components/InkField';
import { Sparkles } from '../components/Sparkles';

export type BookShareProps = {
  title: string;
  author: string;
  /** 封面 URL；可为空（则渲染主题渐变的占位封面） */
  coverUrl: string;
  tagline: string;
};

export const bookShareDefaults: BookShareProps = {
  title: '剑来',
  author: '烽火戏诸侯',
  coverUrl: '',
  tagline: 'InkStream · 全网搜书 · 智能分章 · EPUB 打包',
};

const W = 1080;
const H = 1920;

/**
 * 书卡竖版视频（方案 3 的分享贴片）：1080×1920，5 秒，可直接发抖音/小红书/B站动态。
 * 用 props 传书名/作者/封面：npx remotion render src/index.ts BookShare out/book-share.mp4 --props='{"title":"...","author":"...","coverUrl":"..."}'
 */
export const BookShare: React.FC<BookShareProps> = ({ title, author, coverUrl, tagline }) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const t = frame / Math.max(1, durationInFrames);

  const enter = spring({ frame, fps, config: { damping: 16, stiffness: 110, mass: 0.9 } });
  const titleIn = interpolate(frame, [14, 38], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const authorIn = interpolate(frame, [24, 46], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  // 封面上扫过的一道高光：0 → 1 单程
  const sheen = interpolate(frame, [26, 88], [-0.35, 1.35], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const glowPulse = 0.5 + 0.5 * Math.sin(t * Math.PI * 2);
  const coverW = 640;
  const coverH = 960;

  return (
    <AbsoluteFill style={{ backgroundColor: INK.bg, overflow: 'hidden' }}>
      <AbsoluteFill
        style={{
          background:
            'radial-gradient(120% 80% at 50% 0%, #1c1042 0%, #0a0619 50%, #05030d 100%)',
        }}
      />
      <InkField width={W} height={H} seed="book-share" blobCount={6} blur={90} opacity={0.55} />
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ position: 'absolute', inset: 0 }}>
        <Sparkles count={34} width={W} height={H} />
      </svg>

      <AbsoluteFill style={{ alignItems: 'center', paddingTop: 150 }}>
        {/* 品牌条 */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 18,
            padding: '14px 34px',
            borderRadius: 999,
            border: '1.5px solid rgba(255,255,255,0.16)',
            background: 'rgba(255,255,255,0.05)',
            fontFamily: '"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif',
            fontSize: 34,
            letterSpacing: 10,
            color: INK.ink,
            fontWeight: 600,
          }}
        >
          <span
            style={{
              width: 16,
              height: 16,
              borderRadius: 999,
              background: `linear-gradient(135deg, ${INK.pink}, ${INK.blue})`,
              boxShadow: `0 0 ${18 + glowPulse * 14}px ${INK.pink}`,
            }}
          />
          INKSTREAM
        </div>

        {/* 封面卡片 */}
        <div
          style={{
            position: 'relative',
            marginTop: 92,
            width: coverW,
            height: coverH,
            transform: `translateY(${(1 - enter) * 90}px) rotate(${-2.4 + enter * 1.2}deg) scale(${0.92 + enter * 0.08})`,
            opacity: enter,
          }}
        >
          {/* 封面背后光晕 */}
          <div
            style={{
              position: 'absolute',
              inset: -60,
              borderRadius: 80,
              background: `radial-gradient(circle at 30% 20%, ${INK.pink}, transparent 60%), radial-gradient(circle at 75% 80%, ${INK.blue}, transparent 60%)`,
              filter: 'blur(70px)',
              opacity: 0.5 + glowPulse * 0.14,
            }}
          />
          <div
            style={{
              position: 'absolute',
              inset: 0,
              borderRadius: 26,
              overflow: 'hidden',
              border: '2px solid rgba(255,255,255,0.14)',
              backgroundColor: '#17102c',
              boxShadow: '0 40px 90px rgba(0,0,0,0.55)',
            }}
          >
            {coverUrl ? (
              <Img
                src={coverUrl}
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
            ) : (
              <div
                style={{
                  width: '100%',
                  height: '100%',
                  background:
                    'linear-gradient(160deg, #2a1459 0%, #1a0d3d 45%, #0c0724 100%)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontFamily: '"Noto Serif SC","Songti SC","SimSun",serif',
                  fontSize: 300,
                  fontWeight: 700,
                  color: 'rgba(255,255,255,0.16)',
                }}
              >
                {title.slice(0, 1)}
              </div>
            )}
            {/* 高光扫过 */}
            <div
              style={{
                position: 'absolute',
                top: '-20%',
                left: `${sheen * 100}%`,
                width: '42%',
                height: '140%',
                transform: 'rotate(18deg)',
                background:
                  'linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.34) 50%, rgba(255,255,255,0) 100%)',
                filter: 'blur(6px)',
                pointerEvents: 'none',
              }}
            />
          </div>
        </div>

        {/* 书名 */}
        <div
          style={{
            marginTop: 96,
            padding: '0 70px',
            textAlign: 'center',
            fontFamily: '"Noto Serif SC","Songti SC","SimSun",serif',
            fontSize: 82,
            fontWeight: 800,
            lineHeight: 1.16,
            color: '#ffffff',
            letterSpacing: 4,
            opacity: titleIn,
            transform: `translateY(${(1 - titleIn) * 26}px)`,
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
            textShadow: '0 6px 30px rgba(255,77,158,0.28)',
          }}
        >
          {title}
        </div>

        {/* 作者 */}
        <div
          style={{
            marginTop: 34,
            fontFamily: '"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif',
            fontSize: 42,
            fontWeight: 500,
            color: INK.pinkSoft,
            letterSpacing: 3,
            opacity: authorIn,
            transform: `translateY(${(1 - authorIn) * 18}px)`,
          }}
        >
          作者 · {author}
        </div>
      </AbsoluteFill>

      {/* 底部标语 */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 96,
          textAlign: 'center',
          fontFamily: '"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif',
          fontSize: 32,
          letterSpacing: 3,
          color: 'rgba(233,230,247,0.62)',
        }}
      >
        {tagline}
      </div>
    </AbsoluteFill>
  );
};
