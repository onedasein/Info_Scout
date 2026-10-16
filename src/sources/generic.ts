import Parser from 'rss-parser';
import type { Article, Domain, SourceKind } from '../types.ts';
import type { FeedDef as BaseFeedDef } from '../config.ts';
import { REQUEST_TIMEOUT_MS, SOURCE_WEIGHT, UA } from '../config.ts';
import { canonicalizeUrl, extractDoi, normalizeDoi } from '../dedup.ts';

export interface RawItem {
  title?: string;
  link?: string;
  guid?: string;
  isoDate?: string;
  pubDate?: string;
  content?: string;
  contentSnippet?: string;
  encoded?: string;
  summary?: string;
  prismDoi?: string;
  dcDate?: string;
  dcCreator?: string;
}

export interface FeedDef extends BaseFeedDef {
  /** 按条目细分：Nature 的 RSS 里新闻和研究论文混在一起，靠 URL 前缀区分。 */
  classify?: (
    item: RawItem,
  ) => Partial<Pick<Article, 'sourceKind' | 'domain' | 'metrics' | 'tags'>>;
}

/**
 * Nature 用的是 RSS 1.0 (RDF)，摘要只存在于 <content:encoded> 里，而且没有 <description>。
 * rss-parser 对 RSS 1.0 不会自动映射 content:encoded —— 不显式声明的话 75 条摘要全是空。
 */
const parser = new Parser({
  customFields: {
    item: [
      ['content:encoded', 'encoded'],
      ['prism:doi', 'prismDoi'],
      ['dc:date', 'dcDate'],
      ['dc:creator', 'dcCreator'],
    ],
  },
});

/**
 * 本机（WSL2 + Clash 之类）常配了 https_proxy，curl 会自动用，但 Node 的 fetch 默认忽略它，
 * 表现为国内被墙的源全部 "fetch failed / Connect Timeout"。所以脚本统一加 --use-env-proxy。
 */
function describeFetchError(err: unknown): Error {
  const msg = err instanceof Error ? err.message : String(err);
  const cause = err instanceof Error && err.cause instanceof Error ? err.cause.message : '';
  const proxyConfigured = Boolean(
    process.env.https_proxy ?? process.env.HTTPS_PROXY ?? process.env.all_proxy ?? process.env.ALL_PROXY,
  );
  const proxyEnabled =
    process.env.NODE_USE_ENV_PROXY === '1' || process.execArgv.includes('--use-env-proxy');
  const hint =
    proxyConfigured && !proxyEnabled
      ? '　→ 检测到环境代理但 Node 未启用它：请用 `npm run digest`，或加 --use-env-proxy'
      : '';
  return new Error(`${msg}${cause ? `: ${cause}` : ''}${hint}`);
}

async function request(url: string, headers: Record<string, string>): Promise<Response> {
  try {
    return await fetch(url, {
      headers: { 'user-agent': UA, ...headers },
      redirect: 'follow',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    throw describeFetchError(err);
  }
}

export async function httpText(
  url: string,
  headers: Record<string, string> = {},
): Promise<string> {
  const res = await request(url, { accept: '*/*', ...headers });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
  return await res.text();
}

export async function httpJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await request(url, { accept: 'application/json', ...headers });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
  return (await res.json()) as T;
}

export function stripHtml(input: string | null | undefined): string {
  return String(input ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#3[49];/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** RSS 源常见的套话，留着只会挤占摘要。 */
const BOILERPLATE: RegExp[] = [
  /^(?:Nature|Science),?\s*Published online:[^;]*;\s*(?:doi:\S+\s*)?/i,
  /\s*The post .*$/i,
  /\s*first appeared on .*$/i,
  /\s*appeared first on .*$/i,
  /\s*Read on Aeon\s*$/i,
  /\s*Watch on Aeon\s*$/i,
  /\s*Continue reading[^.]*\.?\s*$/i,
  /\s*\[…\]\s*$/,
  /\s*\.\.\.\s*$/,
];

export function cleanSummary(text: string): string {
  // Science 对部分栏目给出的 description 是页面导航文本 + 引文块（实测 "HomeScienceVol. 394…"），
  // 里面没有任何可用摘要 —— 宁可为空，不要往简报里塞垃圾。
  if (/Authors Info & Affiliations|PREVIOUS ARTICLE/i.test(text)) return '';
  let out = text;
  for (const re of BOILERPLATE) out = out.replace(re, '');
  return out.replace(/\s+/g, ' ').trim();
}

/** 标题里常见的来源后缀，留着只是噪声。 */
const TITLE_SUFFIX = /\s*\|\s*(Science|Nature|Quanta Magazine|Aeon|Nautilus|Wired)\s*$/i;

export function cleanTitle(text: string): string {
  return text.replace(TITLE_SUFFIX, '').trim();
}

export function toDate(value: string | undefined | null): Date | null {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : new Date(t);
}

export function weightOf(sourceId: string, fallback = 0.6): Record<string, number> {
  return { weight: SOURCE_WEIGHT[sourceId] ?? fallback };
}

function summarize(item: RawItem): string | null {
  const raw = item.contentSnippet || item.encoded || item.summary || item.content;
  const text = cleanSummary(stripHtml(raw));
  if (!text) return null;
  return text.length > 360 ? `${text.slice(0, 360)}…` : text;
}

/** 通用 RSS/Atom 适配器：加一个源 = 在 config.FEEDS 里加一行。 */
export async function fetchFeed(def: FeedDef): Promise<Article[]> {
  const xml = await httpText(def.url);
  const parsed = (await parser.parseString(xml)) as { items?: RawItem[] };
  const out: Article[] = [];
  for (const item of parsed.items ?? []) {
    const link = String(item.link ?? item.guid ?? '').trim();
    const title = cleanTitle(stripHtml(item.title));
    if (!link || !title) continue;
    const base: Article = {
      source: def.id,
      sourceKind: def.kind as SourceKind,
      domain: def.domain as Domain,
      externalId: String(item.guid ?? link),
      canonicalUrl: canonicalizeUrl(link),
      title: title.slice(0, 300),
      summary: summarize(item),
      publishedAt: toDate(item.isoDate ?? item.pubDate ?? item.dcDate),
      metrics: weightOf(def.id),
      tags: [...def.tags],
      doi: normalizeDoi(item.prismDoi) ?? extractDoi(link),
    };
    out.push(def.classify ? { ...base, ...def.classify(item) } : base);
  }
  return out;
}
