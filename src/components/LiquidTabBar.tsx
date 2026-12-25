import React, { useCallback, useEffect, useRef } from 'react';
import { LayoutGrid, Music2, Radio, Tv, Youtube } from 'lucide-react';
import type { TabId } from '../types/radio';

interface LiquidTabBarProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
}

const MOBILE_TABS: { id: TabId; label: string; icon: React.FC<{ className?: string }> }[] = [
  { id: 'all', label: 'Radyo', icon: Radio },
  { id: 'discover', label: 'Müzik', icon: Music2 },
  { id: 'tv', label: 'TV', icon: Tv },
  { id: 'youtube', label: 'YouTube', icon: Youtube },
  { id: 'more', label: 'Diğer', icon: LayoutGrid },
];

const TAB_COUNT = MOBILE_TABS.length;
const SPRING_TRANSITION = 'transform 340ms cubic-bezier(0.32, 1.32, 0.42, 1)';
const DRAG_TRANSITION = 'transform 55ms cubic-bezier(0.22, 1, 0.36, 1)';

function getActiveIndex(tab: TabId): number {
  if (tab === 'more' || tab === 'favorites' || tab === 'recent' || tab === 'settings') {
    return 4;
  }
  const idx = MOBILE_TABS.findIndex((t) => t.id === tab);
  return idx >= 0 ? idx : 0;
}

function rubberBand(value: number, min: number, max: number): number {
  if (value < min) return min - (min - value) * 0.22;
  if (value > max) return max + (value - max) * 0.22;
  return value;
}

