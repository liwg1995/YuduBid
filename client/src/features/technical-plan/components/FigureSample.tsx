import type { ReactNode } from 'react';
import type { DiagramKind } from './FigureOptions';

// 选择器只示意结构。使用固定图元，不读取项目，也不请求模型或生成图片文件。
const accent = 'var(--sample-accent)';
const ink = 'var(--sample-ink)';
const muted = 'var(--sample-muted)';
const tint = 'var(--sample-tint)';
const box = (x: number, y: number, w: number, h: number, color = ink) => (
  <rect x={x} y={y} width={w} height={h} rx={Math.min(3, h / 3)} fill={color} />
);
const dot = (x: number, y: number, r = 5, color = ink) => <circle cx={x} cy={y} r={r} fill={color} />;
const line = (points: string, color = muted, width = 2) => (
  <polyline
    points={points}
    fill="none"
    stroke={color}
    strokeWidth={width}
    strokeLinejoin="round"
    strokeLinecap="round"
  />
);
const repeat = (count: number, draw: (i: number) => ReactNode) =>
  Array.from({ length: count }, (_, i) => <g key={i}>{draw(i)}</g>);
const layer = (x: number, y: number, color: string) => (
  <polygon points={`${x},${y - 9} ${x + 24},${y} ${x},${y + 9} ${x - 24},${y}`} fill={color} />
);
const row = (y: number, count: number, color = ink) =>
  repeat(count, (i) => box(9 + (i * 106) / count, y, 106 / count - 4, 11, color));
const tree = (
  <>
    {box(44, 2, 32, 12)}
    {line('60,15 60,23')}
    {line('24,30 24,23 96,23 96,30')}
  </>
);
const rim = [
  [60, 7],
  [98, 17],
  [98, 40],
  [60, 49],
  [22, 40],
  [22, 17],
];

