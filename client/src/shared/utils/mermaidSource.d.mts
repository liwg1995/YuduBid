export function normalizeMermaidForExport(code: string): string;
export function mermaidRenderCandidates(code: string): string[];
export function mermaidAppearance(code: string): import('mermaid').MermaidConfig;
export function styleMermaid(code: string, theme?: string, style?: import('../types/figure').FigureStyle): string;
