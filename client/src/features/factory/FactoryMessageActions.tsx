import {CopyIcon,QuoteIcon} from '@radix-ui/react-icons';
import {useToast} from '../../shared/ui/ToastProvider';

export default function FactoryMessageActions({content,disabled,onQuote}:{content:string;disabled:boolean;onQuote:(content:string)=>void}) {
 const {showToast}=useToast();
 if(!content.trim())return null;
 async function copy(){try{await navigator.clipboard.writeText(content);showToast('消息已复制。','success');}catch{showToast('无法复制消息，请选中文字后复制。','error');}}
 return <div className="factory-message-actions" aria-label="消息操作"><button type="button" title="复制消息原文" onClick={()=>void copy()}><CopyIcon/>复制</button><button type="button" disabled={disabled} title="将消息加入输入框，保留现有草稿；确认发送后才会执行" onClick={()=>onQuote(content)}><QuoteIcon/>引用</button></div>;
}
