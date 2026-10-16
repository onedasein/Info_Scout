import type { Article } from '../types.ts';
import { httpJson } from './generic.ts';

interface HnHit {
  objectID: string;
  title: string | null;
  url: string | null;
  points: number | null;
  num_comments: number | null;
  created_at: string;
}

export async function fetchHn(): Promise<Article[]> {
  const url = 'https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=40';
  const json = await httpJson<{ hits?: HnHit[] }>(url);
  const out: Article[] = [];

  for (const hit of json.hits ?? []) {
    if (!hit.title) continue;
    const discussionUrl = `https://news.ycombinator.com/item?id=${hit.objectID}`;
    let host: string | null = null;
    if (hit.url) {
      try {
        host = new URL(hit.url).hostname.replace(/^www\./, '');
      } catch {
        host = null;
      }
    }
    out.push({
      source: 'hn',
      sourceKind: 'discussion',
      domain: 'tech',
      externalId: hit.objectID,
      canonicalUrl: hit.url ?? discussionUrl,
      title: hit.title,
      summary: host ? `来自 ${host}　·　讨论页 ${discussionUrl}` : `讨论页 ${discussionUrl}`,
      publishedAt: new Date(hit.created_at),
      metrics: {
        points: hit.points ?? 0,
        comments: hit.num_comments ?? 0,
      },
      tags: ['讨论', 'HN'],
      doi: null,
    });
  }
  return out;
}
