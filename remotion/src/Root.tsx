import React from 'react';
import { Composition } from 'remotion';
import { HeroInk } from './compositions/HeroInk';
import { SearchingInk } from './compositions/SearchingInk';
import { EmptyInk } from './compositions/EmptyInk';
import { PackDone } from './compositions/PackDone';
import { RankShine, rankShineDefaults } from './compositions/RankShine';
import { BookShare, bookShareDefaults } from './compositions/BookShare';

export const RemotionRoot: React.FC = () => {
  return (
    <>
      {/* 方案 1：首页 Hero 背景，8 秒循环 */}
      <Composition id="HeroInk" component={HeroInk} durationInFrames={240} fps={30} width={1920} height={1080} />

      {/* 方案 2：状态动效，全部透明底 WebM */}
      <Composition id="SearchingInk" component={SearchingInk} durationInFrames={72} fps={30} width={360} height={360} />
      <Composition id="EmptyInk" component={EmptyInk} durationInFrames={120} fps={30} width={560} height={420} />
      <Composition id="PackDone" component={PackDone} durationInFrames={60} fps={30} width={600} height={600} />

      {/* 方案 3：榜单前三名流光徽章，颜色靠 --props 区分 */}
      <Composition
        id="RankShine"
        component={RankShine}
        durationInFrames={90}
        fps={30}
        width={320}
        height={320}
        defaultProps={rankShineDefaults}
      />

      {/* 方案 3：1080×1920 书卡分享视频，带 props 渲染 */}
      <Composition
        id="BookShare"
        component={BookShare}
        durationInFrames={150}
        fps={30}
        width={1080}
        height={1920}
        defaultProps={bookShareDefaults}
      />
    </>
  );
};
