import type { Article } from '../types.ts';
import { httpJson, stripHtml } from './generic.ts';

interface HfEntry {
  paper?: {
    id?: string;
    title?: string;
    summary?: string;
    ai_summary?: string;
    upvotes?: number;
    publishedAt?: string;
  };
  title?: string;
  summary?: string;
  publishedAt?: string;
  numComments?: number;
}

/**
 * HuggingFace 每日论文榜。它的价值是"社区当日关注度"，
 * 比 arXiv 裸列表多了 upvotes 这个热度信号。
 */
export async function fetchHfPapers(): Promise<Article[]> {
  const json = await httpJson<HfEntry[]>('https://huggingface.co/api/daily_papers');
  const out: Article[] = [];

  for (const entry of Array.isArray(json) ? json : []) {
    const paper = entry.paper ?? {};
    const rawId = paper.id ?? '';
    if (!rawId) continue;
    const arxivId = rawId.replace(/v\d+$/, '');
    const title = stripHtml(paper.title ?? entry.title);
    if (!title) continue;
    const summary = stripHtml(paper.ai_summary ?? paper.summary ?? entry.summary);
    out.push({
      source: 'hf-papers',
      sourceKind: 'paper',
      domain: 'science',
      externalId: arxivId,
      canonicalUrl: `https://huggingface.co/papers/${arxivId}`,
      title: title.slice(0, 300),
      summary: summary ? (summary.length > 360 ? `${summary.slice(0, 360)}…` : summary) : null,
      publishedAt: new Date(paper.publishedAt ?? entry.publishedAt ?? Date.now()),
      metrics: {
        weight: 0.6,
        upvotes: paper.upvotes ?? 0,
        comments: entry.numComments ?? 0,
      },
      tags: ['ML', '论文', 'arXiv'],
      doi: null,
    });
  }
  return out;
}
