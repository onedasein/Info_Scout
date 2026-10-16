import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Article, SourceResult, StoredArticle } from './types.ts';
import { dedupKey } from './dedup.ts';

type Row = Record<string, string | number | null>;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS articles (
  id            INTEGER PRIMARY KEY,
  dedup_key     TEXT NOT NULL UNIQUE,
  source        TEXT NOT NULL,
  source_kind   TEXT NOT NULL,
  domain        TEXT NOT NULL,
  external_id   TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  title         TEXT NOT NULL,
  summary       TEXT,
  published_at  TEXT,
  first_seen_at TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL,
  metrics       TEXT NOT NULL DEFAULT '{}',
  tags          TEXT NOT NULL DEFAULT '[]',
  doi           TEXT,
  read_at       TEXT,
  bookmarked    INTEGER NOT NULL DEFAULT 0,
  note          TEXT
);
CREATE INDEX IF NOT EXISTS idx_articles_domain ON articles(domain);
CREATE INDEX IF NOT EXISTS idx_articles_published ON articles(published_at);

CREATE TABLE IF NOT EXISTS source_runs (
  id      INTEGER PRIMARY KEY,
  source  TEXT NOT NULL,
  ran_at  TEXT NOT NULL,
  ok      INTEGER NOT NULL,
  items   INTEGER NOT NULL DEFAULT 0,
  error   TEXT
);

CREATE TABLE IF NOT EXISTS metric_snapshots (
  dedup_key TEXT NOT NULL,
  taken_at  TEXT NOT NULL,
  name      TEXT NOT NULL,
  value     REAL NOT NULL,
  PRIMARY KEY (dedup_key, taken_at, name)
);

CREATE TABLE IF NOT EXISTS digest_items (
  digest_date TEXT NOT NULL,
  dedup_key   TEXT NOT NULL,
  domain      TEXT NOT NULL,
  score       REAL NOT NULL,
  explore     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (digest_date, dedup_key)
);
`;

export function openDb(path: string): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  // 不用 WAL：单用户小数据量，保持单一 .db 文件才能干净地 commit 回 git。
  db.exec(SCHEMA);
  return db;
}

const daysAgoIso = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

/** 落库。冲突时合并：最早出现的 source/kind/domain 胜出，摘要取更长，指标取并集。 */
export function upsertArticles(
  db: DatabaseSync,
  articles: Article[],
  nowIso: string,
): { added: number; merged: number; crossSource: number } {
  const get = db.prepare('SELECT * FROM articles WHERE dedup_key = ?');
  const insert = db.prepare(`
    INSERT INTO articles
      (dedup_key, source, source_kind, domain, external_id, canonical_url, title, summary,
       published_at, first_seen_at, last_seen_at, metrics, tags, doi)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const update = db.prepare(`
    UPDATE articles SET title = ?, summary = ?, published_at = ?, last_seen_at = ?,
                        metrics = ?, tags = ?, canonical_url = ?
    WHERE dedup_key = ?
  `);

  let added = 0;
  let merged = 0;
  const sourcesByKey = new Map<string, Set<string>>();

  for (const a of articles) {
    const key = dedupKey(a);
    if (!sourcesByKey.has(key)) sourcesByKey.set(key, new Set());
    sourcesByKey.get(key)!.add(a.source);

    const existing = get.get(key) as Row | undefined;
    if (!existing) {
      insert.run(
        key,
        a.source,
        a.sourceKind,
        a.domain,
        a.externalId,
        a.canonicalUrl,
        a.title,
        a.summary,
        a.publishedAt ? a.publishedAt.toISOString() : null,
        nowIso,
        nowIso,
        JSON.stringify(a.metrics),
        JSON.stringify(a.tags),
        a.doi ?? null,
      );
      added += 1;
      continue;
    }

    const prevSummary = (existing.summary as string | null) ?? '';
    const nextSummary = a.summary ?? '';
    const metrics = {
      ...(JSON.parse((existing.metrics as string) || '{}') as Record<string, number>),
      ...a.metrics,
    };
    const tags = [
      ...new Set([
        ...((JSON.parse((existing.tags as string) || '[]') as string[]) ?? []),
        ...a.tags,
      ]),
    ];
    update.run(
      (existing.title as string) || a.title,
      // 新的非空摘要优先：适配器会被改进，一次抓坏的内容不该永远粘着。
      nextSummary || prevSummary,
      (existing.published_at as string | null) ?? (a.publishedAt ? a.publishedAt.toISOString() : null),
      nowIso,
      JSON.stringify(metrics),
      JSON.stringify(tags),
      (existing.canonical_url as string) || a.canonicalUrl,
      key,
    );
    merged += 1;
  }

  let crossSource = 0;
  for (const set of sourcesByKey.values()) if (set.size > 1) crossSource += 1;
  return { added, merged, crossSource };
}

