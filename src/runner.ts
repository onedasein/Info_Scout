import type { Article, SourceDef, SourceResult } from './types.ts';
import { SOURCE_GAP_MS } from './config.ts';

export interface RunOutcome {
  results: SourceResult[];
  articles: Article[];
}

/**
 * 逐个跑源。每个源独立成败 —— 一个源挂掉既不能中断整次采集，
 * 也不能让已经拿到的内容丢失。抽成独立函数是为了能离线测这条保证。
 */
export async function collectAll(
  sources: SourceDef[],
  options: { gapMs?: number; onSource?: (result: SourceResult) => void } = {},
): Promise<RunOutcome> {
  const gapMs = options.gapMs ?? SOURCE_GAP_MS;
  const results: SourceResult[] = [];
  const articles: Article[] = [];

  for (const source of sources) {
    const started = Date.now();
    try {
      const items = await source.fetch();
      articles.push(...items);
      const result: SourceResult = {
        source: source.id,
        ok: true,
        items: items.length,
        error: null,
        ms: Date.now() - started,
      };
      results.push(result);
      options.onSource?.(result);
    } catch (err) {
      const result: SourceResult = {
        source: source.id,
        ok: false,
        items: 0,
        error: err instanceof Error ? err.message : String(err),
        ms: Date.now() - started,
      };
      results.push(result);
      options.onSource?.(result);
    }
    if (gapMs > 0) await new Promise((resolve) => setTimeout(resolve, gapMs));
  }

  return { results, articles };
}
