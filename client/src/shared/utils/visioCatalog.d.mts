import type { FigureTheme, FigureStyle } from '../types/figure';
export type VisioType = 'techPanorama' | 'fourByTwo' | 'aiPanorama' | 'domainTopology' | 'moduleExchange'
  | 'capabilityMap' | 'scenarioPanorama' | 'moduleWorkflow' | 'governance' | 'deliveryRoute' | 'architecture' | 'flow' | 'dataflow' | 'deployment' | 'network' | 'er' | 'org'
  | 'sequence' | 'mindmap' | 'swimlane' | 'usecase' | 'gantt' | 'fishbone' | 'venn' | 'bpmn' | 'prototype';
export type DeviceIcons = Record<string,{ format:'png'; width:number; height:number; data:string }>;
export interface VisioSettings {
  type?: VisioType | 'auto';
  detail?: 'auto' | 'simple' | 'standard' | 'detailed' | 'professional';
  priority?: 'auto' | 'visio' | 'svg' | 'only' | 'chapter';
  icons?: boolean;
  noFill?: boolean;
  showTitle?: boolean;
  iconSet?: string;
  deviceView?: 'auto'|'logical'|'physical';
  theme?: FigureTheme;
  color?: string;
  look?: 'flat' | 'technical' | 'solid' | 'outline';
  font?: FigureStyle['font'];
  size?: number;
}
export const visioTypes: readonly { type: VisioType; name: string; group: string; rule: string; sample: import('../types/figure').VisioDraft; hint?: string; aliases?: string; panorama?: boolean }[];
export function visioType(type?: string): typeof visioTypes[number] | undefined;
export function rankVisio(title:string, body?:string): {item:typeof visioTypes[number];score:number}[];
export function visioExample(type?:string,detail?:string):import('../types/figure').VisioDraft;
