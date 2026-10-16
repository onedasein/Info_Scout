import assert from 'node:assert/strict';
import { canonicalizeUrl, dedupKey, extractDoi, normalizeDoi } from './dedup.ts';
import { baseScore, selectDigest } from './rank.ts';
import { collectAll } from './runner.ts';
import { DOMAIN_QUOTA, MAX_PER_SOURCE } from './config.ts';
import type { Article, Domain, SourceDef, SourceKind, StoredArticle } from './types.ts';

/** 离线验收：不联网，只测纯逻辑与"坏源隔离"这条保证。按类别分开，每个函数里一个简单循环。 */

function test_normalize_doi() {
  const cases: [string | null, string | null][] = [
    ['10.1038/D41586-026-03219-4', '10.1038/d41586-026-03219-4'],
    ['https://doi.org/10.1126/science.abc1234', '10.1126/science.abc1234'],
    ['http://dx.doi.org/10.1038/xyz', '10.1038/xyz'],
    ['doi: 10.1038/xyz', '10.1038/xyz'],
    ['not-a-doi', null],
    [null, null],
    ['', null],
  ];
  for (const [input, want] of cases) assert.equal(normalizeDoi(input), want, `normalizeDoi(${input})`);
}

function test_extract_doi_from_url() {
  const cases: [string, string | null][] = [
    ['https://www.science.org/doi/10.1126/science.adk1234', '10.1126/science.adk1234'],
    ['https://www.nature.com/articles/s41586-026-11263-3', null],
    ['https://example.com/x?doi=10.1038/abc', '10.1038/abc'],
  ];
  for (const [input, want] of cases) assert.equal(extractDoi(input), want, `extractDoi(${input})`);
}

function test_canonicalize_url() {
  const cases: [string, string][] = [
    ['https://Example.com/a/?utm_source=x&utm_medium=y', 'https://example.com/a'],
    ['https://example.com/a/', 'https://example.com/a'],
    ['https://example.com/a#section', 'https://example.com/a'],
    ['https://example.com/a?b=2&a=1', 'https://example.com/a?a=1&b=2'],
  ];
  for (const [input, want] of cases) assert.equal(canonicalizeUrl(input), want, `canonicalize(${input})`);
}

function test_cross_source_merge() {
  // 同一篇 Nature 论文：Nature RSS 带 DOI，Crossref 也带 DOI —— 必须算出同一个 key。
  const fromNature = dedupKey({
    doi: '10.1038/s41586-026-11263-3',
    source: 'nature',
    externalId: 'https://www.nature.com/articles/s41586-026-11263-3',
  });
  const fromCrossref = dedupKey({
    doi: '10.1038/S41586-026-11263-3',
    source: 'crossref',
    externalId: '10.1038/s41586-026-11263-3',
  });
  assert.equal(fromNature, '10.1038/s41586-026-11263-3', 'key 应归一化为 DOI');
  assert.equal(fromCrossref, fromNature, '跨源必须合并');

  // 无 DOI 的源退回 source:externalId，不会互相误合并。
  const gh = dedupKey({ doi: null, source: 'github', externalId: 'torvalds/linux' });
  const hn = dedupKey({ doi: null, source: 'hn', externalId: '12345' });
  assert.equal(gh, 'github:torvalds/linux');
  assert.notEqual(gh, hn);
}

function makeStored(over: Partial<StoredArticle> & { dedupKey: string }): StoredArticle {
  const now = new Date().toISOString();
  return {
    source: 'x',
    sourceKind: 'news' as SourceKind,
    domain: 'tech' as Domain,
    externalId: over.dedupKey,
    canonicalUrl: 'https://example.com',
    title: over.dedupKey,
    summary: null,
    publishedAt: now,
    firstSeenAt: now,
    lastSeenAt: now,
    metrics: {},
    tags: [],
    ...over,
  };
}

function makeRaw(id: string): Article {
  return {
    source: 'fake',
    sourceKind: 'news',
    domain: 'tech',
    externalId: id,
    canonicalUrl: `https://example.com/${id}`,
    title: id,
    summary: null,
    publishedAt: new Date(),
    metrics: {},
    tags: [],
    doi: null,
  };
}

function test_repo_growth_beats_raw_stars() {
  // "trending"该有的行为：新仓库涨幅快，即使总星数少也该胜出
  const young = makeStored({ dedupKey: 'a', sourceKind: 'repo', metrics: { stars: 300, age_days: 3 } });
  const old = makeStored({ dedupKey: 'b', sourceKind: 'repo', metrics: { stars: 3000, age_days: 180 } });
  assert.ok(
    baseScore(young, null) > baseScore(old, null),
    `新仓库(300星/3天)=${baseScore(young, null).toFixed(3)} 应胜过老仓库(3000星/180天)=${baseScore(old, null).toFixed(3)}`,
  );
  assert.ok(baseScore(old, 400) > baseScore(old, 20), '有增速基线时，增速高的分数更高');
  assert.ok(baseScore(old, null) < 1, '不能全体饱和到 1.0，否则增速失去区分度');
}

