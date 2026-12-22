import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  RefreshCw,
  Trophy,
  WifiOff,
} from 'lucide-react';
import { PROVIDERS } from '../services/source';
import type { Novel } from '../types';
import type { RankingCapability, RankingPageData } from '../services/sources/shared/types';

interface SourceRankingsProps {
  sourceName: string;
  /** 点击书籍：交给 App 打开详情并下载 */
  onPickNovel: (novel: Novel) => void;
}

/**
 * 模块级缓存：返回书源列表 / 进详情再回来不用重新请求，也不闪骨架喵~
 * 5 分钟内的缓存算「新鲜」直接命中；过期了也先把旧榜单顶上，再后台静默刷新。
 */
const PAGE_CACHE_TTL_MS = 5 * 60_000;
const PAGE_CACHE_MAX = 64;
interface PageCacheEntry {
  data: RankingPageData;
  at: number;
}
const pageCache = new Map<string, PageCacheEntry>();
/** 在途请求：同一榜单同一页同时只会有一个请求（组件 effect 与后台预取共用） */
const inflightPages = new Map<string, Promise<RankingPageData>>();

const cacheKeyOf = (prefix: string, type: string, page: number): string => `${prefix}:${type}:${page}`;

const readPageCache = (key: string): { entry: PageCacheEntry | null; fresh: boolean } => {
  const entry = pageCache.get(key);
  if (!entry) return { entry: null, fresh: false };
  return { entry, fresh: Date.now() - entry.at < PAGE_CACHE_TTL_MS };
};

const writePageCache = (key: string, data: RankingPageData) => {
  if (pageCache.size >= PAGE_CACHE_MAX && !pageCache.has(key)) {
    const oldest = [...pageCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) pageCache.delete(oldest[0]);
  }
  pageCache.set(key, { data, at: Date.now() });
};

const loadRankingPage = (
  ranking: RankingCapability,
  prefix: string,
  type: string,
  page: number
): Promise<RankingPageData> => {
  const key = cacheKeyOf(prefix, type, page);
  const { entry, fresh } = readPageCache(key);
  if (entry && fresh) return Promise.resolve(entry.data);
  const running = inflightPages.get(key);
  if (running) return running;
  const task = ranking
    .fetchPage(type, page)
    .then((res) => {
      writePageCache(key, res);
      return res;
    })
    .finally(() => {
      inflightPages.delete(key);
    });
  inflightPages.set(key, task);
  return task;
};

/** 当前页到手后，按顺序在后台预取下一页 + 其他榜单第一页，翻页 / 切榜单秒开喵~ */
const prefetchAround = (
  ranking: RankingCapability,
  prefix: string,
  currentType: string,
  current: RankingPageData,
  allTypes: { key: string }[]
) => {
  const jobs: Array<{ type: string; page: number }> = [];
  if (current.totalPages > current.page) jobs.push({ type: currentType, page: current.page + 1 });
  for (const t of allTypes) {
    if (t.key !== currentType) jobs.push({ type: t.key, page: 1 });
  }
  if (jobs.length === 0) return;
  const run = (index: number) => {
    if (index >= jobs.length) return;
    const job = jobs[index];
    const next = () => setTimeout(() => run(index + 1), 120);
    const { fresh } = readPageCache(cacheKeyOf(prefix, job.type, job.page));
    if (fresh) {
      next();
      return;
    }
    const task = loadRankingPage(ranking, prefix, job.type, job.page);
    task.then(next, next);
  };
  // 稍等一拍再开始，别和当前页的渲染抢带宽
  setTimeout(() => run(0), 350);
};

const friendlyRankError = (raw: unknown): string => {
  const msg = String((raw as any)?.message || raw || '');
  if (!msg) return '榜单加载失败，请稍后再试';
  if (/timeout|abort/i.test(msg)) return '榜单加载超时，请点击重试';
  if (/HTTP 5\d\d|Failed to fetch|NetworkError|Load failed|network/i.test(msg)) {
    return '榜单暂时加载失败，请稍后重试';
  }
  return msg.length > 120 ? '榜单加载失败，请稍后重试' : msg;
};

/**
 * 模块级视图记忆：从榜单点进详情页再返回时，回到原来的榜单类型和页码，
 * 不要重置成第一个榜单 + 第一页（组件会随书源面板卸载重挂，state 会丢）喵~
 */
interface RankingViewMemory {
  type: string;
  page: number;
}
const viewMemory = new Map<string, RankingViewMemory>();

const prettyStatus = (label: string): string => {
  const s = (label || '').trim();
  if (/連載|连载/.test(s)) return '连载中';
  if (/完結|完结/.test(s)) return '已完结';
  return s;
};

const metaLine = (author: string, statusLabel: string, words: string): string =>
  [author, prettyStatus(statusLabel), words].filter(Boolean).join(' · ');

const SKELETON_ROWS = [0, 1, 2, 3, 4, 5];

