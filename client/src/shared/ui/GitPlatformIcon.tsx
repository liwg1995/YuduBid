import { GitHubLogoIcon } from '@radix-ui/react-icons';
import gitcode from '../../assets/update-sources/gitcode.png';
import './gitPlatformIcon.css';

interface Props {
  provider: string;
  size?: number | string;
}

// 只使用应用内置的标志，不向用户配置的仓库或更新服务请求图标。
export default function GitPlatformIcon({ provider, size = '1em' }: Props) {
  const props = { className: 'git-platform-icon', 'data-platform': provider, width: size, height: size, 'aria-hidden': true };
  if (provider === 'gitcode') return <img {...props} src={gitcode} draggable={false} alt="" />;
  if (provider === 'github') return <GitHubLogoIcon {...props} />;
  return null;
}
