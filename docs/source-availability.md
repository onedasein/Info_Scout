# 个人知识简报 · 数据源实测与开发指导

实测日期：2026-10-16 ｜ 实测环境：WSL2 + Node v26.5.0 ｜ 全部为真实 HTTP 响应，非推测。

---

## 一、实测结果（12 个主力源，不需要写 HTML 爬虫）

| 源 | 端点 | HTTP | 关键字段 | 结论 |
|----|------|------|----------|------|
| Nature | `www.nature.com/nature.rss` | 200 / 128KB | title, dc:date, **prism:doi**, link, content:encoded 摘要 | ✅ 主力 |
| Nature 分刊 | `www.nature.com/{nmat,nbt,nmeth,ncomms}.rss` | 200（`nneuro` 404） | 同上 | ✅ 按刊订阅 |
| Science | `www.science.org/rss/current.xml` | 200 / 26KB | title, link, description, guid, pubDate | ✅ 主力 |
| Science 专用 feed 域 | `feeds.science.org/rss/science.xml`、`news.xml` | 200 | 同上 | ✅ 更稳，优先用它 |
| GitHub | `api.github.com/search/repositories` | 200 | full_name, id, stargazers_count, created_at, description | ✅ 主力 |
| GitHub Trending 页 | `github.com/trending?since=daily` | 200 / 612KB HTML | 需自己解析 | 可选，性价比低 |
| Hacker News | `hn.algolia.com/api/v1/search?tags=front_page` | 200 | title, url, points, num_comments, objectID | ✅ 主力（技术讨论） |
| Quanta | `quantamagazine.org/feed/` | 200 | 常规 RSS | ✅ 主力（科学长文） |
| Aeon | `aeon.co/feed.rss` | 200 | CDATA 包裹，注意解析 | ✅ 主力（思想长文） |
| Daily Nous | `dailynous.com/feed/` | 200 | 常规 RSS | ✅ 哲学资讯 |
| HuggingFace Papers | `huggingface.co/api/daily_papers` | 200 | paper.id(arXiv), authors, upvotes | ✅ 建议加（ML 热度） |
| Crossref | `api.crossref.org/journals/{issn}/works` | 200 | DOI, title, published, type | ✅ 主力（学术元数据） |
| arXiv | `export.arxiv.org/api/query` | 200 | id, title, published, summary | ✅ 主力 |
| Solidot | `solidot.org/index.rss` | 200 | 常规 RSS | ✅ 中文科技 |
| 阮一峰周刊 | `feeds.feedburner.com/ruanyifeng` | 200 | 常规 RSS | ✅ 中文技术周刊 |
| 少数派 | `sspai.com/feed` | 200 | 常规 RSS | ✅ 中文 |
| RSSHub 镜像 | `rsshub.rssforever.com/...` | 200 | — | ✅ 备选 |
| SEP | `plato.stanford.edu/new.html` | 200 / 32KB，**无 RSS** | 需 HTML 解析 | ⚠️ 降级（更新极慢，当"概念补给"） |
| 知乎日报 | `news-at.zhihu.com/api/4/news/latest` | 200 | date, stories[].title/url/id/hint | ⚠️ 非官方，内容为日报精选 |
| OpenAlex | `api.openalex.org/works?filter=...` | **429**（单条 `/works/{id}` 200） | — | ⚠️ 列表端点需免费 key，否则不稳 |
| Semantic Scholar | `api.semanticscholar.org/graph/v1/...` | **429 持续** | — | ❌ 放弃，Crossref+arXiv 已覆盖 |
| PhilPapers | `philpapers.org/rss/*` | 403 | — | ❌ 放弃（本机被拒） |
| RSSHub 公共实例 | `rsshub.app/...` | 403 | — | ❌ 不可用，只能自托管/镜像 |
| 知乎正文内容 | 官方内容 API 不存在 | — | — | ❌ 放弃（需 cookie，不稳定） |

**结论**：主力 12 个，够第一版用。除 SEP 外全是 RSS/JSON，**采集代码量比你预想的小一个数量级**。

### 实测中纠正的三个误判
1. **Science 可用**（早期 403 是本侧抓取客户端的问题）：用 `curl` 原生 UA 也是 200。且存在专用 feed 域 `feeds.science.org`，更稳。
2. **哲学不是"一个源"**：SEP 无 RSS 且更新极慢，PhilPapers 在本机 403。哲学这块实际只有 Daily Nous + Aeon（偏英语思想界）+ SEP（降级）。**这是第一版要接受的真实缺口，别用知乎糊上。**
3. **OpenAlex / Semantic Scholar 在本机不可用**：不是参数问题（单条能取，列表端点 429）。学术元数据的可靠主力是 **Crossref + arXiv**。

