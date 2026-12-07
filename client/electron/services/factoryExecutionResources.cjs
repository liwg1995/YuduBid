const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { cliExecutors } = require('./factoryRolePolicy.cjs');
function createFactoryExecutionResources({ app, projects }) {
  const root = path.join(app.getPath('userData'), 'workspace', 'factory-execution-resources');
  const defaultsFile = path.join(root, 'defaults.json');
  const models = projects.codingModel;
  const docker=require('./factorySopDocker.cjs').createFactorySopDocker({app,projects});
  function file(id) { if (typeof id !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)) throw Error('执行配置编号无效。'); return path.join(root,id+'.json'); }
  function write(target,value) { fs.mkdirSync(root,{recursive:true});fs.writeFileSync(target+'.tmp',JSON.stringify(value),'utf8');fs.renameSync(target+'.tmp',target); }
  function list() {
    const text = models.listResources().map(item=>({...item,kind:'model',executor:'model'}));
    const cli = fs.existsSync(root) ? fs.readdirSync(root).filter(name=>/^[a-f\d-]{36}\.json$/i.test(name)).map(name=>JSON.parse(fs.readFileSync(path.join(root,name),'utf8'))) : [];
    const roleRoot=path.join(app.getPath('userData'),'workspace','factory-roles');
    if(fs.existsSync(roleRoot))for(const name of fs.readdirSync(roleRoot).filter(name=>/^role-[a-f\d-]{36}\.json$/i.test(name))){const role=JSON.parse(fs.readFileSync(path.join(roleRoot,name),'utf8'));if(!role.archived&&!role.resourceId&&role.artifactPath==='implementation.md'&&cliExecutors.includes(role.executor)&&!cli.some(item=>item.legacyRoleId===role.id)){const item={id:randomUUID(),kind:'cli',name:role.name+' · '+role.executor,executor:role.executor,model:role.model||'',runtime:role.runtime||'native',dockerImage:role.dockerImage,revision:1,tested:false,legacyRoleId:role.id};write(file(item.id),item);cli.push(item);}}
    return [...text,...cli.filter(item=>!item.archived)];
  }
  function get(id) { const item=list().find(item=>item.id===id);if(!item)throw Error('执行配置不存在，请重新选择。');return item; }
  function saveCli({id,expectedRevision=0,name,executor,model='',runtime='native',dockerImage=''}) {
    if(!cliExecutors.includes(executor)||typeof name!=='string'||!name.trim()||name.length>80||typeof model!=='string'||(model&&!/^[a-z\d][a-z\d._:/-]{0,119}$/i.test(model)))throw Error('请填写有效的开发CLI配置名称、程序及模型。');
    if(!['native','docker'].includes(runtime)||(runtime==='docker'&&(executor!=='codex'||typeof dockerImage!=='string'||!dockerImage.trim())))throw Error('Docker开发执行器仅支持Codex，请填写本地镜像。');
    const old=id?get(id):undefined;if(old&&(old.kind!=='cli'||old.revision!==expectedRevision))throw Error('执行配置已变化，请重新加载。');
    const value={id:id||randomUUID(),kind:'cli',name:name.trim(),executor,model,runtime,dockerImage:runtime==='docker'?dockerImage.trim():undefined,revision:(old?.revision||0)+1,tested:false};write(file(value.id),value);return value;
  }
  async function testCli(id) {
    const item=get(id);if(item.kind!=='cli')throw Error('请选择开发CLI。');
    const result=item.runtime==='docker'?await docker.status(item.dockerImage):await projects.codingStatus(item.executor);const current=get(id);if(current.revision!==item.revision)throw Error('检测期间配置已变化，请重新检测。');
    current.tested=Boolean(result.available);current.mcp=item.runtime==='docker'?result.isolation?.mcp||{available:false,reason:'请重新检测Docker镜像的角色MCP能力。'}:result.mcp;if(current.tested&&item.runtime==='docker'){current.dockerImageId=result.isolation.imageId;current.dockerEndpoint=result.isolation.endpoint;}current.message=result.reason||result.version||'程序检测完成';write(file(id),current);return current;
  }
  function capture(id) {
    const item=get(id);if(!item.tested)throw Error('请先在模型与开发执行器中检测所选配置。');
    if(item.kind==='model')return {resourceId:id,resourceRevision:item.revision,resourceName:item.name,executor:'model',textModelScope:id,textModelSelection:models.assertTested(models.capture(id)),textModelName:item.modelName};
    return {resourceId:id,resourceRevision:item.revision,resourceName:item.name,executor:item.executor,model:item.model||undefined,runtime:item.runtime||'native',dockerImage:item.dockerImage,dockerImageId:item.dockerImageId,dockerEndpoint:item.dockerEndpoint};
  }
  function defaults() { const stored=fs.existsSync(defaultsFile)?JSON.parse(fs.readFileSync(defaultsFile,'utf8')):{revision:0,developmentResourceId:''};return {...stored,textResourceId:models.defaultResourceId()}; }
  function saveDefaults({revision:expectedRevision,textResourceId,developmentResourceId=''}) {
    const current=defaults();if(current.revision!==expectedRevision)throw Error('默认配置已变化，请重新加载。');
    if(textResourceId!=='global'&&capture(textResourceId).executor!=='model')throw Error('默认文本模型不能使用CLI。');
    if(developmentResourceId)capture(developmentResourceId);
    models.setDefaultResource(textResourceId);const next={revision:current.revision+1,developmentResourceId};write(defaultsFile,next);return defaults();
  }
  function remove({id,expectedRevision}){const item=get(id);if(item.revision!==expectedRevision)throw Error('执行配置已变化，请刷新。');if(item.kind==='model')models.remove({id,expectedRevision});else write(file(id),{...item,archived:true});const current=defaults();write(defaultsFile,{revision:current.revision+1,developmentResourceId:current.developmentResourceId===id?'':current.developmentResourceId});}
  function developmentDefault() { const id=defaults().developmentResourceId;return id?capture(id):{executor:'model'}; }
  return { list,get,remove,saveCli,testCli,capture,defaults,saveDefaults,developmentDefault };
}
module.exports={createFactoryExecutionResources};
