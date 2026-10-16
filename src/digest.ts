import { DOMAIN_LABEL, DOMAIN_ORDER } from './config.ts';
import type { Pick, SourceResult, SourceKind } from './types.ts';

/** 粗估，不是真读一遍算出来的 —— 只给你一个"要不要现在点开"的判断依据。 */
const READ_MINUTES: Record<SourceKind, number> = {
  paper: 15,
  essay: 12,
  repo: 8,
  discussion: 5,
  news: 4,
};

export interface DigestStats {
  added: number;
  merged: number;
  crossSource: number;
  sourcesTotal: number;
  sourcesOk: number;
}

export function renderDigest(
  picks: Pick[],
  runs: SourceResult[],
  today: string,
  stats: DigestStats,
): string {
  const L: string[] = [];
  L.push(`# 今日知识简报 · ${today}`);
  L.push('');
  L.push(
    `共 **${picks.length}** 条 ｜ 采集 ${stats.sourcesTotal} 个源，成功 ${stats.sourcesOk} 个 ｜ 新入库 ${stats.added} 条，跨源合并 ${stats.crossSource} 篇`,
  );
  L.push('');

  for (const domain of DOMAIN_ORDER) {
    const items = picks.filter((p) => p.article.domain === domain);
    if (items.length === 0) continue;
    L.push(`## ${DOMAIN_LABEL[domain]}`);
    L.push('');
    for (const p of items) {
      const a = p.article;
      L.push(`### ${a.title}`);
      L.push('');
      const when = a.publishedAt ? a.publishedAt.slice(0, 10) : '时间未知';
      const mins = READ_MINUTES[a.sourceKind] ?? 8;
      L.push(`- 来源 \`${a.source}\` ｜ ${when} ｜ 建议预留约 ${mins} 分钟`);
      L.push(`- 为什么入选：${p.reason}`);
      if (a.summary) L.push(`- 摘要：${a.summary}`);
      if (a.tags.length) L.push(`- 标签：${a.tags.join(' / ')}`);
      L.push(`- 原文：${a.canonicalUrl}`);
      L.push('');
    }
  }

  L.push('---');
  L.push('');
  L.push('## 本次采集状态');
  L.push('');
  for (const r of runs) {
    const mark = r.ok ? '✅' : '❌';
    const detail = r.ok ? `${r.items} 条` : `失败：${r.error ?? '未知错误'}`;
    L.push(`- ${mark} \`${r.source}\` ${detail}（${r.ms}ms）`);
  }
  L.push('');
  const failed = runs.filter((r) => !r.ok);
  if (failed.length > 0) {
    L.push(
      `> ${failed.length} 个源失败。设计上它们本来就是"允许坏"的：单个源挂掉不影响其余入库，也不会让整次运行失败。`,
    );
    L.push('');
  }
  return L.join('\n');
}