---

## 二、实测结论直接影响的三条选型（已在本机验证）

| 实测 | 影响 |
|------|------|
| `node foo.ts` 直接跑通，无需 tsx/ts-node/tsc | 采集器**不需要构建步骤**，TypeScript 只用于类型检查 |
| `require('node:sqlite')` 可用，DatabaseSync 正常 | **不需要 better-sqlite3**，WSL2 上免原生编译 |
| 12 个主力源里 11 个是 RSS/JSON | 依赖只要 `rss-parser`（或 `fast-xml-parser`），不需要 puppeteer/playwright |

> ⚠️ 类型剥离的语法限制：不支持 `enum` / `namespace` / 装饰器 / `import x = require()`。用 union type 代替 enum（这本来也是更好的写法）。

---

## 三、架构：三段式，不要把采集放进 Next.js

```
采集（GitHub Actions 定时跑） → 存储（SQLite 落仓库） → 渲染（Markdown）+ 推送（Telegram/邮件）
```

**Web 前端是第二条产品线，不是第一条。** 理由见第五节。采集是批处理（多请求 + 限速 + 重试 + 写库），天然不适合 Vercel 的 serverless 函数和 Hobby 的 cron 精度；GitHub Actions 免费、能跑几分钟、有日志、可手动补跑。

---

## 四、核心设计（这四条决定了产品成败）

### 4.1 统一模型

```ts
// src/types.ts
export type SourceKind = 'news' | 'paper' | 'repo' | 'discussion' | 'essay';
export type Domain     = 'tech' | 'science' | 'philosophy' | 'society';

export interface Article {
  source: string;              // 'nature' | 'github' | 'hn' | 'quanta' | ...
  sourceKind: SourceKind;
  domain: Domain;
  externalId: string;          // DOI / repo full_name / HN objectID / arXiv id
  canonicalUrl: string;
  title: string;
  summary: string | null;
  publishedAt: Date | null;
  metrics: Record<string, number>;  // 分域存：stars / points / citations ...
  tags: string[];
}
```

### 4.2 去重键（最关键的 5 行代码）

```ts
const dedupKey = article.doi ?? `${article.source}:${article.externalId}`;
```

因为 **Nature RSS 带 `prism:doi`，Crossref 也带 DOI**——同一篇论文跨源自动合并，**不需要模糊匹配、不需要标题相似度**。这是本次实测最有价值的发现。

第二层：`canonicalUrl` 归一化（去掉 `utm_*` 等追踪参数、去尾斜杠、强制 https）。

### 4.3 评分：分 kind 归一化 + 按 domain 配额

**不要合成单一总分**。Star 数、HN points、引用数、以及"根本没有热度指标的长文"不是同一种量纲：

| kind | 排序依据 | 坑 |
|------|----------|-----|
| repo | star 增速（优先）/ stars÷age（首次降级） | 增速**需要历史快照**，第一周没有基线，D2 就要开始积累 |
| paper | 期刊权重（Nature/Science > arXiv）+ 是否被 news 提及 | — |
| discussion | points / comments 比 | — |
| essay | 无热度 → 源本身就是质量信号（Quanta/Aeon/DailyNous 是白名单） | — |

然后**按 domain 配额抽样**，而不是全量按分数排：

```
tech 5 / science 4 / philosophy 2 / society 2  →  各域内按分数取 top
+ 探索位 1~2 条：从未出现过的 tag/domain（防止你只看到已经熟悉的东西）
```

配额就是"跨领域"这个需求的实现手段，比任何推荐算法都直接。

### 4.4 表结构

```sql
CREATE TABLE articles (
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
  metrics       TEXT NOT NULL DEFAULT '{}',
  tags          TEXT NOT NULL DEFAULT '[]',
  first_seen_at TEXT NOT NULL,
  read_at       TEXT,                          -- 阅读状态
  bookmarked    INTEGER NOT NULL DEFAULT 0,
  note          TEXT
);

CREATE TABLE source_runs (            -- 每源独立成败，一个挂了不能整体失败
  id INTEGER PRIMARY KEY, source TEXT, ran_at TEXT,
  ok INTEGER, http_status INTEGER, items INTEGER, error TEXT
);

CREATE TABLE metric_snapshots (       -- star 增速的前提，越早开始积累越好
  dedup_key TEXT, taken_at TEXT, name TEXT, value REAL,
  PRIMARY KEY (dedup_key, taken_at, name)
);
```

