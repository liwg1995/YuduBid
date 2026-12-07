const zlib=require('node:zlib');
const limits={files:2000,entries:10000,bytes:128*1024*1024,fileBytes:20*1024*1024,depth:24};
const ignored=new Set(['node_modules','.git','.svn','__MACOSX','.DS_Store','.venv','venv','__pycache__']);
function archiveKind(name){const lower=name.toLowerCase();return /\.(?:tar\.gz|tgz)$/.test(lower)?'tgz':lower.endsWith('.zip')?'zip':lower.endsWith('.tar')?'tar':lower.endsWith('.gz')?'gz':undefined;}
function safeName(value){if(typeof value!=='string'||value.includes('\0')||/^(?:[\\/]|[a-z]:)/i.test(value))throw Error('压缩包包含不安全路径。');const parts=value.replace(/\\/g,'/').split('/').filter(part=>part&&part!=='.');if(!parts.length)return '';if(parts.length>limits.depth||value.length>600||parts.some(part=>part==='..'||/[\x00-\x1f<>:"|?*]/.test(part)||/[. ]$/.test(part)||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)))throw Error('压缩包包含不兼容的路径：'+value);return parts.join('/');}
const crcTable=Array.from({length:256},(_,value)=>{for(let i=0;i<8;i++)value=(value&1)?0xedb88320^(value>>>1):value>>>1;return value>>>0;});
function crc32(bytes){let value=0xffffffff;for(const byte of bytes)value=crcTable[(value^byte)&255]^(value>>>8);return (value^0xffffffff)>>>0;}
function extractArchive(name,buffer){
 const files=[],names=new Set();let total=0,entries=0,skipped=0;
 function checkSize(size){if(!Number.isSafeInteger(size)||size<0||size>limits.fileBytes||total+size>limits.bytes)throw Error('解压内容超过限制（单文件20MB，总计128MB）。');}
 function accept(raw,size,directory,link,getData,prefix='',depth=0){if(++entries>limits.entries)throw Error('压缩包目录项过多。');const relative=safeName(raw);if(link)throw Error('压缩包不能包含符号链接或硬链接。');if(!relative)return;if(relative.split('/').some(part=>ignored.has(part))){skipped++;return;}if(directory)return;const file=safeName(prefix+relative),key=file.toLocaleLowerCase();if(names.has(key))throw Error('压缩包包含重名文件：'+file);if(files.length>=limits.files)throw Error('压缩包最多解压2000个文件。');checkSize(size);const bytes=getData();if(bytes.length!==size)throw Error('压缩包文件大小校验失败：'+file);checkSize(bytes.length);total+=bytes.length;names.add(key);files.push({path:file,bytes});if(archiveKind(relative)){if(depth>=2)throw Error('嵌套压缩包超过3层。');unpack(relative,bytes,file+'.contents/',depth+1);}}
 function unpack(name,bytes,prefix='',depth=0){
  const kind=archiveKind(name);if(kind==='zip'){
   const zip=new(require('adm-zip'))(bytes);for(const entry of zip.getEntries()){
    const header=entry.header,mode=(header.attr>>>16)&0xf000;if(header.flags&1)throw Error('请先移除压缩包密码后上传。');
    accept(entry.entryName,header.size,entry.isDirectory,mode===0xa000||mode===0x6000,()=>{const compressed=entry.getCompressedData();const data=header.method===0?compressed:header.method===8?zlib.inflateRawSync(compressed,{maxOutputLength:limits.fileBytes}):null;if(!data)throw Error('不支持此ZIP压缩算法。');if(crc32(data)!==header.crc)throw Error('ZIP文件校验失败。');return data;},prefix,depth);
   }
  }else if(kind==='tgz'||kind==='gz'){
   const data=zlib.gunzipSync(bytes,{maxOutputLength:limits.bytes});if(kind==='tgz')unpack(name.replace(/(?:\.tar\.gz|\.tgz)$/i,'.tar'),data,prefix,depth);else accept(name.slice(0,-3),data.length,false,false,()=>data,prefix,depth);
  }else if(kind==='tar'){
   let offset=0,longName='',pax={};const field=(head,start,length)=>head.subarray(start,start+length).toString('utf8').replace(/\0.*$/s,'').trimEnd();
   while(offset+512<=bytes.length){const head=bytes.subarray(offset,offset+512);if(head.every(byte=>byte===0))break;const size=parseInt(field(head,124,12).trim()||'0',8),checksum=parseInt(field(head,148,8).trim()||'0',8);let actual=0;for(let i=0;i<512;i++)actual+=i>=148&&i<156?32:head[i];if(actual!==checksum||!Number.isSafeInteger(size)||size<0||offset+512+size>bytes.length)throw Error('TAR文件损坏。');const type=String.fromCharCode(head[156]||48),body=bytes.subarray(offset+512,offset+512+size);offset+=512+Math.ceil(size/512)*512;
    if(['L','K','x','g'].includes(type)){if(++entries>limits.entries||size>65536)throw Error('TAR扩展头超过限制。');if(type==='L')longName=body.toString('utf8').replace(/\0.*$/s,'');else if(type==='x'){pax={};let at=0;while(at<body.length){const space=body.indexOf(32,at),length=parseInt(body.subarray(at,space).toString(),10);if(space<at||!Number.isInteger(length)||length<=space-at+1||at+length>body.length)throw Error('TAR扩展头无效。');const pair=body.subarray(space+1,at+length-1).toString('utf8'),equal=pair.indexOf('=');if(equal>0)pax[pair.slice(0,equal)]=pair.slice(equal+1);at+=length;}}continue;}
    const raw=pax.path||longName||[field(head,345,155),field(head,0,100)].filter(Boolean).join('/');longName='';pax={};if(!['0','5','1','2'].includes(type))throw Error('TAR含有不支持的特殊文件。');accept(raw,size,type==='5',['1','2'].includes(type),()=>body,prefix,depth);
   }
  }else throw Error('支持ZIP、TAR、TAR.GZ、TGZ和GZ压缩包。');
 }
 unpack(name,buffer);return {files,skipped,totalBytes:total};
}
module.exports={extractArchive,archiveKind,safeName,limits};
