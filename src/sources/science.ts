import type { Article } from '../types.ts';
import { fetchFeed, stripHtml } from './generic.ts';

/**
 * 用 feeds.science.org 这个专用 feed 域，比主站更稳（主站要走 Cloudflare）。
 * 研究论文链接形如 /doi/10.1126/science.xxx，新闻是 /content/article/...，
 * 顺带能从 /doi/ 链接里挖出 DOI，和 Crossref 自动合并。
 */
/** 社论/栏目类，虽然也带 /doi/，但不是研究论文 —— 实测踩到过 "In Other Journals"、"In Science Journals"。 */
const EDITORIAL =
  /^(In (Other |Science )?Journals|Editors'|This Week in|News at a glance|A roundup|Correction|In Depth)/i;

export async function fetchScience(): Promise<Article[]> {
  return fetchFeed({
    id: 'science',
    url: 'https://feeds.science.org/rss/science.xml',
    kind: 'paper',
    domain: 'science',
    tags: ['科研', 'Science'],
    classify: (item) => {
      const title = stripHtml(item.title);
      if (EDITORIAL.test(title)) {
        return { sourceKind: 'news', metrics: { weight: 0.45 }, tags: ['科研', 'Science', '专栏'] };
      }
      const isResearch = /\/doi\//.test(String(item.link ?? ''));
      return isResearch
        ? { sourceKind: 'paper', metrics: { weight: 1.0 } }
        : { sourceKind: 'news', metrics: { weight: 0.8 } };
    },
  });
}
