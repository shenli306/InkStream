/**
 * 服务端小型 TTL 缓存 + single-flight（并发同 key 只打一次上游）喵~
 *
 * 用途：/api/alice、/api/bqg、/api/gbk-search 这些同源桥接路由，
 * 重复搜索 / 反复翻页 / 同一本书重下 / 同一章重试，都直接命中内存缓存，
 * 配合路由层的 s-maxage，热数据从边缘节点直接返回，不用每次回源喵~
 */
type Entry<T> = { value: T; expiresAt: number };

export interface TtlCache<T> {
  get(key: string): T | undefined;
  set(key: string, value: T, ttlMs: number): void;
  delete(key: string): void;
  clear(): void;
  readonly size: number;
}

export function createTtlCache<T>(maxEntries = 500): TtlCache<T> {
  const store = new Map<string, Entry<T>>();
  const prune = () => {
    if (store.size <= maxEntries) return;
    // 先清过期的，再按插入顺序（最旧）淘汰一部分，保证不会无限涨喵~
    const now = Date.now();
    for (const [k, v] of store) {
      if (v.expiresAt <= now) store.delete(k);
    }
    if (store.size <= maxEntries) return;
    const overflow = store.size - Math.floor(maxEntries * 0.8);
    let removed = 0;
    for (const k of store.keys()) {
      store.delete(k);
      if (++removed >= overflow) break;
    }
  };
  return {
    get(key: string): T | undefined {
      const e = store.get(key);
      if (!e) return undefined;
      if (e.expiresAt <= Date.now()) {
        store.delete(key);
        return undefined;
      }
      return e.value;
    },
    set(key: string, value: T, ttlMs: number): void {
      store.delete(key);
      store.set(key, { value, expiresAt: Date.now() + ttlMs });
      prune();
    },
    delete(key: string): void {
      store.delete(key);
    },
    clear(): void {
      store.clear();
    },
    get size(): number {
      return store.size;
    },
  };
}

/** 读缓存 → 没有就单飞执行 loader 并回填；失败不缓存喵~ */
export async function cached<T>(
  cache: TtlCache<T>,
  inflight: Map<string, Promise<T>>,
  key: string,
  ttlMs: number,
  loader: () => Promise<T>
): Promise<T> {
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  let p = inflight.get(key);
  if (!p) {
    p = loader()
      .then((value) => {
        cache.set(key, value, ttlMs);
        return value;
      })
      .finally(() => {
        inflight.delete(key);
      });
    inflight.set(key, p);
  }
  return p;
}
