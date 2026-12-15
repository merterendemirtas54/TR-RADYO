import React, { useEffect, useMemo, useState } from 'react';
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

export const TvLogo: React.FC<TvLogoProps> = ({
  channel,
  className = '',
  eager = false,
}) => {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  const src = channel.logo && !failed ? channel.logo : '';

  useEffect(() => {
    setLoaded(false);
    setFailed(false);
  }, [channel.id, channel.logo]);

  useEffect(() => {
    if (!src || loaded) return;
    const timer = window.setTimeout(() => {
      setFailed(true);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [src, loaded]);

  const monogram = useMemo(() => getStationMonogram(channel.name), [channel.name]);
  const baseColor = useMemo(() => getStationColor(channel.name), [channel.name]);
  const hue = useMemo(() => getStationHue(channel.name), [channel.name]);
  const darkLogoBg = isWhiteLogoHint(src);

  return (
    <div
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
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          onError={() => {
            setLoaded(false);
            setFailed(true);
          }}
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth > 0 && img.naturalWidth < 16) {
              setFailed(true);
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
