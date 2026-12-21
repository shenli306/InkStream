/**
 * 书源共享类型喵~
 */
import type { Novel, Chapter } from '../../../types';

/** 榜单类型（分段控件的选项） */
export interface RankingType {
  key: string;
  label: string;
}

/** 榜单里的一本书 */
export interface RankingEntry {
  rank: number;
  novel: Novel;
  /** 站点原始状态文案（連載 / 完結） */
  statusLabel: string;
  /** 字数文案（392.1萬字） */
  words: string;
  /** 榜单单指标（總閱讀 406,032） */
  metric: string;
  /** 更新时间文案 */
  updatedAt: string;
}

/** 一页榜单数据 */
export interface RankingPageData {
  entries: RankingEntry[];
  page: number;
  totalPages: number;
}

/** 书源可选的排行榜能力（目前仅爱丽丝书屋提供） */
export interface RankingCapability {
  types: RankingType[];
  fetchPage: (type: string, page: number) => Promise<RankingPageData>;
}

export interface SourceProvider {
  key: string;
  name: string;
  baseUrl: string;
  search: (keyword: string) => Promise<Novel[]>;
  getDetails: (novel: Novel) => Promise<Novel>;
  getChapterContent?: (chapter: Chapter) => Promise<string>;
  rankings?: RankingCapability;
}

/** 内部使用的 provider 集合 */
export type ProviderList = SourceProvider[];
