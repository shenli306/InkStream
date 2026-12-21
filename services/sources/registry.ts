/**
 * 书源注册表喵~
 *
 * PROVIDERS 是「参与聚合搜索」的书源集合；
 * 注意 dingdian 虽然未列入 PROVIDERS，
 * 但可通过 getProviderByName 按名字取到（见 ../api.ts）。
 * wanbenge 已转正：域名 jizai22.com 可达，搜索走 GBK /api/gbk-search，正文走 /api/proxy。
 * alicesw 已转正：站点本身可达（check-host 18 节点里 17 个 200），
 * 之前置灰只是因为本机直连超时，部署环境没这个问题喵~
 */
import type { SourceProvider } from './shared/types';
import { wanbengeProvider } from './providers/wanbenge';
import { shukugeProvider } from './providers/shukuge';
import { bqguiProvider } from './providers/bqgui';
import { qbwxProvider } from './providers/qbwx';
import { aliceswProvider } from './providers/alicesw';

export const PROVIDERS: SourceProvider[] = [wanbengeProvider, shukugeProvider, bqguiProvider, qbwxProvider, aliceswProvider];
export const SOURCE_UNAVAILABLE_REASONS: Readonly<Record<string, string>> = {
  '顶点小说网': '原域名 DNS 已失效',
};
export const SOURCE_DESCRIPTIONS: Readonly<Record<string, string>> = {
  '完本阁': 'jizai22.com，GBK 搜索 + 全本目录',
  '书库阁': 'shukuge.com，搜索 /Search?wd=，正文直出',
  '笔趣阁(GUI)': 'apibi.cc 接口，AES 令牌取正文',
  '爱丽丝书屋': 'alicesw.com 接口 + alicesw.cc 镜像榜单，支持整本下载',
  '全本文学': 'qbwx.org，男频 / 女频全本小说，支持全文下载',
};
// 书源启用/禁用配置喵~ (所有书源均已启用)
export const SOURCE_ENABLED_CONFIG: Record<string, boolean> = {
  '完本阁': true,
  '书库阁': true,
  '顶点小说网': false,
  '笔趣阁(GUI)': true,
  '爱丽丝书屋': true,
  '全本文学': true,
};

/**
 * localStorage 键名。
 * v2：爱丽丝书屋从「不可用」（旧配置里被写死 false）转正，
 * 旧键里存的 false 会在 loadSourceConfig 里被合并回来，所以换键让新默认值生效喵~
 */
const SOURCE_CONFIG_KEY = 'inkstream_source_config_v2';

// 设置书源启用状态喵~
export const setSourceEnabled = (sourceName: string, enabled: boolean): void => {
  SOURCE_ENABLED_CONFIG[sourceName] = sourceName in SOURCE_UNAVAILABLE_REASONS ? false : enabled;
  try {
    localStorage.setItem(SOURCE_CONFIG_KEY, JSON.stringify(SOURCE_ENABLED_CONFIG));
  } catch (e) {
    console.warn('[Source] Failed to save source config to localStorage喵~', e);
  }
};

// 从 localStorage 加载书源配置喵~
export const loadSourceConfig = (): Record<string, boolean> => {
  // 确保默认所有书源都是启用的
  const defaultConfig: Record<string, boolean> = Object.fromEntries(
    PROVIDERS.map(provider => [
      provider.name,
      provider.name in SOURCE_UNAVAILABLE_REASONS
        ? false
        : (provider.name in SOURCE_ENABLED_CONFIG ? SOURCE_ENABLED_CONFIG[provider.name] : true),
    ])
  );
  
  // 先重置为默认配置
  Object.assign(SOURCE_ENABLED_CONFIG, defaultConfig);
  
  try {
    const saved = localStorage.getItem(SOURCE_CONFIG_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      // 只合并已有的书源配置，保持默认值的同时允许用户自定义
      Object.keys(parsed).forEach(key => {
        if (key in SOURCE_ENABLED_CONFIG) {
          SOURCE_ENABLED_CONFIG[key] = key in SOURCE_UNAVAILABLE_REASONS ? false : parsed[key];
        }
      });
    }
  } catch (e) {
    console.warn('[Source] Failed to load source config from localStorage喵~', e);
  }
  return SOURCE_ENABLED_CONFIG;
};
