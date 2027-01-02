import { useId } from 'react';
import AppIcon from './AppIcon';
import './updateEmblem.css';

export default function UpdateEmblem() {
  const tailId = useId();
  return (
    <div className="startup-update-art" aria-hidden="true">
      <AppIcon />
      <svg className="startup-update-orbit" viewBox="0 0 88 88" fill="currentColor">
        <defs>
          <linearGradient id={tailId} x1="0" y1="1" x2="1" y2="0">
            <stop stopColor="currentColor" stopOpacity="0" />
            <stop offset="1" stopColor="currentColor" />
          </linearGradient>
        </defs>
        <path d="M1 44C1 20 20 -.5 44 -.5V2.5C21 2.5 1 21 1 44Z" fill={`url(#${tailId})`} />
        <circle cx="22" cy="7" r="1.6" />
        <circle cx="50" cy="86.5" r="2.5" />
        <path className="startup-update-star" d="M44 -7Q45 0 52 1Q45 2 44 9Q43 2 36 1Q43 0 44 -7Z" />
      </svg>
    </div>
  );
}
