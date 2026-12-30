[English](./README.md) | 日本語 | [한국어](./README.ko.md) | [繁體中文](./i18n/README-TW.md) | [简体中文](./i18n/README-ZH.md)

<p align="center">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="./assets/brand/readme/cuttlely-readme-header-dark.png">
<img src="./assets/brand/readme/cuttlely-readme-header-light.png" alt="Cuttlely。エージェントアプリケーション向けネイティブプラットフォーム。Powered by Chromata." width="880">
</picture>
</p>

# Cuttlely

[![Release](https://img.shields.io/github/v/release/cuttlely/cuttlely)](https://github.com/cuttlely/cuttlely/releases/latest)
[![License](https://img.shields.io/github/license/cuttlely/cuttlely)](https://github.com/cuttlely/cuttlely/blob/main/LICENSE.md)
[![Docker image](https://img.shields.io/badge/ghcr.io-cuttlely%2Fcuttlely-2496ED?logo=docker&logoColor=white)](https://github.com/cuttlely/cuttlely/pkgs/container/cuttlely)
[![npm](https://img.shields.io/npm/v/cuttlely)](https://www.npmjs.com/package/cuttlely)
[![CI](https://github.com/cuttlely/cuttlely/actions/workflows/main.yml/badge.svg?branch=main)](https://github.com/cuttlely/cuttlely/actions/workflows/main.yml)

**CUTTLELY 2.0 — Native Agentic Application Platform**

**The native platform for agentic applications. Powered by Chromata.**

Built for developers. Engineered for enterprise.

Chromata は、Cuttlely 2.0.0 以降の基盤となるスケーラブルなネイティブエージェントハーネスです。Cuttlely 1.8.0 以前は [cuttlely-hermes](https://github.com/cuttlely/cuttlely-hermes) リポジトリの Hermes Agent Runtime を使います。Chromata は Cuttlely サーバーを通じてモデル、スペシャリスト、ツール、永続的な会話状態を調整します。 [Chromata](./docs/reference/chromata-architecture.md).

## 1 つのコマンドでセルフホスト

Node.js **20 以降**と、**インストール済みで起動中の Docker** が必要です。

```bash
npx cuttlely@latest start
```

[http://localhost:43117](http://localhost:43117) を開きます。npm CLI は同じバージョンの Docker イメージを起動します。データは `cuttlely-data` ボリュームに保存され、コンテナー内では `/var/cuttlely` にあります。`npx cuttlely@latest logs` を実行し、一回限りのセットアップリンクを開いて、名前、メールアドレス、パスワードを入力すると、最初のアカウントを作成できます。停止するには `npx cuttlely@latest stop` を実行します。同じ `start` コマンドを再実行すると、保存したデータで再開できます。パスワードハッシュ（`hash-password > owner.hash`）を使う最初のオーナーの設定は、以下の設定ガイドを参照してください。

[設定の詳細とコンテナーでの起動方法（英語）](./docs/how-to/self-host.md) · [GRASP の営業ダッシュボードを試す（英語）](./docs/how-to/grasp-sales-demo.md)

### 開発者向け CLI プレビュー

ターミナルからフローを実行し、回答をストリーミングしたり、Chromata の Harness の実行を追跡したりできます。2.4 以降では、 `cuttlely project setup --out studio` を実行すると、コーディングエージェント向けの編集可能なサンプル、スキーマ、ガイドが生成されます。権限のあるエージェントは、承認済みのモデル、ツール、データソースを使って[プロジェクトを新規作成](./docs/how-to/developer-cli.md#create-a-project-from-scratch)できます。[プロジェクトの手順](./docs/how-to/developer-cli.md#check-and-deploy-an-existing-project)では、既存の非公開の Chatflow と Harness、チーム用の Dashflow を対象に、承認済みモデルとデータソースの確認、下書きのテスト、修正、検証後のデプロイを説明します。[Agentflow のチュートリアル](./docs/how-to/developer-cli.md#verify-a-private-agentflow-separately)では、固定の Direct Reply から始めます。

リモートでの編集には、対応するサーバーと権限範囲を限定したキーが必要です。公開には PostgreSQL、テストの合格、公開専用の別のキーが必要です。上記の公開済みランチャーは引き続き安定版を使用します。

**The Anatomy of Intelligence.**

_Specialized by design. United by Cuttlely._

**DESIGN · EXECUTE · VERIFY · UNDERSTAND · SCALE**

| Brand        | Product identity                    | Action     |
| ------------ | ----------------------------------- | ---------- |
| **CUTTLELY** | Native Agentic Application Platform | Unite      |
| **STUDIO**   | Agent Development Platform          | Design     |
| **CHROMATA** | Scalable Native Agent Harness       | Execute    |
| **ANCHOR**   | Trusted Intelligence Engine         | Verify     |
| **GRASP**    | Agentic Business Intelligence       | Understand |
| **SQWD**     | Managed Agent Infrastructure        | Scale      |

**United by Cuttlely. Powered by Chromata.**

Cuttlely は、相互につながる 5 つの技術領域を統合します。アプリケーションの要件に合わせて機能を組み合わせてください。アクションは実行順序を指定するものではありません。[ブランド構成と各製品の提供状況](./docs/reference/brand-architecture.md)。以下のコマンドは現在の安定版をインストールします。Cuttlely は Apache-2.0 ライセンスのオープンソースです。

Cuttlely では、AI エージェントチームをビジュアルに構築でき、各エージェントには必要なコンテキストだけが渡るので、公開前にすべての実行の使用量とコストを確認できます。何かが変わる前に、実際の質問を Live と下書きで並べて再実行できます。

```bash
npx cuttlely start
```

Node 20+ と Docker

[10 分で始める](https://cuttlely.com/quickstart/) · [GitHub でスターを付ける](https://github.com/cuttlely/cuttlely) · [フローをお持ちですか？持ち込めます](https://cuttlely.com/flowise/)

**2.7.3 では入門ガイドと動画、任意で有効にするダッシュボードフィルター、PostgreSQL コーディネーターの自動復旧を追加します。** 短い[タスク別ガイド](./docs/how-to/README.md#task-guides)、[初回利用のチュートリアル](./docs/how-to/README.md#tutorials)、**Help → Tutorials** からも開ける[字幕付きの解説動画](./docs/how-to/README.md#video-walkthroughs)を用意しました。用途別のナビゲーション、インストール方法別のセットアップ手順、検索できるノード候補、実際に動くキャンバス例で、作業を始めやすくなりました。SQL データセットと Query Lab はテーブルへのアクセスと次の手順を案内し、Dashflows にはダッシュボードのテンプレートと分かりやすいカード設定が加わりました。PostgreSQL コーディネーターとの接続が切れると、Cuttlely は[データベースに接続できるようになった時点で再起動](./docs/how-to/postgres-side-stores.md#coordinator-connection-health)します。サインイン済みのチーム閲覧者は[許可されたフィルターを変更](./docs/reference/dashflows.md#let-readers-change-filters)でき、公開リンクは固定のままです。[スキーマに対応したカード設定](./docs/reference/dashflows.md#build-with-a-wizard-a-visual-measure-or-sql)でテスト済みソースを検索し、正確な数値パラメーターを入力できます。Version History のコピーを再開する前に [GitHub コピーの競合を確認](./docs/how-to/versioning.md#review-version-file-changes)できます。[セルフサービスの更新リスク評価](./docs/how-to/enterprise-evaluation.md)を実行し、[機能の成熟度](./docs/reference/capability-maturity.md)を確認できます。[モデルカタログ](./docs/reference/model-list.md)には Claude Opus 5.6 と Sonnet 5.6、更新された OpenRouter 料金、適応型思考の対応を追加します。[その他の修正とセキュリティ更新](./CHANGELOG.md)には Vertex AI のグローバルエンドポイントと 4 つの依存パッケージが含まれます。

**2.7.2 では Query Lab とダッシュボードのライフサイクル操作を拡張します。** Query Lab で [BigQuery または Databricks に接続](./docs/how-to/query-lab.md#connect-snowflake-salesforce-bigquery-or-databricks)できますが、両方の実環境での検証は未完了です。Query Lab を見つけやすくし、マッピング、スコープ、保存の手順を説明します。[ダッシュボードをアーカイブ、復元し、アーカイブ後に完全削除](./docs/how-to/dashflows.md#archive-restore-and-permanently-delete-a-dashboard)できます。Studio または [CLI](./docs/how-to/developer-cli.md#archive-restore-and-delete-a-dashboard) で操作します。保存済みのハーネスキャンバスの [Settings から Schedule を開けます](./docs/how-to/harnesses.md#run-it-on-a-schedule)。[固定クエリの一括テスト](./docs/how-to/pinned-queries.md#testing-all-pinned-queries-in-a-harness)では、PostgreSQL でのテスト前に、保存済みの Harness Prime モデルへ不足する日付、数値、真偽値のサンプルを依頼できます。

**2.7.1 では PostgreSQL からダッシュボードを作成できます。** テーブルと集計方法を選び、[非公開の下書き](./docs/how-to/dashflows.md#build-from-postgresql)を保存できます。[Query Lab のモデルをワークスペース単位で設定](./docs/how-to/server-settings.md#query-lab-assistant)でき、AI を使わずにテーブルを確認することもできます。

**2.7.0 では Query Lab で指標を承認し、結果を検証できます。** 売上の定義を決め、保存済みの PostgreSQL クエリを注文例で検証し、非公開ダッシュボードで数値の出所を確認できます。担当エージェントは選択した Snowflake テーブルや Salesforce オブジェクトも読み取れます。[3 件の注文で試す](./docs/how-to/query-lab.md#test-a-revenue-total) · [CLI で定義を確認する](./docs/how-to/developer-cli.md#review-a-query-lab-contract-in-git)。

**2.6.0 では Query Lab と一括の固定クエリテストを追加しました。** Harness Studio で Query Lab を有効にすると、ライブの PostgreSQL カタログを確認し、テーブルとビューを各スペシャリストに割り当て、適用と保存の前に範囲を限定したモデル提案を依頼できます。未テストの固定クエリを一度にテストし、Dashflows の整理された保存済みクエリパレットを使えます。[Query Lab](./docs/how-to/query-lab.md) · [固定クエリ](./docs/how-to/pinned-queries.md) · [Dashflows](./docs/how-to/dashflows.md)を参照してください。

**2.5.7 では Dashflows に保存済みクエリパレットとインプレース編集インスペクターを追加しました。** テスト済みのハーネスクエリをミニプレビュー、全カタログ即時検索、実行可能クエリ優先表示、サイズ変更・展開可能なコンポーネントレールで閲覧し、Visual Studio 上でドラッグまたはクリックしてカードを配置・調整できます。[Dashflows](./docs/how-to/dashflows.md)を参照してください。

**2.5.6 では Dashflows にサマリーから詳細カードへのドリルダウンを追加しました。** 同じダッシュボード上の棒グラフ、ドーナツ、トレンド、積み上げ、またはテーブルカードをクリックして詳細テーブルカードの一致行を確認でき、12 月 21 日のモデルカタログ更新も含まれています。[Dashflows](./docs/how-to/dashflows.md)を参照してください。

**2.5.5 では公開済みダッシュボードと公開ダッシュボードリンクが閲覧ビューで開きます。** 閲覧ビューでは、ドーナツグラフの凡例がスクロールなしですべての項目を表示し、トレンドラインのグラフが高く表示されます。[Dashflows](./docs/how-to/dashflows.md)を参照してください。

**2.5.4 では公開チャットフローと Web サイトの埋め込みをパスワードで保護できます。** Dashflows は最大 24 ページ、72 カードまで扱え、テーブル全体の検索とフィルター、[関連ダッシュボードへのリンク](./docs/how-to/dashflows.md)が使えます。

**2.5.3 では公開 Dashflow リンクをパスワードで保護できます。** 閲覧者はパスワードでリンクを解除し、ソーステーブルは 1 ページ 100 行ずつ[前へ・次へ](./docs/how-to/dashflows.md#public-dashboard-links)で表示します。

**2.5.2 では GitHub から消えたファイルを管理者が確認できます。** 内部の履歴を保存しながら、[フローのファイルを復元](./docs/how-to/versioning.md#review-missing-github-files)できます。

**2.5.1 では CLI サインイン時に関連する Harness を事前に確認します。** [コーディングエージェントを接続](./docs/how-to/cli-coding-agents.md)し、利用可能なプロジェクトを選択します。

**2.5.0 では Studio アカウントで CLI にサインインできます。** [ターミナルを接続](./docs/how-to/connect-cli.md)し、ワークスペースとプロジェクトを選択します。既定は読み取り専用で、必要に応じて下書きの編集を許可できます。

**2.4.0 では、CLI でエージェントチーム、チャット、ダッシュボードを作成できます。** [CLI 入門ガイド](./docs/how-to/cli-primer.md)に沿って JSON を編集し、ローカルで検証してから、権限を限定したキーで非公開の下書きを作成できます。

**2.3.1 では、Grasp の根拠パネルに通貨記号付きで金額を省略せずに表示します。** カードには概算額を表示し、パネルで端数まで確認できます。**Display formatting** でクエリを再実行せずに表示形式を変更できます。

**2.3.0 では、Grasp のダッシュボードから会議用の要約を作成できます。** 更新リスク、解約、対応事項を確認し、数値の根拠をたどれます。

**2.2.1 では、Grasp の根拠パネルがキャンバスの背後に隠れる問題を修正します。** グラフの計算式と元データを確認できます。

**2.2.0 では、Grasp にビジュアルキャンバスが登場します。** グラフをドラッグして質問し、数値を確認できます。変更を元に戻したり、公開範囲を選んだりできます。

**2.1.5 では、Dashflows でカードを追加するときに同じ手順を繰り返す問題を修正します。** 作りたいグラフを一度説明するだけで、承認済みのデータでプレビューし、ダッシュボードに追加できます。

**2.1.4 では、解約と契約更新のレポート作成をガイドし、ワークスペースを刷新します。** 作業別にツールを探し、SQWD でサービスの状態を確認し、保存が中断したダッシュボードを復元できます。

**2.1.3 では、Grasp で表計算ファイルからダッシュボードを作成し、契約更新のリスクを確認できます。** 質問を入力するかファイルを読み込み、リスクのある案件の明細を確認して、言葉でダッシュボードを編集できます。[チュートリアル](./docs/how-to/dashflows-tutorials.md)。

**2.1.2 では、Grasp での作成手順とアイドル時のメモリ使用を改善します。** ハーネスを選んでダッシュボードを説明するか、キャンバスにカードを置いて表示したい内容を説明できます。Native サーバーでは Hermes のウォームアップを実行せず、運用者がサーバーのメモリ目標を設定できます。 [Dashflows チュートリアル](./docs/how-to/dashflows-tutorials.md) · [サーバー設定](./docs/how-to/server-settings.md)。

**2.1.1 では、再起動後のその場での起動と、ドキュメントどおりの最初のオーナー設定を修正します。** 停止した Docker コンテナや `npx cuttlely` のインストールがクラッシュループせずに再び起動し、`hash-password > owner.hash` はハッシュだけを書き出します。SQWD のサーバーメトリクスと Box コネクターも追加し、セキュリティアドバイザリに対応して glob、minimatch、MongoDB ドライバーを更新します。 [変更履歴](./CHANGELOG.md)。

**2.1.0 では、ビジュアルダッシュボード、テスト済み SQL データセット、AI によるデザイン支援が Grasp に加わります。** 根拠を確認できるチームダッシュボードを作成、編集、公開できます。 [Dashflows チュートリアル](./docs/how-to/dashflows-tutorials.md)。

**2.0.4 では、検証済みのレポートが返され、補足の解釈に必要な根拠がない場合の実行ステータスを修正します。** 依存関係と Gmail の MIME エンコードも更新します。 [変更履歴](./CHANGELOG.md)。

**2.0.3 では、切り替え可能なワークスペースレイアウトと、サンプルがない場合の手動インポート検証を追加します。** アカウントメニューまたは外観設定からレイアウトを切り替えられます。 [インポートと検証](./docs/how-to/import-verify.md#approve-queries-without-samples)。

**2.0.2 では、同梱の隔離レンダラーで PDF、PowerPoint、Word、Excel、CSV、PNG を作成できます。** 標準デプロイでは、選択されたネイティブロールをオンデマンドで確認します。保存済みの権限で一般的な Python と Bash を隔離実行でき、ロールごとのワーカー登録は不要です。 [設定と制限](./docs/reference/kraken-native-runtime.md#create-downloadable-documents-and-images) · [混成チームの確認](./docs/reference/kraken-native-runtime.md#trying-a-mixed-team-on-demand) · [Python とシェル](./docs/reference/kraken-native-runtime.md#run-saved-shell-and-python-workloads-offline)。

**2.0.1 では、ネイティブ数値コードを使用したバックグラウンド実行の CSV を再びダウンロードできます。** [アップグレードガイド](./docs/upgrading.md#upgrading-to-201)。

**2.0.0 では、CHROMATA によるネイティブエージェント実行を利用できます。** [アップグレードガイド](./docs/upgrading.md#upgrading-to-200).

**1.8.0 では、インスタンスの運用担当者がジョブを停止し、PostgreSQL ストレージのアップグレードの進行状況を確認できます。** [アップグレードガイド](./docs/upgrading.md#upgrading-to-180).

**1.7.17 では、コンテナの交換後も、保存したチャット、ランタイム設定、メモを PostgreSQL から復元できます。** [アップグレードガイド](./docs/upgrading.md#upgrading-to-1717).

**1.7.16 では、PostgreSQL ストレージへの移行時に未変更の同梱スキルに対して表示されていた警告を修正しました。** [アップグレードガイド](./docs/upgrading.md#upgrading-to-1716).

**1.7.15 では、PostgreSQL から空のアプリケーションディスクにインストール環境を復元できます。アップロード先には S3 互換バケットも使えます。既存環境は移行前にバックアップしてください。** [移行手順とディスク要件](./docs/upgrading.md#upgrading-to-1715).

**1.7.14 では、インストール暗号鍵の段階的なローテーションと、オペレーター設定の永続化が可能になります。** Analyst の SQL 試行回数を調整できます。[アップグレードガイド](./docs/upgrading.md#upgrading-to-1714)。

**1.7.13 では、エージェントモードの chief が専門エージェントに直接作業を委任できます。** 既定はルーターモードです。Try チャットはフローと所有者ごとにプロファイルを再利用します。監視下の環境では、実行中の作業が終わると保存済みのランタイム制限が適用されます。[エージェントモード](./docs/how-to/harness-agent-mode.md) · [アップグレードガイド](./docs/upgrading.md#upgrading-to-1713)。

**1.7.12 では、roster がエージェントランタイムの使う stdio フレーミングで接続します。** roster は 1.0 以降一度も接続できていませんでした。混在モデルの harness ごとに起動が約 60 秒速くなり（2 つある場合は約 2 分）、chief の `run_specialist` ツールが登録されます。ルーター経由のトラフィックは変わりません。ETL の開始、再開、一時停止、キャンセルが同時に行われても、キャンセル済みまたは一時停止済みの実行が動き続けたり、同じパイプラインで 2 つ目の実行が始まったりしなくなりました。[ETL](./docs/how-to/etl.md) · [アップグレードガイド](./docs/upgrading.md#upgrading-to-1712)。

**1.7.11 では、コールドスタート時にエージェントランタイムがデッドロックしなくなりました。** ランタイムの状態が `restarting` のときでも、起動時のツール一覧は拒否されなくなったため、ヘルスチェックに応答して起動を完了できます。ツール呼び出しとチャット補完は、それまで引き続き拒否されます。[#542](https://github.com/cuttlely/cuttlely/issues/542) · [アップグレードガイド](./docs/upgrading.md#upgrading-to-1711)。

**1.7.10 では、エージェントランタイムの復旧中も UI に到達できます。** イメージ、Compose、Render のヘルスチェックは `/api/v1/ping/live` を確認するようになりました。独自のゲートウェイやロードバランサーのプローブも更新してください。[ヘルスチェック](./docs/how-to/reverse-proxy.md#health-checks) · [アップグレードガイド](./docs/upgrading.md#upgrading-to-1710)。

**1.7.9 では、Harness ノードだけのチャットフローを LangSmith でトレースできます。** チャットフローの Analytics で LangSmith を有効にしてください。Tool Agent でラップする必要はありません。[LangSmith トレーシング](./docs/reference/langsmith-tracing.md)。 ETL はスキャン中もリクエストに応答し、中断したリポジトリファイルを再開できます。ローカルパスワード認証を使う新規環境では、ホスト設定から最初の所有者を作成できます。[ETL](./docs/how-to/etl.md) · [最初の所有者](./docs/how-to/sign-in.md#from-host-configuration)。

**1.7.7 では、エージェントチームのチャット間でキャンセルが影響する問題を修正しました。** あるチャットを停止しても、同じ専門エージェントを使う他のチャットは実行を続けます。[Harnesses](./docs/how-to/harnesses.md)。

**1.7.6 では、インポートしたエージェントチームの検証とローカルユーザーの管理を改善しました。** **Import & verify** は保存済みクエリの日付・期間・数値のテスト値を安全に選び、未公開の harness は最初の Publish 前に試せます。**User Management** にはパスワード再設定リンク、Disable/Reactivate、**View team access** が加わりました。保留中の招待は正しい状態で表示され、再招待せずにチームのロールを変更できます。[インポートと検証](./docs/how-to/import-verify.md) · [ユーザーとチームの管理](./docs/how-to/users-without-authkit.md)。 [モデルの費用見積もり](./docs/reference/model-list.md)には Together AI Kimi K3 の現在の標準料金を反映しました。

リリースノートの対象は **2.7.3** です。公開後は、イメージ `2.7.3` を指定するか、`cuttlely@2.7.3` をインストールできます。[公開済みの最新リリース](https://github.com/cuttlely/cuttlely/releases/latest) · [変更履歴](./CHANGELOG.md)。

**1.7.0 はセキュリティ例外リリースです。以前のバージョンからアップグレードする場合は、作業が必要です。** データベース、暗号化キー、設定をバックアップし、ブラウザー管理から締め出されないように、デプロイ前に[オペレーターの指定と復旧](./docs/how-to/instance-operator.md)を読んでください。ホストログのワンタイムコードによる申請、`CUTTLELY_INSTANCE_OPERATOR`、アクセスキーの適用が既定でオフのままであることなど、チェックリストの全体は[アップグレード時の注意](./docs/upgrading.md)（「1.7.0 security-exception upgrade」の節）と[変更履歴](./CHANGELOG.md)にあります。セットアップコードが作成するのは最初のアカウントだけで、ホスト側のローカルサインインがあらかじめオンになっている必要があります（Docker と `npx cuttlely start` は既定でオンにします）。このコードでサービスを設定したり、インスタンスオペレーターを指定したりはできません。[サインイン](./docs/how-to/sign-in.md) · [最初の 10 分](#your-first-10-minutes)。

## 目次

-   [チームが苦情を解決するところを見る](#watch-a-team-resolve-a-complaint)
-   [公開前に、すべての変更を再実行で確かめる](#replay-every-change-before-it-goes-live)
    -   [下書き、テスト、バージョン履歴](#drafts-tests-and-version-history)
-   [実際のチームのために](#made-for-real-teams)
-   [アプリを動かすエージェントチーム](#agent-teams-that-power-your-apps)
-   [アプリからチームを使う](#use-a-team-from-your-app)
-   [すべてのフローを MCP サーバーに](#every-flow-an-mcp-server)
-   [IBM watsonx Orchestrate からフローを呼び出す](#call-a-flow-from-ibm-watsonx-orchestrate)
-   [小さなコンテキストで、大きな答え](#small-context-big-answers)
-   [チームが使うツール](#tools-your-teams-use)
-   [最初の 10 分](#your-first-10-minutes)
-   [ガイド](#guides)
-   [既存のフローを持ち込む](#bring-your-existing-flows)
-   [コントリビュート](#contributing)
-   [概要とクレジット](#about-and-credits)
-   [お問い合わせ](#contact)

## チームが苦情を解決するところを見る

<a id="watch-a-team-resolve-a-complaint"></a>

<p align="center">
<a href="https://cuttlely.com/media/customer-care-demo.mp4?v=8ec56722"><img src="./website/public/media/customer-care-demo-poster.webp" alt="カスタマーケアチームの実行をナレーション付きで見る。タイトルカードには、ロゴの横で手を振る Cuttlely のマスコット、Your applications deserve agents と The open-source agent platform for applications という文言、Meet Cuttlely! というボタンが映っています。" width="880"></a>
<br>
<a href="https://cuttlely.com/media/customer-care-demo.mp4?v=8ec56722">ナレーション付きの実行を見る（78 秒、音声あり）</a>
</p>

ある顧客が、注文の遅れについて問い合わせてきます。カスタマースペシャリストがアカウントを読み、オペレーションスペシャリストが荷物が倉庫から一度も出ていないことを突き止め、オペレーションの作業が終わるとポリシースペシャリストが文書化されたポリシーを確認します。それぞれが自分のデータとツールを持っています。Harness Prime が判断、返信、アクションを、根拠とともに書きます。[Try the demo](./docs/how-to/try-the-demo.md) を使うと、このチームがあなた自身のモデルキーで開きます。

## 公開前に、すべての変更を再実行で確かめる

<a id="replay-every-change-before-it-goes-live"></a>

<a id="ab-test-every-change-before-it-goes-live"></a>
<a id="test-every-change-before-it-goes-live"></a>
<a id="ship-changes-safely-draft-compare-publish-roll-back"></a>

編集はすべて下書きに保存され、その間も Live はアプリへの応答を続けます。Publish ダイアログの Compare は、実際の質問を Live と下書きの両方に投げ、公開する前にそれぞれの答えに Same、Changed、Error のいずれかの印を付けます。passing test set（合格が必要なテストセット）をオンにすると、Publish は下書きが合格するまで待ちます。テストには最大 100 組の質問と回答のペアを使えます。

<p align="center">
<a href="https://cuttlely.com/media/products/testing.mp4?v=d1873063"><img src="./website/public/media/products/testing-poster.webp" alt="テストの実行を見る。タイトルカードには、チェックリストの付いたクリップボードと虫眼鏡を持つ Cuttlely のマスコット、その横に Cuttlely のロゴ、Testing という文字、Compare, score, then publish という一文が映っています。" width="880"></a>
<br>
<a href="https://cuttlely.com/media/products/testing.mp4?v=d1873063">テストの実行を見る（56 秒、音声あり）</a>
</p>

![Bakery helper の設定にある passing test set。Require a passing test set before Publish がオンで、データセットは Saturday hours、Pass at は 100、Mentions rye と Short answer にチェックが入っています。](./docs/images/evaluations/publish-gate-settings.png)

手順は [Compare で変更を A/B テストする](./docs/how-to/ab-testing.md) で説明しています。そのほかに何ができるかは [下書き、テスト、バージョン履歴](#drafts-tests-and-version-history) にあります。

### 下書き、テスト、バージョン履歴

<a id="drafts-tests-and-version-history"></a>

-   **下書きは Live に影響しません。** チャットフロー、エージェントフロー、ハーネス、パイプラインでは、キャンバスは下書きに保存します。API、埋め込み、共有リンク、スケジュール、Webhook、ハーネスの外部実行ルート、パイプラインのスケジュール実行は、公開するまで Live を提供し続けます。キャンバスのテストチャットは下書きを実行します。ハーネスのキャンバスチャットと Try it も同じです。パイプラインの **Preview** は下書きを実行し、ストアには書き込みません。
-   **公開する前に比較。** 最近の質問を Live と下書きの両方で実行し、それぞれの答えに Same、Changed、Error の印を付けます。
-   **実際の答えがテストになります。** [Add to test set](./docs/how-to/tests-from-answers.md) で答えを一つ追加することも、ある期間に高評価または低評価が付いた答えを、一度に最大 500 行まで新しい行として追加することもできます。
-   **下書きを採点。** テキスト、JSON、数値、モデルの各エバリュエーターが Pass、Fail、Error を判定し、Live と下書きそれぞれの合格率を出します。[評価](./docs/how-to/evaluations.md)
-   **Publish は合格を待ちます。** Passing test set のゲートは、チャットから始まるチャットフローまたはエージェントフローで使え、あなたがオンにするまではオフです。オンにすると、現在の下書きが合格するまで Publish は無効のままです。[`cuttlely check --gate`](./docs/how-to/ci-gate.md) は同じチェックを CI で実行します。
-   **すべてのバージョンが残ります。** 古いバージョンを下書きとして開くことも、Live をワンステップで前に戻すこともできます。Dev から Prod への昇格もでき、Prod のオーナーが **Promote to Live** を選んだときにだけ Live になります。
-   チャットフロー、エージェントフロー、ハーネス、パイプラインは、保存したバージョンをそれぞれ、何がだれによって変わったかとともに残します。
-   Dev と Prod は同じ GitHub リポジトリに接続します。Prod は Dev が公開したものを一覧にし、何が変わるか、どの資格情報が必要かを示し、同じ並列比較のチェックを実行できます。資格情報は各サーバーがそれぞれ持ち、受け渡されるのは名前だけです。

ゲートが対象にするのは、現在の下書きの Publish だけです。Live のロールバック、Promote from Dev、`PUT /api/v1/chatflows/:id` は、今も Live を変更します。[どれが該当するかを見る](./docs/how-to/versioning.md#require-a-passing-test-set-before-you-publish)。

チャットフロー、エージェントフロー、ハーネスでは、Publish ダイアログが最近の質問（4、10、25、50、100 件。最初は 4 が選ばれています）を Live で一度、下書きで一度実行し、両方の答えを、それぞれにかかったトークンと時間とともに並べて表示できます。**Choose questions** を使うと、代わりに保存済みの質問を手で選べます。この場合も上限は管理者が設定した件数です。**Save as dataset** はチェックを入れた質問を保存し、期待される答えは空欄のまま、Datasets で記入できます。フォーム、Webhook、スケジュールから始まるエージェントフローでは、代わりに記録された入力を同じ件数だけ再実行します。パイプラインは何が変わったかを一覧にするだけで、このチェックは実行しません。チェックが Live や下書きを変えることはなく、チャット履歴にも何も残りません。実際に投稿や書き込みを行うステップを含むフローは、それでも実行すると選ばない限りスキップされます。チャットフローまたはチャットから始まるエージェントフローでは、**Questions from** で **A dataset** を選び、エバリュエーターを選んで、passing test set をオンにします。ハーネスはその実行に限ってデータセットを採点でき、フォーム、Webhook、スケジュールから始まるものではできません。**Admin** > **Server Settings** > **Testing and Limits** で Publish のチェックをオンまたはオフにします。この切り替えは次のチェックから適用され、Publish 自体は変わりません。

![チェック後の Bakery helper の Publish ダイアログ。4 件中 1 件が異なる答え、4 件中 3 件が同じ答えです。トークンは Live 235、下書き 235。標準的な時間は Live 0.1 秒、下書き 0.1 秒。推定コストは Live、下書きともに価格なし。What time do you open on Saturday? には Changed の印があり、Live は We open at 8 AM on Saturdays、Draft は We open at 7 AM on Saturdays と答えています。Do you have gluten-free bread today? には Same の印があり、Live と Draft はどちらも No, we bake gluten-free bread only on Tuesdays と答えています。それぞれの答えに、そのトークン、0.1 秒、価格なしが表示されています。](./docs/images/versioning/publish-check-results.png)

[バージョン履歴のガイド](./docs/how-to/versioning.md) · [公開する前に最近の質問をチェックする](./docs/how-to/versioning.md#check-recent-questions-before-you-publish) · [フローを Dev から Prod へ移す](./docs/how-to/versioning.md#move-a-flow-from-dev-to-prod)

## 実際のチームのために

<a id="made-for-real-teams"></a>

ロール、チームごとの分離、サインイン、監査ログを、あなたが運用するサーバーで。

-   [ロールと権限](./docs/how-to/roles-and-permissions.md)。チーム、組み込みのロール、各ページとルートの権限キー。
-   [サインイン](./docs/how-to/sign-in.md)。最初のアカウントを作ります。チームは AuthKit なしで、ローカルユーザー（`CUTTLELY_LOCAL_USERS`）でサインインできます。AuthKit はあとからオンにでき、確認済みのメールアドレスが既存のローカルユーザーにひも付きます。
-   [AuthKit なしのユーザー](./docs/how-to/users-without-authkit.md)。ローカルユーザー、招待とリセットのリンク、組み込みの Owner、Admin、Builder、Viewer のロール、セッション。招待された人は、AuthKit の有無にかかわらず、本人あての 1 回限りの招待リンクからのみ参加できます: [ユーザーを招待する](./docs/how-to/sign-in.md#invite-people)。 有効なオーナーは他の人の承認待ちオーナー招待を取り消せます。有効なオーナーの行は読み取り専用です。
-   [監査ログ](./docs/how-to/audit-log.md)。サインイン、ロックアウト、招待、リセット、ロールの変更、ユーザーの無効化、設定の変更。
-   [サーバー設定](./docs/how-to/server-settings.md)。ホスト側で[インスタンスオペレーター](./docs/how-to/instance-operator.md)を指定すると、サインイン、データベース、ストレージなどのサービス全体の設定を **Admin** から変更できます。有効な指定がない場合、ブラウザーからのサービス管理はできません。ホストや CLI からの復旧は引き続き利用できます。[時間制限と上限](./docs/how-to/server-settings.md#time-limits-and-caps)には値の出どころが表示され、保存したエージェントチームの制限はホストの値と既定値より優先されます。実行時の設定は再起動なしで適用されます。対象は Testing and Limits、セキュリティの上限、招待とリセットの有効期限、SMTP のホスト、ポート、secure フラグ、ユーザー、`SENDER_EMAIL`、招待の送り方、設定履歴の上限、`CUTTLELY_AUDIT_RETENTION_DAYS` です。環境変数だけで設定する値（シークレット、`PORT`、データフォルダー、SMTP のパスワードなど）は、Set か Not set だけが表示されます。一覧は [起動オプション](./docs/reference/startup-options.md) にあります。

## アプリを動かすエージェントチーム

<a id="agent-teams-that-power-your-apps"></a>

アプリに、単一のプロンプトではなくチームを。エージェントチームとは、リーダー役のエージェントとスペシャリストたちの集まりです。Cuttlely では、エージェントチームを harness（ハーネス）と呼びます。リーダーの Harness Prime は質問を読み、いくつかの部分に分け、それぞれを適切なスペシャリストに送り、一つの答えを書きます。スペシャリストはそれぞれ、自分のモデル、ツール、プレイブック、データを持てます。チャットフローはチーム全体を名前で呼び出すので、アプリ、共有リンク、ウェブサイトの埋め込みからチームに届きます。アプリは API でチームに質問を送り、調べ上げた一つの答え、グラフ、またはアクションを受け取ります。[ハーネスのガイド](./docs/how-to/harnesses.md)

-   **アナリスト**（The Analyst）は、専用のデータベースを持つスペシャリストです。テーブルを作り、行を追加し、それについての質問に実際の数字で答えます。Cuttlely 自身のテーブルは決して読みません。長い結果はページに分けて返ります。1 つのハーネスに複数のアナリストを置くこともでき、それぞれが自分のデータベースを持ちます。Harness Prime は質問ごとに、合うアナリストに送ります。`CUTTLELY_ANALYST=auto` でオンにします。[アナリストのガイド](./docs/how-to/analyst.md)

![データベースについて質問したあとのキャンバスチャット（ダークテーマ）。Run カードには Harness Prime sent work to analyst とあり、analyst の行には done、OpenAI gpt-5.6-luna、3 tools と表示されています。答えはタイトルとステータスの表で、draft agenda が open、send invites が open です。](./docs/images/harnesses/canvas-chat-analyst.png)

## アプリからチームを使う

<a id="use-a-team-from-your-app"></a>

[アクセスキーの適用を有効にした後](./docs/reference/access-keys.md)、**Access Keys** でプリンシパルを作成し、チャットフローと参照するハーネスを許可します。`predict` と `harness:run` のスコープを選び、**API Endpoint** でフローを非公開にします。新しいキーにはリソースへの権限がありません。

`INBOUND_ACCESS_V2` は既定で `off` です。有効化の前に復元したバックアップで移行を確認し、`shadow` で判定を比較してください。既存のキーはローテーションせずに使い続けられます。SDK 用とフロー用のキーは **Access Keys** の同じ一覧で管理し、プロバイダー認証情報と公開共有リンクは別のままです。

```bash
curl -s http://localhost:43117/api/v1/prediction/<chatflow-id> \
  -H "Authorization: Bearer $CUTTLELY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"question": "How much are two croissants and a sourdough loaf, and can I pick them up on Monday?"}' \
  | jq '{text, agents: [.agents[] | {name, task}]}'
```

```json
{
    "text": "Two croissants and a sourdough loaf cost $14.00. However, you cannot pick them up on Monday because the bakery is closed; pick up is possible Tuesday to Sunday from 7:00 to 15:00.",
    "agents": [
        {
            "name": "baker",
            "task": "How much are two croissants and a sourdough loaf?"
        },
        {
            "name": "orders",
            "task": "Can I pick up two croissants and a sourdough loaf on Monday?"
        }
    ]
}
```

Harness Prime が質問を分けました。`baker` が注文の値段を出し、`orders` が受け取りの日を確認しています。完全なレスポンスには、トークン、時間、ソース、チームが作った画像も含まれます。そのほかは [API ガイド](./docs/api.md) にあります。API キー、ストリーミング、会話のメモリー、ファイルのアップロード、エラー、そしてキーを自分のサーバーに置いたままにできる、実行可能なサンプルのウェブアプリです。時間のかかるターンは、同じキーで `POST /api/v1/harnesses/<name>/runs/async` からバックグラウンドで開始し、答えを後で取得できます。ハーネスは cron のスケジュールで実行することもできます：[API キーでアプリから実行する](./docs/how-to/harnesses.md#run-it-from-your-app-with-an-api-key)、[スケジュールで実行する](./docs/how-to/harnesses.md#run-it-on-a-schedule)。リファレンス：[ハーネスの Prediction API](./docs/how-to/harnesses.md#prediction-api) と [チャットフローからハーネスを呼び出す](./docs/how-to/harnesses.md#call-the-harness-from-a-chatflow)。

[キーの作成と管理](./docs/how-to/access-keys.md)。[アクセスキーの制御と制限](./docs/reference/access-keys.md)。

## すべてのフローを MCP サーバーに

<a id="every-flow-an-mcp-server"></a>

ほかのエージェントが、あなたの Live のフローを MCP で呼び出せます。編集内容は公開するまで下書きに残り、何が変わったかは先に並べて再実行して確かめられます。

-   **オンにするまでオフ。** フローの **MCP Server** をオンにすると、Streamable HTTP のエンドポイント（`/api/v1/mcp/<flow id>`）とベアラートークンが発行されます。
-   **Live（公開済み）のフローのみ。1 つのフローが 1 回のツール呼び出しです。** 呼び出しは公開済みのバージョンを実行し、下書きを実行することはなく、前の呼び出しを覚えていません。フローの Rate Limit が適用され、1 MB を超えるリクエスト本文は拒否されます。
-   **mcp-remote 経由の MCP クライアント。** MCP サーバーをローカルコマンドとして起動するクライアントは `npx mcp-remote $CUTTLELY_URL/api/v1/mcp/<flow id> --header "Authorization: Bearer <MCP token>"` で接続します。[mcp-remote で接続する](./docs/api.md#connect-with-mcp-remote)

[MCP エンドポイントのリファレンス](./docs/api.md#mcp-endpoint)

## IBM watsonx Orchestrate からフローを呼び出す

<a id="call-a-flow-from-ibm-watsonx-orchestrate"></a>

公開済みのチャットフローを外部エージェントとして登録すると、Orchestrate のネイティブエージェントがコラボレーターとして質問を渡します。フローは非公開にし、予測アクセスを許可したキーを使います。適用がオフの間は従来のキーのひも付けが必要です。フローをリモート MCP ツールキットとして取り込む手順も文書化されています。[Orchestrate からチャットフローを呼び出す](./docs/how-to/orchestrate.md) · [チャットフローを Orchestrate のツールキットとして使う](./docs/how-to/orchestrate-mcp.md)

## 小さなコンテキストで、大きな答え

<a id="small-context-big-answers"></a>

長いチャット、大きなテーブル、長いルールブックがあっても、プロンプトが長くなるとは限りません。各エージェントは自分の仕事に必要なものだけを見て、どの実行も使ったトークンを示します。

-   **スペシャリストには、それぞれの仕事を。** よくあるやり方では、すべてのエージェントにチャット全体を渡します。Harness Prime は各スペシャリストに、それだけで完結するタスクを、直近のやり取りの短い要約とともに書きます。
-   **データはデータベースに置いたまま。** よくあるやり方では、クエリの結果をプロンプトに貼り付けます。アナリストが返すのは 1 ページ分の行です。「もっと見せて」と頼めば次のページが出ます。前のページは次のプロンプトに入りません。
-   **チェックしたテーブルだけ。** よくあるやり方では、データベースのスキーマ全体をプロンプトに貼り付けます。URL で接続したデータベースでは、PostgreSQL MCP ノードの **Tables and views** でテーブルやビューにチェックを入れると、アナリストのプロンプトにはそれぞれについて列名付きの 1 行だけが入ります。`describe` ツールは、アナリストが必要なときに、1 つのテーブルの列、キー、テキスト値のサンプルを返します。社内のベンチマークでは、架空のベーカリーのデータベースで 20 のテーブルとビューのうち 6 つにチェックを入れると、アナリストのプロンプトは 2,562 トークンから 663 トークンになりました。`scripts/analyst-schema-tokens.mjs` で再実行できます。リストの下の **Rules** ボックスには、どのビューがどの質問に答えるかなど、そのアナリスト向けの独自の指示を 2,000 文字まで書けます。Rules はモデルへの指示であり、チェックしたテーブルを広げたり書き込みを許可したりはできません。[独自のルールを書く](./docs/how-to/analyst.md#write-your-own-rules)。
-   **ルールは必要なときに読み込みます。** よくあるやり方では、すべての指示を一つの巨大なシステムプロンプトに入れます。長いルールはプレイブックに入れます。スペシャリストは、質問に必要なときにだけそれを開きます。
-   **短い引き継ぎ。** よくあるやり方では、最終的な答えを書くプロンプトに文書全体を貼り付けます。Harness Prime が読むのは、各スペシャリストの答えのうち上限を設けた一部分で、ソースの名前と短い抜粋が付きます。文書はレスポンスでアプリに返ります。
-   **すべてのトークンが見えます。** Run カードには、入力と出力のトークン、モデルが報告する場合はキャッシュされたトークン、各ステップにかかった時間が出ます。API のレスポンスにも同じ数字が入ります。Publish のチェックでは、Live と下書きを、それぞれが使ったトークンと時間とともに並べて表示します。

[Cuttlely がコンテキストを小さく保つ仕組み](./docs/how-to/context-and-tokens.md)

## チームが使うツール

<a id="tools-your-teams-use"></a>

### ナレッジパイプライン（ETL）：自分のデータからの答え

ファイル、CSV、コードリポジトリを読み込み、クリーニングして分割し、埋め込みを作って検索用に保存します。実行のたびに埋め込むのは変わった部分だけで、スケジュールで動かすこともでき、ローカルの埋め込みならプロバイダーのキーは要りません。チームとチャットフローは **ETL Retriever** で結果を検索します。[ETL のガイド](./docs/how-to/etl.md)

![実行後の Outdoor Catalog。Run カードには succeeded とあり、33 embedded、0 errors です。](./docs/images/etl/etl-run-done.png)

### チャットフロー：そのまま出せる一つのアシスタント

チャットモデル、答えるエージェントまたはチェーン、メモリー、ツールを一つのキャンバスに。チャットフローにはそれぞれ Prediction API、ウェブサイト用の埋め込み、共有できるリンクが付きます。**Harness** カードを置いたチャットフローなら、それらの後ろにチーム全体を置けます。[キャンバスのガイド](./docs/how-to/canvas.md)

![最初に保存したあとの同じチャットフロー（ダークテーマ）。ヘッダーには Draft, not live yet とあります。右側でテストチャットが開いていて、What is 18 times 24? に電卓のチップ付きで 18 times 24 is 432 と答えています。](./docs/images/canvas/build-with-ai-chat.png)

### エージェントフロー：ステップごとに進むワークフロー

ステップごとに実行され、チャットメッセージ、フォーム、Webhook、スケジュールから始められるワークフローです。カードを選ぶと、サイドパネルに設定が開きます。[キャンバスのガイド](./docs/how-to/canvas.md#workflows)

![ダークテーマの Bakery greeting ワークフロー。Start が Reply につながっています。Reply カードが選ばれていて、その Message フィールド（Welcome to the bakery! Ask me about today's bread.）が、キャンバスの右側にドッキングしたサイドパネルに表示されています。](./docs/images/canvas/canvas-workflow-panel.png)

### どこにでも組み込み済み

-   **すべてのキャンバスに Build with AI。** チーム、アシスタント、パイプライン、ワークフローを言葉で説明すると、最初のバージョンがキャンバスに置かれます。すべての部品と接続は、その前にチェックされます。組み立てに使うモデルは、あなた自身の資格情報の一つです。[チームを作る](./docs/how-to/harnesses.md#build-a-team-with-ai)、[チャットフローを作る](./docs/how-to/canvas.md#build-a-chatflow-with-ai)、[パイプラインを作る](./docs/how-to/etl.md#build-a-pipeline-with-ai)
-   **エージェントランタイムを同梱。** スペシャリストは、Cuttlely に同梱されて一緒に起動するエージェントランタイムで、同じサーバー上で動きます。追加でインストールしたりホストしたりするものはありません。[ハーネスのガイド](./docs/how-to/harnesses.md#agent-runtime-health)

## 最初の 10 分

<a id="your-first-10-minutes"></a>
<a id="chat-with-a-team-in-minutes"></a>

[Grasp のビジュアルキャンバス](./docs/how-to/dashflows.md#design-on-the-canvas)には、質問の入力欄とグラフの一覧があります。Dashflows は既定で有効です。管理者は **Server Settings → Advanced** で設定できます。明示的に無効にした設定は維持されます。

必要なのは Docker、モデルキー一つ、練習用データセットのための読み取り専用 PostgreSQL 接続です。モデルの手順では OpenAI を使います。**Credentials** に一覧されているチャットモデルのプロバイダーなら、どれも同じように使えます。PostgreSQL がまだない場合は、手順 5 で架空のカスタマーケアチームを開きます。そちらに必要なのはモデルキーだけです。コードを書く必要はありません。

1. Cuttlely を入手して起動します。

    ```bash
    git clone https://github.com/cuttlely/cuttlely.git
    cd cuttlely
    docker compose up -d
    ```

    Compose は公開されている Cuttlely のイメージを取得します。取得できない場合は、代わりにチェックアウトからイメージをビルドします。初回は数分かかり、長いビルドステップでは 4 つのうち何番目かが表示されます。`docker compose ps` は Cuttlely の準備ができるまで `(health: starting)`、できると `(healthy)` と表示します。早めに [http://localhost:43117](http://localhost:43117) を開くと **Cuttlely is starting** のページが表示され、準備ができると自動で Cuttlely が開きます。

    Node 20+ と Docker があれば、クローンは省けます。`npx cuttlely start` がイメージを取得して実行します。

    ```bash
    npx cuttlely start
    ```

    これで `ghcr.io/cuttlely/cuttlely` を取得し、準備ができると [http://localhost:43117](http://localhost:43117) を開きます。`stop`、`status`、`logs`、`upgrade` は [npm でインストールする](./docs/how-to/docker.md#install-with-npm) にあります。

    Docker がない場合は、Node 24 で [ソースからビルドする](./docs/how-to/from-source.md) こともできます（`.nvmrc` は 24.15.0 に固定しています）。

2. 起動すると、サーバーが一回限りのセットアップリンクとセットアップコードを出力します。このコードが作成するのは最初のアカウントだけで、ホスト側のローカルサインインがあらかじめオンになっている必要があります。Docker と `npx cuttlely start` は既定でオンにします。次のコマンドでコードを表示します。

    ```bash
    docker compose logs cuttlely | grep "Setup code"
    ```

    `npx cuttlely start` で起動しましたか？代わりに `npx cuttlely logs` を実行してください。セットアップコードの有効期限を含め、サーバーログの時刻は UTC です。

    まだ何も出ませんか？まだ起動中です。数秒後にもう一度コマンドを実行してください。ホスト側でサインインがオンになっていない場合は、[サインイン](./docs/how-to/sign-in.md)を参照してください。

3. リンクを開いてアカウントを作ります。パスワードは 8 文字以上で、小文字、大文字、数字、記号をそれぞれ含める必要があります。サインインした状態で **Chatflows** が開きます。これで作成されるのは最初のアカウントだけで、インスタンスオペレーターは指定されません。オペレーターの CLAIM は後で別の手順として行います：[インスタンスオペレーターを指定する](./docs/how-to/instance-operator.md)。
4. **Grasp → Open Dashflows** を開きます。ワークスペースのデータソースで[契約更新ダッシュボードの合計を確認](./docs/how-to/dashflows-tutorials.md#check-the-renewal-total)するか、[サンプルのスプレッドシート](./docs/how-to/dashflows-tutorials.md#try-the-sample-file)を使います。SQL で地域別の例を再現するには、[5 件の商談を使った演習](./docs/how-to/dashflows-tutorials.md#prepare-the-practice-dataset)に進みます。
5. PostgreSQL がまだない場合はデモを試します。**Chatflows** に **Try the demo** カードが表示されています。**Add a model key** を選び、**OpenAI API** を選んで名前を付け、キーを貼り付けて **Add** を選びます。キーは暗号化して保存されます。次に **Try the demo** を選ぶと、用意されたカスタマーケアチームがチャットを開いた状態で開きます。最初のスターター質問（エスプレッソマシンの配送遅れについての苦情）を選びます。Run カードには、Harness Prime がカスタマーとオペレーションのスペシャリストに作業を送り、続いてポリシースペシャリストに送る様子が表示され、答えには判断、顧客への返信、アクション、根拠が書かれています。データはすべて架空のものです。各ステップと、同じカードにあるパン屋のクイックスタートは [Try the demo](./docs/how-to/try-the-demo.md) で説明しています。

    ![最初のスターター質問のあとのカスタマーケアチームのチャット。Run カードには、Harness Prime が customer、operations、policy の順に作業を送り、どれも done になったことが表示されています。判断では、遅れは Larkfield Home の責任とされ、送料の返金、2026-10-08 に届く Express での再発送、リコール、ストアクレジット、Customer Care Lead からの電話が示されています。](./docs/images/try-the-demo/customer-care-run.png)

6. 自分のチームを作ります。**Harness · Agent Team** を開き、**New agent team** を選び、続いて **Build with AI**（きらめきのボタン）を選びます。**Chat model that builds** には、あなたのモデルとキーがすでに選ばれています。例を一つ選んで **Build** を選び、チャットを開いてスターター質問を選びます。
7. 次回からは、[http://localhost:43117/signin](http://localhost:43117/signin) で **Sign in** からサインインします。

次は、[チームの後ろにパイプラインを置く](./docs/how-to/etl.md)、[スペシャリストに専用のテーブルを持たせる](./docs/how-to/analyst.md)、[チャットフローを公開する](./docs/how-to/canvas.md#build-a-chatflow-with-ai) に進みましょう。Docker の設定、ボリューム、アップグレードは [Docker](./docs/how-to/docker.md) にあります。コードを変更するには [ソースからビルドして開発サーバーを動かす](./docs/how-to/from-source.md) を参照してください。

## ガイド

<a id="guides"></a>

-   [Docker](./docs/how-to/docker.md)。SQLite を使い、一つのコンテナで Cuttlely をインストールして動かします。`npx cuttlely` も同じイメージを起動します。
-   [ソースからビルドして開発サーバーを動かす](./docs/how-to/from-source.md)。Cuttlely を自分でビルドして動かし、ライブリロードでコードを変更します。
-   [ハーネス](./docs/how-to/harnesses.md)。エージェントチームを作り、試し、チャットフローから呼び出します。
-   1.8.0 以前のインストールを CHROMATA へ移します。それらのリリースは Hermes Agent Runtime を使います。Cuttlely 2.0.0 以降はすでに CHROMATA を使います。[CHROMATA の互換性ガイド](./docs/reference/kraken-native-runtime.md)。
-   [コンテキストとトークン](./docs/how-to/context-and-tokens.md)。チームが各プロンプトを目の前の仕事だけに絞る仕組みと、実行が使ったトークンを確認できる場所。
-   [アナリストモード](./docs/how-to/analyst.md)。スペシャリストに専用のデータベースを持たせます。
-   [ETL](./docs/how-to/etl.md)。自分のデータを読み込み、埋め込み、検索します。
-   [キャンバスのカード](./docs/how-to/canvas.md)。チャットフロー、エージェントフロー、Build with AI。
-   [バージョン履歴](./docs/how-to/versioning.md)。下書き、Publish のチェック、復元、Dev から Prod へ。
-   [評価](./docs/how-to/evaluations.md)。テストセットを作り、答えを採点し、合格するまで Publish を待たせます。
-   [実際の答えをテストにする](./docs/how-to/tests-from-answers.md)。評価の付いた答えを一つ、またはある期間の答えをまとめて、テストセットの行として保存します。
-   [答えが変わったらビルドを失敗させる](./docs/how-to/ci-gate.md)。`cuttlely check` でパイプラインから Publish のチェックを実行します。
-   [チャットを共有・埋め込みする](./docs/how-to/share-and-embed.md)。公開リンクやウェブサイト上のチャットを、あなたの Cuttlely サーバーから提供します。
-   [自分のウェブアプリで API を使う](./docs/api.md)。自分のサイトやアプリからフローを呼び出します。実行可能なサンプル付きです。
-   [Render](./docs/how-to/render.md)。Postgres を使ったホスト型のインストール。

ソースからの実行や API リファレンスを含む完全なドキュメントは [docs/README.md](./docs/README.md) にあります。

## 既存のフローを持ち込む

<a id="bring-your-existing-flows"></a>

ほかのツールで作ったフローがありますか？**Chatflows** の **Import** メニューはエクスポートをチェックし、適切なキャンバスで 1 フローずつ開きます。認証情報は選び直します。何が引き継がれ、何がまだサポートされていないかは [既存のフローを持ち込む](./docs/bring-your-flows.md) にあります。

## コントリビュート

<a id="contributing"></a>

[CONTRIBUTING.md](./CONTRIBUTING.md) と [ソースからビルドして開発サーバーを動かす](./docs/how-to/from-source.md) を参照してください。プルリクエストの前に、Node 24 で `pnpm verify` を実行してください。[マージ時のチェックと Markdown のみの変更の簡易検証](./CONTRIBUTING.md#verify-before-a-pull-request)も参照してください。セキュリティの報告は [SECURITY.md](./SECURITY.md) へ。モジュールの境界マップは [ARCHITECTURE.md](./ARCHITECTURE.md) にあります。

## 概要とクレジット

<a id="about-and-credits"></a>

Cuttlely は Apache 2.0 のオープンソースです。各リリースでの変更は [変更履歴](./CHANGELOG.md) に、どのバージョンに修正が提供されるかは [リリースとサポート](./docs/releases.md) にあります。1.3.1 には 1.3.0 までのバージョン向けのセキュリティ修正が 2 件含まれます：[GHSA-2v98-33pc-jj6f](https://github.com/cuttlely/cuttlely/security/advisories/GHSA-2v98-33pc-jj6f) と [GHSA-4p9j-8j59-gwr7](https://github.com/cuttlely/cuttlely/security/advisories/GHSA-4p9j-8j59-gwr7)。ライセンス本文は [LICENSE.md](./LICENSE.md)、帰属表示は [NOTICE](./NOTICE) にあります。

Cuttlely には、Flowise、React Flow のオープンソースの成果が含まれています。各プロジェクトのライセンスとリンクは [CREDITS.md](./CREDITS.md) にあります。

## お問い合わせ

<a id="contact"></a>

質問、パートナーシップ、取材のご依頼は [info@cuttlely.com](mailto:info@cuttlely.com) へ。バグや機能のアイデアは [issues](https://github.com/cuttlely/cuttlely/issues) へ、脆弱性は [SECURITY.md](./SECURITY.md) の手順でお知らせください。
