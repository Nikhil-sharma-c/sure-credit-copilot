import type { CSSProperties } from 'react';
import { clamp } from '../lib/format';
import { useAnimatedNumber } from '../lib/useAnimatedNumber';

interface ScoreRingProps {
  score: number;
  target?: number;
  size?: number;
  variant?: 'light' | 'dark';
  caption?: string;
  showTarget?: boolean;
}

/**
 * CIBIL-style 300–900 ring. A 270° arc starts at the bottom-left; a tick marks
 * the current refinance target. The arc animates with CSS when the score moves.
 */
export function ScoreRing({
  score,
  target,
  size = 188,
  variant = 'light',
  caption = 'Your score',
  showTarget = true,
}: ScoreRingProps) {
  const animated = useAnimatedNumber(score);
  const radius = 82;
  const center = 100;
  const circumference = 2 * Math.PI * radius;
  const arcLength = circumference * 0.75;
  const fraction = clamp((animated - 300) / 600, 0, 1);
  const targetFraction = target !== undefined ? clamp((target - 300) / 600, 0, 1) : 0;
  const targetAngle = ((135 + 270 * targetFraction) * Math.PI) / 180;
  const inner = radius - 10;
  const outer = radius + 10;

  return (
    <div
      className={`score-ring score-ring--${variant}`}
      style={{ '--ring-size': `${size}px` } as CSSProperties}
      role="img"
      aria-label={`${caption}: ${Math.round(score)} out of 900${target ? `, target ${target}` : ''}`}
    >
      <svg viewBox="0 0 200 200" aria-hidden="true">
        <circle
          className="score-ring-track"
          cx={center}
          cy={center}
          r={radius}
          strokeWidth="10"
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${arcLength} ${circumference}`}
          transform="rotate(135 100 100)"
        />
        <circle
          className="score-ring-progress"
          cx={center}
          cy={center}
          r={radius}
          strokeWidth="10"
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${arcLength * fraction} ${circumference}`}
          transform="rotate(135 100 100)"
        />
        {target !== undefined && showTarget && (
          <line
            className="score-ring-target"
            x1={center + inner * Math.cos(targetAngle)}
            y1={center + inner * Math.sin(targetAngle)}
            x2={center + outer * Math.cos(targetAngle)}
            y2={center + outer * Math.sin(targetAngle)}
          />
        )}
      </svg>
      <div className="score-ring-center">
        <span className="score-ring-caption">{caption}</span>
        <span className="score-ring-value">{Math.round(animated)}</span>
        <span className="score-ring-max">out of 900</span>
        {target !== undefined && showTarget && (
          <span className="score-ring-target-label">Target {target}</span>
        )}
      </div>
    </div>
  );
}
