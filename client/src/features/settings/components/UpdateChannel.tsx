import { MagicWandIcon } from '@radix-ui/react-icons';
import type { LatestReleaseInfo, UpdateSource } from '../../../shared/types';
import GitPlatformIcon from '../../../shared/ui/GitPlatformIcon';

const channels = ['auto', 'gitcode', 'github'] as const;
const names: Record<UpdateSource, string> = { auto: '自动', gitcode: 'GitCode', github: 'GitHub' };

export function UpdateChannelLabel({ source }: { source: UpdateSource }) {
  return (
    <>
      {source === 'auto' ? <MagicWandIcon aria-hidden="true" /> : <GitPlatformIcon provider={source} size={16} />}
      {names[source]}
    </>
  );
}

interface SourceProps {
  className: string;
  releaseSource: LatestReleaseInfo['source'];
  downloadSource: LatestReleaseInfo['source'];
}

export function ReleaseSource({ className, releaseSource, downloadSource }: SourceProps) {
  const source = downloadSource ?? releaseSource;
  if (!source) return null;
  return (
    <span className={className} title={downloadSource ? '安装包来源' : '版本来源'}>
      <UpdateChannelLabel source={source} />
    </span>
  );
}

interface Props {
  value: UpdateSource;
  disabled: boolean;
  onChange: (source: UpdateSource) => void;
}

export default function UpdateChannel({ value, disabled, onChange }: Props) {
  return (
    <div className="pref-channel">
      <span id="update-channel-label">更新渠道</span>
      <div className="pref-channel-options" role="radiogroup" aria-labelledby="update-channel-label">
        {channels.map(source => (
          <label key={source} title={source === 'auto' ? '优先使用 GitCode，连接失败时尝试 GitHub' : undefined}>
            <input type="radio" name="about-update-source" value={source} checked={source === value}
              disabled={disabled} onChange={() => onChange(source)} />
            <UpdateChannelLabel source={source} />
          </label>
        ))}
      </div>
    </div>
  );
}
