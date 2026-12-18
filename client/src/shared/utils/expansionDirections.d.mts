export function directionDetails(direction:string, scoped?:string): {
  direction:string;figureDirection:string;summaryWords?:number;noFigure:boolean;noTable:boolean;wantsFigure:boolean;flowTable:boolean;participants?:string[];
};
export function expansionDirections(
  sections: {id:string;title:string}[], requirement:string, sectionOptions?:Record<string,{direction:string}>,
):Map<string,ReturnType<typeof directionDetails> & {overviewFigure:boolean}>;
