import type { DeviceIcons, VisioSettings } from './visioCatalog.mjs';
export const VISIO_REVISION: number;
export function normalizeVisio(input?: VisioSettings): Required<Omit<VisioSettings,'color'>> & Pick<VisioSettings,'color'>;
export function visioSample(input?: VisioSettings,icons?:DeviceIcons,view?:"thumbnail"|"full"): string;
export function layoutVisio(input:import('../types/figure').VisioDraft,options?:VisioSettings,legacy?:boolean,icons?:DeviceIcons,revision?:number): {title:string;showTitle:boolean;height:number;width:number;nodes:unknown[];edges:unknown[]};
export function preview(layout:ReturnType<typeof layoutVisio>):string;
