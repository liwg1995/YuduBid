import { useState } from 'react';
import { ChatBubbleIcon, CubeIcon, ImageIcon } from '@radix-ui/react-icons';
import agnes from '../../../assets/model-providers/agnes.svg';
import comfyui from '../../../assets/model-providers/comfyui.png';
import deepseek from '../../../assets/model-providers/deepseek.svg';
import google from '../../../assets/model-providers/google.png';
import longcat from '../../../assets/model-providers/longcat.svg';
import hundredMilionSeek from '../../../assets/model-providers/100milionseek.svg';
import ollama from '../../../assets/model-providers/ollama.png';
import openai from '../../../assets/model-providers/openai.svg';
import sensenova from '../../../assets/model-providers/sensenova.png';
import teleai from '../../../assets/model-providers/teleai.ico';
import volcengine from '../../../assets/model-providers/volcengine.png';
import xfyun from '../../../assets/model-providers/xfyun.ico';
import xiaomi from '../../../assets/model-providers/xiaomi.png';

const brands = {
  'agnes-ai-cn': agnes, 'agnes-ai-global': agnes, '100milionseek': hundredMilionSeek,
  'google-ai-studio': google, comfyui, deepseek, longcat, ollama, openai, sensenova, teleai, volcengine, xfyun, xiaomi,
};
type Brand = keyof typeof brands;

// 自定义接口只匹配已知主机。不能凭模型名称推断服务商，也不向配置地址请求图标。
const hosts = new Map<string, Brand>([
  ['api-maas.teleai.com.cn', 'teleai'], ['maas-api.cn-huabei-1.xf-yun.com', 'xfyun'],
  ['spark-api-open.xf-yun.com', 'xfyun'], ['api.openai.com', 'openai'],
  ['api.agnes-ai.cn', 'agnes-ai-cn'], ['apihub.agnes-ai.com', 'agnes-ai-global'],
  ['token.sensenova.cn', 'sensenova'], ['api.deepseek.com', 'deepseek'],
  ['api.longcat.chat', 'longcat'], ['100milionseek.top', '100milionseek'],
  ['ark.cn-beijing.volces.com', 'volcengine'], ['generativelanguage.googleapis.com', 'google-ai-studio'],
  ['token-plan-cn.xiaomimimo.com', 'xiaomi'], ['api.xiaomimimo.com', 'xiaomi'],
]);

function resolveBrand(provider: string, baseUrl?: string) {
  if (Object.prototype.hasOwnProperty.call(brands, provider)) return provider as Brand;
  if (provider !== 'custom' || !baseUrl) return;
  try {
    const url = new URL(baseUrl);
    if (url.protocol === 'https:' || url.protocol === 'http:') return hosts.get(url.hostname);
  } catch {
    // 编辑中的地址可能尚未输入完整。
  }
}

export type ModelIdentity = { provider: string; base_url?: string; model_name: string; tested_at?: string };

type Props = {
  kind: 'text' | 'image';
  model: ModelIdentity;
  name: string;
};

export default function ModelSymbol({ kind, model, name }: Props) {
  const [failed, setFailed] = useState<string>();
  const brand = resolveBrand(model.provider, model.base_url);
  const logo = brand && brands[brand];
  const useLogo = logo && failed !== logo;
  const label = name.trim() || model.model_name;
  const initial = label.match(/[\p{L}\p{N}]/u)?.[0].toUpperCase();
  const tone = ['blue', 'teal', 'violet', 'rose', 'gold'][Array.from(label).reduce((n, char) => n + char.charCodeAt(0), 0) % 5];
  const KindIcon = kind === 'text' ? ChatBubbleIcon : ImageIcon;
  const kindLabel = kind === 'text' ? '文本模型' : '生图模型';
  return (
    <span className="settings-model-symbol" data-brand={useLogo ? brand : undefined} data-kind={kind}
      role="img" aria-label={kindLabel} title={kindLabel}>
      {useLogo ? <img src={logo} alt="" draggable={false} onError={() => setFailed(logo)} />
        : <span className="settings-model-initial" style={{ color: `var(--pref-${tone})` }}>{initial || <CubeIcon />}</span>}
      <span className="settings-model-kind"><KindIcon aria-hidden="true" /></span>
    </span>
  );
}
