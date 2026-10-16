import type { Article } from '../types.ts';
import { httpJson } from './generic.ts';
import { canonicalizeUrl } from '../dedup.ts';

interface GhRepo {
  full_name: string;
  html_url: string;
  description: string | null;
  stargazers_count: number;
  forks_count: number;
  open_issues_count: number;
  created_at: string;
  pushed_at: string;
  language: string | null;
  archived: boolean;
}

/** GitHub 没有 Trending API，用"近期新建 + 高星"替代 —— 所以必须自己滤噪。 */
const JUNK =
  /(awesome|roadmap|cheat[- ]?sheet|tutorial|course|interview|guide|handbook|collection|资源|教程|面试|合集)/i;

export async function fetchGithub(): Promise<Article[]> {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const query = `created:>${since} stars:>150`;
  const url =
    'https://api.github.com/search/repositories' +
    `?q=${encodeURIComponent(query)}&sort=stars&order=desc&per_page=40`;

  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
  };
  const token = process.env.GITHUB_TOKEN;
  if (token) headers.authorization = `Bearer ${token}`;

  const json = await httpJson<{ items?: GhRepo[] }>(url, headers);
  const now = Date.now();
  const out: Article[] = [];

  for (const repo of json.items ?? []) {
    if (repo.archived) continue;
    const text = `${repo.full_name} ${repo.description ?? ''}`;
    if (JUNK.test(text)) continue;
    const ageDays = (now - Date.parse(repo.created_at)) / 86_400_000;
    out.push({
      source: 'github',
      sourceKind: 'repo',
      domain: 'tech',
      externalId: repo.full_name,
      canonicalUrl: canonicalizeUrl(repo.html_url),
      title: repo.full_name,
      summary: repo.description ? repo.description.slice(0, 360) : null,
      publishedAt: new Date(repo.created_at),
      metrics: {
        stars: repo.stargazers_count,
        forks: repo.forks_count,
        open_issues: repo.open_issues_count,
        age_days: Math.round(ageDays * 10) / 10,
      },
      tags: ['开源', 'GitHub', repo.language ?? '多语言'],
      doi: null,
    });
  }
  return out;
}
