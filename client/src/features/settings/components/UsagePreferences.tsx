import { useId, useState, type CSSProperties } from 'react';
import { ArrowDownIcon, ArrowUpIcon, BarChartIcon, LayersIcon, TrashIcon } from '@radix-ui/react-icons';
import { useCollectionPage } from '../../../shared/ui/CollectionPagination';
import { usageAmount } from '../../../shared/utils/usageAmount';
import type { UsageStatsSummary, UsageTrendRange } from '../../../shared/types';
import './usagePreferences.css';

// 每页独立分色，始终让同一行的数值和占比对应。
const modelColors = ['var(--pref-blue)', 'var(--pref-teal)', 'var(--pref-violet)', 'var(--pref-gold)', 'var(--pref-rose)', 'light-dark(#00657c, #65dff5)'];

const usageRangeLabels: Record<UsageTrendRange, string> = {
  '1h': '近 1 小时', '6h': '近 6 小时', '1d': '近 1 天', '7d': '近 7 天', '14d': '近 14 天',
};

function usageTrendTime(date: string, compact = false) {
  const [day, time] = date.split('T');
  if (!time) return compact ? day.slice(5) || '—' : day;
  const clock = time.length === 2 ? `${time}:00` : time;
  return compact ? clock : `${day} ${clock}`;
}

function UsageTrendChart({ trend, range }: { trend: UsageStatsSummary['trend']; range: UsageTrendRange }) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const gradient = useId();
  const points = trend;
  const width = 625;
  const height = 230;
  const padding = { top: 18, right: 24, bottom: 34, left: 32 };
  const title = `${usageRangeLabels[range]} Token 趋势`;
  const maxValue = Math.max(0, ...points.map((item) => Number(item.total_tokens || 0)));
  // 限制横轴标签密度，保留每个数据点的悬浮提示和键盘焦点。
  const labelStep = Math.ceil(points.length / 9);
  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;
  const coordinate = (value: number, index: number) => ({
    x: padding.left + (points.length === 1 ? chartWidth / 2 : (index / (points.length - 1)) * chartWidth),
    y: padding.top + chartHeight - (value / (maxValue || 1)) * chartHeight,
  });
  const line = points.map((item, index) => coordinate(Number(item.total_tokens || 0), index)).map((point, index) => `${index ? 'L' : 'M'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
  const hoveredItem = hoveredIndex === null ? null : points[hoveredIndex];
  const hoveredPoint = hoveredItem ? coordinate(Number(hoveredItem.total_tokens || 0), hoveredIndex as number) : null;
  const tooltipWidth = 242;
  const tooltipX = hoveredPoint ? Math.min(width - tooltipWidth - 4, Math.max(4, hoveredPoint.x - tooltipWidth / 2)) : 0;
  const tooltipY = hoveredPoint ? (hoveredPoint.y > 72 ? hoveredPoint.y - 58 : hoveredPoint.y + 14) : 0;
  return (
    <div className="pref-trend">
      <div className="pref-trend-title"><div><strong>{title}</strong><span>{range === '1h' ? '按 5 分钟聚合' : range === '6h' || range === '1d' ? '按小时聚合' : '按每日聚合'} · UTC</span></div><em>峰值 {maxValue.toLocaleString()}</em></div>
      {maxValue === 0 ? <p className="pref-no-results">这段时间暂无 Token 消耗</p> : <svg className="usage-trend-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title}>
        {[0, 0.5, 1].map((ratio) => { const y = padding.top + chartHeight * ratio; return <line key={ratio} x1={padding.left} x2={width - padding.right} y1={y} y2={y} className="usage-trend-grid" />; })}
        <defs>
          <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--pref-current)" stopOpacity=".2" />
            <stop offset="1" stopColor="var(--pref-current)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path className="usage-trend-area" fill={`url(#${gradient})`} d={`${line} V${padding.top + chartHeight} H${padding.left} Z`} />
        <path d={line} className="usage-trend-line" />
        {points.map((item, index) => {
          const point = coordinate(Number(item.total_tokens || 0), index);
          const total = Number(item.total_tokens || 0);
          const timestamp = usageTrendTime(item.date);
          return (
            <g
              key={item.date}
              className="usage-trend-point-group"
              tabIndex={0}
              role="img"
              aria-label={`${timestamp} UTC，消耗 ${total.toLocaleString()} Token`}
              onMouseEnter={() => setHoveredIndex(index)}
              onMouseLeave={() => setHoveredIndex(null)}
              onFocus={() => setHoveredIndex(index)}
              onBlur={() => setHoveredIndex(null)}
            >
              <title>{timestamp} UTC · {total.toLocaleString()} Token</title>
              <circle cx={point.x} cy={point.y} r="13" className="usage-trend-hit" />
              <circle cx={point.x} cy={point.y} r={hoveredIndex === index ? 6 : 4} className="usage-trend-point"
                style={{ animationDelay: `calc(var(--trend-duration) * ${point.x / width})` }} />
              {index % labelStep === 0 && <text x={point.x} y={height - 10} textAnchor="middle" className="usage-trend-label">{usageTrendTime(item.date, true)}</text>}
            </g>
          );
        })}
        {hoveredItem && hoveredPoint ? (
          <g className="usage-trend-tooltip" aria-hidden="true">
            <rect x={tooltipX} y={tooltipY} width={tooltipWidth} height="48" rx="9" />
            <text x={tooltipX + 12} y={tooltipY + 19}>{usageTrendTime(hoveredItem.date)} UTC</text>
            <text x={tooltipX + 12} y={tooltipY + 37} className="usage-trend-tooltip-value">消耗 {Number(hoveredItem.total_tokens || 0).toLocaleString()} Token</text>
          </g>
        ) : null}
      </svg>}
    </div>
  );
}

