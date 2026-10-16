# Info_Scout · 个人知识简报

从 18 个源采集 → 按 DOI/ID 去重 → 跨源合并 → 按领域配额排序 → 每天生成一份可读的简报并推送。

不是一个 RSS 阅读器，是一个**筛选器**：每天只给你 15 条，并解释每一条为什么入选。

---

## 快速开始

```bash
npm install
npm run verify     # 离线自检（9 项，含跨源合并 / 断源隔离 / 配额）
npm run digest     # 采集 → 生成 docs/digest/YYYY-MM-DD.md → 推送
```

`npm run digest` 首次运行会创建 `data/digest.db`。

## 环境变量

| 变量 | 作用 | 必需 |
|------|------|------|
| `GITHUB_TOKEN` | GitHub Search API 额度从 10/min 提到 30/min | 建议 |
| `TELEGRAM_BOT_TOKEN` | Telegram 推送 | 推送时必需 |
| `TELEGRAM_CHAT_ID` | 推送目标 | 推送时必需 |
| `SCOUT_DB` | 覆盖数据库路径 | 否 |
| `SCOUT_CONTACT` | 学术 API 的 mailto（Crossref polite pool） | 否 |
| `SCOUT_DRY_RUN=1` | 只写文件、不推送 | 否 |

本地没配 Telegram 也不会报错——简报照常写进 `docs/digest/`；但在 CI 里缺凭据会**直接让任务失败**，避免「任务绿了其实没推」的假成功。

本地开发把凭据放进 `.env`（已被 gitignore），脚本用 Node 内置的 `--env-file-if-exists` 自动加载：

```bash
cp .env.example .env    # 填 TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID
npm run digest
```

GitHub Actions 上不需要 `.env` —— 仓库 secret 会注入同名环境变量。

---

## ⚠️ 本机特有的坑（都实测过）

**1. 必须走 `npm run digest`，别裸跑 `node src/collect.ts`。**
本机配了 `https_proxy=http://127.0.0.1:7890`，curl 会自动使用，但 **Node 的 fetch 默认忽略它** ——
结果是 Nature/GitHub/HN 正常，而 huggingface、noema、feedburner 全部 `fetch failed / Connect Timeout`
（实测解析到的是污染后的 IP）。`package.json` 里的脚本带了 `--use-env-proxy`，这是 Node 24+ 的内置能力。
裸跑时程序会打印警告。GitHub Actions 上没有代理，这个参数是无害的空操作。

**2. GitHub 没有 Trending API。** 所以用 `created:>日期 stars:>150` + 关键词屏蔽来近似，
而不是照搬 trending 页。判断依据是 `star 增速`（需要历史快照）。

**3. star 增速第一周没有基线。** `metric_snapshots` 从第一次运行起开始积累，
在此之前退回 `stars ÷ age`，简报里会明确标注「暂无增速基线」。

**4. 数据源实测结论见 [`docs/source-availability.md`](docs/source-availability.md)**，其中：
- Science 用 `feeds.science.org`（绕开主站 Cloudflare），而不是 `www.science.org`。
- SEP 没有 RSS，是唯一的 HTML 解析源，判「降级」，解析失败返回空数组、绝不抛异常。
- OpenAlex 列表端点在本机持续 429（单条可取），`Semantic Scholar` 同样；学术元数据靠 **Crossref + arXiv**。
- 知乎没有面向第三方的公开内容 API，第一版未接入。
- Nature 用的是 RSS 1.0 (RDF)，摘要只在 `<content:encoded>` 里 —— 不显式声明 `customFields` 的话 75 条摘要全是空（踩过）。

---

## 架构

```
采集（GitHub Actions 定时）
  └─ src/sources/*      每源一个 adapter，输出统一的 Article
        ↓
存储（SQLite，随仓库提交，零运维、天然备份）
  └─ src/db.ts          articles / source_runs / metric_snapshots / digest_items
        ↓
排序（src/rank.ts）
  └─ 分 kind 归一化 → 按 domain 配额抽样 → 探索位
        ↓
输出
  ├─ docs/digest/YYYY-MM-DD.md
  └─ Telegram 推送
```

**采集和展示是解耦的**：采集是批处理（多请求 + 限速 + 重试 + 写库），不适合 serverless 函数和
Vercel Hobby 的 cron 精度；GitHub Actions 免费、能跑几分钟、有日志、可手动补跑。
Web 前端是**第二条产品线**，等这条管道每天真在用、你开始嫌界面不够时再做。

```
src/
├── types.ts          统一模型（Article / SourceKind / Domain）
├── config.ts         源清单、领域配额、权重、窗口参数
├── dedup.ts          DOI 归一化 + URL 归一化 + dedup_key
├── db.ts             node:sqlite（内置，零依赖）
├── runner.ts         逐源执行 + 断源隔离
├── rank.ts           评分 + 配额抽样 + 探索位
├── digest.ts         Markdown 简报渲染
├── notify.ts         Telegram 推送
├── collect.ts        入口
├── verify.ts         离线自检（9 项）
└── sources/          18 个 adapter
```

