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

export const StationLogo: React.FC<StationLogoProps> = ({
  station,
  className = '',
  eager = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sources = useMemo(() => getLogoSources(station), [station]);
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
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          obs.disconnect();
        }
      },
      { rootMargin: '300px 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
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
          loading="eager"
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
          className={`absolute inset-0 w-full h-full object-contain transition-opacity duration-200 ${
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