const LiquidTabBarInner: React.FC<LiquidTabBarProps> = ({ activeTab, onSelectTab }) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const lensRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const draggingRef = useRef(false);
  const movedRef = useRef(false);
  const startXRef = useRef(0);
  const pointerIdRef = useRef<number | null>(null);
  const hoveredIdxRef = useRef(getActiveIndex(activeTab));

  const activeIndex = getActiveIndex(activeTab);

  // Apply direct GPU transform to the lens & subtle magnification to icons (0 React re-renders!)
  const positionLens = useCallback((pctIndex: number, dragging: boolean, animate: boolean) => {
    const lens = lensRef.current;
    if (!lens) return;
    lens.dataset.dragging = dragging ? 'true' : 'false';
    lens.style.transition = animate
      ? dragging
        ? DRAG_TRANSITION
        : SPRING_TRANSITION
      : 'none';
    const scaleX = dragging ? 1.14 : 1;
    const scaleY = dragging ? 1.24 : 1;
    lens.style.transform = `translate3d(${pctIndex * 100}%, 0, 0) scale3d(${scaleX}, ${scaleY}, 1)`;

    for (let i = 0; i < TAB_COUNT; i++) {
      const btn = itemRefs.current[i];
      if (!btn) continue;
      if (dragging) {
        const dist = Math.abs(pctIndex - i);
        const proximity = Math.max(0, 1 - dist);
        const s = 1 + proximity * 0.14;
        btn.style.transition = 'transform 60ms ease-out';
        btn.style.transform = `scale3d(${s}, ${s}, 1)`;
        btn.style.opacity = String(0.72 + proximity * 0.28);
      } else {
        btn.style.transition = 'transform 260ms cubic-bezier(0.32, 1.32, 0.42, 1), opacity 180ms ease';
        btn.style.transform = i === Math.round(pctIndex) ? 'scale3d(1.04, 1.04, 1)' : 'scale3d(1, 1, 1)';
        btn.style.opacity = '1';
      }
    }
  }, []);

  // Sync lens smoothly whenever activeTab changes (from tap, back button, or external navigation)
  useEffect(() => {
    if (draggingRef.current) return;
    hoveredIdxRef.current = activeIndex;
    positionLens(activeIndex, false, true);
  }, [activeIndex, positionLens]);

  const computeFloatIndex = useCallback((clientX: number): { floatIdx: number; clampedIdx: number } => {
    const track = trackRef.current;
    if (!track) return { floatIdx: activeIndex, clampedIdx: activeIndex };
    const rect = track.getBoundingClientRect();
    const slotW = rect.width / TAB_COUNT;
    if (slotW <= 0) return { floatIdx: activeIndex, clampedIdx: activeIndex };
    const raw = (clientX - rect.left) / slotW - 0.5;
    const floatIdx = rubberBand(raw, 0, TAB_COUNT - 1);
    const clampedIdx = Math.max(0, Math.min(TAB_COUNT - 1, Math.round(raw)));
    return { floatIdx, clampedIdx };
  }, [activeIndex]);

  const commitTab = useCallback(
    (idx: number) => {
      const target = MOBILE_TABS[idx];
      if (!target) return;
      hoveredIdxRef.current = idx;
      positionLens(idx, false, true);
      if (target.id !== activeTab) {
        onSelectTab(target.id);
      } else if (window.scrollY > 0) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [activeTab, onSelectTab, positionLens]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    draggingRef.current = true;
    movedRef.current = false;
    startXRef.current = e.clientX;
    pointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore on unsupported WebViews
    }
    const { floatIdx, clampedIdx } = computeFloatIndex(e.clientX);
    hoveredIdxRef.current = clampedIdx;
    positionLens(floatIdx, true, true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    if (Math.abs(e.clientX - startXRef.current) > 6) {
      movedRef.current = true;
    }
    const { floatIdx, clampedIdx } = computeFloatIndex(e.clientX);
    if (clampedIdx !== hoveredIdxRef.current) {
      hoveredIdxRef.current = clampedIdx;
      try {
        navigator.vibrate?.(6);
      } catch {
        // ignore
      }
    }
    positionLens(floatIdx, true, false);
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (pointerIdRef.current !== null) {
      try {
        e.currentTarget.releasePointerCapture(pointerIdRef.current);
      } catch {
        // ignore
      }
      pointerIdRef.current = null;
    }
    if (cancelled) {
      positionLens(activeIndex, false, true);
      return;
    }
    const { clampedIdx } = computeFloatIndex(e.clientX);
    commitTab(clampedIdx);
  };

  return (
    <nav
      aria-label="Alt menü"
      className="liquid-tab-bar lg:hidden fixed bottom-[max(0.5rem,env(safe-area-inset-bottom))] left-3 right-3 max-w-md mx-auto z-20 h-[62px] rounded-full p-1.5 select-none touch-none"
    >
      <div
        ref={trackRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishDrag(e, false)}
        onPointerCancel={(e) => finishDrag(e, true)}
        className="relative grid grid-cols-5 h-full w-full items-center"
      >
        {/* iOS 26 Floating Liquid Glass Lens */}
        <div
          ref={lensRef}
          aria-hidden="true"
          data-dragging="false"
          className="liquid-tab-lens pointer-events-none absolute inset-y-0 left-0 w-1/5 rounded-full"
          style={{
            transform: `translate3d(${activeIndex * 100}%, 0, 0) scale3d(1, 1, 1)`,
          }}
        />

        {MOBILE_TABS.map((tab, idx) => {
          const Icon = tab.icon;
          const active = idx === activeIndex;
          const isYt = tab.id === 'youtube';
          return (
            <button
              key={tab.id}
              ref={(el) => {
                itemRefs.current[idx] = el;
              }}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={(e) => {
                // Pointer events already commit taps/drags; handle keyboard activation cleanly
                if (e.detail === 0) {
                  commitTab(idx);
                }
              }}
              className={`relative z-10 min-w-0 h-full rounded-full flex flex-col items-center justify-center gap-0.5 px-1 cursor-pointer transition-colors duration-150 ${
                active
                  ? isYt
                    ? 'text-red-600 dark:text-red-400 font-bold'
                    : 'text-rose-600 dark:text-rose-400 font-bold'
                  : 'text-slate-600 dark:text-slate-300/90 font-medium'
              }`}
            >
              <Icon className={`w-[20px] h-[20px] ${active ? 'stroke-[2.3]' : 'stroke-[1.9]'}`} />
              <span className="text-[10px] leading-none tracking-tight truncate max-w-full">
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};

export const LiquidTabBar = React.memo(LiquidTabBarInner);
