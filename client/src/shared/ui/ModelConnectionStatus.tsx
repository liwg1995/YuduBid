import InlineSpinner from './InlineSpinner';
import './ModelConnectionStatus.css';

export type ModelConnectionState = 'untested' | 'testing' | 'available' | 'unavailable';

const labels: Record<ModelConnectionState, string> = {
  untested: '尚未检测',
  testing: '检测中…',
  available: '检测通过',
  unavailable: '检测失败',
};

export default function ModelConnectionStatus({ status }: { status: ModelConnectionState }) {
  return (
    <span className="model-connection-status" data-status={status} role="status">
      {status === 'testing' ? <InlineSpinner /> : <span className="model-connection-dot" aria-hidden="true" />}
      {labels[status]}
    </span>
  );
}
