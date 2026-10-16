import Parser from 'rss-parser';
import type { Article } from '../types.ts';
import { httpText, stripHtml } from './generic.ts';
import { canonicalizeUrl } from '../dedup.ts';

const parser = new Parser();

const CATEGORIES = ['cs.AI', 'cs.LG', 'cs.CL', 'cs.DC'];

interface ArxivEntry {
  id?: string;
  title?: string;
  summary?: string;
  published?: string;
  link?: string;
}

/**
 * arXiv 的价值是"最快看到新东西"，代价是量大噪声高。
 * 所以权重给得低（0.55），让它只能靠新鲜度争少量名额，不会淹没顶刊。
 */
export async function fetchArxiv(): Promise<Article[]> {
  const search = CATEGORIES.map((c) => `cat:${c}`).join('+OR+');
  const url =
    `http://export.arxiv.org/api/query?search_query=${search}` +
    `&sortBy=submittedDate&sortOrder=descending&max_results=25`;

  const xml = await httpText(url);
  const parsed = (await parser.parseString(xml)) as { items?: ArxivEntry[] };
  const out: Article[] = [];

  for (const entry of parsed.items ?? []) {
    const rawId = String(entry.id ?? '');
    if (!rawId) continue;
    const arxivId = rawId.replace(/v\d+$/, '').split('/abs/').pop() ?? rawId;
    const title = stripHtml(entry.title);
    if (!title) continue;
    const summary = stripHtml(entry.summary);
    out.push({
      source: 'arxiv',
      sourceKind: 'paper',
      domain: 'tech',
      externalId: arxivId,
      canonicalUrl: canonicalizeUrl(rawId),
      title: title.slice(0, 300),
      summary: summary ? (summary.length > 360 ? `${summary.slice(0, 360)}…` : summary) : null,
      publishedAt: entry.published ? new Date(entry.published) : null,
      metrics: { weight: 0.55 },
      tags: ['arXiv', '论文', 'ML'],
      doi: null,
    });
  }
  return out;
}
