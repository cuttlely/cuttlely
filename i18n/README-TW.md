<p align="center">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="../assets/brand/readme/cuttlely-readme-header-dark.png">
<img src="../assets/brand/readme/cuttlely-readme-header-light.png" alt="Cuttlely。上下文感知型智慧體編排。開源，Apache-2.0。" width="880">
</picture>
</p>

# Cuttlely

上下文感知型智慧體編排。開源，Apache-2.0。

Cuttlely 讓你以視覺化方式建構 AI 智慧體團隊，每位智慧體只取得所需的上下文，因此你可以在發布前看清每次執行的使用量與成本。在任何變更生效前，先把真實問題在 Live 和草稿上並排再執行一次。

```bash
npx cuttlely start
```

Node 20+ 和 Docker

[10 分鐘上手](https://cuttlely.com/quickstart/) · [在 GitHub 上加星](https://github.com/cuttlely/cuttlely) · [已有流程？把它們帶過來](https://cuttlely.com/flowise/)

**2.3.0 支援從 Grasp 儀表板產生會議摘要。** 檢視續約風險、客戶流失和待辦事項，核對每個數字的來源。

**2.2.1 修正了 Grasp 證據面板被畫布遮住的問題。** 您可以直接查看圖表的計算方式和原始資料列。

**1.7.17 可在更換容器後，從 PostgreSQL 還原已儲存的對話、執行階段設定和記憶筆記。** [升級指南](../docs/upgrading.md#upgrading-to-1717).

**1.7.16 修正了移轉至 PostgreSQL 儲存空間時對未修改的內建技能顯示警告的問題。** [升級指南](../docs/upgrading.md#upgrading-to-1716).

**1.7.15 支援由執行個體操作員將代理團隊的對話、排程、ETL 管線和向量移轉至 PostgreSQL。** [升級與磁碟需求](../docs/upgrading.md#upgrading-to-1715).

**1.7.14 新增分階段輪替安裝加密金鑰和持久化執行個體操作員設定。** 可以調整 Analyst 的 SQL 嘗試次數。[升級指南](../docs/upgrading.md#upgrading-to-1714)。

**1.7.13 支援由 chief 在代理模式下直接向專家分派工作。** 預設仍使用路由模式。Try 對話會依流程和擁有者重複使用設定檔目錄。對於受監督的安裝，執行中的工作結束後才會套用已儲存的執行階段限制。[代理模式](../docs/how-to/harness-agent-mode.md) · [升級指南](../docs/upgrading.md#upgrading-to-1713)。

**1.7.12 可讓 roster 透過 agent runtime 使用的 stdio 分幀格式進行連線。** roster 自 1.0 以來從未連線成功。每個混用模型的 harness 啟動約加快 60 秒（兩個約加快 2 分鐘），且 chief 的 `run_specialist` 工具會完成註冊。路由器流量維持不變。同時開始、恢復、暫停或取消 ETL 執行時，不再讓已取消或已暫停的執行繼續跑，也不會為同一條管道再啟動第二次執行。[ETL](../docs/how-to/etl.md) · [升級指南](../docs/upgrading.md#upgrading-to-1712)。

**1.7.11 不再讓 agent runtime 在冷啟動時陷入死結。** 當 runtime 狀態為 `restarting` 時，啟動工具清單不再被拒絕，因此可以回應健康檢查並完成啟動。在此之前，工具呼叫與聊天補全仍會被拒絕。[#542](https://github.com/cuttlely/cuttlely/issues/542) · [升級指南](../docs/upgrading.md#upgrading-to-1711)。

**1.7.10 在 agent runtime 復原期間仍可使用 UI。** 映像檔、Compose 和 Render 的健康檢查改為探測 `/api/v1/ping/live`；請一併更新自訂閘道與負載平衡器的探測路徑。[健康檢查](../docs/how-to/reverse-proxy.md#health-checks) · [升級指南](../docs/upgrading.md#upgrading-to-1710)。

**2.1.0 為 Grasp 加入視覺化儀表板、經測試的 SQL 資料集和 AI 輔助設計。** 建立、編輯及發布可檢視來源證據的團隊儀表板。[Dashflows 教學](../docs/how-to/dashflows-tutorials.md)。

**2.0.4 修正了已交付驗證報告、選用解讀缺乏證據時的執行狀態。** 此版本也更新了相依套件和 Gmail MIME 編碼。[變更記錄](../CHANGELOG.md)。

**2.7.3 新增入門指南和影片、可選用的儀表板篩選，以及 PostgreSQL 協調器自動復原。** 查看簡短的[任務指南](../docs/how-to/README.md#task-guides)、[初次使用教學](../docs/how-to/README.md#tutorials)及[附字幕的操作影片](../docs/how-to/README.md#video-walkthroughs)，也可從 **Help → Tutorials** 開啟影片索引。分組導覽、依安裝方式提供的設定說明、可搜尋的節點建議和可執行的畫布範例讓上手更容易。SQL 資料集和 Query Lab 會說明資料表存取權限與後續步驟，Dashflows 新增儀表板範本並簡化卡片設定。失去 PostgreSQL 協調器連線後，Cuttlely 會在[資料庫恢復連線時自動重新啟動](../docs/how-to/postgres-side-stores.md#coordinator-connection-health)。已登入的團隊讀者可以[變更獲准使用的篩選條件](../docs/reference/dashflows.md#let-readers-change-filters)，公開連結仍維持固定快照。透過[結構描述感知卡片控制項](../docs/reference/dashflows.md#build-with-a-wizard-a-visual-measure-or-sql)搜尋已測試的資料來源並輸入精確的數值參數。在恢復 Version History 複製前，[檢閱 GitHub 複製衝突](../docs/how-to/versioning.md#review-version-file-changes)。執行[自助續約評估](../docs/how-to/enterprise-evaluation.md)，並查看[功能成熟度](../docs/reference/capability-maturity.md)。[模型目錄](../docs/reference/model-list.md)新增 Claude Opus 5.6 和 Sonnet 5.6，更新 OpenRouter 價格並支援適應性思考。[其他修正與安全更新](../CHANGELOG.md)涵蓋 Vertex AI 全域端點和四個相依套件。

**2.7.2 擴充 Query Lab 和儀表板生命週期管理。** Query Lab 可[連接 BigQuery 或 Databricks](../docs/how-to/query-lab.md#connect-snowflake-salesforce-bigquery-or-databricks)，兩者的實際環境驗證仍待完成。Query Lab 入口更容易找到，並說明對應、範圍和儲存步驟。可以[封存、還原儀表板，或在封存後永久刪除](../docs/how-to/dashflows.md#archive-restore-and-permanently-delete-a-dashboard)，透過 Studio 或 [CLI](../docs/how-to/developer-cli.md#archive-restore-and-delete-a-dashboard) 操作。在已儲存的 Harness 畫布上，可從 [Settings 開啟 Schedule](../docs/how-to/harnesses.md#run-it-on-a-schedule)。[批次測試固定查詢](../docs/how-to/pinned-queries.md#testing-all-pinned-queries-in-a-harness)可在 PostgreSQL 測試前，請求已儲存的 Harness Prime 模型補齊缺少的日期、數字和布林值範例。

**2.7.1 支援從 PostgreSQL 建立儀表板。** 選擇資料表和彙總方式，預覽後儲存為[私人草稿](../docs/how-to/dashflows.md#build-from-postgresql)。Query Lab 可[依工作區設定模型](../docs/how-to/server-settings.md#query-lab-assistant)，也可以不使用 AI 瀏覽資料表。

**2.7.0 的 Query Lab 支援核准指標和驗證查詢結果。** [用三筆訂單核對營收](../docs/how-to/query-lab.md#test-a-revenue-total)，並在私人儀表板中追溯資料來源。

最新穩定版是 **2.7.3**。請鎖定映像檔 `2.7.3`，或安裝 `cuttlely@2.7.3`。[2.7.3 發行說明](https://github.com/cuttlely/cuttlely/releases/tag/v2.7.3) · [變更記錄](../CHANGELOG.md)。

**1.7.0 是安全例外版本。若你是從更早的版本升級，必須採取行動。** 請先備份資料庫、加密金鑰和設定，並在部署前閱讀[操作員的指定與復原](../docs/how-to/instance-operator.md)，以免被鎖在瀏覽器管理之外。完整檢查清單（包括以主機日誌一次性代碼提出的申請、`CUTTLELY_INSTANCE_OPERATOR`，以及存取金鑰強制執行預設維持關閉）見[升級注意事項](../docs/upgrading.md)（「1.7.0 security-exception upgrade」節）和[變更記錄](../CHANGELOG.md)。初始設定代碼只會建立第一個帳號，而且只有在主機已開啟本機登入時才有效（Docker 和 `npx cuttlely start` 預設會開啟）。它不能用來設定服務，也不會指定執行個體操作員。[登入](../docs/how-to/sign-in.md) · [快速上手（Your first 10 minutes）](../README.md#your-first-10-minutes)。

> 功能列表（包括[在你的應用裡使用團隊](../README.md#use-a-team-from-your-app)的 API 範例）、發布流程（Drafts, tests, and version history）和快速上手（Your first 10 minutes）目前只有[英文 README](../README.md)。

[English](../README.md) | [日本語](../README.ja.md) | [한국어](../README.ko.md) | 繁體中文 | [简体中文](./README-ZH.md)

英文 README 是原文。內容不一致時，以英文版為準。

**1.7.8 可讓你選擇保存版本歷史的 GitHub 分支。** 選取儲存庫後，再選擇 **Branch**。現有連線仍可繼續使用，儲存庫的保護規則也仍然有效。[版本歷史](../docs/how-to/versioning.md)。

## 目錄

-   [A/B 測試每一項變更，再讓它上線](#ab-test-every-change-before-it-goes-live)
-   [快速開始](#quick-start)
-   [登入](#sign-in)
-   [試一試](#try-it)
-   [使用指南](#guides)
-   [帶上已有的流程](#bring-your-existing-flows)
-   [參與貢獻](#contributing)
-   [關於與致謝](#about-and-credits)

## A/B 測試每一項變更，再讓它上線

<a id="ab-test-every-change-before-it-goes-live"></a>

每次編輯都先存成草稿，Live 版本繼續服務你的應用。發布（Publish）對話框裡的 Compare 會把真實問題在 Live 和草稿上各問一次，把每個回答標成 Same、Changed 或 Error，讓你在發布前就看到差異。打開「通過測試集」（passing test set）之後，草稿要先通過測試集才能發布。目前最多可用 100 組問答來測試，更多容量已列入規劃。

[觀看測試示範（56 秒，有聲音，英文）](https://cuttlely.com/media/products/testing.mp4?v=d1873063) · [用 Compare 做 A/B 測試（英文指南）](../docs/how-to/ab-testing.md)

## 快速開始

<a id="quick-start"></a>

多數人用 Docker 就好。在這份儲存庫的複本裡：

```bash
docker compose up -d
docker compose exec cuttlely curl -fsS http://127.0.0.1:43117/api/v1/ping
```

看到 `pong` 之後，開啟 [http://localhost:43117](http://localhost:43117)。Compose 會拉取已發布的 Cuttlely 映像檔；拉取不到時，會用你的複本現場建置，第一次要幾分鐘。`docker compose down` 會留下你的資料。

這個容器裡的資料庫是 SQLite。資料卷、環境變數和 Compose 的說明在 [Docker](../docs/how-to/docker.md)。

如果你在改程式，從原始碼跑：[從原始碼執行](../docs/how-to/from-source.md)。

## 登入

<a id="sign-in"></a>

新安裝沒有任何使用者。開啟 `docker compose logs cuttlely | grep "Setup code"` 印出的設定連結，建立一個本機的擁有者帳號。也可以在終端機裡建立。

```bash
docker compose exec -u node -it -e CUTTLELY_LOCAL_ADMIN=true cuttlely pnpm user --email you@example.com
```

開啟 [http://localhost:43117/signin](http://localhost:43117/signin)。密碼按鈕的文字是 **Sign in**。

WorkOS、團隊，以及從原始碼建立帳號，寫在[登入](../docs/how-to/sign-in.md)。

## 試一試

<a id="try-it"></a>

開啟 **Templates**，啟動一個 harness，然後選 **Try it**。如果 Harness Prime 向你要模型金鑰，先在 **Credentials** 裡存一把，再在那個節點上選取它。

harness 是什麼、對話流怎麼呼叫它：[Harness](../docs/how-to/harnesses.md)。知識管線：[ETL](../docs/how-to/etl.md)。

## 使用指南

<a id="guides"></a>

這些是安裝和使用 Cuttlely 的指南。如果你不是在改程式，就從 Docker 開始。

### 安裝與部署

-   [Docker](../docs/how-to/docker.md)。Compose 會建置這個儲存庫。應用資料庫是 SQLite，Compose 不會啟動 Postgres。
-   [從原始碼執行](../docs/how-to/from-source.md)。改 Cuttlely 的時候用這條。自己跑一份的話，用 Docker。
-   [Render](../docs/how-to/render.md)。想把 Cuttlely 放到 Render 上時用這條。筆記型電腦上的安裝仍然用 SQLite。這份 Blueprint 會設定 Postgres。

### 登入方式

-   [登入](../docs/how-to/sign-in.md)。新安裝裡還沒有使用者。先建一個本機帳號，再開啟應用。WorkOS 是給團隊用的，等本機帳號能用之後再接。
-   [設定 WorkOS AuthKit](../docs/identity/workos-authkit-setup.md)。按步驟把一份 Cuttlely 安裝接到 WorkOS AuthKit。

### Harness 與管線

-   [Harness](../docs/how-to/harnesses.md)。一個 harness 就是 Harness Prime，再加上一個或多個專員。對話流按名稱呼叫這個團隊。
-   [ETL](../docs/how-to/etl.md)。側邊欄裡的 ETL 是對話流旁邊的一條管線：載入器、一次轉換，和一個儲存。

### 版本歷史

<a id="version-history"></a>

-   [版本歷史](../docs/how-to/versioning.md)。先看[生命週期一覽](../docs/how-to/versioning.md#the-lifecycle-at-a-glance)。對話流、agentflow、harness 和管線的每個版本都會保留。對話流和 agentflow 預設開啟草稿，兩者都可以[在 Publish 前檢查最近的問題](../docs/how-to/versioning.md#check-recent-questions-before-you-publish)。查看改了什麼、和現在比較、誰改的，一鍵[還原或回到先前的版本](../docs/how-to/versioning.md#restore-a-version)。擁有者還可以[在 GitHub 保留一份副本](../docs/how-to/versioning.md#keep-a-copy-in-github)；也可以[把流程從 Dev 移到 Prod](../docs/how-to/versioning.md#move-a-flow-from-dev-to-prod)。
-   [歷史設定](../docs/reference/versioning-settings.md)。`CUTTLELY_VERSIONS=off` 關閉歷史。也說明歷史儲存庫放在哪裡。
-   [歷史 API](../docs/reference/versioning-api.md)。版本歷史、GitHub 副本和 Dev 到 Prod 背後的路由。
-   [草稿 API](../docs/reference/drafts-api.md)。草稿、Publish、讓 Live 回到先前版本和 Publish 前檢查的路由。草稿預設開啟，`CUTTLELY_DRAFTS=off` 關閉草稿。
-   [版本檔案](../docs/reference/version-files.md)。歷史儲存庫裡的檔案和提交。

### 分析模式

<a id="analyst-mode"></a>

-   [分析模式](../docs/how-to/analyst.md)。專員可以在自己的表裡建表和查詢，不會去讀應用的表。
-   [Docker](../docs/how-to/docker.md)。把 `CUTTLELY_ANALYST` 設成 `auto`，就會為每個工作區在 SQLite 檔案旁邊建立 `analyst-<tag>.db`。
-   [從原始碼執行](../docs/how-to/from-source.md)。`CUTTLELY_ANALYST=auto` 會為每個工作區在 SQLite 旁邊建立 `analyst-<tag>.db`；如果是 Postgres，則為每個工作區建立 analyst schema 和它自己的登入帳號。它不會讀取應用的表。
-   [分析資料庫](../docs/how-to/render.md#analyst-database)。在 Render 上，分析模式保持關閉，直到你在 Dashboard 裡把 `CUTTLELY_ANALYST` 設成 `auto`。

### Agentflow

-   Agentflows 頁面上的 **Add New** 開啟目前的 agentflow 畫布。舊版 V1 agentflow 在應用程式裡隱藏：Add New、Duplicate 和範本都不再建立它們。現有的舊版 agentflow 仍然可以透過 API、嵌入和分享連結執行，也能從直接連結開啟；工作區裡有舊版 agentflow 時，它們會顯示在 **Legacy agentflows** 下。

## 帶上已有的流程

<a id="bring-your-existing-flows"></a>

在 Chatflows 的 **Import** 選單裡，**Import Flowise JSON** 會開啟一個短精靈，然後進入畫布。**Import Langflow JSON** 會載入一個簡單對話。

能帶來什麼、還不支援什麼：[Bring your existing flows](../docs/bring-your-flows.md)（英文）。

[Flowise 精靈](../docs/flowise-migration-wizard.md) · [Langflow 匯入](../docs/langflow-import.md)

## 參與貢獻

<a id="contributing"></a>

見 [CONTRIBUTING.md](../CONTRIBUTING.md)。在 Node 24 上，送出拉取請求之前先跑 `pnpm verify`。安全報告請看 [SECURITY.md](../SECURITY.md)。

## 關於與致謝

<a id="about-and-credits"></a>

Cuttlely 使用 Apache 2.0。正文在 [LICENSE.md](../LICENSE.md)。署名在 [NOTICE](../NOTICE)。

Cuttlely 建立在開源成果之上，包括 Flowise 與 React Flow。各專案的授權與連結見 [CREDITS.md](../CREDITS.md)。
