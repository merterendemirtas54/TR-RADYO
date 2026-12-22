import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { RadioStation } from '../types/radio';
import {
  getLogoSources,
  getStationColor,
  getStationHue,
  getStationMonogram,
  isWhiteLogoHint,
} from '../utils/turkish';

interface StationLogoProps {
  station: RadioStation;
  className?: string;
  eager?: boolean;
}

// Single shared IntersectionObserver for all radio logo tiles (avoids 795+ separate observers on scroll)
const logoCallbacks = new WeakMap<Element, () => void>();
let sharedLogoObserver: IntersectionObserver | null = null;

function getSharedLogoObserver(): IntersectionObserver | null {
  if (typeof IntersectionObserver === 'undefined') return null;
  if (!sharedLogoObserver) {
    sharedLogoObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const cb = logoCallbacks.get(entry.target);
            if (cb) {
              logoCallbacks.delete(entry.target);
              sharedLogoObserver?.unobserve(entry.target);
              cb();
            }
          }
        }
      },
      { rootMargin: '400px 0px' }
    );
  }
  return sharedLogoObserver;
}

const StationLogoInner: React.FC<StationLogoProps> = ({
  station,
  className = '',
  eager = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sources = useMemo(() => getLogoSources(station), [station.stationuuid, station.name, station.favicon, station.homepage]);
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [inView, setInView] = useState(() => eager || typeof IntersectionObserver === 'undefined');

  const activeSrc = inView && index < sources.length ? sources[index] : '';

  useEffect(() => {
    setIndex(0);
    setLoaded(false);
  }, [station.stationuuid, station.favicon]);

  useEffect(() => {
    if (eager || inView) return;
    const el = containerRef.current;
    const obs = getSharedLogoObserver();
    if (!el || !obs) {
      setInView(true);
      return;
    }
    logoCallbacks.set(el, () => setInView(true));
    obs.observe(el);
    return () => {
      logoCallbacks.delete(el);
      obs.unobserve(el);
    };
  }, [eager, inView]);

  // Timeout slow/hanging remote logo hosts only after the logo actually enters view
  useEffect(() => {
    if (!inView || !activeSrc || loaded) return;
    const timer = window.setTimeout(() => {
      setLoaded(false);
      setIndex((prev) => prev + 1);
    }, 2800);
    return () => window.clearTimeout(timer);
  }, [inView, activeSrc, loaded]);

  const advance = () => {
    setLoaded(false);
    setIndex((prev) => prev + 1);
  };

  const monogram = useMemo(() => getStationMonogram(station.name), [station.name]);
  const baseColor = useMemo(() => getStationColor(station.name), [station.name]);
  const hue = useMemo(() => getStationHue(station.name), [station.name]);
  const darkLogoBg = isWhiteLogoHint(activeSrc);

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full overflow-hidden flex items-center justify-center select-none"
      style={{
        background: `linear-gradient(135deg, ${baseColor} 0%, hsl(${(hue + 28) % 360}, 58%, 24%) 100%)`,
      }}
    >
      {/* Instant broadcast monogram fallback (never blank white) */}
      <span
        aria-hidden="true"
        className="font-extrabold text-white tracking-tight leading-none text-[clamp(14px,32%,28px)] drop-shadow-xs"
      >
        {monogram}
      </span>

      {/* Verified real logo image overlay */}
      {activeSrc && (
        <img
          key={activeSrc}
          src={activeSrc}
          alt={`${station.name} logosu`}
          referrerPolicy="no-referrer"
          loading="lazy"
          decoding="async"
          onError={advance}
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth > 0 && img.naturalWidth < 24 && img.naturalHeight < 24) {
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

export const StationLogo = React.memo(StationLogoInner);
