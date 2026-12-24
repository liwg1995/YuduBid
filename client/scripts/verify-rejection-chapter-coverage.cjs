// 可重复的章节核验回归。模拟模型仅返回行号及判定，真实执行专项检查、证据校验与风险汇总。
const assert = require('node:assert/strict');
const { __test__:{runRejectionItemCheck} } = require('../electron/services/rejectionCheckTask.cjs');
const clauses=['支持应用服务运行环境承载，并根据CPU、内存使用率动态调整资源和弹性伸缩','支持业务服务封装、可视化配置和跨操作系统统一打包','支持集群节点失效时快速切换到正常节点接替服务','容器CPU性能损耗相比物理机不高于10%','跨计算模块网络吞吐性能折损不大于10%','集群虚IP切换时间不大于10秒','在剩余资源满足业务需要时任意数量节点宕机不影响平台稳定性'];
const answers=['平台为应用服务提供部署和运行环境，监控 CPU 与内存使用率，按负载动态调整资源，自动扩缩容。','我方提供业务服务封装，通过可视化界面配置基础信息，不同处理器架构和操作系统使用同一流程，输出统一格式安装部署包。','集群运行节点失效时，平台会立即将服务切换到其他正常节点并由其接替服务。','容器CPU性能相对物理机的损耗为8%。','不同计算模块之间的服务网络吞吐性能折损为7%。','集群虚IP切换时间为8秒。','只要剩余资源满足业务需要，任意数量计算节点服务器宕机均不影响云平台稳定性。'];
const noise=['管理平台提供服务健康检查，启动后确认数据库连接正常。管理员可查看部署状态和日志。','记录试验时间和节点数量，检查网络是否连通，统计内存使用率和磁盘容量。'];
const titles=['## 功能要求','## 性能要求'];
const tender=clauses.map((c,i)=>(i===0?titles[0]+'\n':i===3?titles[1]+'\n':'')+(i+1)+'）★'+c+'；').join('\n');
const table=['# 偏离表','|招标要求|实际响应|符合性|偏离情况|对应章节页码|','|---|---|---|---|---|',...clauses.map((c,i)=>'|'+c+'|'+c+'|满足要求|无偏离|3.'+(i<3?1:2)+'节|')].join('\n');
function body(name,i){
 const active={mixed:[0,3,5],none:[],all:[0,1,2,3,4,5,6],weak:[0,1,2,3,4,5,6],one:[0,1,2,3,5,6]}[name];
 const direct=active.filter(n=>(n<3)===(i===0)).map(n=>answers[n]);
 if(name==='weak'&&!i)direct[0]='平台为应用服务提供部署和运行环境，可查看CPU使用率。';
 if(name==='weak'&&i)direct[2]='集群虚IP切换时间为18秒。';
 return direct.length?direct.join('\n'):noise[i];
}

const expected = {
  mixed:['met','missing','missing','met','missing','met','missing'],
  none:Array(7).fill('missing'),
  all:Array(7).fill('met'),
  weak:['partial','met','met','met','met','partial','met'],
  one:['met','met','met','met','missing','met','met'],
};
async function run(name, mutate, cache) {
  const bid=[table,titles[0]+'实现',body(name,0),titles[1]+'实现',body(name,1),'## 可靠性','其他章节的通用健康检查和日志。'].join('\n');
  let calls=0;
  const service={
    collectJsonResponse(request) {
      calls++;
      const {chapters,items}=JSON.parse(request.messages[0].content.split('\n').at(-1));
      assert.equal(Object.keys(chapters).length,2);
      assert(!/偏离表|其他章节的通用/.test(JSON.stringify(chapters)));
      assert.equal(items.length,name==='none'?7:6);
      return {verdicts:items.map(({id,ref,quote,chapter})=>{
        const index=Number(quote.split('）')[0])-1;
        assert.equal(chapters[chapter].title,index<3?'功能要求实现':'性能要求实现');
        const status=expected[name][index];
        const line=Object.keys(chapters[chapter].lines).find(n=>chapters[chapter].lines[n]===answers[index]);
        const item={id,ref,status,lines:status==='missing'?[]:[Number(line||Object.keys(chapters[chapter].lines)[0])],
          gap:status==='met'?'':'缺少'+clauses[index]};
        return mutate?.(item,index,chapters)||item;
      }).reverse()};
    },
  };
  const result=await runRejectionItemCheck(service,{mode:'special',tenderContent:tender,bidContent:bid,invalidBidAndRejectionItems:'原文未提及'},()=>{},undefined,{cache});
  const rows=result.complianceMatrix.slice().sort((a,b)=>a.requirement.localeCompare(b.requirement));
  assert.equal(rows.length,7);
  if(!mutate) {
    assert.deepEqual(rows.map(row=>row.status),expected[name],name);
    assert.equal(result.findings.length,expected[name].filter(s=>s!=='met').length);
    for(const [i,row] of rows.entries()) {
      assert(!row.evidence.includes('其他章节的通用'));
      assert.match(row.evidence,/投标正文第\d+行/);
      if (row.status==='met') assert(row.evidence.includes(answers[i]));
      if (row.status==='missing') assert(!row.evidence.includes('集群虚IP切换时间为8秒'));
    }
  }
  return {rows,calls};
}
(async()=>{
  for (const name of Object.keys(expected)) assert.equal((await run(name)).calls,1);
  const invalid = await run('all',(item,i,chapters)=>{
    if (i===0) item.lines=[Number(Object.keys(chapters[Object.keys(chapters)[1]].lines)[0])];
    if (i===1) item.ref='错误编号';
    if (i===2) item.lines=[];
    if (i===3) item.lines=[Number(Object.keys(chapters[Object.keys(chapters)[1]].lines).at(-1))];
  });
  assert.deepEqual(invalid.rows.slice(0,4).map(row=>row.status),Array(4).fill('unclear'));
  const entries=new Map();
  const cache={get:(kind,key)=>entries.get(kind+key),set:(kind,key,v)=>entries.set(kind+key,v)};
  const first=await run('one',null,cache);
  const next=await run('one',null,cache);
  assert.equal(next.calls,0);
  assert.deepEqual(next.rows,first.rows);
  console.log('通过：5 组 35 条星标、无关正文、漏项、复合子项、超限、跨章串引、错误编号、无效引用和缓存复用。');
})().catch(e=>{console.error(e);process.exitCode=1;});
