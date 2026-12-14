import React, { useEffect, useMemo, useState } from 'react';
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
  const sources = useMemo(() => getLogoSources(station), [station]);
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);

  const activeSrc = index < sources.length ? sources[index] : '';

  useEffect(() => {
    setIndex(0);
    setLoaded(false);
  }, [station.stationuuid, station.favicon]);

  // Timeout slow/hanging remote logo hosts so they never stall invisibly
  useEffect(() => {
    if (!activeSrc || loaded) return;
    const timer = window.setTimeout(() => {
      setLoaded(false);
      setIndex((prev) => prev + 1);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [activeSrc, loaded]);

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
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          onError={advance}
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth > 0 && img.naturalWidth < 24) {
              advance();
              return;
            }
            setLoaded(true);
          }}
          className={`absolute inset-0 w-full h-full object-contain transition-opacity duration-200 ${
            darkLogoBg ? 'bg-[#151923]' : 'bg-white'
          } ${loaded ? 'opacity-100' : 'opacity-0'} ${className}`}
        />
      )}
    </div>
  );
};
