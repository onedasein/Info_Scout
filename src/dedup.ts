/**
 * 去重是这个系统的核心。两层：
 *   1. 论文类靠 DOI —— Nature RSS 带 prism:doi，Crossref 也带 DOI，
 *      所以同一篇论文跨源会自动合并，不需要标题相似度或模糊匹配。
 *   2. 其余靠 source:externalId。
 */

export function normalizeDoi(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = String(raw)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//, '')
    .replace(/^doi:\s*/, '');
  return /^10\.\d{4,9}\/\S+$/.test(s) ? s : null;
}

/** 从任意 URL 里挖 DOI（Science 的 /doi/10.1126/xxx 这类）。 */
export function extractDoi(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = String(url).match(/10\.\d{4,9}\/[^\s?#"']+/);
  return m ? normalizeDoi(m[0]) : null;
}

const TRACKING_PARAMS = [
  /^utm_/,
  /^fbclid$/,
  /^gclid$/,
  /^mc_(cid|eid)$/,
  /^ref$/,
  /^source$/,
  /^spm$/,
  /^from$/,
];

/** 归一化链接：去追踪参数、去 hash、去尾斜杠、query 排序。 */
export function canonicalizeUrl(raw: string): string {
  const input = String(raw ?? '').trim();
  if (!input) return '';
  try {
    const u = new URL(input);
    u.hash = '';
    u.hostname = u.hostname.toLowerCase();
    for (const key of [...u.searchParams.keys()]) {
      if (TRACKING_PARAMS.some((re) => re.test(key))) u.searchParams.delete(key);
    }
    u.searchParams.sort();
    u.pathname = u.pathname.replace(/\/+$/, '') || '/';
    return u.toString().replace(/\/$/, '');
  } catch {
    return input;
  }
}

export function dedupKey(input: {
  doi?: string | null;
  source: string;
  externalId: string;
}): string {
  const doi = normalizeDoi(input.doi);
  if (doi) return doi;
  const id = String(input.externalId ?? '').trim();
  return `${input.source}:${id}`;
}