依赖只有 **`rss-parser`** 一个。因为本机 Node 26 能直接跑 `.ts`（类型剥离），
不需要 tsx/ts-node/tsc；`node:sqlite` 是内置的，也不需要 better-sqlite3 那种原生编译。

---

## 加一个源

**普通 RSS/Atom** —— 在 `src/config.ts` 的 `FEEDS` 里加一行：

```ts
{ id: 'nautilus', url: 'https://nautil.us/feed/', kind: 'essay', domain: 'science', tags: ['科学长文'] },
```

**需要特殊处理** —— 在 `src/sources/` 下加文件，然后注册进 `src/sources/index.ts`。
用 `classify` 回调可以在一个 feed 内区分条目类型（Nature/Science 就是这么拆新闻和论文的）。

新源要检查两件事：① `verify.ts` 里加一条断言（如果需要）；② 首次运行确认它真的产出了条目
（简报末尾的「本次采集状态」会列出每个源的条数，0 条也是信号）。

---

## 四个核心设计决策

**1. 去重靠 DOI，不靠字符串相似度**

```ts
const key = doi ?? `${source}:${externalId}`;
```

Nature RSS 带 `prism:doi`、Crossref 也带 DOI，所以同一篇论文跨源自动合并。
实测一次运行合并 29 篇（`nature + crossref`），不需要标题相似度或模糊匹配。

**2. 不合成单一总分**

star 数、HN points、引用数、"根本没有热度指标的长文"不是同一种量纲。
按 `sourceKind` 分别归一化（repo 用增速、论文用期刊权重、讨论用 points/comments、长文用源白名单权重），
每条在简报里都说明自己的入选理由。

**3. 按领域配额抽样，而不是全量按分数排**

```
tech 5 / science 4 / philosophy 2 / society 2  +  探索位 2
```

配额就是「跨领域」这个需求的实现手段。另外有 `MAX_PER_SOURCE=3`，防止单个源霸榜
（实测：不加上限时 HN 会占掉 tech 的 5/7 条，连探索位也一起占）。

**4. 同一天重跑是幂等的**

重复窗口刻意排除「今天」：补跑会重新生成同一份简报，而不是因为第一次已经写过 `digest_items` 就变成空的。

---

## 里程碑状态

| 阶段 | 状态 | 验收证据 |
|------|------|----------|
| D1 采集 3 个源 | ✅ | 同一篇 Nature 论文在 `nature` 和 `crossref` 算出同一个 dedup_key |
| D2 落库 + 18 源 + 快照表 | ✅ | 重跑 `新增 0` 不产生重复行；断源隔离有单元测试 |
| D3 评分 + 配额 + Markdown | ✅ | 领域分布 5/4/2/2 + 探索位 2；每条带入选理由与原文链接 |
| D4 Actions + 推送 | ✅ | 仓库 `onedasein/Info_Scout`（默认分支 master）。Actions 于 2026-10-16 实跑通过：18/18 源成功、自动回写数据库与简报。Telegram 推送在**本机已实测收到**；Actions 上那次是否送达需你确认（缺凭据现在会硬失败，重跑一次即可判定） |

已上线：仓库 `onedasein/Info_Scout`，`workflow_dispatch` 已手动验证通过。接下来该验证的是连续 7 天是否不靠手动触发也能收到。

## 每次运行的状态

`data/run-status.json` 记录最近一次运行的全部事实：各源成败、入库数、简报条目分布、**Telegram 是否真的推出去**、耗时。它随仓库提交（workflow 用 `if: always()`，失败时也提交），所以定时任务出问题时，从 git 历史就能查证 —— 不需要去翻 Actions 日志。

## 出问题时怎么查

- **手动补跑请用 Actions 页面右侧的 `Run workflow`，不要用失败运行页上的 `Re-run`。**
  Re-run 会锁定**当时那个旧提交**，而回写步骤要把新提交推回 master —— master 早已走远，
  non-fast-forward 必被拒，于是它会**永远失败**；更糟的是它用的是旧提交里的 workflow 文件，
  后加的修复对它不生效，看起来就像"改了没用"。
- 每次运行的结果都在 `data/run-status.json`：源成败、是否真的推送出去、失败时的错误原文。
  它随仓库提交（workflow 用 `if: always()`，失败时也提交），所以出问题从 git 历史就能查证。
- workflow 里有三个"留痕"步骤（开始 / npm ci 通过 / 自检通过），用来定位挂在哪个阶段。

## 已知缺口

- **中文哲学/思想源**没找到可用的（SEP 更新极慢、PhilPapers 在本机 403、知乎无公开 API）。
  别用知乎糊上。
- **star 增速**要等 `metric_snapshots` 积累一周才有真实区分度。
- **阅读时间是粗估**（按内容形态固定值），不是真读了一遍算出来的。
- **OpenAlex** 注册免费 key 后可以补测，但 Crossref + arXiv 已经覆盖学术需求。
