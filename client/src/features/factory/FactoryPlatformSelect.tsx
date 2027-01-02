import type { ComponentProps } from 'react';
import type { FactoryScmProvider } from '../../shared/types/factoryRequirements';
import GitPlatformIcon from '../../shared/ui/GitPlatformIcon';

type Props = ComponentProps<'select'> & { provider?: FactoryScmProvider };

export default function FactoryPlatformSelect({ provider, ...props }: Props) {
  return (
    <span className="factory-platform-select">
      {provider && <GitPlatformIcon provider={provider} size={16} />}
      <select {...props} />
    </span>
  );
}
