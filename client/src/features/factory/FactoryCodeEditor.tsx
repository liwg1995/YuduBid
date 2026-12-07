import {useMemo,useRef} from 'react';
import {highlightFactoryCode} from './FactoryCodePreview';
export default function FactoryCodeEditor({file,value,onChange,readOnly=false}:{file:string;value:string;onChange:(value:string)=>void;readOnly?:boolean}){
 const preview=useRef<HTMLPreElement>(null);const html=useMemo(()=>highlightFactoryCode(file,value),[file,value]);
 return <div className="factory-highlight-editor"><pre ref={preview} aria-hidden="true" className="hljs"><code dangerouslySetInnerHTML={{__html:html+'\n'}}/></pre><textarea aria-label="代码内容" spellCheck={false} readOnly={readOnly} value={value} onChange={event=>onChange(event.target.value)} onScroll={event=>{if(preview.current){preview.current.scrollTop=event.currentTarget.scrollTop;preview.current.scrollLeft=event.currentTarget.scrollLeft;}}}/></div>;
}
