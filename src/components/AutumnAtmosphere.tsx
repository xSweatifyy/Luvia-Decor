import React, { useMemo } from 'react';
import { useApp } from '../context/AppContext';

export const AutumnAtmosphere: React.FC = () => {
  const { page } = useApp();
  const snowflakes = useMemo(() => Array.from({ length: 38 }, (_, i) => ({
    id: i,
    left: `${(i * 37 + 7) % 100}%`,
    delay: `-${(i * 1.37) % 18}s`,
    duration: `${12 + (i % 9) * 1.7}s`,
    size: `${9 + (i % 5) * 3}px`,
    drift: `${-65 + (i % 11) * 13}px`,
    opacity: .42 + (i % 5) * .11,
  })), []);
  if (page === 'admin') return null;

  return (
    <div className="winter-atmosphere winter-january" aria-hidden="true">
      <div className="winter-snow-field">
        {snowflakes.map((flake) => (
          <span key={flake.id} className="winter-snowflake" style={{
            left: flake.left, animationDelay: flake.delay, animationDuration: flake.duration,
            fontSize: flake.size, opacity: flake.opacity,
            ['--snow-drift' as string]: flake.drift,
          }}>❄</span>
        ))}
      </div>
      <div className="winter-frost-glow winter-frost-left" />
      <div className="winter-frost-glow winter-frost-right" />
      <div className="winter-ground-haze" />
    </div>
  );
};