interface UsageProps {
  stats: UsageStatsSummary | null;
  range: UsageTrendRange;
  onChange: (range: UsageTrendRange) => void;
  onClear: () => void;
}

export default function UsagePreferences({ stats, range, onChange, onClear }: UsageProps) {
  const models = useCollectionPage(stats?.by_model ?? [], { label: '模型用量', pageSize: modelColors.length, compact: true, scrollListIntoView: true });
  const total = stats?.totals;
  const metrics = [
    { label: '请求次数', number: total?.requests, icon: BarChartIcon, tone: 'blue' },
    { label: '输入 Token', number: total?.prompt_tokens, icon: ArrowDownIcon, tone: 'teal' },
    { label: '输出 Token', number: total?.completion_tokens, icon: ArrowUpIcon, tone: 'gold' },
    { label: '总 Token', number: total?.total_tokens, icon: LayersIcon, tone: 'violet' },
  ];
  return <section className="settings-page-section pref-section pref-usage">
    <div>
      <div className="pref-section-heading">
        <h2>本机累计用量</h2>
        <button type="button" className="pref-clear" onClick={onClear} disabled={!total?.requests}>
          <TrashIcon />清空本地统计
        </button>
      </div>
      <div className="pref-group-box pref-totals">
        {metrics.map(({ label, number, icon: Icon, tone }) => <div key={label}>
          <div><Icon className={'pref-' + tone} aria-hidden="true" />{label}</div>
          <strong className={'pref-' + tone}>{number?.toLocaleString() ?? '—'}</strong>
        </div>)}
      </div>
    </div>
    <div className="pref-usage-grid">
      <div className="pref-group-box">
        <div className="pref-section-heading">
          <h2>用量趋势</h2>
          <select id="usage-trend-range" aria-label="趋势范围" value={range} onChange={event => onChange(event.target.value as UsageTrendRange)}>
            {Object.entries(usageRangeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <UsageTrendChart key={range} trend={stats?.trend || []} range={range} />
        <div className="pref-extra-tokens">
          <span>推理 Token <b className="pref-blue">{total?.reasoning_tokens.toLocaleString() ?? '—'}</b></span>
          <span>缓存命中 Token <b className="pref-teal">{usageAmount(total?.cached_tokens, total?.cache_reported_requests, total?.requests)}</b></span>
        </div>
        <p className="pref-hint">推理和缓存仅统计服务商返回的数值，缺失时显示已知下限。</p>
      </div>
      <div className="pref-group-box">
        <div className="pref-section-heading"><h2>各模型用量</h2><span className="pref-blue">{stats?.by_model.length ?? 0} 个模型</span></div>
        {models.items.length ? models.items.map((item, index) => (
          <div key={item.provider + '-' + item.model} className="pref-model-usage"
            style={{ '--model-color': modelColors[index], '--bar-delay': `${index * 55}ms` } as CSSProperties}>
            <div><strong>{item.model}</strong><b>{item.total_tokens.toLocaleString()} Token</b></div>
            <div className="pref-hint"><span>{item.provider}</span>{item.requests.toLocaleString()} 次请求</div>
            <div className="pref-share" aria-hidden="true"><i style={{ width: Math.min(100, 100 * item.total_tokens / (total?.total_tokens || 1)) + '%' }} /></div>
          </div>
        )) : <p className="pref-no-results">暂无文本模型记录</p>}
        {models.pagination}
      </div>
    </div>
  </section>;
}
