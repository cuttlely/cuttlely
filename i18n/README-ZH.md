<p align="center">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="../assets/brand/readme/cuttlely-readme-header-dark.png">
<img src="../assets/brand/readme/cuttlely-readme-header-light.png" alt="Cuttlely。上下文感知型智能体编排。开源，Apache-2.0。" width="880">
</picture>
</p>

# Cuttlely

上下文感知型智能体编排。开源，Apache-2.0。

Cuttlely 让你以可视化方式构建 AI 智能体团队，每个智能体只取得所需的上下文，因此你可以在发布前看清每次运行的使用量与成本。在任何变更生效前，先把真实问题在 Live 和草稿上并排再运行一次。

```bash
npx cuttlely start
```

Node 20+ 和 Docker

[10 分钟上手](https://cuttlely.com/quickstart/) · [在 GitHub 上加星](https://github.com/cuttlely/cuttlely) · [已有流程？把它们带过来](https://cuttlely.com/flowise/)

**2.3.0 支持从 Grasp 仪表板生成会议简报。** 查看续约风险、客户流失和待办事项，核对每个数字的来源。

**2.2.1 修复了 Grasp 证据面板被画布遮挡的问题。** 您可以直接查看图表的计算方式和原始数据行。

**1.7.17 可在更换容器后，从 PostgreSQL 恢复已保存的对话、运行时设置和记忆笔记。** [升级指南](../docs/upgrading.md#upgrading-to-1717).

**1.7.16 修复了迁移到 PostgreSQL 存储时对未经修改的内置技能发出警告的问题。** [升级指南](../docs/upgrading.md#upgrading-to-1716).

**1.7.15 支持由实例操作员将智能体团队的对话、计划任务、ETL 管道和向量迁移到 PostgreSQL。** [升级与磁盘要求](../docs/upgrading.md#upgrading-to-1715).

**1.7.14 新增分阶段轮换安装加密密钥和持久化实例操作员设置。** 可以调整 Analyst 的 SQL 尝试次数。[升级指南](../docs/upgrading.md#upgrading-to-1714)。

**1.7.13 支持由 chief 在智能体模式下直接向专家分派任务。** 默认仍使用路由模式。Try 对话按流程和所有者复用配置目录。对于受监督的安装，正在执行的工作结束后才会应用已保存的运行时限制。[智能体模式](../docs/how-to/harness-agent-mode.md) · [升级指南](../docs/upgrading.md#upgrading-to-1713)。

**1.7.12 可让 roster 通过 agent runtime 使用的 stdio 分帧格式进行连接。** roster 自 1.0 以来从未连接成功。每个混用模型的 harness 启动约加快 60 秒（两个约加快 2 分钟），且 chief 的 `run_specialist` 工具会完成注册。路由器流量保持不变。同时开始、恢复、暂停或取消 ETL 运行时，不再让已取消或已暂停的运行继续执行，也不会为同一管道再启动第二次运行。[ETL](../docs/how-to/etl.md) · [升级指南](../docs/upgrading.md#upgrading-to-1712)。

**1.7.11 不再让 agent runtime 在冷启动时陷入死锁。** 当 runtime 状态为 `restarting` 时，启动工具列表不再被拒绝，因此可以响应健康检查并完成启动。在此之前，工具调用与聊天补全仍会被拒绝。[#542](https://github.com/cuttlely/cuttlely/issues/542) · [升级指南](../docs/upgrading.md#upgrading-to-1711)。

**1.7.10 在 agent runtime 恢复期间仍可使用 UI。** 镜像、Compose 和 Render 的健康检查改为探测 `/api/v1/ping/live`；请一并更新自定义网关与负载均衡器的探测路径。[健康检查](../docs/how-to/reverse-proxy.md#health-checks) · [升级指南](../docs/upgrading.md#upgrading-to-1710)。

**2.1.0 为 Grasp 加入可视化仪表板、经过测试的 SQL 数据集和 AI 辅助设计。** 创建、编辑和发布可查看来源证据的团队仪表板。[Dashflows 教程](../docs/how-to/dashflows-tutorials.md)。

**2.0.4 修正了验证报告已交付、可选解读缺乏证据时的运行状态。** 此版本还更新了依赖项和 Gmail MIME 编码。[更新日志](../CHANGELOG.md)。

**2.7.3 新增入门指南和视频、可选的仪表板筛选，以及 PostgreSQL 协调器自动恢复。** 查看简短的[任务指南](../docs/how-to/README.md#task-guides)、[初次使用教程](../docs/how-to/README.md#tutorials)和[带字幕的视频演示](../docs/how-to/README.md#video-walkthroughs)，也可通过 **Help → Tutorials** 打开视频索引。分组导航、按安装方式提供的设置说明、可搜索的节点建议和可运行的画布示例让上手更容易。SQL 数据集和 Query Lab 会说明表访问权限和后续步骤，Dashflows 新增仪表板模板并简化卡片设置。失去 PostgreSQL 协调器连接后，Cuttlely 会在[数据库恢复连通时自动重启](../docs/how-to/postgres-side-stores.md#coordinator-connection-health)。已登录的团队读者可以[更改获准使用的筛选条件](../docs/reference/dashflows.md#let-readers-change-filters)，公开链接仍保持固定快照。通过[基于模式的卡片控件](../docs/reference/dashflows.md#build-with-a-wizard-a-visual-measure-or-sql)搜索已测试的数据源并输入精确的数值参数。在恢复 Version History 复制前，[审查 GitHub 复制冲突](../docs/how-to/versioning.md#review-version-file-changes)。运行[自助续约评估](../docs/how-to/enterprise-evaluation.md)，并查看[功能成熟度](../docs/reference/capability-maturity.md)。[模型目录](../docs/reference/model-list.md)新增 Claude Opus 5.6 和 Sonnet 5.6，更新 OpenRouter 价格并支持自适应思考。[其他修复和安全更新](../CHANGELOG.md)涵盖 Vertex AI 全局端点和四个依赖包。

**2.7.2 扩展 Query Lab 和仪表板生命周期管理。** Query Lab 可[连接 BigQuery 或 Databricks](../docs/how-to/query-lab.md#connect-snowflake-salesforce-bigquery-or-databricks)，两者的真实环境验证仍待完成。Query Lab 入口更易查找，并说明映射、范围和保存步骤。可以[归档、恢复仪表板，或在归档后永久删除](../docs/how-to/dashflows.md#archive-restore-and-permanently-delete-a-dashboard)，通过 Studio 或 [CLI](../docs/how-to/developer-cli.md#archive-restore-and-delete-a-dashboard) 操作。在已保存的 Harness 画布上，可从 [Settings 打开 Schedule](../docs/how-to/harnesses.md#run-it-on-a-schedule)。[批量测试固定查询](../docs/how-to/pinned-queries.md#testing-all-pinned-queries-in-a-harness)可在 PostgreSQL 测试前，请求已保存的 Harness Prime 模型补充缺少的日期、数字和布尔值示例。

**2.7.1 支持从 PostgreSQL 创建仪表板。** 选择表和汇总方式，预览后保存为[私有草稿](../docs/how-to/dashflows.md#build-from-postgresql)。Query Lab 可以[按工作区配置模型](../docs/how-to/server-settings.md#query-lab-assistant)，也可以不使用 AI 浏览表。

**2.7.0 的 Query Lab 支持审批指标和验证查询结果。** [用三笔订单核对营收](../docs/how-to/query-lab.md#test-a-revenue-total)，并在私有仪表板中追溯数据来源。

最新稳定版是 **2.7.3**。请固定镜像 `2.7.3`，或安装 `cuttlely@2.7.3`。[2.7.3 发行说明](https://github.com/cuttlely/cuttlely/releases/tag/v2.7.3) · [更新日志](../CHANGELOG.md)。

**1.7.0 是安全例外版本。若你是从更早的版本升级，必须采取行动。** 请先备份数据库、加密密钥和设置，并在部署前阅读[操作员的指定与恢复](../docs/how-to/instance-operator.md)，以免被锁在浏览器管理之外。完整检查清单（包括以主机日志一次性代码提出的申请、`CUTTLELY_INSTANCE_OPERATOR`，以及访问密钥强制执行默认保持关闭）见[升级注意事项](../docs/upgrading.md)（“1.7.0 security-exception upgrade”节）和[更新日志](../CHANGELOG.md)。初始设置代码只会创建第一个账号，而且只有在主机已开启本地登录时才有效（Docker 和 `npx cuttlely start` 默认会开启）。它不能用来配置服务，也不会指定实例操作员。[登录](../docs/how-to/sign-in.md) · [快速上手（Your first 10 minutes）](../README.md#your-first-10-minutes)。

> 功能列表（包括[在你的应用里使用团队](../README.md#use-a-team-from-your-app)的 API 示例）、发布流程（Drafts, tests, and version history）和快速上手（Your first 10 minutes）目前只有[英文 README](../README.md)。

[English](../README.md) | [日本語](../README.ja.md) | [한국어](../README.ko.md) | [繁體中文](./README-TW.md) | 简体中文

英文 README 是原文。内容不一致时，以英文版为准。

**1.7.8 可让你选择保存版本历史的 GitHub 分支。** 选取仓库后，再选择 **Branch**。现有连接仍可继续使用，仓库的保护规则也仍然有效。[版本历史](../docs/how-to/versioning.md)。

## 目录

-   [A/B 测试每一项改动，再让它上线](#ab-test-every-change-before-it-goes-live)
-   [快速开始](#quick-start)
-   [登录](#sign-in)
-   [试一试](#try-it)
-   [使用指南](#guides)
-   [带上已有的流程](#bring-your-existing-flows)
-   [参与贡献](#contributing)
-   [关于与致谢](#about-and-credits)

## A/B 测试每一项改动，再让它上线

<a id="ab-test-every-change-before-it-goes-live"></a>

每次编辑都先保存为草稿，Live 版本继续服务你的应用。发布（Publish）对话框里的 Compare 会把真实问题在 Live 和草稿上各问一遍，把每个回答标为 Same、Changed 或 Error，让你在发布前就看到差异。打开“通过测试集”（passing test set）之后，草稿要先通过测试集才能发布。目前最多可用 100 组问答来测试，更多容量已列入规划。

[观看测试演示（56 秒，有声音，英文）](https://cuttlely.com/media/products/testing.mp4?v=d1873063) · [用 Compare 做 A/B 测试（英文指南）](../docs/how-to/ab-testing.md)

## 快速开始

<a id="quick-start"></a>

多数人用 Docker 就好。在这份仓库的克隆里：

```bash
docker compose up -d
docker compose exec cuttlely curl -fsS http://127.0.0.1:43117/api/v1/ping
```

看到 `pong` 之后，打开 [http://localhost:43117](http://localhost:43117)。Compose 会拉取已发布的 Cuttlely 镜像；拉取不到时，会用你的克隆现场构建，第一次要几分钟。`docker compose down` 会留下你的数据。

这个容器里的数据库是 SQLite。数据卷、环境变量和 Compose 的说明在 [Docker](../docs/how-to/docker.md)。

如果你在改代码，从源码跑：[从源码运行](../docs/how-to/from-source.md)。

## 登录

<a id="sign-in"></a>

新安装没有任何用户。打开 `docker compose logs cuttlely | grep "Setup code"` 打印的设置链接，创建一个本地的所有者账号。也可以在终端里创建。

```bash
docker compose exec -u node -it -e CUTTLELY_LOCAL_ADMIN=true cuttlely pnpm user --email you@example.com
```

打开 [http://localhost:43117/signin](http://localhost:43117/signin)。密码按钮的文字是 **Sign in**。

WorkOS、团队，以及从源码创建账号，写在[登录](../docs/how-to/sign-in.md)。

## 试一试

<a id="try-it"></a>

打开 **Templates**，启动一个 harness，然后选 **Try it**。如果 Harness Prime 向你要模型密钥，先在 **Credentials** 里存一把，再在那个节点上选中它。

harness 是什么、对话流怎么调用它：[Harness](../docs/how-to/harnesses.md)。知识流水线：[ETL](../docs/how-to/etl.md)。

## 使用指南

<a id="guides"></a>

这些是安装和使用 Cuttlely 的指南。如果你不是在改代码，就从 Docker 开始。

### 安装与部署

-   [Docker](../docs/how-to/docker.md)。Compose 会构建这个仓库。应用数据库是 SQLite，Compose 不会启动 Postgres。
-   [从源码运行](../docs/how-to/from-source.md)。改 Cuttlely 的时候用这条。自己跑一份的话，用 Docker。
-   [Render](../docs/how-to/render.md)。想把 Cuttlely 放到 Render 上时用这条。笔记本上的安装仍然用 SQLite。这份 Blueprint 会设置 Postgres。

### 登录方式

-   [登录](../docs/how-to/sign-in.md)。新安装里还没有用户。先建一个本地账号，再打开应用。WorkOS 是给团队用的，等本地账号能用之后再接。
-   [设置 WorkOS AuthKit](../docs/identity/workos-authkit-setup.md)。按步骤把一份 Cuttlely 安装接到 WorkOS AuthKit。

### Harness 与流水线

-   [Harness](../docs/how-to/harnesses.md)。一个 harness 就是 Harness Prime，再加上一个或多个专员。对话流按名字调用这个团队。
-   [ETL](../docs/how-to/etl.md)。侧边栏里的 ETL 是对话流旁边的一条流水线：加载器、一次变换，和一个存储。

### 版本历史

<a id="version-history"></a>

-   [版本历史](../docs/how-to/versioning.md)。先看[生命周期一览](../docs/how-to/versioning.md#the-lifecycle-at-a-glance)。对话流、agentflow、harness 和流水线的每个版本都会保留。对话流和 agentflow 默认开启草稿，两者都可以[在 Publish 前检查最近的问题](../docs/how-to/versioning.md#check-recent-questions-before-you-publish)。查看改了什么、和现在比较、谁改的，一键[恢复或回滚](../docs/how-to/versioning.md#restore-a-version)。所有者还可以[在 GitHub 保留一份副本](../docs/how-to/versioning.md#keep-a-copy-in-github)；也可以[把流程从 Dev 移到 Prod](../docs/how-to/versioning.md#move-a-flow-from-dev-to-prod)。
-   [历史设置](../docs/reference/versioning-settings.md)。`CUTTLELY_VERSIONS=off` 关闭历史。也说明历史仓库放在哪里。
-   [历史 API](../docs/reference/versioning-api.md)。版本历史、GitHub 副本和 Dev 到 Prod 背后的路由。
-   [草稿 API](../docs/reference/drafts-api.md)。草稿、Publish、回滚 Live 和 Publish 前检查的路由。草稿默认开启，`CUTTLELY_DRAFTS=off` 关闭草稿。
-   [版本文件](../docs/reference/version-files.md)。历史仓库里的文件和提交。

### 分析模式

<a id="analyst-mode"></a>

-   [分析模式](../docs/how-to/analyst.md)。专员可以在自己的表里建表和查询，不会去读应用的表。
-   [Docker](../docs/how-to/docker.md)。把 `CUTTLELY_ANALYST` 设成 `auto`，就会为每个工作区在 SQLite 文件旁边创建 `analyst-<tag>.db`。
-   [从源码运行](../docs/how-to/from-source.md)。`CUTTLELY_ANALYST=auto` 会为每个工作区在 SQLite 旁边创建 `analyst-<tag>.db`；如果是 Postgres，则为每个工作区创建 analyst schema 和它自己的登录账号。它不会读取应用的表。
-   [分析数据库](../docs/how-to/render.md#analyst-database)。在 Render 上，分析模式保持关闭，直到你在 Dashboard 里把 `CUTTLELY_ANALYST` 设成 `auto`。

### Agentflow

-   Agentflows 页面上的 **Add New** 打开当前的 agentflow 画布。旧版 V1 agentflow 在应用里隐藏：Add New、Duplicate 和模板都不再新建它们。已有的旧版 agentflow 仍然可以通过 API、嵌入和分享链接运行，也能从直接链接打开；工作区里有旧版 agentflow 时，它们显示在 **Legacy agentflows** 下。

## 带上已有的流程

<a id="bring-your-existing-flows"></a>

在 Chatflows 的 **Import** 菜单里，**Import Flowise JSON** 会打开一个短向导，然后进入画布。**Import Langflow JSON** 会载入一个简单对话。

能带来什么、还不支持什么：[Bring your existing flows](../docs/bring-your-flows.md)（英文）。

[Flowise 向导](../docs/flowise-migration-wizard.md) · [Langflow 导入](../docs/langflow-import.md)

## 参与贡献

<a id="contributing"></a>

见 [CONTRIBUTING.md](../CONTRIBUTING.md)。在 Node 24 上，提交拉取请求之前先跑 `pnpm verify`。安全报告请看 [SECURITY.md](../SECURITY.md)。

## 关于与致谢

<a id="about-and-credits"></a>

Cuttlely 使用 Apache 2.0。正文在 [LICENSE.md](../LICENSE.md)。署名在 [NOTICE](../NOTICE)。

Cuttlely 建立在开源成果之上，包括 Flowise 和 React Flow。各项目的许可证和链接见 [CREDITS.md](../CREDITS.md)。
