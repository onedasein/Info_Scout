import type { Domain, Pick, StoredArticle } from './types.ts';
import {
  DOMAIN_ORDER,
  DOMAIN_QUOTA,
  EXPLORE_SLOTS,
  EXPLORE_WINDOW_DAYS,
  LOOKBACK_DAYS,
  MAX_PER_SOURCE,
} from './config.ts';

const DAY = 86_400_000;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function ageDays(iso: string | null, now: number): number {
  if (!iso) return LOOKBACK_DAYS;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return LOOKBACK_DAYS;
  return Math.max(0, (now - t) / DAY);
}

/**
 * 分 kind 归一化到 0~1。
 * 关键：不要跨 kind 比原始指标 —— star 数、HN 分、引用数、"没有热度指标的长文"
 * 不是同一种量纲，硬合成一个总分只会得到一个看似精确的假数字。
 */
export function baseScore(a: StoredArticle, growth: number | null): number {
  const m = a.metrics;
  switch (a.sourceKind) {
    case 'repo': {
      const stars = m.stars ?? 0;
      const age = Math.max(m.age_days ?? 1, 1);
      const perDay = growth ?? stars / age;
      // 除以 3 而不是 2：stars>150 的 7 天窗口里 perDay 常在 20~500，
      // 除以 2 会让所有仓库都饱和到 1.0，增速就失去区分度了。
      return clamp(Math.log10(1 + perDay) / 3, 0, 1);
    }
    case 'paper':
      return clamp(m.weight ?? 0.5, 0, 1);
    case 'discussion': {
      const points = m.points ?? 0;
      const comments = m.comments ?? 0;
      return clamp((Math.log10(1 + points) + Math.log10(1 + comments)) / 4, 0, 1);
    }
    case 'essay':
      return clamp(m.weight ?? 0.6, 0, 1);
    case 'news':
      return clamp(m.weight ?? 0.55, 0, 1);
  }
}

export function scoreOf(a: StoredArticle, growth: number | null, now: number): number {
  const recency = 1 / (1 + ageDays(a.publishedAt ?? a.firstSeenAt, now) / 4);
  return 0.6 * baseScore(a, growth) + 0.4 * recency;
}

export function explain(a: StoredArticle, growth: number | null): string {
  const m = a.metrics;
  switch (a.sourceKind) {
    case 'repo': {
      const stars = m.stars ?? 0;
      const age = Math.round(m.age_days ?? 0);
      if (growth !== null) return `星标增速约 ${Math.round(growth)}/天（近 7 天）`;
      return `星标 ${stars}，建仓 ${age} 天（暂无增速基线，用 stars÷age 估算）`;
    }
    case 'paper': {
      const w = m.weight ?? 0.5;
      const tier = w >= 0.9 ? '顶刊' : '预印本 / 工作论文';
      return `${tier}新论文`;
    }
    case 'discussion': {
      const p = m.points ?? 0;
      const c = m.comments ?? 0;
      return `HN ${p} 分 / ${c} 条评论`;
    }
    case 'essay':
      return '精选长文源（源本身就是质量信号，不看热度）';
    case 'news':
      return '最新动态';
  }
}

export interface SelectContext {
  growth: (key: string) => number | null;
  recentKeys: Set<string>;
  recentTags: Set<string>;
  now: number;
}

/** 够不够"新"：发布时间够新，或者刚被采集到。 */
function isFresh(a: StoredArticle, now: number): boolean {
  const published = ageDays(a.publishedAt, now);
  const seen = ageDays(a.firstSeenAt, now);
  return Math.min(published, seen) <= LOOKBACK_DAYS;
}

/**
 * 按 domain 配额抽样，而不是全量按分数排。
 * 配额是这个产品的核心需求（跨领域），比任何推荐算法都直接。
 */
export function selectDigest(candidates: StoredArticle[], ctx: SelectContext): Pick[] {
  const scored = candidates
    .filter((a) => !ctx.recentKeys.has(a.dedupKey) && isFresh(a, ctx.now))
    .map((a) => {
      const growth = a.sourceKind === 'repo' ? ctx.growth(a.dedupKey) : null;
      return { article: a, score: scoreOf(a, growth, ctx.now), growth, explore: false };
    })
    .sort((x, y) => y.score - x.score);

  const picked: Pick[] = [];
  const usedKeys = new Set<string>();
  const usedPerSource = new Map<string, number>();
  const taken = (key: string) => usedKeys.has(key);

  for (const domain of DOMAIN_ORDER) {
    const quota = DOMAIN_QUOTA[domain as Domain];
    let count = 0;
    for (const c of scored) {
      if (count >= quota) break;
      if (c.article.domain !== domain) continue;
      if (taken(c.article.dedupKey)) continue;
      if ((usedPerSource.get(c.article.source) ?? 0) >= MAX_PER_SOURCE) continue;
      picked.push({
        article: c.article,
        score: c.score,
        reason: explain(c.article, c.growth),
        explore: false,
      });
      usedKeys.add(c.article.dedupKey);
      usedPerSource.set(c.article.source, (usedPerSource.get(c.article.source) ?? 0) + 1);
      count += 1;
    }
  }

  // 探索位：优先给"近 EXPLORE_WINDOW_DAYS 天完全没出现过的主题"。
  // 同样受 MAX_PER_SOURCE 约束 —— 否则一个高产源（实测是 HN）会把探索位也霸占掉。
  let exploreLeft = EXPLORE_SLOTS;
  for (const c of scored) {
    if (exploreLeft <= 0) break;
    if (taken(c.article.dedupKey)) continue;
    if ((usedPerSource.get(c.article.source) ?? 0) >= MAX_PER_SOURCE) continue;
    if (c.article.tags.some((t) => ctx.recentTags.has(t))) continue;
    picked.push({
      article: c.article,
      score: c.score,
      reason: `${explain(c.article, c.growth)}　·　探索位：近 ${EXPLORE_WINDOW_DAYS} 天未出现的主题`,
      explore: true,
    });
    usedKeys.add(c.article.dedupKey);
    usedPerSource.set(c.article.source, (usedPerSource.get(c.article.source) ?? 0) + 1);
    exploreLeft -= 1;
  }

  return picked;
}
