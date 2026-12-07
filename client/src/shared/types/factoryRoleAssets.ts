export interface FactorySkillFile {path:string;content:string;hash:string;blob?:boolean;format?:'text'|'binary';bytes?:number}
export interface FactoryBuiltinSkill {key:string;id:string;name:string;description:string;version:string;source:string;commit:string;license:string}
export interface FactorySkillSnapshot {enabled?:boolean;pinned?:boolean;builtin?:FactoryBuiltinSkill;files?:FactorySkillFile[];fileCount?:number;id:string;kind:'skill';revision:number;name:string;description:string;content:string;hash:string}
export type FactorySkillSummary = Omit<FactorySkillSnapshot,'content'|'files'>;
export interface FactoryMcpTool {name:string;description:string;inputSchema:Record<string,unknown>;readOnly:boolean}
export interface FactoryMcpServer {id:string;kind:'mcp';revision:number;name:string;description:string;transport:'http'|'stdio';url:string;command:string;args:string[];timeoutMs:number;hasSecrets:boolean;tested:boolean;tools:FactoryMcpTool[]}
export interface FactoryMcpBinding {serverId:string;revision:number;name:string;tools:FactoryMcpTool[]}
export interface FactoryRoleTools {skillIds?:string[];mcpToolRefs?:{serverId:string;toolNames:string[]}[];skills?:FactorySkillSnapshot[];mcpBindings?:FactoryMcpBinding[]}
export interface FactoryRoleAssets {availableSkills?:FactoryBuiltinSkill[];skills:FactorySkillSummary[];mcpServers:FactoryMcpServer[]}
export interface FactoryMcpInput {id?:string;expectedRevision?:number;name:string;description:string;transport:'http'|'stdio';url?:string;command?:string;args?:string[];headers?:Record<string,string>;environment?:Record<string,string>;clearSecrets?:boolean;timeoutMs:number}

export interface FactorySkillEnvironment {checkedAt:string;results:{name:string;status:'available'|'missing'|'unchecked';detail:string}[]}
