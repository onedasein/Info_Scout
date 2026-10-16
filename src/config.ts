import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type { Domain, SourceKind } from './types.ts';

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = dirname(here);

export const DB_PATH = process.env.SCOUT_DB ?? join(ROOT, 'data', 'digest.db');
export const DIGEST_DIR = join(ROOT, 'docs', 'digest');

export const DRY_RUN = process.env.SCOUT_DRY_RUN === '1';
export const CONTACT_EMAIL = process.env.SCOUT_CONTACT ?? 'kds-digest@example.com';

export const UA =
  'info-scout/0.1 (personal knowledge digest; contact: ' + CONTACT_EMAIL + ')';
export const REQUEST_TIMEOUT_MS = 20_000;
/** 每次请求之间至少间隔这么久，做个体面的客户端。 */
export const SOURCE_GAP_MS = 1_000;

/** 每个领域每天收几条。配额就是"跨领域"这个需求的实现手段。 */
export const DOMAIN_QUOTA: Record<Domain, number> = {
  tech: 5,
  science: 4,
  philosophy: 2,
  society: 2,
};

export const DOMAIN_LABEL: Record<Domain, string> = {
  tech: '技术与开源',
  science: '科学与研究',
  philosophy: '哲学与思想',
  society: '社会与观念',
};

export const DOMAIN_ORDER: Domain[] = ['tech', 'science', 'philosophy', 'society'];

/** 额外留几条"近 7 天没出现过的主题"，防止只看到自己熟悉的东西。 */
export const EXPLORE_SLOTS = 2;
/** 单个源在一天里最多占几条，防止一个源霸榜。 */
export const MAX_PER_SOURCE = 3;
/** 只考虑最近这段时间发布的（或最近才发现的）。 */
export const LOOKBACK_DAYS = 7;
/** 已经推送过的条目，这么久之内不再重复推送。 */
export const REPEAT_WINDOW_DAYS = 30;
/** 探索位判定"主题见过没有"的回看窗口。 */
export const EXPLORE_WINDOW_DAYS = 7;

/** 源权重：论文用期刊权重，长文源用白名单质量权重。0~1。 */
export const SOURCE_WEIGHT: Record<string, number> = {
  nature: 1.0,
  science: 1.0,
  crossref: 0.95,
  'hf-papers': 0.6,
  arxiv: 0.55,
  quanta: 0.8,
  aeon: 0.8,
  ruanyifeng: 0.75,
  noemamag: 0.7,
  asteriskmag: 0.7,
  dailynous: 0.65,
  sspai: 0.6,
  sep: 0.55,
};

/** 通用 RSS 源定义。加一个源 = 加一行。 */
export interface FeedDef {
  id: string;
  url: string;
  kind: SourceKind;
  domain: Domain;
  tags: string[];
}

export const FEEDS: FeedDef[] = [
  { id: 'quanta', url: 'https://www.quantamagazine.org/feed/', kind: 'essay', domain: 'science', tags: ['科学长文'] },
  { id: 'aeon', url: 'https://aeon.co/feed.rss', kind: 'essay', domain: 'philosophy', tags: ['思想长文'] },
  { id: 'dailynous', url: 'https://dailynous.com/feed/', kind: 'news', domain: 'philosophy', tags: ['哲学界'] },
  { id: 'apa-blog', url: 'https://blog.apaonline.org/feed/', kind: 'news', domain: 'philosophy', tags: ['哲学界'] },
  { id: 'noemamag', url: 'https://www.noemamag.com/feed/', kind: 'essay', domain: 'society', tags: ['观念'] },
  { id: 'asteriskmag', url: 'https://asteriskmag.com/feed', kind: 'essay', domain: 'society', tags: ['观念'] },
  { id: 'marginalrevolution', url: 'https://marginalrevolution.com/feed', kind: 'news', domain: 'society', tags: ['经济与社会'] },
  { id: 'solidot', url: 'https://www.solidot.org/index.rss', kind: 'news', domain: 'tech', tags: ['中文', '科技'] },
  { id: 'sspai', url: 'https://sspai.com/feed', kind: 'essay', domain: 'tech', tags: ['中文', '效率'] },
  { id: 'ruanyifeng', url: 'https://feeds.feedburner.com/ruanyifeng', kind: 'essay', domain: 'tech', tags: ['中文', '周刊'] },
];
