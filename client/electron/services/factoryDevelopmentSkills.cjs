const frontend = 'design-taste-frontend';
const backend = 'backend-development';
const isUiDesignSkill = skill => /^ui[ /-]+ux[ -]+pro[ -]+max$/i.test(skill.name);
const layers = new Set(['frontend', 'backend']);
const builtinLayers = {[frontend]:'frontend', [backend]:'backend'};

function normalizeLayers(value) {
 return Array.isArray(value)&&value.every(layer=>layers.has(layer)) ? [...new Set(value)] : undefined;
}

// “无需 UI 页面”等排除项不能触发对应技能，也不能被流程名称重新带回。
const excludedTarget=/(?:无须|无需|不必|不要|不用|不需(?:要)?|不)\s*(?:另行|额外|重新)?\s*(?:做|写|改动?|修改|包含|涉及|提供|实现|开发|设计|添加|新增|制作|编写)?\s*(?:任何|新的?|现有|已有)?\s*(?:(前后端)|((?:前端|网页|页面|界面|UI|front[ -]?end)(?:\s*(?:界面|页面|UI|布局))?)|后端|服务端|back[ -]?end|数据库|接口|API)/gi;
function scopeOf(text='') {
 text=text.replace(excludedTarget,'');
 if (/(?:全栈|full[ -]?stack|前后端|前端和后端|前端与后端)/i.test(text)) return ['frontend','backend'];
 const frontendOnly=/(?:只|仅)(?:需|做|开发|改|实现|涉及|包含|调整|修改){0,2}(?:前端|页面|界面)|front[ -]?end only/i.test(text);
 const backendOnly=/(?:只|仅)(?:需|做|开发|改|实现|涉及|包含|调整|修改){0,2}(?:后端|接口|服务端)|back[ -]?end only/i.test(text);
 if(frontendOnly!==backendOnly)return [frontendOnly?'frontend':'backend'];
 const ui=/(?:前端|界面|页面|仪表盘|布局|frontend|front-end|\bUI\b|\.vue\b|\.tsx\b|\.css\b)/i.test(text);
 const server=/(?:后端|服务端|数据库|数据迁移|种子数据|REST API|(?:开发|实现|新建|增加|新增|修复|修改|提供|重构)[^。；，\n]{0,12}(?:接口|API)|backend|back-end|(?:^|\/)server\/|\.(?:controller|service|repository)\.)/i.test(text.replace(/(?:对接|调用|联调|沿用|复用|消费|保留|无需改动|不改动|不修改)(?:现有|既有|已有)?(?:的)?(?:后端|接口|API|数据库)/gi,''));
 return [...(ui?['frontend']:[]), ...(server?['backend']:[])];
}

function moduleLayers(module) {
 return [...new Set([
  ...(module.previewEntry||module.previewRoute?['frontend']:[]),
  ...(normalizeLayers(module.layers) ?? scopeOf([module.name,module.scope,module.parallelFile].filter(Boolean).join('\n'))),
 ])];
}

function stageLayers(description='',workflow,modules=[]) {
 const scoped=[...new Set(modules.flatMap(moduleLayers))];
 if(scoped.length||modules.length&&modules.every(module=>normalizeLayers(module.layers)))return scoped;
 const requested=scopeOf(description);
 if(requested.length)return requested;
 const excluded=new Set([...description.matchAll(excludedTarget)].flatMap(([,both,ui])=>both?['frontend','backend']:[ui?'frontend':'backend']));
 return scopeOf(workflow).filter(layer=>!excluded.has(layer));
}

