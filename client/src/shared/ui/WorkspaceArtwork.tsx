import './workspaceArtwork.css';
import { useId } from 'react';
import type { FeatureModuleId } from '../types';

/** 统一画布和光源，卡片主题提供主色。图形仅用于辨识模块。 */
export default function WorkspaceArtwork({ moduleId }: { moduleId: FeatureModuleId }) {
  const id = useId();
  const ink = `url(#${id}-ink)`;
  const paper = `url(#${id}-paper)`;
  const edge = 'var(--art-edge)';
  const accent = 'var(--art-color)';
  const shade = 'var(--art-shade)';
  const light = 'var(--art-light)';

  function picture() {
    switch (moduleId) {
      case 'presales':
        return <>
          <g transform="rotate(-7 76 56)">
            <path d="M69 72 53 97m21-25 16 25" stroke={shade} strokeWidth="5" />
            <rect x="26" y="21" width="96" height="60" rx="7" fill={ink} />
            <rect x="26" y="18" width="94" height="59" rx="6" fill={paper} stroke={edge} />
            <rect x="23" y="15" width="100" height="8" rx="4" fill={ink} />
            <path d="M42 65V54m16 11V46m16 19V51m16 14V40" stroke={accent} strokeWidth="9" opacity=".48" />
            <path d="m39 45 17-11 18 7 23-12m-7-1 8 1-3 8" stroke={ink} strokeWidth="3.5" fill="none" />
          </g>
          <circle cx="112" cy="77" r="22" fill={shade} opacity=".2" />
          <circle cx="114" cy="74" r="22" fill={ink} stroke={light} strokeWidth="1.5" />
          <path d="M114 52v22h22a22 22 0 0 0-22-22Z" fill={light} stroke={light} strokeWidth="2" />
          <path d="M117 49v22h22a22 22 0 0 0-22-22Z" fill={accent} opacity=".6" />
        </>;
      case 'bid':
      case 'official-document':
      case 'copyright':
        return <>
          <rect x="49" y="18" width="71" height="85" rx="9" fill={ink} opacity=".65" transform="rotate(8 84 60)" />
          <g transform="rotate(-9 76 60)">
            <rect x="38" y="13" width="73" height="86" rx="9" fill={shade} opacity=".23" />
            <path d="M45 10h46l17 17v60q0 9-9 9H45q-9 0-9-9V19q0-9 9-9Z" fill={paper} stroke={edge} strokeWidth="1.5" />
            <path d="M91 10v11q0 6 6 6h11" fill={edge} />
            {moduleId === 'copyright' ? <>
              <path d="m60 33-10 9 10 9m22-18 10 9-10 9m-7-23-8 28" fill="none" stroke={ink} strokeWidth="4.5" />
              <path d="M51 68h37M51 79h20" stroke={accent} strokeWidth="4" opacity=".55" />
            </> : <>
              <path d="M51 30h24" stroke={accent} strokeWidth="6" />
              <path d="M51 45h41M51 57h35M51 69h23" stroke={accent} strokeWidth="4" opacity=".53" />
              <path d="M51 82q11-11 9-3t14-2" stroke={shade} strokeWidth="2.5" fill="none" />
            </>}
          </g>
          {moduleId === 'bid' && <g transform="rotate(8 111 76)">
            <path d="M110 49q10 8 24 9v14q0 21-24 31-24-10-24-31V58q14-1 24-9Z" fill={ink} stroke={light} strokeWidth="2.4" />
            <path d="M110 54q10 7 19 8v10q0 17-19 26Z" fill={shade} opacity=".35" />
            <path d="m99 75 8 8 14-17" stroke="white" strokeWidth="5" fill="none" />
          </g>}
          {moduleId === 'official-document' && <g transform="rotate(36 107 67)">
            <rect x="99" y="22" width="17" height="68" rx="5" fill={ink} stroke={light} strokeWidth="1.5" />
            <path d="M100 36h15m-15 47h15" stroke={light} strokeWidth="3" />
            <path d="M111 41v36" stroke={shade} strokeWidth="3.5" opacity=".6" />
            <path d="m99 89 8.5 17 8.5-17Z" fill={paper} stroke={accent} />
            <path d="m105 101 2.5 5 2.5-5Z" fill={shade} />
          </g>}
          {moduleId === 'copyright' && <>
            <path d="m99 78-6 28 13-6 9 8 5-30Z" fill={shade} />
            <circle cx="109" cy="73" r="24" fill={ink} stroke={light} strokeWidth="2" />
            <circle cx="109" cy="73" r="19" stroke="white" strokeOpacity=".5" fill="none" />
            <path d="M116 66a10 10 0 1 0 0 14" stroke="white" fill="none" strokeWidth="4.5" />
          </>}
        </>;
      case 'factory':
        return <>
          <g transform="rotate(-7 76 55)">
            <rect x="35" y="15" width="94" height="66" rx="9" fill={ink} opacity=".4" />
            <rect x="24" y="24" width="96" height="65" rx="9" fill={shade} />
            <rect x="22" y="20" width="96" height="65" rx="9" fill={ink} stroke={edge} />
            <path d="M22 38v-9q0-9 9-9h78q9 0 9 9v9" fill={paper} />
            <path d="M33 29h.1m8 0h.1m8 0h.1" stroke={accent} strokeWidth="4.2" />
            <path d="M55 50 44 60l11 10m26-20 11 10-11 10M72 46l-9 28" stroke="white" strokeWidth="4.6" fill="none" />
          </g>
          <path d="m113 55 23 12v25l-23 12-23-12V67Z" fill={ink} stroke={light} strokeWidth="1.5" />
          <path d="m113 55 23 12-23 12-23-12Z" fill={paper} />
          <path d="m113 79 23-12v25l-23 12Z" fill={shade} opacity=".78" />
        </>;
      case 'thesis-tutor':
        return <>
          <path d="M35 68h77v31H35a15.5 15.5 0 0 1 0-31Z" fill={ink} transform="rotate(-7 74 82)" />
          <path d="M37 74h72v18H37a9 9 0 0 1 0-18Z" fill={paper} transform="rotate(-7 74 82)" />
          <path d="M40 82h62m-62 5h62" stroke={edge} strokeWidth="2" transform="rotate(-7 74 82)" />
          <g transform="rotate(8 83 45)">
            <path d="M54 39v22q30 18 61 0V37Z" fill={shade} />
            <path d="m30 38 54 22 54-22-54-21Z" fill={shade} />
            <path d="m30 33 54 22 54-22-54-21Z" fill={ink} stroke={edge} />
            <path d="m84 33 44 8v29" fill="none" stroke={light} strokeWidth="3" />
            <circle cx="84" cy="33" r="4" fill={paper} />
            <path d="M128 66q4 0 5 14h-10q1-14 5-14Z" fill={accent} />
          </g>
        </>;
      case 'grant-application':
        return <>
          <g transform="rotate(-8 76 60)">
            <ellipse cx="78" cy="62" rx="43" ry="44" fill={shade} />
            <ellipse cx="72" cy="60" rx="42" ry="44" fill={ink} stroke={edge} />
            <ellipse cx="72" cy="60" rx="33" ry="35" fill={paper} />
            <circle cx="72" cy="60" r="24" fill={ink} />
            <circle cx="72" cy="60" r="15" fill={paper} />
            <circle cx="72" cy="60" r="7.5" fill={shade} />
          </g>
          <path d="m72 61 48-35" stroke={shade} strokeWidth="5" />
          <path d="m105 34 5-15 20-12-4 15 16 3-22 13Z" fill={ink} stroke={light} strokeWidth="1.6" />
          <path d="m105 34 21-12" stroke={light} strokeWidth="2.5" />
        </>;
      case 'project-management':
        return <>
          <g transform="rotate(-7 76 58)">
            <rect x="29" y="22" width="98" height="76" rx="10" fill={shade} opacity=".6" />
            <rect x="26" y="18" width="98" height="76" rx="10" fill={paper} stroke={edge} />
            <path d="M26 41V28q0-10 10-10h78q10 0 10 10v13" fill={ink} />
            <path d="M46 13v13m58-13v13" stroke={shade} strokeWidth="6" />
            <path d="M45 12v12m58-12v12" stroke={light} strokeWidth="3.5" />
            <path d="M39 54h.1m0 13h.1m0 13h.1" stroke={accent} strokeWidth="5" />
            <path d="M53 54h22M67 67h28M80 80h25" stroke={ink} strokeWidth="7" />
          </g>
          <circle cx="115" cy="82" r="20" fill={ink} stroke={light} strokeWidth="2" />
          <path d="m106 82 7 7 12-15" stroke="white" fill="none" strokeWidth="4" />
        </>;
      case 'patent':
        return <>
          <path d="M68 86q0-9-10-18a32 32 0 1 1 44 0q-10 9-10 18Z" fill={ink} stroke={edge} strokeWidth="2" />
          <path d="M57 43q3-15 17-18" fill="none" stroke={light} strokeWidth="4" />
          <path d="m76 86-4-26q-9-1-9-7c0-8 10-7 10 2h14c0-9 10-10 10-2q0 6-9 7l-4 26" fill="none" stroke="white" strokeWidth="3" />
          <path d="M66 84h28l-2 13q-11 15-24 0Z" fill={shade} />
          <path d="M67 85h26M69 93h22" stroke={light} strokeWidth="4" />
          <path d="m38 27-8-5m8 39-10 3m93-37 8-5m-8 39 10 3" stroke={accent} strokeWidth="4" />
        </>;
    }
  }

  return (
    <svg aria-hidden="true" className="workspace-art" viewBox="0 0 160 116" strokeLinecap="round" strokeLinejoin="round">
      <defs>
        <linearGradient id={id + '-ink'} x2=".8" y2="1">
          <stop stopColor={light} /><stop offset=".48" stopColor={accent} /><stop offset="1" stopColor={shade} />
        </linearGradient>
        <linearGradient id={id + '-paper'} x2=".6" y2="1">
          <stop stopColor="var(--art-paper)" /><stop offset="1" stopColor={edge} />
        </linearGradient>
      </defs>
      <ellipse cx="82" cy="96" rx="55" ry="9" fill={shade} opacity=".09" />
      <g fill={accent} opacity=".55">
        <path d="m22 50 2 6 6 2-6 2-2 6-2-6-6-2 6-2Z" />
        <circle cx="137" cy="49" r="3" />
        <circle cx="46" cy="15" r="2.5" />
      </g>
      {picture()}
    </svg>
  );
}
