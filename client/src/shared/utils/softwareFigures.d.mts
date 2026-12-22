import type { FigureItem } from '../types/figure';
export type PanoramaKind =
  | 'moduleExchange'
  | 'scenarioPanorama'
  | 'fourByTwo'
  | 'techPanorama'
  | 'moduleWorkflow'
  | 'governance'
  | 'domainTopology'
  | 'aiPanorama'
  | 'capabilityMap'
  | 'deliveryRoute';
export type SoftwareKind =
  | PanoramaKind
  | 'functional'
  | 'er'
  | 'umlClass'
  | 'deployment'
  | 'context'
  | 'dfd'
  | 'bpmn'
  | 'activity'
  | 'umlSequence'
  | 'state'
  | 'collaboration'
  | 'useCase';
export interface SoftwareField {
  key: Exclude<keyof FigureItem, 'links'>;
  label: string;
  max: number;
  choices?: string[];
  optional?: boolean;
  reference?: boolean;
  count?: number;
}
export interface SoftwareDefinition {
  name: string;
  hint: string;
  aliases: string;
  fields: SoftwareField[];
  moduleFields?: SoftwareField[];
  bands?: (Omit<SoftwareField, 'key'> & { key: string })[];
  subject?: string;
  note?: string;
  directed?: boolean;
}
export const softwareFigures: Record<SoftwareKind, SoftwareDefinition>;
export const softwareKinds: SoftwareKind[];
export const systemKinds: Exclude<SoftwareKind, PanoramaKind>[];
export const panoramaKinds: PanoramaKind[];
export function listParts(value?: string): string[];
export const directedKinds: readonly string[];
export function isSoftwareKind(value: string): value is SoftwareKind;
export function softwareMode(value: string): SoftwareKind | undefined;
export function maxSoftwareItems(kind: SoftwareKind): number;
export function figureItemLimits(kind: string): { min: number; max: number };
export function softwareTemplate(
  kind: SoftwareKind,
): Pick<import('../types/figure').FigureDraft, 'subject' | 'items' | 'modules' | 'bands'>;
