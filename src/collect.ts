import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DB_PATH,
  DIGEST_DIR,
  DOMAIN_LABEL,
  DOMAIN_ORDER,
  DRY_RUN,
  EXPLORE_WINDOW_DAYS,
  REPEAT_WINDOW_DAYS,
  ROOT,
} from './config.ts';
import { SOURCES } from './sources/index.ts';
import {
  allCandidates,
  growthPerDay,
  openDb,
  recentKeys,
  recentTags,
  recordRuns,
  saveDigest,
  snapshotMetrics,
  upsertArticles,
} from './db.ts';
import { collectAll } from './runner.ts';
import { selectDigest } from './rank.ts';
import { renderDigest } from './digest.ts';
import { pushTelegram } from './notify.ts';
import { dedupKey } from './dedup.ts';

/** 本机若配了 https_proxy，Node 的 fetch 默认不理会它，会被墙的源会集体 Connect Timeout。 */
function warnIfProxyDisabled(): void {
  const configured = Boolean(
    process.env.https_proxy ?? process.env.HTTPS_PROXY ?? process.env.all_proxy ?? process.env.ALL_PROXY,
  );
  const enabled =
    process.env.NODE_USE_ENV_PROXY === '1' || process.execArgv.includes('--use-env-proxy');
  if (configured && !enabled) {
    console.warn('⚠️  检测到环境代理，但 Node 未启用它 —— 被墙的源会连接超时。');
    console.warn('   请用 `npm run digest`（脚本已带 --use-env-proxy），或手动加该参数。\n');
  }
}

async function main(): Promise<void> {
  const startedAt = Date.now();
  const now = new Date();
  const today = now.toISOString().slice(0, 10);

  console.log(`\n采集 ${SOURCES.length} 个源 · ${today}\n`);
  warnIfProxyDisabled();

  const { results, articles } = await collectAll(SOURCES, {
    onSource: (r) => {
      const id = r.source.padEnd(18);
      if (r.ok) console.log(`  ✓ ${id} ${String(r.items).padStart(4)} 条  ${r.ms}ms`);
      else console.log(`  ✗ ${id} 失败：${r.error}`);
    },
  });

  const db = openDb(DB_PATH);
  const { added, merged, crossSource } = upsertArticles(db, articles, now.toISOString());
  const snapshots = snapshotMetrics(db, articles, today);
  recordRuns(db, results, now.toISOString());

  console.log(`\n入库：新增 ${added}，合并更新 ${merged}，其中跨源合并 ${crossSource} 篇`);
  console.log(`指标快照：${snapshots} 条`);

  // 去重验收证据：同一个 dedup_key 被多个源命中，说明跨源合并真的生效了。
  const byKey = new Map<string, Set<string>>();
  for (const a of articles) {
    const key = dedupKey(a);
    if (!byKey.has(key)) byKey.set(key, new Set());
    byKey.get(key)!.add(a.source);
  }
  const evidence = [...byKey.entries()].filter(([, sources]) => sources.size > 1);
  if (evidence.length > 0) {
    console.log('\n跨源合并示例：');
    for (const [key, sources] of evidence.slice(0, 5)) {
      console.log(`  ${key}  ←  ${[...sources].join(' + ')}`);
    }
  } else {
    console.log('\n本次没有跨源合并命中（首次运行属正常，多跑几次会显现）');
  }

  const picks = selectDigest(allCandidates(db), {
    growth: (key) => growthPerDay(db, key),
    recentKeys: recentKeys(db, REPEAT_WINDOW_DAYS, today),
    recentTags: recentTags(db, EXPLORE_WINDOW_DAYS, today),
    now: now.getTime(),
  });

  const markdown = renderDigest(picks, results, today, {
    added,
    merged,
    crossSource,
    sourcesTotal: results.length,
    sourcesOk: results.filter((r) => r.ok).length,
  });

  mkdirSync(DIGEST_DIR, { recursive: true });
  const outPath = join(DIGEST_DIR, `${today}.md`);
  writeFileSync(outPath, markdown, 'utf8');
  saveDigest(db, today, picks);

  console.log(`\n简报 ${picks.length} 条 → ${outPath}`);
  console.log(
    `  领域分布：${DOMAIN_ORDER.map((d) => `${DOMAIN_LABEL[d]} ${picks.filter((p) => p.article.domain === d).length}`).join(' · ')}`,
  );
  console.log(`  探索位：${picks.filter((p) => p.explore).length} 条`);

  let pushed = false;
  const pushErrors: string[] = [];
  if (DRY_RUN) {
    console.log('  · SCOUT_DRY_RUN=1，跳过推送');
  } else {
    try {
      pushed = await pushTelegram(markdown);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      pushErrors.push(message);
      // 本地推送失败不该影响采集结果；CI 上推送是产品的一部分，失败必须让任务变红。
      // 这里必须 rethrow —— 外面若有 catch 会把它吞掉，硬失败就白加了。
      if (process.env.CI === 'true') throw err;
      console.error(`  推送失败：${message}`);
    }
  }

  // 运行状态落盘并随仓库提交：定时任务没人在旁边看日志，
  // 这样每次运行是否成功、是否真的推送出去，都能从 git 历史里查证。
  const status = {
    ok: true,
    ranAt: now.toISOString(),
    today,
    sources: {
      total: results.length,
      ok: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).map((r) => r.source + ": " + (r.error ?? "")),
    },
    articles: { fetched: articles.length, added, merged, crossSource, snapshots },
    digest: {
      items: picks.length,
      path: "docs/digest/" + today + ".md",
      byDomain: Object.fromEntries(
        DOMAIN_ORDER.map((d) => [d, picks.filter((p) => p.article.domain === d).length]),
      ),
    },
    telegram: { pushed, errors: pushErrors },
    durationSeconds: Number(((Date.now() - startedAt) / 1000).toFixed(1)),
  };
  writeFileSync(join(ROOT, "data", "run-status.json"), JSON.stringify(status, null, 2) + "\n", "utf8");

  console.log(`\n完成，用时 ${((Date.now() - startedAt) / 1000).toFixed(1)}s\n`);
}

try {
  await main();
} catch (err) {
  // 定时任务没人在旁边看日志：失败也必须留下可事后查证的记录。
  const message = err instanceof Error ? err.message : String(err);
  writeFileSync(
    join(ROOT, "data", "run-status.json"),
    JSON.stringify(
      { ok: false, ranAt: new Date().toISOString(), error: message, stack: err instanceof Error ? err.stack : undefined },
      null,
      2,
    ) + "\n",
    "utf8",
  );
  throw err;
}
