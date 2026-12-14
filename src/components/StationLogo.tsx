import React, { useEffect, useMemo, useState } from 'react';
import type { RadioStation } from '../types/radio';
import { getLogoSources } from '../utils/turkish';

interface StationLogoProps {
  station: RadioStation;
  className?: string;
}

export const StationLogo: React.FC<StationLogoProps> = ({ station, className = '' }) => {
  const sources = useMemo(() => getLogoSources(station), [station]);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    setIndex(0);
  }, [station.stationuuid, station.favicon]);

  const advance = () => {
    setIndex((prev) => (prev < sources.length - 1 ? prev + 1 : prev));
  };

  return (
    <img
      src={sources[index]}
      alt={`${station.name} logosu`}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={advance}
      onLoad={(e) => {
        const img = e.currentTarget;
        if (index < sources.length - 1 && img.naturalWidth > 0 && img.naturalWidth < 24) {
          advance();
        }
      }}
      className={className}
    />
  );
};
