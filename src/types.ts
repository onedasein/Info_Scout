/** 内容形态。决定"热度"用什么指标来衡量，不同 kind 的指标不可比。 */
export type SourceKind = 'news' | 'paper' | 'repo' | 'discussion' | 'essay';

/** 领域。用于配额抽样，保证跨领域。 */
export type Domain = 'tech' | 'science' | 'philosophy' | 'society';

/** 采集层统一输出。每个 adapter 只负责产出这个形状。 */
export interface Article {
  source: string;
  sourceKind: SourceKind;
  domain: Domain;
  /** 源内唯一标识：DOI / repo full_name / HN objectID / arXiv id / slug */
  externalId: string;
  canonicalUrl: string;
  title: string;
  summary: string | null;
  publishedAt: Date | null;
  /** 分域保留的原始指标：stars / points / comments / upvotes / weight */
  metrics: Record<string, number>;
  tags: string[];
  doi: string | null;
}

/** 每次运行对每个源的执行记录，失败不拖垮整体。 */
export interface SourceResult {
  source: string;
  ok: boolean;
  items: number;
  error: string | null;
  ms: number;
}

export interface SourceDef {
  id: string;
  fetch: () => Promise<Article[]>;
}

/** 落库后的文章。 */
export interface StoredArticle {
  dedupKey: string;
  source: string;
  sourceKind: SourceKind;
  domain: Domain;
  externalId: string;
  canonicalUrl: string;
  title: string;
  summary: string | null;
  publishedAt: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  metrics: Record<string, number>;
  tags: string[];
}

/** 简报中的一条。 */
export interface Pick {
  article: StoredArticle;
  score: number;
  reason: string;
  explore: boolean;
}