/** 指标快照。热度"增速"全靠它，所以第一次跑就要开始积累。 */
export function snapshotMetrics(db: DatabaseSync, articles: Article[], takenAt: string): number {
  const stmt = db.prepare(
    'INSERT OR REPLACE INTO metric_snapshots (dedup_key, taken_at, name, value) VALUES (?, ?, ?, ?)',
  );
  let n = 0;
  for (const a of articles) {
    const key = dedupKey(a);
    for (const [name, value] of Object.entries(a.metrics)) {
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      stmt.run(key, takenAt, name, value);
      n += 1;
    }
  }
  return n;
}

export function recordRuns(db: DatabaseSync, results: SourceResult[], ranAt: string): void {
  const stmt = db.prepare(
    'INSERT INTO source_runs (source, ran_at, ok, items, error) VALUES (?, ?, ?, ?, ?)',
  );
  for (const r of results) {
    stmt.run(r.source, ranAt, r.ok ? 1 : 0, r.items, r.error);
  }
}

/** 近 days 天内的指标日均增速；没有足够基线时返回 null。 */
export function growthPerDay(
  db: DatabaseSync,
  key: string,
  metric = 'stars',
  days = 7,
): number | null {
  const rows = db
    .prepare(
      `SELECT taken_at, value FROM metric_snapshots
       WHERE dedup_key = ? AND name = ? AND taken_at >= ?
       ORDER BY taken_at`,
    )
    .all(key, metric, daysAgoIso(days)) as unknown as { taken_at: string; value: number }[];
  if (rows.length < 2) return null;
  const first = rows[0];
  const last = rows[rows.length - 1];
  const spanDays = (Date.parse(last.taken_at) - Date.parse(first.taken_at)) / 86_400_000;
  if (spanDays < 0.5) return null;
  const delta = last.value - first.value;
  return delta <= 0 ? 0 : delta / spanDays;
}

/**
 * 近 days 天里已经推送过的条目。
 * 刻意排除"今天"：同一天重跑应该重新生成同一份简报（幂等、可补跑），
 * 而不是因为第一次已经写过 digest_items 就变成空简报。
 */
export function recentKeys(db: DatabaseSync, days: number, beforeDate: string): Set<string> {
  const rows = db
    .prepare(
      'SELECT DISTINCT dedup_key FROM digest_items WHERE digest_date >= ? AND digest_date < ?',
    )
    .all(daysAgoIso(days), beforeDate) as unknown as { dedup_key: string }[];
  return new Set(rows.map((r) => r.dedup_key));
}

export function recentTags(db: DatabaseSync, days: number, beforeDate: string): Set<string> {
  const rows = db
    .prepare(
      `SELECT a.tags AS tags FROM digest_items d
       JOIN articles a ON a.dedup_key = d.dedup_key
       WHERE d.digest_date >= ? AND d.digest_date < ?`,
    )
    .all(daysAgoIso(days), beforeDate) as unknown as { tags: string }[];
  const out = new Set<string>();
  for (const r of rows) {
    for (const t of JSON.parse(r.tags || '[]') as string[]) out.add(t);
  }
  return out;
}

export function allCandidates(db: DatabaseSync): StoredArticle[] {
  const rows = db.prepare('SELECT * FROM articles').all() as unknown as Row[];
  return rows.map((r) => ({
    dedupKey: r.dedup_key as string,
    source: r.source as string,
    sourceKind: r.source_kind as StoredArticle['sourceKind'],
    domain: r.domain as StoredArticle['domain'],
    externalId: r.external_id as string,
    canonicalUrl: r.canonical_url as string,
    title: r.title as string,
    summary: (r.summary as string | null) ?? null,
    publishedAt: (r.published_at as string | null) ?? null,
    firstSeenAt: r.first_seen_at as string,
    lastSeenAt: r.last_seen_at as string,
    metrics: JSON.parse((r.metrics as string) || '{}') as Record<string, number>,
    tags: JSON.parse((r.tags as string) || '[]') as string[],
  }));
}

export function saveDigest(
  db: DatabaseSync,
  date: string,
  picks: { article: StoredArticle; score: number; explore: boolean }[],
): void {
  const stmt = db.prepare(
    'INSERT OR REPLACE INTO digest_items (digest_date, dedup_key, domain, score, explore) VALUES (?, ?, ?, ?, ?)',
  );
  for (const p of picks) {
    stmt.run(date, p.article.dedupKey, p.article.domain, p.score, p.explore ? 1 : 0);
  }
}
