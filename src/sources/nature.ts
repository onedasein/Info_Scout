import type { Article } from '../types.ts';
import { fetchFeed } from './generic.ts';

/**
 * Nature 的 RSS 把新闻和研究论文混在一起，靠 DOI 前缀区分：
 *   /articles/d41586-*  → 新闻 / 评论 / Daily briefing
 *   /articles/s41586-*  → 正式研究论文
 * 一个 feed 就能拆成两类，不需要接两个源。
 *
 * 注意标签里刻意不放"新闻/论文"这类词：同一篇会被 Crossref 合并，
 * 合并后同时出现"新闻"和"论文"只会让输出自相矛盾。
 */
export async function fetchNature(): Promise<Article[]> {
  return fetchFeed({
    id: 'nature',
    url: 'https://www.nature.com/nature.rss',
    kind: 'paper',
    domain: 'science',
    tags: ['科研', 'Nature'],
    classify: (item) => {
      const link = String(item.link ?? '');
      const isNews = /\/d41586-/.test(link);
      return isNews
        ? { sourceKind: 'news', metrics: { weight: 0.8 } }
        : { sourceKind: 'paper', metrics: { weight: 1.0 } };
    },
  });
}