function skillLayers(skill) {
 const builtin=builtinLayers[skill.builtin?.key];
 if(builtin)return [builtin];
 const assigned=normalizeLayers(skill.developmentLayers);
 if(assigned)return assigned;
 const frontmatter=skill.content?.match(/^---\s*\r?\n([\s\S]*?)\r?\n---/)?.[1];
 const manifestName=frontmatter?.match(/^name:\s*(.+)$/m)?.[1]||'';
 const named=scopeOf(skill.name+' '+manifestName);
 if(named.length)return named;
 const manifestDescription=frontmatter?.match(/^description:\s*(.+)$/m)?.[1];
 const description=(manifestDescription||skill.description||'').trim().replace(/^["']/,'');
 const category=description.match(/^(?:用途[：:]|技能类别[：:]|用于|适用于|专用于|面向)?\s*((?:前后端|全栈|前端|后端|服务端|full[ -]?stack|front[ -]?end|back[ -]?end)(?:\s*(?:和|与|及|、|\/|and)\s*(?:前端|后端|服务端|front[ -]?end|back[ -]?end))?)/i)?.[1];
 return scopeOf(category);
}

function select(skills, scope, explicitIds=[], stage='implement') {
 const explicit=new Set(explicitIds);
 const replacements=new Set(skills.filter(skill=>!skill.builtin&&explicit.has(skill.id)&&
  !(stage==='workspace'&&isUiDesignSkill(skill))).flatMap(skillLayers));
 const designDefault=stage!=='implement'&&scope.includes('frontend')&&!replacements.has('frontend')&&skills.find(isUiDesignSkill);

 return skills.filter(skill=>{
  const builtin=builtinLayers[skill.builtin?.key];
  if(builtin)return explicit.has(skill.id)||scope.includes(builtin)&&!replacements.has(builtin)&&
   !(stage==='design'&&builtin==='frontend'&&designDefault);
  if(isUiDesignSkill(skill)&&!explicit.has(skill.id))return skill.id===designDefault?.id;
  const applicable=skillLayers(skill);
  return !scope.length||!applicable.length||applicable.some(layer=>scope.includes(layer));
 });
}

function namedSelection(text, catalog) {
 const normalized=text.toLowerCase();
 const byName=new Map();
 for(const skill of catalog){
  const name=skill.name.toLowerCase();
  byName.set(name,[...(byName.get(name)||[]),skill]);
 }
 const matches=[];
 for(const [name,skills] of byName){
  if(skills.length!==1)continue;
  if(name==='software-lifecycle-docs'){
   if(require('./factoryLifecycleDocuments.cjs').requestsLifecycle(text)){
    matches.push({skill:skills[0],start:normalized.indexOf(name),length:name.length});
   }
   continue;
  }
  for(let start=normalized.indexOf(name);start>=0;start=normalized.indexOf(name,start+name.length)){
   const before=normalized.slice(0,start).split(/[。！？；;!?\n]/).at(-1);
   const after=normalized.slice(start+name.length);
   if(/^[a-z0-9_-]/.test(name)&&/[a-z0-9_-]$/.test(before)||/[a-z0-9_-]$/.test(name)&&/^[a-z0-9_-]/.test(after))continue;
   if(/(?:不要|不用|不想|无需|别|禁止|do not|don't)\s*(?:再|去)?\s*(?:使用|采用|选用|用|加载|use|apply)?[^，,、]{0,16}$/.test(before))continue;
   if(!/@$|(?:使用|采用|选用|指定|就用|改用|用|加载|遵循|按|use|apply)[^。；!?]{0,100}$/.test(before))continue;
   const assigned=before.match(/(前端|后端|服务端|frontend|backend)\s*(?:部分\s*)?(?:请\s*)?(?:使用|采用|选用|改用|用|遵循|按|use|apply)\s*[@「“"'`]?\s*$/i)?.[1];
   matches.push({skill:skills[0],start,length:name.length,developmentLayers:assigned?scopeOf(assigned):undefined});
   break;
  }
 }
 const picked=[];
 for(const item of matches.sort((a,b)=>a.start-b.start||b.length-a.length)){
  if(!picked.some(prior=>item.start<prior.start+prior.length))picked.push(item);
 }
 return picked.map(({skill,developmentLayers})=>({kind:'skill',id:skill.id,revision:skill.revision,developmentLayers}));
}

function workspaceStage(text) {
 return /(?:只|仅)(?:要|需|做|进行)?(?:UI|界面|前端|页面|原型)?\s*(?:设计|出设计稿)|(?:暂不|先不|不需要|不要)(?:进行)?(?:开发|编码|写代码|实现)/i.test(text)
  ? 'design' : 'workspace';
}

function applicationInstructions(skills, stage='implement') {
 const selected=new Set(skills.flatMap(skillLayers));
 return [
  selected.has('frontend')&&(stage==='design'
   ?'使用本轮前端设计技能，把关键页面的信息层级、布局、颜色、字号、间距和交互状态落实到设计说明，供后续开发直接使用。'
   :stage==='workspace'&&skills.some(isUiDesignSkill)
    ?'先使用 UI UX Pro Max 确定页面布局、设计规范和交互状态，将决定保存到设计说明。若本轮也要求开发，再按设计说明使用适用的前端和后端开发技能实现及核验。无需新增人工确认步骤。'
    :'依据已确认的设计说明，使用前端开发技能实现页面交互。能启动时在实际路由核对常用操作和窄屏，记录结果。'),
  selected.has('backend')&&'使用后端开发技能核对接口契约、权限、输入与错误处理。记录落实在哪个接口或代码位置，并用实际测试或现有行为的核验作依据。',
 ].filter(Boolean).map(instruction=>'\n'+instruction).join('');
}

module.exports={isUiDesignSkill,workspaceStage,normalizeLayers,scopeOf,moduleLayers,stageLayers,select,skillLayers,namedSelection,applicationInstructions};
