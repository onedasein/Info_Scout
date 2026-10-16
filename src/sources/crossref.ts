import type { Article } from '../types.ts';
import { httpJson, stripHtml } from './generic.ts';
import { CONTACT_EMAIL } from '../config.ts';
import { canonicalizeUrl, normalizeDoi } from '../dedup.ts';

interface CrossrefItem {
  DOI?: string;
  title?: string[];
  published?: { 'date-parts'?: number[][] };
  URL?: string;
  subject?: string[];
  abstract?: string;
}

const JOURNALS = [
  { issn: '0028-0836', name: 'Nature' },
  { issn: '0036-8075', name: 'Science' },
];

/**
 * Crossref 是学术元数据的主力：免费、无需 key、稳定。
 * Nature RSS 和它都会给出 DOI，所以同一篇论文会在这里被合并成一条。
 */
export async function fetchCrossref(): Promise<Article[]> {
  const since = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
  const out: Article[] = [];

  for (const journal of JOURNALS) {
    const url =
      `https://api.crossref.org/journals/${journal.issn}/works` +
      `?filter=from-pub-date:${since},type:journal-article` +
      `&rows=20&select=DOI,title,published,URL,subject,abstract` +
      `&mailto=${encodeURIComponent(CONTACT_EMAIL)}`;

    const json = await httpJson<{ message?: { items?: CrossrefItem[] } }>(url);
    for (const item of json.message?.items ?? []) {
      const doi = normalizeDoi(item.DOI);
      const title = (item.title ?? []).join(' ').trim();
      if (!doi || !title) continue;
      const parts = item.published?.['date-parts']?.[0] ?? [];
      const publishedAt =
        parts.length >= 3
          ? new Date(Date.UTC(parts[0]!, parts[1]! - 1, parts[2]!))
          : parts.length === 2
            ? new Date(Date.UTC(parts[0]!, parts[1]! - 1, 1))
            : null;
      // Crossref 的 abstract 是 JATS XML，得先剥标签；很多条目根本没有 abstract，就退回主题词。
      const abstract = stripHtml(item.abstract);
      out.push({
        source: 'crossref',
        sourceKind: 'paper',
        domain: 'science',
        externalId: doi,
        canonicalUrl: canonicalizeUrl(item.URL ?? `https://doi.org/${doi}`),
        title: title.slice(0, 300),
        summary: abstract
          ? abstract.length > 360
            ? `${abstract.slice(0, 360)}…`
            : abstract
          : item.subject?.length
            ? `主题：${item.subject.slice(0, 4).join(' / ')}`
            : null,
        publishedAt,
        metrics: { weight: 0.95 },
        tags: ['科研', journal.name],
        doi,
      });
    }
  }
  return out;
}
