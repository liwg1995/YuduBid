import { memo } from 'react';
import { MarkdownPreview } from '../../../shared/ui';
import { projectDocumentBody } from '../model/projectManagementExportModel';

function ProjectDocument({ text, title }: { text: string; title: string }) {
  const content = projectDocumentBody(text, title) || title;
  return <div className="pm-reader" role="region" tabIndex={0} aria-label={title}>
    <article className="pm-prose"><MarkdownPreview>{content}</MarkdownPreview></article>
  </div>;
}

export default memo(ProjectDocument);
