import type { Article } from '../types.ts';
import { httpText, stripHtml } from './generic.ts';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function parseSepDate(text: string): Date | null {
  const m = text.match(
    /(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(\d{4})/,
  );
  if (!m) return null;
  return new Date(Date.UTC(Number(m[3]), MONTHS.indexOf(m[1]!), Number(m[2])));
}

/**
 * SEP 没有 RSS，只能解析 new.html。它是唯一的 HTML 源，判"降级"：
 * 更新频率远低于新闻，定位是"概念补给"而不是每日阅读，所以权重给 0.55。
 * 解析失败一律返回空数组，绝不让它拖垮整次采集。
 *
 * 真实结构（实测）：
 *   <li> <a href="entries/feminism-rape/"><strong>Feminist Perspectives on Rape</strong></a>
 *        (Rebecca Whisnant) [REVISED: <em>October 15, 2026</em>]<div ...>...</div></li>
 * 注意标题被 <strong> 包着，所以不能假设 <a> 里是纯文本。
 */
export async function fetchSep(): Promise<Article[]> {
  try {
    const html = await httpText('https://plato.stanford.edu/new.html');
    const re = /<a[^>]+href="(entries\/[a-z0-9-]+)\/"[^>]*>([\s\S]*?)<\/a>/gi;
    const seen = new Set<string>();
    const out: Article[] = [];

    for (const match of html.matchAll(re)) {
      const slug = match[1]!.replace(/^entries\//, '');
      const title = stripHtml(match[2]);
      if (!slug || title.length < 3 || seen.has(slug)) continue;
      seen.add(slug);

      const trailer = html.slice(match.index ?? 0, (match.index ?? 0) + 600);
      const isNew = /\[NEW:/.test(trailer);
      const author = trailer.match(/<\/a>\s*\(([^)]{2,80})\)/)?.[1]?.trim() ?? null;

      out.push({
        source: 'sep',
        sourceKind: 'essay',
        domain: 'philosophy',
        externalId: slug,
        canonicalUrl: `https://plato.stanford.edu/entries/${slug}/`,
        title: title.slice(0, 300),
        summary: `${isNew ? 'SEP 新条目' : 'SEP 修订条目'}${author ? `　·　作者 ${author}` : ''}`,
        publishedAt: parseSepDate(trailer),
        metrics: { weight: 0.55 },
        tags: ['SEP', '概念补给', '哲学', isNew ? '新条目' : '修订'],
        doi: null,
      });
      if (out.length >= 25) break;
    }
    return out;
  } catch (err) {
    console.warn(`    sep 解析失败（已忽略）：${err instanceof Error ? err.message : String(err)}`);
    return [];
  }
}