function draw(kind: DiagramKind) {
  switch (kind) {
    case 'moduleExchange':
    case 'domainTopology':
      return (
        <>
          {line('27,12 93,12 93,44 27,44 27,12', accent)}
          {line('27,12 55,12 55,44 93,44')}
          {repeat(4, (i) => {
            const x = 8 + (i % 2) * 65,
              y = 1 + Math.floor(i / 2) * 32;
            return (
              <>
                {box(x, y, 39, 22, tint)}
                {box(x + 3, y + 2, 33, 5)}
                {kind === 'moduleExchange' ? (
                  <>
                    {box(x + 9, y + 10, 21, 4, muted)}
                    {box(x + 9, y + 16, 21, 4, accent)}
                  </>
                ) : (
                  <>
                    {line(`${x + 7},${y + 14} ${x + 32},${y + 14}`)}
                    {repeat(3, (j) => dot(x + 8 + 12 * j, y + 14, 3, accent))}
                  </>
                )}
              </>
            );
          })}
        </>
      );
    case 'scenarioPanorama':
      return (
        <>
          {row(1, 4, muted)}
          {line('19,38 19,47 100,47 100,38', accent)}
          {repeat(4, (i) => (
            <>
              {box(8 + i * 27, 15, 23, 26, tint)}
              {box(8 + i * 27, 15, 23, 8)}
              {box(11 + i * 27, 26, 17, 4, muted)}
              {box(11 + i * 27, 33, 17, 4, accent)}
            </>
          ))}
          {box(8, 50, 104, 6)}
        </>
      );
    case 'fourByTwo':
    case 'techPanorama':
    case 'aiPanorama':
      return (
        <>
          {kind === 'fourByTwo' && box(4, 2, 9, 52, accent)}
          {kind !== 'techPanorama' && box(107, 2, 9, 52, accent)}
          {repeat(4, (i) => (
            <>
              {box(17, 2 + 14 * i, 22, 10)}
              {repeat(kind === 'aiPanorama' && i % 2 ? 2 : 3, (j) =>
                box(42 + j * 21, 2 + 14 * i, 19, 10, i % 2 ? muted : tint),
              )}
            </>
          ))}
        </>
      );
    case 'moduleWorkflow':
      return (
        <>
          {repeat(4, (i) => box(8 + i * 27, 3, 23, 50, tint))}
          {line('19,9 19,15 47,15 47,29 74,29 74,41 46,41 46,47')}
          {repeat(4, (i) => box([10, 37, 64, 37][i], 6 + i * 12, 19, 8))}
          {repeat(4, (i) => box(92, 6 + i * 12, 17, 8, accent))}
        </>
      );
    case 'governance':
      return (
        <>
          {repeat(4, (i) => (
            <>
              <path d={`M${5 + i * 28} 3h21l6 7 -6 7h-21l6 -7Z`} fill={ink} />
              {box(9 + i * 28, 20, 20, 10, tint)}
              {box(9 + i * 28, 33, 20, 9, accent)}
            </>
          ))}
          {box(6, 46, 110, 8, muted)}
        </>
      );
    case 'capabilityMap':
      return (
        <>
          {box(7, 1, 106, 7)}
          {repeat(4, (i) => (
            <>
              {box(7 + (i % 2) * 55, 11 + Math.floor(i / 2) * 18, 51, 15, tint)}
              {box(10 + (i % 2) * 55, 14 + Math.floor(i / 2) * 18, 45, 5, i % 2 ? accent : ink)}
            </>
          ))}
          {box(7, 47, 106, 7, muted)}
        </>
      );
    case 'deliveryRoute':
      return (
        <>
          {line('10,6 10,50')}
          {repeat(4, (i) => (
            <>
              {dot(10, 7 + i * 14, 4)}
              {box(19, 3 + i * 14, 22, 8)}
              {box(45, 3 + i * 14, 40, 8, tint)}
              {box(90, 3 + i * 14, 23, 8, accent)}
            </>
          ))}
        </>
      );
    case 'functional':
      return (
        <>
          {tree}
          {repeat(3, (i) => (
            <>
              {box(10 + i * 36, 28, 28, 10, accent)}
              {box(10 + i * 36, 42, 28, 10, muted)}
            </>
          ))}
          {line('60,22 60,28')}
        </>
      );
    case 'er':
    case 'umlClass':
      return (
        <>
          {repeat(2, (i) => (
            <>
              {box(5 + i * 77, 7, 33, 42, tint)}
              {box(5 + i * 77, 7, 33, 11, i ? accent : ink)}
              {line(`${10 + i * 77},25 ${31 + i * 77},25`, ink, 2)}
              {line(`${10 + i * 77},31 ${25 + i * 77},31`)}
              {kind === 'umlClass' && line(`${5 + i * 77},37 ${38 + i * 77},37`, muted, 1)}
              {line(`${10 + i * 77},43 ${28 + i * 77},43`, muted, 2)}
            </>
          ))}
          {line('38,28 81,28', ink)}
          {kind === 'er' ? (
            <>
              {line('44,22 44,34', ink)}
              {line('81,20 71,28 81,36', accent)}
            </>
          ) : (
            <polygon points="65,20 80,28 65,36" stroke={accent} fill={tint} strokeWidth="2" />
          )}
        </>
      );
    case 'deployment':
      return (
        <>
          {line('40,29 78,29')}
          {repeat(2, (i) => (
            <g transform={`translate(${6 + i * 60} 3)`}>
              <path d="M0 9 11 1H48V38L38 48H0Z" fill={tint} stroke={muted} strokeWidth="2" />
              {line('0,10 38,10 48,1')}
              {line('38,10 38,47')}
              {box(6, 16, 26, 10, i ? accent : ink)}
              {box(6, 31, 26, 9, muted)}
            </g>
          ))}
        </>
      );
    case 'context':
      return (
        <>
          {line('18,28 102,28')}
          <rect
            x="36"
            y="3"
            width="48"
            height="50"
            rx="6"
            fill={tint}
            stroke={muted}
            strokeWidth="2"
            strokeDasharray="4 3"
          />
          {box(42, 17, 36, 22)}
          {box(2, 20, 19, 16, accent)}
          {box(99, 20, 19, 16, accent)}
          {line('27,24 32,28 27,32', ink)}
          {line('90,24 95,28 90,32', ink)}
        </>
      );
    case 'dfd':
      return (
        <>
          {line('17,28 53,28 92,11')}
          {line('53,28 92,45')}
          {box(3, 17, 24, 22)}
          {dot(55, 28, 15, accent)}
          {box(89, 4, 26, 14)}
          {line('116,37 88,37 88,53 116,53', ink)}
          {line('94,37 94,53', ink)}
        </>
      );
    case 'bpmn':
      return (
        <>
          {line('1,1 119,1 119,55 1,55 1,1', muted, 1)}
          {line('1,28 119,28', muted, 1)}
          {line('12,15 68,15 68,42 105,42')}
          {dot(12, 15, 6, accent)}
          {box(24, 7, 26, 16)}
          <polygon points="68,4 79,15 68,26 57,15" fill={accent} />
          {line('64,11 72,19', tint)}
          {line('72,11 64,19', tint)}
          {box(77, 34, 20, 15)}
          {dot(108, 42, 7)}
          {dot(108, 42, 4, tint)}
        </>
      );
    case 'activity':
      return (
        <>
          {line('9,28 52,28 52,11 103,11 103,45 52,45 52,28')}
          {dot(9, 28, 5)}
          {box(19, 20, 21, 16, accent)}
          <polygon points="52,18 62,28 52,38 42,28" fill={ink} />
          {box(64, 3, 27, 16)}
          {box(64, 37, 27, 16, accent)}
          {dot(103, 28, 9)}
          {dot(103, 28, 6, tint)}
          {dot(103, 28, 4)}
        </>
      );
    case 'umlSequence':
      return (
        <>
          {repeat(3, (i) => (
            <>
              {box(6 + i * 40, 1, 28, 10)}
              <path d={`M${20 + i * 40} 12v43`} stroke={muted} strokeWidth="2" strokeDasharray="4 3" />
            </>
          ))}
          {box(16, 17, 8, 31, ink)}
          {box(56, 20, 8, 23, accent)}
          {box(96, 27, 8, 10, ink)}
          {line('24,21 55,21 50,17', accent)}
          {line('64,29 96,29 91,25', ink)}
          <path d="M56 41H24" stroke={accent} strokeDasharray="4 3" strokeWidth="2" />
          {line('30,37 24,41 30,45', accent)}
        </>
      );
    case 'state':
      return (
        <>
          {line('9,28 59,28 59,12 109,12 109,44 59,44 59,28')}
          {dot(8, 28, 5)}
          <rect x="18" y="18" width="32" height="20" rx="10" fill={ink} />
          <rect x="66" y="3" width="30" height="18" rx="9" fill={accent} />
          <rect x="66" y="35" width="30" height="18" rx="9" fill={ink} />
          {dot(109, 28, 7, accent)}
          {dot(109, 28, 4, tint)}
          {dot(109, 28, 2, accent)}
        </>
      );
    case 'collaboration':
      return (
        <>
          {line('20,42 60,10 100,42 20,42')}
          {box(4, 35, 32, 16)}
          {box(44, 2, 32, 16, accent)}
          {box(84, 35, 32, 16)}
          {line('25,20 40,8 34,8', accent)}
          {line('80,8 95,20 94,14', ink)}
          {line('75,49 45,49 51,45', accent)}
        </>
      );
    case 'useCase':
      return (
        <>
          {line('13,16 13,39 5,51', ink)}
          {line('13,39 21,51', ink)}
          {line('3,25 23,25', ink)}
          {dot(13, 11, 6)}
          <rect x="39" y="2" width="72" height="52" rx="2" fill={tint} stroke={muted} strokeWidth="2" />
          {line('70,15 23,25 70,41')}
          {repeat(2, (i) => (
            <ellipse cx="75" cy={15 + i * 26} rx="24" ry="9" fill={i ? accent : ink} />
          ))}
        </>
      );
    case 'flow':
      return (
        <>
          {line('12,28 108,28')}
          {repeat(3, (i) => (
            <>
              {box(6 + i * 41, 18, 26, 20, i === 1 ? accent : ink)}
              {i < 2 && line(`${38 + i * 41},24 ${42 + i * 41},28 ${38 + i * 41},32`)}
            </>
          ))}
        </>
      );
    case 'branch':
      return (
        <>
          {line('60,16 60,27 28,27 28,39')}
          {line('60,27 92,27 92,39')}
          {layer(60, 11, ink)}
          {box(11, 39, 34, 13, accent)}
          {box(75, 39, 34, 13)}
        </>
      );
    case 'cycle':
      return (
        <>
          {line('60,7 98,28 60,49 22,28 60,7')}
          {box(47, 1, 26, 12)}
          {box(85, 22, 26, 12, accent)}
          {box(47, 43, 26, 12)}
          {box(9, 22, 26, 12, accent)}
        </>
      );
    case 'dataflow':
      return (
        <>
          {line('20,12 36,12 36,44 20,44')}
          {line('36,28 94,28')}
          {line('81,24 85,28 81,32')}
          {box(5, 5, 22, 14)}
          {box(5, 37, 22, 14)}
          {box(46, 18, 28, 20, accent)}
          {box(91, 18, 24, 20)}
        </>
      );
    case 'exchange':
      return (
        <>
          {line('20,10 98,46 98,10 20,46 20,10 98,10')}
          {line('20,46 98,46')}
          {row(4, 3)}
          {row(40, 3, accent)}
        </>
      );
    case 'sequence':
      return (
        <>
          {repeat(3, (i) => line(`${18 + i * 42},9 ${18 + i * 42},51`, tint))}
          {repeat(3, (i) => box(5 + i * 42, 2, 26, 10))}
          {line('18,21 60,21 56,18', ink)}
          {line('60,32 102,32 98,29', accent)}
          {line('102,44 18,44 22,41', ink)}
        </>
      );
    case 'architecture':
      return (
        <>
          {row(5, 1)}
          {row(22, 3, accent)}
          {row(39, 2)}
        </>
      );
    case 'diagram':
      return (
        <>
          {row(5, 1, ink)}
          {row(22, 1, muted)}
          {row(39, 1, accent)}
        </>
      );
    case 'integration':
      return (
        <>
          {line('22,10 22,46 98,46 98,10 22,10')}
          {row(4, 3)}
          {box(7, 21, 106, 14, accent)}
          {row(41, 2)}
        </>
      );
    case 'iso':
      return (
        <>
          {line('31,35 60,16 89,35')}
          {layer(60, 12, ink)}
          {layer(31, 38, muted)}
          {layer(89, 38, accent)}
        </>
      );
    case 'modules':
      return (
        <>
          {layer(48, 34, ink)}
          {layer(48, 22, accent)}
          {line('46,22 73,7 87,7')}
          {line('57,33 74,46 87,46')}
          {box(86, 3, 24, 8)}
          {box(86, 42, 24, 8, accent)}
        </>
      );
    case 'exploded':
      return (
        <>
          {layer(60, 44, ink)}
          {layer(60, 28, accent)}
          {layer(60, 12, muted)}
        </>
      );
    case 'network':
    case 'mesh':
    case 'ring':
      return (
        <>
          {kind === 'mesh' && line('60,7 98,17 98,40 60,49 22,40 22,17 60,7 60,49')}
          {kind === 'ring' && (
            <ellipse cx="60" cy="28" rx="43" ry="21" fill="none" stroke={tint} strokeWidth="3" />
          )}
          {rim.map(([x, y], i) => (
            <g key={i}>
              {kind !== 'ring' && line(`60,28 ${x},${y}`)}
              {dot(x, y, 5, i % 2 ? ink : accent)}
            </g>
          ))}
          {dot(60, 28, 9, ink)}
        </>
      );
    case 'zones':
      return (
        <>
          {line('13,28 107,28')}
          {repeat(3, (i) => (
            <>
              {box(5 + 39 * i, 6, 31, 44, tint)}
              {repeat(2, (j) => box(10 + 39 * i, 12 + 19 * j, 21, 12, i === 1 ? accent : ink))}
            </>
          ))}
        </>
      );
    case 'cluster':
      return (
        <>
          {repeat(3, (i) =>
            repeat(3, (j) => (
              <g transform={`translate(${23 + 37 * i},${40 - j * 10}) scale(.7)`}>
                {layer(0, 0, i === 1 ? accent : ink)}
              </g>
            )),
          )}
        </>
      );
    case 'rack':
      return (
        <>
          {repeat(2, (i) => (
            <>
              {box(21 + 44 * i, 2, 34, 52, muted)}
              {repeat(4, (j) => (
                <>
                  {box(25 + 44 * i, 6 + 12 * j, 26, 8, j === 1 ? accent : ink)}
                  {dot(30 + 44 * i, 10 + 12 * j, 1.5, 'white')}
                </>
              ))}
            </>
          ))}
        </>
      );
    case 'disaster':
      return (
        <>
          {repeat(2, (i) => (
            <>
              {box(5 + i * 71, 6, 39, 44, tint)}
              {repeat(3, (j) => box(10 + i * 71, 11 + j * 13, 29, 8, i ? accent : ink))}
            </>
          ))}
          {line('48,22 72,22 68,19')}
          {line('72,34 48,34 52,37')}
        </>
      );
    case 'org':
      return (
        <>
          {tree}
          {line('60,23 60,33')}
          {row(31, 3, accent)}
        </>
      );
    case 'hierarchy':
      return (
        <>
          {tree}
          {box(9, 28, 30, 10, accent)}
          {box(81, 28, 30, 10, accent)}
          {line('24,38 24,41 60,41 60,44')}
          {line('24,41 24,44')}
          {line('96,38 96,44')}
          {row(44, 3)}
        </>
      );
    case 'swimlane':
      return (
        <>
          {repeat(3, (i) => (
            <>
              {box(6, 3 + 18 * i, 108, 14, tint)}
              {box(6, 3 + 18 * i, 15, 14, muted)}
            </>
          ))}
          {line('38,10 50,10 50,28 81,28 81,46 99,46')}
          {repeat(3, (i) => box(26 + i * 31, 5 + 18 * i, 21, 10, i === 1 ? accent : ink))}
        </>
      );
    case 'wbs':
      return (
        <>
          {line('19,11 19,46 39,46')}
          {line('19,28 39,28')}
          {box(7, 3, 57, 12)}
          {box(34, 22, 76, 12, accent)}
          {box(34, 40, 59, 12, muted)}
        </>
      );
    case 'roadmap':
      return (
        <>
          {line('10,46 47,46 47,28 78,28 78,10 110,10')}
          {box(7, 39, 30, 13)}
          {box(47, 21, 24, 13, accent)}
          {box(81, 3, 32, 13)}
        </>
      );
    case 'gantt':
      return (
        <>
          {repeat(4, (i) => line(`${13 + i * 31},4 ${13 + i * 31},51`, tint))}
          {box(10, 6, 41, 10)}
          {box(34, 23, 48, 10, accent)}
          {box(69, 40, 41, 10)}
        </>
      );
    case 'bars':
      return (
        <>
          {[21, 34, 27, 46, 39].map((v, i) => (
            <rect key={i} x={12 + i * 20} y={51 - v} width="13" height={v} rx="2" fill={i === 3 ? accent : ink} />
          ))}
        </>
      );
    case 'trend':
      return (
        <>
          {line('8,8 8,49 113,49', tint)}
          {line('13,39 36,23 58,30 83,9 107,16', ink, 3)}
          {dot(36, 23, 4, accent)}
          {dot(83, 9, 4, accent)}
        </>
      );
    case 'share':
      return (
        <g fill="none" strokeWidth="11" transform="rotate(-90 60 28)">
          <circle cx="60" cy="28" r="20" stroke={muted} />
          <circle cx="60" cy="28" r="20" stroke={accent} strokeDasharray="102 126" />
          <circle cx="60" cy="28" r="20" stroke={ink} strokeDasharray="63 126" />
        </g>
      );
    case 'funnel':
      return <>{repeat(4, (i) => box(12 + i * 12, 4 + i * 13, 96 - 24 * i, 10, [ink, muted, accent, ink][i]))}</>;
    case 'fishbone':
      return (
        <>
          {line('6,28 100,28', ink)}
          {repeat(3, (i) => line(`${16 + i * 26},7 ${31 + i * 26},28 ${16 + i * 26},49`))}
          {box(93, 19, 23, 18, accent)}
        </>
      );
    case 'matrix':
      return (
        <>
          {repeat(4, (i) =>
            repeat(4, (j) => box(18 + i * 22, 3 + j * 13, 18, 10, i === j ? ink : i + j === 3 ? accent : tint)),
          )}
        </>
      );
    case 'info':
      return (
        <>
          {dot(31, 28, 22, tint)}
          {dot(31, 28, 13, ink)}
          {box(62, 10, 47, 8, accent)}
          {box(62, 25, 39, 6, muted)}
          {box(62, 38, 28, 6, muted)}
        </>
      );
    case 'cards':
      return (
        <>
          {repeat(3, (i) => (
            <>
              {box(6 + 38 * i, 5, 32, 46, tint)}
              {box(6 + 38 * i, 5, 32, 13, i === 1 ? accent : ink)}
              {repeat(3, (j) => box(11 + 38 * i, 25 + 8 * j, j === 2 ? 15 : 22, 3, muted))}
            </>
          ))}
        </>
      );
    case 'mindmap':
      return (
        <>
          {line('20,10 60,28 100,10')}
          {line('20,46 60,28 100,46')}
          {box(43, 19, 34, 18)}
          {repeat(2, (i) => (
            <>
              {box(6 + i * 80, 4, 28, 12, accent)}
              {box(6 + i * 80, 40, 28, 12, muted)}
            </>
          ))}
        </>
      );
    case 'pyramid':
      return (
        <>
          <polygon points="60,2 73,18 47,18" fill={ink} />
          <polygon points="44,21 76,21 88,35 32,35" fill={accent} />
          <polygon points="29,38 91,38 104,53 16,53" fill={muted} />
        </>
      );
    case 'timeline':
      return (
        <>
          {line('7,28 113,28')}
          {repeat(4, (i) => (
            <>
              {dot(18 + i * 28, 28, 5, i % 2 ? accent : ink)}
              {box(7 + i * 28, i % 2 ? 40 : 7, 22, 9, i % 2 ? accent : ink)}
            </>
          ))}
        </>
      );
  }
}

export default function FigureSample({ kind }: { kind: DiagramKind }) {
  return (
    <svg className="figure-kind-sample" viewBox="0 0 120 56" aria-hidden="true">
      {draw(kind)}
    </svg>
  );
}
