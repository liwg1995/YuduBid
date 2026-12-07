// Older proposals stored section labels in one paragraph. Format their presentation only.
export function formatWorkflowDescription(content:string){
 if(content.includes('```')||content.includes('~~~'))return content;
 return content.replace(/(^|[。；\n])\s*(范围|实施范围|交付物|验收条件|验收标准|未决事项|待确认事项)[：:]\s*/g,(_match,boundary:string,label:string)=>(boundary.trim()?boundary.trim():'')+'\n\n**'+label+'**\n\n').trim();
}
