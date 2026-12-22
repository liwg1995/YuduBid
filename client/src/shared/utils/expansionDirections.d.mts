export function participantProblem(kind:string, names:string[] | undefined, source:string):string;
export function moduleInteraction(direction:string):boolean;
type SvgMode = NonNullable<import('../types/contracts/technicalPlan').ContentGenerationOptions['svgMode']>;
export function retrySvgMode(current:SvgMode | undefined, previous:SvgMode | undefined, failed:SvgMode | undefined, paired:boolean, direction:string):SvgMode;
export function directionDetails(direction:string, scoped?:string): {
  direction:string;figureDirection:string;summaryWords?:number;noFigure:boolean;noTable:boolean;wantsFigure:boolean;flowTable:boolean;participants?:string[];
};
export function expansionDirections(
  sections: {id:string;title:string}[], requirement:string, sectionOptions?:Record<string,{direction:string}>,
):Map<string,ReturnType<typeof directionDetails> & {overviewFigure:boolean}>;
