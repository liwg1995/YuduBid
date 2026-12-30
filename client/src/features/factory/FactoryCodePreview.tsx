import {useMemo} from 'react';
import hljs from 'highlight.js/lib/core';
import python from 'highlight.js/lib/languages/python';
import go from 'highlight.js/lib/languages/go';
import yaml from 'highlight.js/lib/languages/yaml';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import css from 'highlight.js/lib/languages/css';
import json from 'highlight.js/lib/languages/json';
import bash from 'highlight.js/lib/languages/bash';
import 'highlight.js/styles/github-dark.css';
import './factoryCodeLight.css';
import AppDialog from '../../shared/ui/AppDialog';
for(const [name,language] of Object.entries({python,go,yaml,javascript,typescript,xml,css,json,bash}))hljs.registerLanguage(name,language);
export default function FactoryCodePreview({file,content,onClose,description='工作区当前文件内容（可能包含后续修改），只读预览。'}:{file:string;content:string;onClose:()=>void;description?:string}){
 const html=useMemo(()=>highlightFactoryCode(file,content),[file,content]);
 return <AppDialog open title={file} description={description} onOpenChange={open=>{if(!open)onClose();}} cardClassName="factory-page factory-req-dialog factory-flow-preview-dialog" actions={<button onClick={onClose}>关闭代码</button>}><pre className="factory-code-preview hljs"><code dangerouslySetInnerHTML={{__html:html}}/></pre></AppDialog>;
}

export function highlightFactoryCode(file:string,content:string){const ext=file.split('.').at(-1)?.toLowerCase()||'';const language=({py:'python',go:'go',yaml:'yaml',yml:'yaml',js:'javascript',mjs:'javascript',cjs:'javascript',jsx:'javascript',ts:'typescript',tsx:'typescript',html:'xml',svg:'xml',css:'css',json:'json',sh:'bash'} as Record<string,string>)[ext];return language?hljs.highlight(content,{language}).value:content.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
