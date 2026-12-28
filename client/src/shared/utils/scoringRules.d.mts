export function scopedAnalysisTasks<T extends {id:string; required:boolean}>(
  tasks:T[], mode:'key' | 'full', scope?:'technical' | 'business' | 'complete',
): T[];
export function scoringRules(markdown?: string): Array<{ title: string; details: string; standard: string }>;
export function conditionParts(standard: string): string[];
export function scoringPoints(rules: ReturnType<typeof scoringRules>): Array<{
  id:string; group:string; weight:number; title:string; standard:string; source?:string;
}>;
