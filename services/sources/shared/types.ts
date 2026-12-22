/**
 * 书源共享类型喵~
 */
import type { Novel, Chapter } from '../../../types';

/** 榜单类型（分段控件的选项） */
export interface RankingType {
  key: string;
  label: string;
}

/** 榜单筛选项（一个周期或一个分类） */
export interface RankingFilterOption {
  key: string;
  label: string;
}

/** 榜单筛选条件：周期（日/周/月/总榜，按榜单而定）+ 分类（为空表示「全部」） */
export interface RankingFetchOptions {
  period?: string;
  category?: string;
}

/** 某个榜单类型可选的周期与分类 */
export interface RankingFilters {
  /** 该榜默认周期（无周期维度时为空串） */
  defaultPeriod: string;
  periods: RankingFilterOption[];
  /** 分类列表（不含「全部」，UI 自己补） */
  categories: RankingFilterOption[];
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
  /** 本次实际生效的周期（可选，仅带筛选的源提供） */
  period?: string;
  /** 榜单说明文案（可选） */
  description?: string;
  /** 更新节奏文案，如「每小时更新 · 更新于 20:07」（可选） */
  updatedText?: string;
}

/** 书源可选的排行榜能力（目前仅爱丽丝书屋提供） */
export interface RankingCapability {
  types: RankingType[];
  fetchPage: (type: string, page: number, options?: RankingFetchOptions) => Promise<RankingPageData>;
  /** 可选：取某榜单类型的可选周期 / 分类 */
  getFilters?: (type: string) => Promise<RankingFilters>;
}

export interface SourceProvider {
  key: string;
  name: string;
  baseUrl: string;
  search: (keyword: string) => Promise<Novel[]>;
  getDetails: (novel: Novel) => Promise<Novel>;
  getChapterContent?: (chapter: Chapter) => Promise<string>;
  /**
   * 可选：整本批量取正文（提速）喵~
   * 入参为一组章节，返回 Map<chapter.url, 清洗后的正文>；没返回的章节视为本批失败，交给调用方重试喵~
   */
  getChapterContentsBatch?: (chapters: Chapter[]) => Promise<Map<string, string>>;
  rankings?: RankingCapability;
}

/** 内部使用的 provider 集合 */
export type ProviderList = SourceProvider[];
