export type BookMode = 'write' | 'form' | 'respond' | 'manual' | 'group';
export interface BidBookQuestion {
  scope: 'complete' | 'business';
  sourceKey?: string;
  basis: string;
  priceRule?: string;
  requirements?: string;
  rows: {
    id: string; title: string; mode: BookMode; locked?: BookMode; excluded?: string;
    description: string; purpose: string; citation?: string; quote: string; source_requirement_title?:string;
  }[];
}

export interface OutlineItem {
  book?: {
    mode: BookMode; basis: string; originalTitle: string; citation?: string; quote?: string;
    /** 仅由主进程保存在首章，用于核对整册确认时未保留的原表。 */
    formSelection?: {
      sourceKey: string;
      omitted: { title: string; citation: string; quote?: string; mode: 'form' | 'respond' }[];
    };
  };
  id: string;
  chapterKey?: string;
  title: string;
  description: string;
  /** Added plan expansion chapter. Its description stores the generation prompt. */
  expansionLevel?: number;
  /** Number of original prose characters replaced by a confirmed summary. */
  summarySourceWords?: number;
  /** A confirmed overview replaces this section body, including source objects, in the output copy. */
  summaryOnly?: boolean;
  /** 整节重新生成的结果不合并原稿正文和图表。 */
  sourceReplaced?: boolean;
  section_purpose?: 'technical' | 'business' | 'pricing' | 'general';
  source_requirement_id?: string;
  source_requirement_title?: string;
  knowledge_item_ids?: string[];
  children?: OutlineItem[];
  content?: string;
}

export type OutlineMode = 'free' | 'aligned' | 'response-file';

export interface OutlineData {
  outline: OutlineItem[];
  project_name?: string;
  project_overview?: string;
}

export interface TechnicalRequirementGroup {
  requirement_id: string;
  title: string;
  description: string;
  detail_points: string[];
}
