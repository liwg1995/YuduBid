import {CopyIcon,QuoteIcon} from '@radix-ui/react-icons';
import {useToast} from '../../shared/ui/ToastProvider';

export default function FactoryMessageActions({content,disabled,onQuote,subject='消息'}:{content:string;disabled:boolean;onQuote:(content:string)=>void;subject?:'消息'|'执行摘要'}) {
 const {showToast}=useToast();
 if(!content.trim())return null;
 async function copy(){try{await navigator.clipboard.writeText(content);showToast(subject+'已复制。','success');}catch{showToast('无法复制'+subject+'，请选中文字后复制。','error');}}
 return <div className="factory-message-actions" aria-label={subject+'操作'}><button type="button" title={subject==='消息'?'复制消息原文':'复制执行摘要'} onClick={()=>void copy()}><CopyIcon/>复制</button><button type="button" disabled={disabled} title={'将'+subject+'加入输入框，保留现有草稿；确认发送后才会执行'} onClick={()=>onQuote(content)}><QuoteIcon/>引用</button></div>;
}
