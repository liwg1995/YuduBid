import { useEffect, useState } from 'react';
import { figureNames } from './FigureOptions';

type Props = {
  kind: string;
  redraw: boolean;
  compact?: boolean;
  source?: string;
  original?: string;
};

// 绘图只返回最终结果。用真实耗时和循环动效反馈等待状态，不推算进度。
export default function FigureDrawProgress({ kind, redraw, compact, source, original }: Props) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((performance.now() - start) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const label = kind === 'auto' ? '配图' : figureNames[kind as keyof typeof figureNames] || '配图';
  const title = (redraw ? '正在重绘' : '正在生成') + label;
  return (
    <div className={'figure-draw-progress ' + (compact ? 'is-compact' : 'figure-editor-preview')}>
      {original && <img className="figure-draw-original" src={original} alt="" />}
      <div className="figure-draw-indicator">
        <svg viewBox="0 0 200 86" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
          <g strokeLinecap="round">
            {['M30 43H52Q60 43 60 35V24Q60 16 68 16H86', 'M30 43H52Q60 43 60 51V62Q60 70 68 70H86',
              'M114 16H132Q140 16 140 24V35Q140 43 148 43H170', 'M114 70H132Q140 70 140 62V51Q140 43 148 43H170'].map((d, i) => (
              <g key={d}>
                <path d={d} opacity=".24" />
                <path d={d} pathLength="1" className="figure-draw-path" style={{ animationDelay: i * 0.32 + 's' }} />
              </g>
            ))}
          </g>
          <circle cx="20" cy="43" r="10" fill="currentColor" />
          <rect x="86" y="6" width="28" height="20" rx="5" />
          <rect x="86" y="60" width="28" height="20" rx="5" />
          <path d="M93 16h14M93 70h14" strokeLinecap="round" />
          <circle cx="180" cy="43" r="10" />
          <circle cx="180" cy="43" r="5" fill="currentColor" className="figure-draw-pulse" />
        </svg>
        <strong role="status">{title}</strong>
        <div className="figure-draw-detail">
          {source && <span>{source}</span>}
          <span role="timer" aria-live="off">已用 {seconds} 秒</span>
        </div>
      </div>
    </div>
  );
}
