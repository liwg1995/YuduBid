import type { KnowledgeBaseIndex, KnowledgeDocument } from '../../knowledge-base/types';

// 沿用知识库顺序。搜索文件夹时显示整组，按文档名搜索时仅选中匹配项。
export function knowledgeFolders(folders: KnowledgeBaseIndex['folders'], documents: KnowledgeDocument[], query: string) {
  const keyword = query.trim().toLocaleLowerCase();
  const groups = new Map(folders.map(({id,name}) => [id, {folder:{id,name}, documents:[] as KnowledgeDocument[]}]));
  const other = {folder:{id:'unfiled',name:'未分类'}, documents:[] as KnowledgeDocument[]};
  for (const document of documents) {
    const group = groups.get(document.folder_id) ?? other;
    if (!keyword || group.folder.name.toLocaleLowerCase().includes(keyword) || document.file_name.toLocaleLowerCase().includes(keyword))
      group.documents.push(document);
  }
  return [...groups.values(),other].filter(group=>group.documents.length);
}