export const SourceRankings: React.FC<SourceRankingsProps> = ({ sourceName, onPickNovel }) => {
  const provider = useMemo(() => PROVIDERS.find((p) => p.name === sourceName), [sourceName]);
  const ranking = provider?.rankings;
  const types = useMemo(() => ranking?.types ?? [], [ranking]);
  const cachePrefix = provider?.key || sourceName;

  // 上次离开时停留的榜单类型 / 页码（没有或类型已失效就回到默认第一个榜单第一页）喵~
  const initialView = useMemo(() => {
    const mem = viewMemory.get(cachePrefix);
    const savedType = mem && types.some((t) => t.key === mem.type) ? mem.type : types[0]?.key ?? '';
    const savedPage = mem && savedType === mem.type ? Math.max(1, Math.floor(Number(mem.page) || 1)) : 1;
    return { type: savedType, page: savedPage };
  }, [cachePrefix, types]);

  const [type, setType] = useState<string>(() => initialView.type);
  const [page, setPage] = useState<number>(() => initialView.page);
  // 缓存里有就直接用缓存当首屏数据：返回榜单时不再闪骨架、也不再发请求喵~
  const [data, setData] = useState<RankingPageData | null>(() => {
    if (!ranking || !initialView.type) return null;
    return readPageCache(cacheKeyOf(cachePrefix, initialView.type, initialView.page)).entry?.data ?? null;
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const segRef = useRef<HTMLDivElement | null>(null);
  const [thumb, setThumb] = useState({ left: 0, width: 0 });

  // 记住当前停留在哪个榜单第几页，组件卸载重挂后接着看喵~
  useEffect(() => {
    if (!type) return;
    viewMemory.set(cachePrefix, { type, page });
  }, [cachePrefix, type, page]);

  // 拉取当前榜单页：新鲜缓存直接命中；过期缓存先展示再后台刷新；同一页在途请求复用喵~
  useEffect(() => {
    if (!ranking || !type) return;
    const key = cacheKeyOf(cachePrefix, type, page);
    const { entry, fresh } = readPageCache(key);
    let cancelled = false;

    if (entry) {
      setData(entry.data);
      setError(null);
    }
    if (fresh) {
      setLoading(false);
      return;
    }

    setLoading(true);
    if (!entry) setError(null);

    loadRankingPage(ranking, cachePrefix, type, page)
      .then((res) => {
        if (cancelled) return;
        setData(res);
        setError(null);
        prefetchAround(ranking, cachePrefix, type, res, types);
      })
      .catch((e: any) => {
        if (cancelled) return;
        // 已有旧榜单可看时保留旧数据，彻底没数据才展示错误卡片
        if (!entry) {
          setData(null);
          setError(friendlyRankError(e));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [ranking, provider, sourceName, type, page, reloadTick, cachePrefix, types]);

  // 分段控件的滑块位置（font / 尺寸变化后重新量一次）喵~
  useEffect(() => {
    const seg = segRef.current;
    if (!seg) return;
    const measure = () => {
      const active = seg.querySelector<HTMLElement>('.ss-segmented__item.is-active');
      if (active) {
        setThumb({ left: active.offsetLeft, width: active.offsetWidth });
        const target = active.offsetLeft - (seg.clientWidth - active.offsetWidth) / 2;
        seg.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
      }
    };
    measure();
    const raf = window.requestAnimationFrame(measure);
    // 字体晚到会让分段文字宽度变化，字体就绪后再量一次
    const fonts = (document as any).fonts;
    if (fonts?.ready?.then) {
      fonts.ready.then(measure).catch(() => {});
    }
    window.addEventListener('resize', measure);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', measure);
    };
  }, [type, types.length]);

  const peekCached = useCallback(
    (t: string, p: number): RankingPageData | null =>
      readPageCache(cacheKeyOf(cachePrefix, t, p)).entry?.data ?? null,
    [cachePrefix]
  );

  const selectType = useCallback(
    (next: string) => {
      if (next === type) return;
      const cached = peekCached(next, 1);
      setType(next);
      setPage(1);
      setData(cached);
      setError(null);
      setLoading(!cached);
    },
    [type, peekCached]
  );

  const goPage = useCallback(
    (next: number) => {
      if (loading) return;
      if (next < 1) return;
      const max = data?.totalPages ?? 1;
      if (next > max) return;
      const cached = peekCached(type, next);
      setData(cached);
      setError(null);
      setPage(next);
      setLoading(!cached);
    },
    [data, loading, peekCached, type]
  );

  const refresh = useCallback(() => {
    if (!ranking || !type) return;
    pageCache.delete(cacheKeyOf(cachePrefix, type, page));
    setReloadTick((t) => t + 1);
  }, [ranking, type, page, cachePrefix]);

  if (!ranking) {
    return (
      <div className="ss-empty">
        <span className="ss-empty__icon" aria-hidden="true">
          <Trophy size={22} />
        </span>
        <p className="ss-empty__title">排行榜单暂未开放</p>
        <p className="ss-empty__desc">
          {sourceName} 还没有可用的榜单数据，回到搜索页输入书名即可聚合搜索。
        </p>
      </div>
    );
  }

  return (
    <div className="ss-rank" aria-label={`${sourceName}排行榜单`}>
      <div className="ss-rank__toolbar">
        <div className="ss-segmented" role="tablist" aria-label="榜单类型" ref={segRef}>
          <span
            className="ss-segmented__thumb"
            aria-hidden="true"
            style={{
              width: thumb.width,
              transform: `translate3d(${thumb.left}px, 0, 0)`,
              opacity: thumb.width > 0 ? 1 : 0,
            }}
          />
          {types.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={t.key === type}
              className={`ss-segmented__item ${t.key === type ? 'is-active' : ''}`}
              onClick={() => selectType(t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`ss-refresh ${loading ? 'is-spinning' : ''}`}
          onClick={refresh}
          disabled={loading}
          aria-label="刷新榜单"
          title="刷新榜单"
        >
          <RefreshCw size={16} aria-hidden="true" />
        </button>
      </div>

      <div className="ss-rank__scroll">
        {error ? (
          <div className="ss-empty">
            <span className="ss-empty__icon" aria-hidden="true">
              <WifiOff size={22} />
            </span>
            <p className="ss-empty__title">榜单暂时加载失败</p>
            <p className="ss-empty__desc">{error}</p>
            <button type="button" className="ss-retry" onClick={refresh}>
              <RefreshCw size={14} aria-hidden="true" />
              重新加载
            </button>
          </div>
        ) : loading && !data ? (
          <ul className="ss-rank-list" aria-busy="true" aria-label="正在加载榜单">
            {SKELETON_ROWS.map((i) => (
              <li key={i} className="ss-rank-item" style={{ '--i': i } as React.CSSProperties}>
                <div className="ss-rank-row ss-rank-row--skeleton" aria-hidden="true">
                  <span className="ss-sk ss-sk--num" />
                  <span className="ss-sk ss-sk--cover" />
                  <span className="ss-sk-copy">
                    <span className="ss-sk ss-sk--title" />
                    <span className="ss-sk ss-sk--meta" />
                    <span className="ss-sk ss-sk--desc" />
                  </span>
                </div>
              </li>
            ))}
          </ul>
        ) : data ? (
          <ol className="ss-rank-list" start={1}>
            {data.entries.map((entry, index) => {
              const meta = metaLine(entry.novel.author, entry.statusLabel, entry.words);
              return (
                <li
                  key={entry.novel.id}
                  className="ss-rank-item"
                  style={{ '--i': Math.min(index, 9) } as React.CSSProperties}
                >
                  <button
                    type="button"
                    className="ss-rank-row"
                    onClick={() => onPickNovel(entry.novel)}
                    aria-label={`查看《${entry.novel.title}》详情并下载`}
                  >
                    <span
                      className={`ss-rank-num ${entry.rank <= 3 ? 'is-top' : ''}`}
                      data-rank={entry.rank}
                      aria-label={`第 ${entry.rank} 名`}
                    >
                      {entry.rank <= 3 && (
                        <video
                          className="ss-rank-shine"
                          src={`/motion/rank-${entry.rank}.webm`}
                          autoPlay
                          muted
                          loop
                          playsInline
                          preload="auto"
                          aria-hidden="true"
                          tabIndex={-1}
                          data-motion="rank"
                        />
                      )}
                      <span className="ss-rank-num__text">{entry.rank}</span>
                    </span>
                    <span className="ss-rank-cover">
                      {entry.novel.coverUrl ? (
                        <img
                          src={entry.novel.coverUrl}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          width={44}
                          height={62}
                        />
                      ) : (
                        <span className="ss-rank-cover__fallback" aria-hidden="true">
                          书
                        </span>
                      )}
                    </span>
                    <span className="ss-rank-copy">
                      <span className="ss-rank-title">{entry.novel.title}</span>
                      {meta && <span className="ss-rank-meta">{meta}</span>}
                      {entry.novel.description && <span className="ss-rank-desc">{entry.novel.description}</span>}
                      {(entry.metric || entry.updatedAt) && (
                        <span className="ss-rank-foot">
                          {entry.metric && <span className="ss-rank-metric">{entry.metric}</span>}
                          {entry.updatedAt && <span className="ss-rank-updated">{entry.updatedAt}</span>}
                        </span>
                      )}
                    </span>
                    <span className="ss-rank-dl" aria-hidden="true">
                      <Download size={15} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        ) : null}
      </div>

      {data && data.totalPages > 1 && !error && (
        <nav className="ss-pager" aria-label="榜单分页">
          <button
            type="button"
            className="ss-pager__btn"
            onClick={() => goPage(page - 1)}
            disabled={page <= 1 || loading}
          >
            <ChevronLeft size={16} aria-hidden="true" />
            上一页
          </button>
          <span className="ss-pager__label" aria-live="polite">
            {data.page}
            <span className="ss-pager__slash">/</span>
            {data.totalPages}
          </span>
          <button
            type="button"
            className="ss-pager__btn"
            onClick={() => goPage(page + 1)}
            disabled={page >= data.totalPages || loading}
          >
            下一页
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </nav>
      )}
    </div>
  );
};