---

## 五、目录结构与依赖

```
Info_Scout/
├── src/
│   ├── types.ts
│   ├── db.ts                # node:sqlite（内置，无依赖）
│   ├── dedup.ts
│   ├── rank.ts              # 评分 + 配额抽样
│   ├── digest.ts            # 渲染 Markdown
│   ├── notify.ts            # Telegram / 邮件
│   ├── collect.ts           # 入口
│   └── sources/
│       ├── nature.ts  science.ts  github.ts  hn.ts  hf-papers.ts
│       ├── crossref.ts  arxiv.ts
│       ├── rss.ts           # 通用 RSS 适配器：quanta/aeon/dailynous/solidot/sspai/ruanyifeng
│       └── sep.ts           # 唯一的 HTML 解析源，可降级
├── data/digest.db           # commit 回仓库
├── docs/digest/2026-10-16.md
├── .github/workflows/daily.yml
└── package.json
```

依赖：`rss-parser`（处理 CDATA，Aeon 那种）。**仅此一个即可**。

- 存储：SQLite 直接 commit 回仓库 → 零运维、天然备份、有 git 历史。将来要做 Web 展示再迁 Postgres。
- 推送：Telegram Bot 最简单（一个 `POST /bot<token>/sendMessage`）。备选邮件（Resend）。
- 阅读时间估计：字数 ÷ 300，别上模型。

## 六、GitHub Actions 要点

```yaml
name: daily-digest
on:
  schedule: [{ cron: '0 22 * * *' }]   # UTC 22:00 = 北京 06:00
  workflow_dispatch:                    # 必须留，手动补跑用
concurrency: { group: digest, cancel-in-progress: false }
jobs:
  run:
    runs-on: ubuntu-latest
    permissions: { contents: write }
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: '24' }     # 24+ 同样支持直接跑 .ts
      - run: node src/collect.ts
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          TELEGRAM_BOT_TOKEN: ${{ secrets.TELEGRAM_BOT_TOKEN }}
          TELEGRAM_CHAT_ID: ${{ secrets.TELEGRAM_CHAT_ID }}
      - run: |
          git config user.name  'digest-bot'
          git config user.email 'digest-bot@users.noreply.github.com'
          git add data/digest.db docs/digest/
          git diff --staged --quiet || git commit -m "digest: $(date -u +%F)"
          git push
```

- **cron 会延迟**（高峰期几分钟到几十分钟），别依赖精确时刻。
- **每源 try/catch 隔离**，失败写进 `source_runs`，不能让一个源拖垮整次运行。
- 请求间隔 ≥ 1s；`GITHUB_TOKEN` 把 Search API 额度从 10/min 提到 30/min。

## 七、分阶段与验收

| 阶段 | 产出 | 验收标准 |
|------|------|----------|
| D1（半天） | 3 个源（Nature + Crossref + HN）打到 stdout | 同一篇 Nature 论文在两个源里算出**同一个 dedup_key** |
| D2 | SQLite 落库 + 12 源补齐 + `metric_snapshots` | 重跑一次不产生重复行；某源挂掉其余照常入库 |
| D3 | 评分 + 配额 + Markdown 简报 | 简报有 domain 配额、每条带原文链接和"为什么入选" |
| D4 | Actions 定时 + Telegram 推送 | **连续 7 天早上自动收到简报**，期间手动触发 0 次 |
| D5+ | Next.js 前端 | 只在你想调界面/查历史/做笔记时才做 |

**D4 是真正的里程碑，不是 D5。** 判断标准还有一条：7 天里至少有一条你真读完了——如果一条都没有，问题不在代码，在选题和配额，先改这个，别去写界面。

---

## 八、仍未解决的缺口

- **中文哲学/思想源**：本轮没测出可用的。可尝试的方向：SEP 的 RSSHub 路由、豆瓣、端传媒（有付费墙）、微信公众号（需第三方中转）。**别用知乎糊上。**
- **OpenAlex**：注册免费 key 后列表端点可能恢复，可以补测；但 Crossref + arXiv 已能覆盖学术需求。
- **GitHub star 增速**：必须等 `metric_snapshots` 积累一周才有真实数据，第一周用 stars÷age 降级。
