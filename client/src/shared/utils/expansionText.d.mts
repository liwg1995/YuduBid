export function expansionText(value?: string): string;
export function expansionWords(value?: string): number;
type ParagraphMatch = { id: string; paragraph: string };
export function repeatedParagraphs(chapters: {id:string;content?:string}[], onRepeat?: (first: ParagraphMatch, next: ParagraphMatch) => void): Map<string,string>;