function test_quota_is_respected() {
  const candidates: StoredArticle[] = [];
  for (const domain of ['tech', 'science', 'philosophy', 'society'] as Domain[]) {
    for (let i = 0; i < 10; i += 1) {
      candidates.push(
        makeStored({
          dedupKey: `${domain}-${i}`,
          // 每个候选用不同源：否则会被 MAX_PER_SOURCE 上限卡住，测不出配额本身
          source: `${domain}-src-${i}`,
          domain,
          sourceKind: 'essay',
          metrics: { weight: 0.5 + i / 100 },
        }),
      );
    }
  }
  const picks = selectDigest(candidates, {
    growth: () => null,
    recentKeys: new Set(),
    recentTags: new Set(),
    now: Date.now(),
  });
  for (const domain of Object.keys(DOMAIN_QUOTA) as Domain[]) {
    const got = picks.filter((p) => p.article.domain === domain && !p.explore).length;
    assert.equal(got, DOMAIN_QUOTA[domain], `${domain} 配额应为 ${DOMAIN_QUOTA[domain]}，实际 ${got}`);
  }
  assert.ok(picks.length > 0);
}

function test_repeat_window_excludes_seen() {
  const candidates = [makeStored({ dedupKey: 'seen', sourceKind: 'essay' })];
  const picks = selectDigest(candidates, {
    growth: () => null,
    recentKeys: new Set(['seen']),
    recentTags: new Set(),
    now: Date.now(),
  });
  assert.equal(picks.length, 0, '已推送过的条目不应重复出现');
}

/** 断源隔离：一个源抛异常，不能中断整次采集，也不能丢失其他源已拿到的内容。 */
async function test_source_isolation() {
  const sources: SourceDef[] = [
    { id: 'ok-1', fetch: async () => [makeRaw('a')] },
    {
      id: 'boom',
      fetch: async () => {
        throw new Error('模拟源挂掉');
      },
    },
    { id: 'ok-2', fetch: async () => [makeRaw('b'), makeRaw('c')] },
  ];
  const { results, articles } = await collectAll(sources, { gapMs: 0 });
  assert.equal(results.length, 3, '每个源都要有执行记录');
  assert.equal(articles.length, 3, '坏源不应影响其余源的产出');
  const boom = results.find((r) => r.source === 'boom');
  assert.ok(boom && !boom.ok, '坏源应被标记为失败');
  assert.ok(boom?.error?.includes('模拟源挂掉'), '失败原因要记录下来');
  assert.equal(results.filter((r) => r.ok).length, 2, '其余两个源应成功');
}

/** 单源不得霸榜：高分源很多时，配额和探索位加起来也不能超过 MAX_PER_SOURCE。 */
function test_no_source_dominates() {
  const candidates: StoredArticle[] = [];
  for (let i = 0; i < 30; i += 1) {
    candidates.push(
      makeStored({
        dedupKey: `hn-${i}`,
        source: 'hn',
        sourceKind: 'discussion',
        domain: 'tech',
        metrics: { points: 800, comments: 600 },
      }),
    );
  }
  for (let i = 0; i < 6; i += 1) {
    candidates.push(
      makeStored({
        dedupKey: `bi-${i}`,
        source: `blog-${i}`,
        sourceKind: 'essay',
        domain: 'tech',
        metrics: { weight: 0.5 },
      }),
    );
  }
  const picks = selectDigest(candidates, {
    growth: () => null,
    recentKeys: new Set(),
    recentTags: new Set(),
    now: Date.now(),
  });
  const hn = picks.filter((p) => p.article.source === 'hn').length;
  assert.ok(hn <= MAX_PER_SOURCE, `hn 不应超过 ${MAX_PER_SOURCE} 条，实际 ${hn}`);
  assert.ok(
    picks.filter((p) => p.article.domain === 'tech').length > hn,
    'tech 不应被单一源占满',
  );
}

const tests: [string, () => void | Promise<void>][] = [
  ['normalizeDoi', test_normalize_doi],
  ['extractDoi', test_extract_doi_from_url],
  ['canonicalizeUrl', test_canonicalize_url],
  ['跨源合并', test_cross_source_merge],
  ['repo 增速优先', test_repo_growth_beats_raw_stars],
  ['domain 配额', test_quota_is_respected],
  ['单源不霸榜', test_no_source_dominates],
  ['重复窗口', test_repeat_window_excludes_seen],
  ['断源隔离', test_source_isolation],
];

let failed = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`  ✗ ${name}\n     ${err instanceof Error ? err.message : String(err)}`);
  }
}

console.log(`\n${tests.length - failed}/${tests.length} 通过`);
if (failed > 0) process.exit(1);
