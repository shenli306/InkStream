import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  SOURCE_ENABLED_CONFIG,
  loadSourceConfig,
  PROVIDERS,
  SOURCE_DESCRIPTIONS,
  setSourceEnabled,
  SOURCE_UNAVAILABLE_REASONS,
} from '../services/source';
import type { Novel } from '../types';
import { SourceRankings } from './SourceRankings';
import '../source-selector.css';

interface SourceSelectorProps {
  onConfirm: () => void;
  onCancel: () => void;
  /** 从榜单里点了某本书：交给 App 打开详情视图并下载 */
  onPickNovel: (novel: Novel) => void;
  /** 重新打开时直接落到这个书源的榜单页（从详情返回时用） */
  initialSource?: string | null;
}

type AnimationPhase = 'entering' | 'open' | 'closing';
type ViewDirection = 'none' | 'forward' | 'backward';

interface SelectorView {
  /** null = 书源列表；否则是正在查看榜单的书源名 */
  name: string | null;
  dir: ViewDirection;
}

const getInitialSources = () => {
  loadSourceConfig();
  return PROVIDERS.map((provider) => ({
    name: provider.name,
    enabled: SOURCE_ENABLED_CONFIG[provider.name] !== false,
    unavailableReason: SOURCE_UNAVAILABLE_REASONS[provider.name],
    description: SOURCE_DESCRIPTIONS[provider.name],
  }));
};

const SourceSelectorComponent: React.FC<SourceSelectorProps> = ({ onConfirm, onCancel, onPickNovel, initialSource }) => {
  const [sources, setSources] = useState(getInitialSources);
  const [phase, setPhase] = useState<AnimationPhase>('entering');
  const [view, setView] = useState<SelectorView>(() => ({ name: initialSource ?? null, dir: 'none' }));
  const closingRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setPhase('open'));
    return () => {
      window.cancelAnimationFrame(frame);
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  const close = useCallback((callback: () => void) => {
    if (closingRef.current) return;
    closingRef.current = true;
    setPhase('closing');
    closeTimerRef.current = window.setTimeout(callback, 280);
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (view.name !== null) {
          setView({ name: null, dir: 'backward' });
          return;
        }
        close(onCancel);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [close, onCancel, view.name]);

  const toggleSource = useCallback((name: string) => {
    setSources((previous) =>
      previous.map((source) => {
        if (source.name !== name) return source;
        if (source.unavailableReason) return source;
        const enabled = !source.enabled;
        setSourceEnabled(name, enabled);
        return { ...source, enabled };
      })
    );
  }, []);

  const openSource = useCallback((name: string) => {
    setView({ name, dir: 'forward' });
    window.requestAnimationFrame(() => {
      sheetRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }, []);

  const goBack = useCallback(() => {
    setView({ name: null, dir: 'backward' });
  }, []);

  const isOpen = phase === 'open';
  const isClosing = phase === 'closing';
  const inSource = view.name !== null;

  return (
    <div
      className={`source-selector source-selector--${phase} relative w-full flex items-center justify-center`}
      aria-label="书源配置"
    >
      <div className="ss-sheet" ref={sheetRef} role="region" aria-label={inSource ? `${view.name} 排行榜单` : '书源列表'}>
        <header className="ss-nav">
          <div className="ss-nav__side ss-nav__side--leading">
            {inSource ? (
              <button type="button" className="ss-nav__back" onClick={goBack} aria-label="返回书源列表">
                <ChevronLeft size={22} strokeWidth={2.4} aria-hidden="true" />
                <span>书源</span>
              </button>
            ) : null}
          </div>
          <div className="ss-nav__center">
            <h2 className="ss-nav__title">{inSource ? view.name : '书源'}</h2>
            <p className="ss-nav__subtitle">{inSource ? '排行榜单 · 点击书籍即可下载' : '3068 书源管理'}</p>
          </div>
          <div className="ss-nav__side ss-nav__side--trailing">
            <button
              type="button"
              className="ss-nav__done"
              onClick={() => close(onConfirm)}
              disabled={isClosing}
              aria-label="完成书源配置"
            >
              完成
            </button>
          </div>
        </header>

        <div className="ss-body">
          {!inSource ? (
            <div key="ss-list" className={`ss-stage ss-stage--${view.dir}`}>
              <ul className="ss-list" aria-label="书源列表">
                {sources.map((source, index) => {
                  const dead = Boolean(source.unavailableReason);
                  return (
                    <li
                      key={source.name}
                      className="ss-row"
                      style={{ '--i': index } as React.CSSProperties}
                    >
                      <button
                        type="button"
                        className="ss-row__main"
                        onClick={() => openSource(source.name)}
                        disabled={!isOpen || dead}
                        aria-label={dead ? `${source.name}：${source.unavailableReason}` : `进入${source.name}排行榜单`}
                      >
                        <span className={`ss-row__glyph ${dead ? 'is-dead' : ''}`} aria-hidden="true">
                          {source.name.slice(0, 1)}
                        </span>
                        <span className="ss-row__text">
                          <span className="ss-row__title">{source.name}</span>
                          {(source.unavailableReason || source.description) && (
                            <span className={`ss-row__desc ${dead ? 'is-danger' : ''}`}>
                              {source.unavailableReason || source.description}
                            </span>
                          )}
                        </span>
                        {!dead && <ChevronRight className="ss-row__chevron" size={17} aria-hidden="true" />}
                      </button>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={source.enabled}
                        aria-label={`${source.enabled ? '禁用' : '启用'}${source.name}`}
                        className={`ss-toggle ${source.enabled ? 'is-on' : ''}`}
                        onClick={() => toggleSource(source.name)}
                        disabled={!isOpen || dead}
                      >
                        <span className="ss-toggle__knob" />
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="ss-hint">点击书源查看排行榜单 · 右侧开关控制聚合搜索</p>
            </div>
          ) : (
            <div key={`ss-source:${view.name}`} className={`ss-stage ss-stage--${view.dir}`}>
              <SourceRankings sourceName={view.name as string} onPickNovel={onPickNovel} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const SourceSelector = memo(SourceSelectorComponent);
