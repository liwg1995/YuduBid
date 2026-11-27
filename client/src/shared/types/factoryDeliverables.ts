export interface FactoryDeliverableSource {
 kind:'conversation'|'requirement'|'submission';
 id:string;
 submissionId?:string;
}
export interface FactoryDeliverable {
 format?:'md'|'docx';id:string;name:string;file:string;version:string;at?:string;
 status:'current'|'history'|'invalidated'|'pending'|'working'|'unavailable'|'snapshot'|'accepted';
 stage:string;reviewed:boolean;hash?:string;bytes:number;reason?:string;
}
export interface FactoryDeliverableDocument extends FactoryDeliverable {content:string}
export interface FactoryDeliverableExportProgress {requestId:string;percent:number;message:string;state:'running'|'completed'|'canceled'|'failed'}
export interface FactoryDeliverableExportInput {source:FactoryDeliverableSource;documentIds:string[];expectedHashes:Record<string,string>;format:'md'|'docx';requestId:string}
export interface FactoryDeliverableExportResult {success:boolean;canceled?:boolean;fileName?:string;count?:number;warnings?:string[]}
