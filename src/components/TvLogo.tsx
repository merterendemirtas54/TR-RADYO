import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { TvChannel } from '../types/radio';
import {
  getStationColor,
  getStationHue,
  getStationMonogram,
  isWhiteLogoHint,
} from '../utils/turkish';

interface TvLogoProps {
  channel: TvChannel;
  className?: string;
  eager?: boolean;
}

// Single shared IntersectionObserver for all TV channel logos (avoids 168+ separate observers on scroll)
const tvLogoCallbacks = new WeakMap<Element, () => void>();
let sharedTvLogoObserver: IntersectionObserver | null = null;

function getSharedTvLogoObserver(): IntersectionObserver | null {
  if (typeof IntersectionObserver === 'undefined') return null;
  if (!sharedTvLogoObserver) {
    sharedTvLogoObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const cb = tvLogoCallbacks.get(entry.target);
            if (cb) {
              tvLogoCallbacks.delete(entry.target);
              sharedTvLogoObserver?.unobserve(entry.target);
              cb();
            }
          }
        }
      },
      { rootMargin: '400px 0px' }
    );
  }
  return sharedTvLogoObserver;
}

const TvLogoInner: React.FC<TvLogoProps> = ({
  channel,
  className = '',
  eager = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sources = useMemo(() => {
    const out: string[] = [];
    if (channel.logo) {
      out.push(channel.logo);
      if (/^https:\/\//i.test(channel.logo)) {
        out.push(`/api/logo?url=${encodeURIComponent(channel.logo)}`);
      }
    }
    return out;
  }, [channel.logo]);

  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [inView, setInView] = useState(() => eager || typeof IntersectionObserver === 'undefined');

  const src = inView && index < sources.length ? sources[index] : '';

  useEffect(() => {
    setIndex(0);
    setLoaded(false);
  }, [channel.id, channel.logo]);

  useEffect(() => {
    if (eager || inView) return;
    const el = containerRef.current;
    const obs = getSharedTvLogoObserver();
    if (!el || !obs) {
      setInView(true);
      return;
    }
    tvLogoCallbacks.set(el, () => setInView(true));
    obs.observe(el);
    return () => {
      tvLogoCallbacks.delete(el);
      obs.unobserve(el);
    };
  }, [eager, inView]);

  useEffect(() => {
    if (!inView || !src || loaded) return;
    const timer = window.setTimeout(() => {
      setLoaded(false);
      setIndex((prev) => prev + 1);
    }, 2800);
    return () => window.clearTimeout(timer);
  }, [inView, src, loaded]);

  const advance = () => {
    setLoaded(false);
    setIndex((prev) => prev + 1);
  };

  const monogram = useMemo(() => getStationMonogram(channel.name), [channel.name]);
  const baseColor = useMemo(() => getStationColor(channel.name), [channel.name]);
  const hue = useMemo(() => getStationHue(channel.name), [channel.name]);
  const darkLogoBg = isWhiteLogoHint(src);

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full overflow-hidden flex items-center justify-center select-none"
      style={{
        background: `linear-gradient(135deg, ${baseColor} 0%, hsl(${(hue + 28) % 360}, 58%, 24%) 100%)`,
      }}
    >
      <span
        aria-hidden="true"
        className="font-extrabold text-white tracking-tight leading-none text-[clamp(14px,32%,28px)] drop-shadow-xs"
      >
        {monogram}
      </span>

      {src && (
        <img
          key={src}
          src={src}
          alt={`${channel.name} logosu`}
          referrerPolicy="no-referrer"
          loading="lazy"
          decoding="async"
          onError={advance}
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth > 0 && img.naturalWidth < 16 && img.naturalHeight < 16) {
              advance();
              return;
            }
            setLoaded(true);
          }}
          className={`absolute inset-0 w-full h-full object-contain transition-opacity duration-150 ${
            darkLogoBg ? 'bg-[#141923]' : 'bg-[#fbfcfd]'
          } ${loaded ? 'opacity-100' : 'opacity-0'} ${className}`}
        />
      )}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-inset ring-black/[0.06] dark:ring-white/[0.12]"
      />
    </div>
  );
};

export const TvLogo = React.memo(TvLogoInner);
