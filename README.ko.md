[English](./README.md) | [日本語](./README.ja.md) | 한국어 | [繁體中文](./i18n/README-TW.md) | [简体中文](./i18n/README-ZH.md)

<p align="center">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="./assets/brand/readme/cuttlely-readme-header-dark.png">
<img src="./assets/brand/readme/cuttlely-readme-header-light.png" alt="Cuttlely. 에이전트 애플리케이션을 위한 네이티브 플랫폼. Powered by Chromata." width="880">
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

Chromata는 Cuttlely 2.0.0 이후의 기반이 되는 확장 가능한 네이티브 에이전트 하네스입니다. Cuttlely 1.8.0 이전은 [cuttlely-hermes](https://github.com/cuttlely/cuttlely-hermes) 저장소의 Hermes Agent Runtime을 사용합니다. Chromata는 Cuttlely 서버를 통해 모델, 전문가, 도구, 영속 대화 상태를 조율합니다. [Chromata](./docs/reference/chromata-architecture.md).

## 명령 하나로 셀프 호스팅

Node.js **20 이상**과 **설치되어 실행 중인 Docker**가 필요합니다.

```bash
npx cuttlely@latest start
```

[http://localhost:43117](http://localhost:43117)을 엽니다. npm CLI는 같은 버전의 Docker 이미지를 실행합니다. 데이터는 `cuttlely-data` 볼륨에 저장되며 컨테이너 안의 경로는 `/var/cuttlely`입니다. `npx cuttlely@latest logs`를 실행하고 일회용 설정 링크를 열어 이름, 이메일, 비밀번호를 입력하면 첫 계정이 만들어집니다. 중지하려면 `npx cuttlely@latest stop`을 실행하세요. 같은 `start` 명령을 다시 실행하면 저장된 데이터로 재개합니다. 비밀번호 해시(`hash-password > owner.hash`)로 첫 소유자를 설정하는 방법은 아래 설정 안내를 참고하세요.

[설정 안내 및 컨테이너 실행 방법(영문)](./docs/how-to/self-host.md) · [GRASP 영업 대시보드 체험(영문)](./docs/how-to/grasp-sales-demo.md)

### 개발자용 CLI 미리 보기

터미널에서 플로우를 실행하고 응답을 스트리밍하거나 Chromata Harness의 실행 과정을 추적할 수 있습니다. 2.4부터 `cuttlely project setup --out studio`를 실행하면 코딩 에이전트용 예제, 스키마, 가이드가 생성됩니다. 권한이 있는 에이전트는 승인된 모델, 도구 및 데이터 소스로 [새 프로젝트를 만들 수 있습니다](./docs/how-to/developer-cli.md#create-a-project-from-scratch). [프로젝트 실습](./docs/how-to/developer-cli.md#check-and-deploy-an-existing-project)에서는 기존 비공개 Chatflow와 Harness, 팀 Dashflow를 대상으로 승인된 모델과 데이터 소스 확인, 초안 테스트, 수정, 검증 후 배포를 다룹니다. 별도의 [Agentflow 튜토리얼](./docs/how-to/developer-cli.md#verify-a-private-agentflow-separately)은 고정된 Direct Reply로 시작합니다.

원격 편집에는 호환되는 서버와 권한 범위가 지정된 키가 필요합니다. 게시하려면 PostgreSQL과 통과한 검사 결과, 별도의 릴리스 키가 필요합니다. 위에서 소개한 런처는 계속 안정 버전을 사용합니다.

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

Cuttlely는 서로 연결된 다섯 기술 영역을 하나로 통합합니다. 애플리케이션의 요구 사항에 맞게 기능을 구성하세요. 각 동작은 실행 순서를 뜻하지 않습니다. [브랜드 아키텍처와 제품별 제공 상태](./docs/reference/brand-architecture.md). 아래 명령은 현재 안정 버전을 설치합니다. Cuttlely는 Apache-2.0 라이선스의 오픈소스입니다.

Cuttlely에서는 AI 에이전트 팀을 시각적으로 만들고, 각 에이전트는 필요한 컨텍스트만 받으므로 게시하기 전에 모든 실행이 무엇을 쓰고 비용이 얼마인지 확인할 수 있습니다. 무엇이든 바뀌기 전에 실제 질문을 Live와 초안에서 나란히 다시 실행해 보세요.

```bash
npx cuttlely start
```

Node 20+ 및 Docker

[10분 만에 시작하기](https://cuttlely.com/quickstart/) · [GitHub에서 스타 주기](https://github.com/cuttlely/cuttlely) · [이미 플로우가 있나요? 가져오세요](https://cuttlely.com/flowise/)

**2.7.3은 입문 가이드와 동영상, 선택적으로 켜는 대시보드 필터, PostgreSQL 코디네이터 자동 복구를 추가합니다.** 짧은 [작업별 가이드](./docs/how-to/README.md#task-guides), [첫 사용 튜토리얼](./docs/how-to/README.md#tutorials), **Help → Tutorials**에서도 열 수 있는 [자막이 포함된 안내 영상](./docs/how-to/README.md#video-walkthroughs)을 확인하세요. 작업별 탐색 메뉴, 설치 방법별 설정 안내, 검색 가능한 노드 추천, 바로 실행할 수 있는 캔버스 예제로 시작하기 쉬워졌습니다. SQL 데이터세트와 Query Lab은 테이블 접근과 다음 단계를 안내하며, Dashflows는 대시보드 템플릿과 간소화된 카드 설정을 제공합니다. PostgreSQL 코디네이터 연결이 끊기면 Cuttlely는 [데이터베이스에 다시 연결할 수 있을 때 재시작](./docs/how-to/postgres-side-stores.md#coordinator-connection-health)합니다. 로그인한 팀 열람자는 [허용된 필터를 변경](./docs/reference/dashflows.md#let-readers-change-filters)할 수 있으며 공개 링크는 고정된 상태를 유지합니다. [스키마를 반영한 카드 설정](./docs/reference/dashflows.md#build-with-a-wizard-a-visual-measure-or-sql)에서 테스트된 소스를 검색하고 정확한 숫자 매개변수를 입력할 수 있습니다. Version History 복사를 재개하기 전에 [GitHub 복사 충돌을 검토](./docs/how-to/versioning.md#review-version-file-changes)할 수 있습니다. [셀프서비스 갱신 평가](./docs/how-to/enterprise-evaluation.md)를 실행하고 [기능 성숙도](./docs/reference/capability-maturity.md)를 확인하세요. [모델 카탈로그](./docs/reference/model-list.md)는 Claude Opus 5.6과 Sonnet 5.6, 갱신된 OpenRouter 가격과 적응형 사고 지원을 추가합니다. [기타 수정 사항과 보안 업데이트](./CHANGELOG.md)에는 Vertex AI의 글로벌 엔드포인트와 네 가지 종속 패키지가 포함됩니다.

**2.7.2에서는 Query Lab과 대시보드 수명 주기 기능을 확장합니다.** Query Lab에서 [BigQuery 또는 Databricks에 연결](./docs/how-to/query-lab.md#connect-snowflake-salesforce-bigquery-or-databricks)할 수 있지만, 두 소스의 실제 환경 검증은 아직 남아 있습니다. Query Lab을 더 쉽게 찾고 매핑, 범위와 저장 절차를 이해할 수 있습니다. [대시보드를 보관하고 복원하거나 보관 후 영구 삭제](./docs/how-to/dashflows.md#archive-restore-and-permanently-delete-a-dashboard)할 수 있습니다. Studio나 [CLI](./docs/how-to/developer-cli.md#archive-restore-and-delete-a-dashboard)에서 실행하세요. 저장된 하네스 캔버스의 [Settings에서 Schedule을 열 수 있습니다](./docs/how-to/harnesses.md#run-it-on-a-schedule). [고정 쿼리 일괄 테스트](./docs/how-to/pinned-queries.md#testing-all-pinned-queries-in-a-harness)는 PostgreSQL에서 테스트하기 전에 저장된 Harness Prime 모델에 누락된 날짜, 숫자와 불리언 샘플을 요청할 수 있습니다.

**2.7.1에서는 PostgreSQL 연결로 대시보드를 만들 수 있습니다.** 테이블과 집계 방식을 선택해 [비공개 초안](./docs/how-to/dashflows.md#build-from-postgresql)을 저장하세요. Query Lab은 [작업 공간별로 모델을 설정](./docs/how-to/server-settings.md#query-lab-assistant)하거나 AI 없이 테이블을 살펴볼 수 있습니다.

**2.7.0에서는 Query Lab에서 지표를 승인하고 결과를 검증할 수 있습니다.** 매출 기준을 정하고 예시 주문으로 저장된 PostgreSQL 쿼리를 검증한 뒤 비공개 대시보드에서 수치의 출처를 확인하세요. 담당 에이전트는 선택한 Snowflake 테이블과 Salesforce 개체도 읽을 수 있습니다. [주문 세 건으로 실습하기](./docs/how-to/query-lab.md#test-a-revenue-total) · [CLI에서 계약 검토하기](./docs/how-to/developer-cli.md#review-a-query-lab-contract-in-git).

**2.6.0에서는 Query Lab과 고정 쿼리 일괄 테스트를 추가했습니다.** Harness Studio에서 Query Lab을 켜면 실시간 PostgreSQL 카탈로그를 살펴보고, 테이블과 뷰를 각 스페셜리스트에 매핑하며, 적용하고 저장하기 전에 범위가 제한된 모델 제안을 요청할 수 있습니다. 테스트되지 않은 고정 쿼리를 한 번에 테스트하고, Dashflows의 정리된 저장된 쿼리 팔레트를 사용할 수 있습니다. [Query Lab](./docs/how-to/query-lab.md) · [고정 쿼리](./docs/how-to/pinned-queries.md) · [Dashflows](./docs/how-to/dashflows.md)를 참조하세요.

**2.5.7에서는 Dashflows에 저장된 쿼리 팔레트와 인플레이스 편집 인스펙터를 추가했습니다.** 테스트된 하네스 쿼리를 미니 미리보기, 전체 카탈로그 즉시 검색, 준비된 쿼리 우선 정렬, 크기 조절 및 확장이 가능한 컴포넌트 레일로 탐색하고, Visual Studio에서 드래그하거나 클릭해 사전 바인딩된 카드를 배치하고 편집할 수 있습니다. [Dashflows](./docs/how-to/dashflows.md)를 참조하세요.

**2.5.6에서는 Dashflows에 요약에서 상세 카드로 이동하는 드릴다운을 추가했습니다.** 같은 대시보드의 막대, 도넛, 추세, 누적 또는 테이블 카드를 클릭해 상세 테이블 카드의 일치 행을 확인할 수 있으며, 12월 21일 모델 카탈로그 업데이트도 포함됩니다. [Dashflows](./docs/how-to/dashflows.md)를 참고하세요.

**2.5.5에서는 게시된 대시보드와 공개 대시보드 링크가 읽기 보기로 열립니다.** 읽기 보기에서는 도넛 차트 범례가 스크롤 없이 모든 항목을 보여 주고, 추세선 차트가 더 높게 표시됩니다. [Dashflows](./docs/how-to/dashflows.md)를 참고하세요.

**2.5.4에서는 공개 채팅플로와 웹사이트 임베드를 비밀번호로 보호할 수 있습니다.** Dashflows는 최대 24페이지, 카드 72개까지 담을 수 있으며, 테이블 전체 검색과 필터, [관련 대시보드 링크](./docs/how-to/dashflows.md)를 지원합니다.

**2.5.3에서는 공개 Dashflow 링크를 비밀번호로 보호할 수 있습니다.** 방문자는 비밀번호로 링크를 잠금 해제하며, 소스 테이블은 페이지당 100행씩 [이전 및 다음](./docs/how-to/dashflows.md#public-dashboard-links)으로 표시합니다.

**2.5.2에서는 운영자가 GitHub에서 사라진 파일을 검토할 수 있습니다.** 내부 버전 기록을 유지하면서 [플로 파일을 복구](./docs/how-to/versioning.md#review-missing-github-files)할 수 있습니다.

**2.5.1에서는 CLI 로그인 시 연결된 Harness를 미리 확인합니다.** [코딩 에이전트를 연결](./docs/how-to/cli-coding-agents.md)하고 사용 가능한 프로젝트를 선택하세요.

**2.5.0에서는 Studio 계정으로 CLI에 로그인할 수 있습니다.** [터미널을 연결](./docs/how-to/connect-cli.md)하고 워크스페이스와 프로젝트를 선택하세요. 기본값은 읽기 전용이며 필요한 경우 초안 편집을 허용할 수 있습니다.

**2.4.0에서는 CLI로 에이전트 팀, 채팅, 대시보드를 만들 수 있습니다.** [CLI 시작 가이드](./docs/how-to/cli-primer.md)를 따라 JSON을 편집하고 로컬에서 검증한 다음, 권한 범위가 제한된 키로 비공개 초안을 만드세요.

**2.3.1에서는 Grasp 근거 패널에 통화 기호와 함께 전체 금액을 표시합니다.** 카드에서는 간략한 금액을 보고 패널에서는 센트 단위까지 확인할 수 있습니다. **Display formatting**에서 쿼리를 다시 실행하지 않고 필드 표시 형식을 조정하세요.

**2.3.0에서는 Grasp 대시보드에서 회의 요약을 만들 수 있습니다.** 갱신 위험, 이탈, 후속 조치를 검토하고 각 수치의 근거를 확인하세요.

**2.2.1에서는 Grasp 근거 패널이 캔버스 뒤에 가려지는 문제를 해결합니다.** 차트의 계산식과 원본 행을 확인할 수 있습니다.

**2.2.0에서는 Grasp에 시각적 캔버스가 추가됩니다.** 차트를 끌어다 놓고 질문하세요. 수치를 확인하고 변경 사항을 취소하거나 공유 대상을 선택할 수 있습니다.

**2.1.5에서는 Dashflows에서 카드를 추가할 때 같은 단계를 반복하던 문제를 해결합니다.** 원하는 차트를 한 번만 설명하면 승인된 데이터로 미리 보고 대시보드에 추가할 수 있습니다.

**2.1.4에서는 이탈 및 갱신 보고서 작성 안내와 새롭게 구성한 작업 공간을 제공합니다.** 작업별로 도구를 찾고 SQWD에서 서비스 상태를 확인하며 저장이 중단된 대시보드를 복구할 수 있습니다.

**2.1.3에서는 Grasp로 스프레드시트 대시보드를 만들고 계약 갱신 위험을 검토할 수 있습니다.** 질문을 입력하거나 파일을 가져온 뒤 위험 신호의 근거가 되는 거래를 확인하고 대시보드를 자연어로 수정하세요. [튜토리얼](./docs/how-to/dashflows-tutorials.md).

**2.1.2에서는 Grasp 제작 과정과 유휴 메모리 사용을 개선합니다.** 하네스를 선택해 대시보드를 설명하거나 캔버스에 카드를 놓고 표시할 내용을 설명할 수 있습니다. Native 서버는 Hermes 준비 작업을 건너뛰며 운영자는 서버 메모리 목표를 설정할 수 있습니다. [Dashflows 튜토리얼](./docs/how-to/dashflows-tutorials.md) · [서버 설정](./docs/how-to/server-settings.md).

**2.1.1에서는 제자리 재시작과 문서에 나온 첫 소유자 설정을 수정합니다.** 중지한 Docker 컨테이너나 `npx cuttlely` 설치가 크래시 루프 없이 다시 시작되고, `hash-password > owner.hash`는 해시만 기록합니다. SQWD 서버 메트릭과 Box 커넥터도 추가하고, 보안 권고에 따라 glob, minimatch, MongoDB 드라이버를 업데이트합니다. [변경 기록](./CHANGELOG.md).

**2.1.0에서는 Grasp에 시각적 대시보드, 테스트된 SQL 데이터셋, AI 디자인 지원이 추가됩니다.** 근거를 확인할 수 있는 팀 대시보드를 만들고 편집하고 게시할 수 있습니다. [Dashflows 튜토리얼](./docs/how-to/dashflows-tutorials.md).

**2.0.4에서는 검증된 보고서를 전달했지만 선택적 해석에 필요한 근거가 없는 경우의 실행 상태를 수정합니다.** 종속성과 Gmail MIME 인코딩도 업데이트합니다. [변경 기록](./CHANGELOG.md).

**2.0.3에서는 선택형 작업 공간 레이아웃을 추가하고 샘플이 없는 가져오기 쿼리를 수동으로 검증할 수 있습니다.** 계정 메뉴 또는 모양 설정에서 레이아웃을 변경할 수 있습니다. [가져오기 및 검증](./docs/how-to/import-verify.md#approve-queries-without-samples).

**2.0.2에서는 내장된 격리 렌더러로 PDF, PowerPoint, Word, Excel, CSV 및 PNG를 생성할 수 있습니다.** 표준 배포는 선택된 네이티브 역할을 필요할 때 확인합니다. 저장된 권한으로 일반 Python과 Bash를 격리 실행하며 역할별 워커 등록은 필요하지 않습니다. [설정 및 제한](./docs/reference/kraken-native-runtime.md#create-downloadable-documents-and-images) · [혼합 팀 검사](./docs/reference/kraken-native-runtime.md#trying-a-mixed-team-on-demand) · [Python 및 셸](./docs/reference/kraken-native-runtime.md#run-saved-shell-and-python-workloads-offline).

**2.0.1에서는 네이티브 수치 코드로 백그라운드 실행에서 생성한 CSV를 다시 다운로드할 수 있습니다.** [업그레이드 안내](./docs/upgrading.md#upgrading-to-201).

**2.0.0에서는 CHROMATA를 통해 네이티브 에이전트 실행을 지원합니다.** [업그레이드 안내](./docs/upgrading.md#upgrading-to-200).

**1.8.0에서는 인스턴스 운영자가 작업을 중지하고 PostgreSQL 스토리지 업그레이드 진행 상황을 확인할 수 있습니다.** [업그레이드 안내](./docs/upgrading.md#upgrading-to-180).

**1.7.17에서는 컨테이너를 교체한 후에도 PostgreSQL에서 저장된 채팅, 런타임 설정 및 메모를 복원할 수 있습니다.** [업그레이드 안내](./docs/upgrading.md#upgrading-to-1717).

**1.7.16에서는 PostgreSQL 스토리지로 마이그레이션할 때 수정하지 않은 기본 제공 스킬에 표시되던 경고를 수정했습니다.** [업그레이드 안내](./docs/upgrading.md#upgrading-to-1716).

**1.7.15에서는 PostgreSQL을 사용해 빈 애플리케이션 디스크에 기존 설치를 복구할 수 있습니다. 업로드 파일은 S3 호환 버킷에 저장할 수도 있습니다. 기존 설치는 마이그레이션 전에 백업하세요.** [업그레이드 및 디스크 요구 사항](./docs/upgrading.md#upgrading-to-1715).

**1.7.14에서는 설치 암호화 키를 단계적으로 교체하고 운영자 설정을 보존할 수 있습니다.** Analyst의 SQL 시도 횟수를 조정할 수 있습니다. [업그레이드 가이드](./docs/upgrading.md#upgrading-to-1714).

**1.7.13에서는 에이전트 모드의 chief가 전문가에게 직접 작업을 위임할 수 있습니다.** 기본값은 라우터 모드입니다. Try 채팅은 흐름과 소유자별로 프로필을 재사용합니다. 감독 프로세스가 있는 설치에서는 실행 중인 작업이 끝나면 저장한 런타임 제한이 적용됩니다. [에이전트 모드](./docs/how-to/harness-agent-mode.md) · [업그레이드 가이드](./docs/upgrading.md#upgrading-to-1713).

**1.7.12에서는 roster가 에이전트 런타임이 사용하는 stdio 프레이밍으로 연결됩니다.** roster는 1.0 이후 한 번도 연결되지 않았습니다. 혼합 모델 harness마다 기동이 약 60초 빨라지고(두 개면 약 2분), chief의 `run_specialist` 도구가 등록됩니다. 라우터 트래픽은 그대로입니다. 같은 순간에 ETL 실행을 시작, 재개, 일시 중지, 취소해도 취소되었거나 일시 중지된 실행이 계속 실행되거나 한 파이프라인에서 두 번째 실행이 시작되지 않습니다. [ETL](./docs/how-to/etl.md) · [업그레이드 가이드](./docs/upgrading.md#upgrading-to-1712).

**1.7.11에서는 콜드 스타트에서 에이전트 런타임이 더 이상 교착 상태에 빠지지 않습니다.** 런타임 상태가 `restarting`일 때도 시작 도구 목록이 거부되지 않으므로, 헬스 체크에 응답하고 기동을 마칠 수 있습니다. 도구 호출과 채팅 완성은 그때까지 계속 거부됩니다. [#542](https://github.com/cuttlely/cuttlely/issues/542) · [업그레이드 가이드](./docs/upgrading.md#upgrading-to-1711).

**1.7.10에서는 에이전트 런타임 복구 중에도 UI에 접속할 수 있습니다.** 이미지, Compose, Render 상태 검사는 이제 `/api/v1/ping/live`를 확인합니다. 사용자 지정 게이트웨이와 로드 밸런서 프로브도 업데이트하세요. [상태 검사](./docs/how-to/reverse-proxy.md#health-checks) · [업그레이드 가이드](./docs/upgrading.md#upgrading-to-1710).

**1.7.9에서는 Harness 노드만 있는 채팅 흐름을 LangSmith로 추적할 수 있습니다.** 채팅 흐름의 Analytics에서 LangSmith를 켜세요. Tool Agent로 감쌀 필요가 없습니다. [LangSmith 추적](./docs/reference/langsmith-tracing.md). ETL은 스캔 중에도 요청에 응답하며 중단된 저장소 파일을 재개합니다. 로컬 비밀번호 인증을 사용하는 새 설치에서는 호스트 설정으로 첫 소유자를 만들 수 있습니다. [ETL](./docs/how-to/etl.md) · [첫 소유자](./docs/how-to/sign-in.md#from-host-configuration).

**1.7.7은 에이전트 팀 채팅 간에 취소가 영향을 주는 문제를 수정합니다.** 한 채팅을 중지해도 같은 전문 에이전트를 사용하는 다른 채팅은 계속 실행됩니다. [Harnesses](./docs/how-to/harnesses.md).

**1.7.6은 가져온 에이전트 팀 검증과 로컬 사용자 관리를 개선합니다.** **Import & verify**가 저장된 쿼리의 날짜·기간·숫자 테스트 값을 안전하게 선택하며, 아직 게시하지 않은 harness도 첫 Publish 전에 시험할 수 있습니다. **User Management**에 비밀번호 재설정 링크, Disable/Reactivate, **View team access**가 추가되었습니다. 대기 중인 초대는 실제 상태로 표시되고, 다시 초대하지 않고 팀 역할을 바꿀 수 있습니다. [가져오기와 검증](./docs/how-to/import-verify.md) · [사용자와 팀 관리](./docs/how-to/users-without-authkit.md). [모델 비용 추정치](./docs/reference/model-list.md)에는 Together AI Kimi K3의 현재 표준 요금을 반영했습니다.

이 릴리스 노트는 **2.7.3**을 다룹니다. 공개 후에는 이미지 `2.7.3`을 지정하거나 `cuttlely@2.7.3`을 설치할 수 있습니다. [최신 공개 릴리스](https://github.com/cuttlely/cuttlely/releases/latest) · [변경 기록](./CHANGELOG.md).

**1.7.0은 보안 예외 릴리스입니다. 이전 버전에서 업그레이드하는 경우 작업이 필요합니다.** 데이터베이스, 암호화 키, 설정을 백업한 다음, 브라우저 관리에서 잠기지 않도록 배포 전에 [운영자 지정 및 복구](./docs/how-to/instance-operator.md)를 읽으세요. 호스트 로그 일회용 코드로 하는 신청, `CUTTLELY_INSTANCE_OPERATOR`, 액세스 키 적용이 기본적으로 꺼져 있다는 점을 포함한 전체 체크리스트는 [업그레이드 주의사항](./docs/upgrading.md)("1.7.0 security-exception upgrade" 절)과 [변경 기록](./CHANGELOG.md)에 있습니다. 설정 코드는 첫 계정만 만들며, 호스트에서 로컬 로그인이 이미 켜져 있어야 합니다(Docker와 `npx cuttlely start`는 기본적으로 이를 켭니다). 이 코드로 서비스를 구성하거나 인스턴스 운영자를 지정할 수는 없습니다. [로그인](./docs/how-to/sign-in.md) · [처음 10분](#your-first-10-minutes).

## 목차

-   [팀이 불만을 해결하는 모습 보기](#watch-a-team-resolve-a-complaint)
-   [Live에 반영하기 전에 모든 변경을 다시 실행해 확인](#replay-every-change-before-it-goes-live)
    -   [초안, 테스트, 버전 기록](#drafts-tests-and-version-history)
-   [실제 팀을 위해](#made-for-real-teams)
-   [앱을 움직이는 에이전트 팀](#agent-teams-that-power-your-apps)
-   [앱에서 팀 사용하기](#use-a-team-from-your-app)
-   [모든 플로우를 MCP 서버로](#every-flow-an-mcp-server)
-   [IBM watsonx Orchestrate에서 플로우 호출하기](#call-a-flow-from-ibm-watsonx-orchestrate)
-   [작은 컨텍스트, 큰 답변](#small-context-big-answers)
-   [팀이 사용하는 도구](#tools-your-teams-use)
-   [처음 10분](#your-first-10-minutes)
-   [가이드](#guides)
-   [기존 플로우 가져오기](#bring-your-existing-flows)
-   [기여하기](#contributing)
-   [소개 및 크레딧](#about-and-credits)
-   [연락처](#contact)

## 팀이 불만을 해결하는 모습 보기

<a id="watch-a-team-resolve-a-complaint"></a>

<p align="center">
<a href="https://cuttlely.com/media/customer-care-demo.mp4?v=8ec56722"><img src="./website/public/media/customer-care-demo-poster.webp" alt="고객 지원 팀의 실행을 내레이션과 함께 보기. 타이틀 카드에는 로고 옆에서 손을 흔드는 Cuttlely 마스코트, Your applications deserve agents와 The open-source agent platform for applications라는 문구, Meet Cuttlely! 버튼이 나옵니다." width="880"></a>
<br>
<a href="https://cuttlely.com/media/customer-care-demo.mp4?v=8ec56722">내레이션이 있는 실행 보기(78초, 소리 있음)</a>
</p>

한 고객이 늦어진 주문에 대해 문의합니다. 고객 스페셜리스트가 계정을 읽고, 운영 스페셜리스트가 소포가 창고를 한 번도 떠나지 않았다는 사실을 찾아내며, 운영 쪽 작업이 끝나면 정책 스페셜리스트가 문서로 된 정책을 확인합니다. 각자 자신의 데이터와 도구를 가지고 있습니다. Harness Prime이 결정, 회신, 조치를 근거와 함께 작성합니다. [Try the demo](./docs/how-to/try-the-demo.md)를 사용하면 이 팀이 여러분의 모델 키로 열립니다.

## Live에 반영하기 전에 모든 변경을 다시 실행해 확인

<a id="replay-every-change-before-it-goes-live"></a>

<a id="ab-test-every-change-before-it-goes-live"></a>
<a id="test-every-change-before-it-goes-live"></a>
<a id="ship-changes-safely-draft-compare-publish-roll-back"></a>

모든 편집은 초안에 저장되고, 그동안 Live는 계속 앱에 응답합니다. Publish 대화 상자의 Compare는 실제 질문을 Live와 초안에 모두 던지고, 게시하기 전에 각 답변을 Same, Changed, Error 중 하나로 표시합니다. passing test set(통과해야 하는 테스트 세트)을 켜면 Publish는 초안이 통과할 때까지 기다립니다. 최대 100개의 질문과 답변 쌍으로 테스트할 수 있습니다.

<p align="center">
<a href="https://cuttlely.com/media/products/testing.mp4?v=d1873063"><img src="./website/public/media/products/testing-poster.webp" alt="테스트 실행 보기. 타이틀 카드에는 체크리스트가 있는 클립보드와 돋보기를 든 Cuttlely 마스코트, 옆에 Cuttlely 로고, Testing이라는 단어, Compare, score, then publish라는 문구가 나옵니다." width="880"></a>
<br>
<a href="https://cuttlely.com/media/products/testing.mp4?v=d1873063">테스트 실행 보기(56초, 소리 있음)</a>
</p>

![Bakery helper 설정의 passing test set. Require a passing test set before Publish가 켜져 있고, 데이터셋은 Saturday hours, Pass at은 100이며, Mentions rye와 Short answer가 체크되어 있습니다.](./docs/images/evaluations/publish-gate-settings.png)

자세한 과정은 [Compare로 변경을 A/B 테스트하기](./docs/how-to/ab-testing.md)에서 설명합니다. 그 밖에 다루는 내용은 [초안, 테스트, 버전 기록](#drafts-tests-and-version-history)에 정리되어 있습니다.

### 초안, 테스트, 버전 기록

<a id="drafts-tests-and-version-history"></a>

-   **초안은 Live에 영향을 주지 않습니다.** 챗플로우, 에이전트플로우, 하네스, 파이프라인에서 캔버스는 초안에 저장합니다. API, 임베드, 공유 링크, 스케줄, 웹훅, 하네스의 외부 실행 라우트, 파이프라인의 예약 실행은 게시하기 전까지 계속 Live를 제공합니다. 캔버스의 테스트 채팅은 초안을 실행하며, 하네스 캔버스 채팅과 Try it도 마찬가지입니다. 파이프라인의 **Preview**는 초안을 실행하고 저장소에는 쓰지 않습니다.
-   **게시하기 전에 비교하세요.** 최근 질문을 Live와 초안에서 모두 실행하고, 각 답변에 Same, Changed, Error 표시를 붙입니다.
-   **실제 답변이 테스트가 됩니다.** [Add to test set](./docs/how-to/tests-from-answers.md)으로 답변 하나를 추가하거나, 특정 기간에 좋아요 또는 싫어요를 받은 답변을 한 번에 최대 500개의 새 행으로 추가할 수 있습니다.
-   **초안을 채점하세요.** 텍스트, JSON, 숫자, 모델 평가기가 Pass, Fail, Error를 판정하고 Live와 초안의 통과율을 보여 줍니다. [평가](./docs/how-to/evaluations.md)
-   **Publish는 통과를 기다립니다.** Passing test set 게이트는 채팅으로 시작하는 챗플로우나 에이전트플로우에서 사용할 수 있으며, 직접 켜기 전까지는 꺼져 있습니다. 켜면 현재 초안이 통과할 때까지 Publish가 비활성 상태로 유지됩니다. [`cuttlely check --gate`](./docs/how-to/ci-gate.md)는 같은 검사를 CI에서 실행합니다.
-   **모든 버전이 보관됩니다.** 이전 버전을 초안으로 열거나 Live를 한 번에 되돌릴 수 있고, Dev에서 Prod로 승격할 수도 있습니다. 승격한 버전은 Prod 소유자가 **Promote to Live**를 선택할 때만 Live가 됩니다.
-   챗플로우, 에이전트플로우, 하네스, 파이프라인은 저장된 각 버전을 무엇이 바뀌었고 누가 바꿨는지와 함께 보관합니다.
-   Dev와 Prod는 같은 GitHub 저장소에 연결됩니다. Prod는 Dev가 게시한 항목을 나열하고, 무엇이 바뀌는지와 어떤 자격 증명이 필요한지 보여 주며, 같은 나란히 비교 검사를 실행할 수 있습니다. 자격 증명은 서버마다 따로 보관하고, 오가는 것은 이름뿐입니다.

게이트는 현재 초안의 Publish만 다룹니다. Live 롤백, Promote from Dev, `PUT /api/v1/chatflows/:id`는 여전히 Live를 바꿉니다. [어떤 경우인지 보기](./docs/how-to/versioning.md#require-a-passing-test-set-before-you-publish).

챗플로우, 에이전트플로우, 하네스에서는 Publish 대화 상자가 최근 질문(4, 10, 25, 50, 100개 중 선택하며 처음에는 4가 선택되어 있습니다)을 Live에서 한 번, 초안에서 한 번 다시 실행하고, 두 답변을 각각에 든 토큰과 시간과 함께 나란히 보여 줄 수 있습니다. **Choose questions**를 사용하면 대신 저장된 질문을 직접 고를 수 있으며, 이때도 관리자가 정한 상한까지입니다. **Save as dataset**은 체크한 질문을 저장하고, 기대 답변은 비워 두어 Datasets에서 채울 수 있게 합니다. 폼, 웹훅, 스케줄로 시작하는 에이전트플로우는 대신 기록된 입력을 같은 개수만큼 다시 실행합니다. 파이프라인은 무엇이 바뀌었는지만 나열하고 이 검사는 실행하지 않습니다. 검사는 Live나 초안을 바꾸지 않으며 채팅 기록에도 아무것도 남기지 않습니다. 실제로 게시하거나 쓰기를 하는 단계가 있는 플로우는, 그래도 실행하겠다고 선택하지 않는 한 건너뜁니다. 챗플로우나 채팅으로 시작하는 에이전트플로우에서는 **Questions from**에서 **A dataset**을 선택하고, 평가기를 고른 뒤, passing test set을 켭니다. 하네스는 해당 실행에 한해서만 데이터셋을 채점할 수 있고, 폼, 웹훅, 스케줄로 시작하는 플로우는 할 수 없습니다. **Admin** > **Server Settings** > **Testing and Limits**에서 Publish 검사를 켜거나 끕니다. 이 설정은 다음 검사부터 적용되며 Publish 자체는 바꾸지 않습니다.

![검사를 마친 Bakery helper의 Publish 대화 상자. 4개 중 1개는 다르게 답했고 4개 중 3개는 같게 답했습니다. 토큰은 Live 235, 초안 235. 일반적인 시간은 Live 0.1초, 초안 0.1초. 예상 비용은 Live와 초안 모두 가격 없음. What time do you open on Saturday?에는 Changed 표시가 있고, Live는 We open at 8 AM on Saturdays, Draft는 We open at 7 AM on Saturdays라고 답합니다. Do you have gluten-free bread today?에는 Same 표시가 있고, Live와 Draft 모두 No, we bake gluten-free bread only on Tuesdays라고 답합니다. 각 답변에는 해당 토큰, 0.1초, 가격 없음이 표시됩니다.](./docs/images/versioning/publish-check-results.png)

[버전 기록 가이드](./docs/how-to/versioning.md) · [게시하기 전에 최근 질문 검사하기](./docs/how-to/versioning.md#check-recent-questions-before-you-publish) · [플로우를 Dev에서 Prod로 옮기기](./docs/how-to/versioning.md#move-a-flow-from-dev-to-prod)

## 실제 팀을 위해

<a id="made-for-real-teams"></a>

역할, 팀별 분리, 로그인, 감사 로그를 여러분이 운영하는 서버에서.

-   [역할과 권한](./docs/how-to/roles-and-permissions.md). 팀, 기본 제공 역할, 각 페이지와 라우트의 권한 키.
-   [로그인](./docs/how-to/sign-in.md). 첫 계정을 만듭니다. 팀은 AuthKit 없이 로컬 사용자(`CUTTLELY_LOCAL_USERS`)로 로그인할 수 있습니다. AuthKit은 나중에 켤 수 있으며, 인증된 이메일이 기존 로컬 사용자와 연결됩니다.
-   [AuthKit 없이 사용자 관리하기](./docs/how-to/users-without-authkit.md). 로컬 사용자, 초대 및 재설정 링크, 기본 제공되는 Owner, Admin, Builder, Viewer 역할, 세션. 활성 소유자는 다른 사람의 대기 중인 소유자 초대를 취소할 수 있으며, 활성 소유자 행은 읽기 전용입니다. 초대받은 사람은 AuthKit 사용 여부와 관계없이 본인에게 온 일회용 초대 링크로만 참여할 수 있습니다: [사용자 초대하기](./docs/how-to/sign-in.md#invite-people).
-   [감사 로그](./docs/how-to/audit-log.md). 로그인, 잠금, 초대, 재설정, 역할 변경, 사용자 비활성화, 설정 변경.
-   [서버 설정](./docs/how-to/server-settings.md). 호스트에서 [인스턴스 운영자](./docs/how-to/instance-operator.md)를 지정하면 로그인, 데이터베이스, 스토리지 등 서비스 전체 설정을 **Admin**에서 바꿀 수 있습니다. 유효한 지정이 없으면 브라우저에서 서비스를 관리할 수 없으며 호스트와 CLI를 통한 복구는 계속 사용할 수 있습니다. [시간 제한과 상한](./docs/how-to/server-settings.md#time-limits-and-caps)에는 값의 출처가 표시되며, 저장한 에이전트 팀 제한이 호스트 값과 기본값보다 우선합니다. 런타임 설정은 재시작 없이 적용됩니다. Testing and Limits, 보안 한도, 초대 및 재설정 만료, SMTP 호스트, 포트, secure 플래그, 사용자, `SENDER_EMAIL`, 초대 전달 방식, 설정 기록 상한, `CUTTLELY_AUDIT_RETENTION_DAYS`가 여기에 해당합니다. 비밀 값, `PORT`, 데이터 폴더, SMTP 비밀번호처럼 환경 변수로만 정하는 값은 Set 또는 Not set만 표시됩니다. 목록은 [시작 옵션](./docs/reference/startup-options.md)에 있습니다.

## 앱을 움직이는 에이전트 팀

<a id="agent-teams-that-power-your-apps"></a>

앱에 프롬프트 하나 대신 팀을 붙여 주세요. 에이전트 팀은 리더 에이전트와 스페셜리스트들로 이루어집니다. Cuttlely에서는 에이전트 팀을 harness(하네스)라고 부릅니다. 리더인 Harness Prime은 질문을 읽고, 여러 부분으로 나누고, 각 부분을 알맞은 스페셜리스트에게 보낸 뒤, 하나의 답변을 작성합니다. 스페셜리스트마다 자신의 모델, 도구, 플레이북, 데이터를 가질 수 있습니다. 챗플로우가 팀 전체를 이름으로 호출하므로, 앱, 공유 링크, 웹사이트 임베드에서 팀에 닿을 수 있습니다. 앱은 API로 팀에 질문을 보내고, 충분히 조사한 하나의 답변, 차트 또는 조치를 돌려받습니다. [하네스 가이드](./docs/how-to/harnesses.md)

-   **애널리스트**(The Analyst)는 전용 데이터베이스를 가진 스페셜리스트입니다. 테이블을 만들고, 행을 추가하고, 그에 대한 질문에 실제 숫자로 답합니다. Cuttlely 자체의 테이블은 절대 읽지 않습니다. 긴 결과는 페이지 단위로 돌아옵니다. 하네스 하나에 애널리스트를 여럿 둘 수도 있으며, 각자 자신의 데이터베이스를 가집니다. Harness Prime은 질문마다 알맞은 애널리스트에게 보냅니다. `CUTTLELY_ANALYST=auto`로 켭니다. [애널리스트 가이드](./docs/how-to/analyst.md)

![데이터베이스에 대해 질문한 뒤의 캔버스 채팅(다크 테마). Run 카드에는 Harness Prime sent work to analyst라고 표시되고, analyst 행에는 done, OpenAI gpt-5.6-luna, 3 tools가 보입니다. 답변은 제목과 상태로 된 표이며, draft agenda는 open, send invites는 open입니다.](./docs/images/harnesses/canvas-chat-analyst.png)

## 앱에서 팀 사용하기

<a id="use-a-team-from-your-app"></a>

[액세스 키 적용을 활성화한 뒤](./docs/reference/access-keys.md) **Access Keys**에서 주체를 만들고 챗플로우와 참조하는 하네스를 허용합니다. `predict`와 `harness:run` 범위를 선택하고 **API Endpoint**에서 플로우를 비공개로 설정합니다. 새 키에는 리소스 권한이 없습니다.

`INBOUND_ACCESS_V2`의 기본값은 `off`입니다. 활성화 전에 복원한 백업에서 마이그레이션을 확인하고 `shadow`로 결정을 비교하세요. 기존 키는 교체 없이 계속 작동합니다. SDK 키와 플로우 키는 **Access Keys**의 같은 목록에서 관리하며, 제공자 자격 증명과 공개 공유 링크는 별도로 유지됩니다.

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

Harness Prime이 질문을 나눴습니다. `baker`는 주문 가격을 계산했고 `orders`는 픽업 요일을 확인했습니다. 전체 응답에는 토큰, 소요 시간, 출처, 팀이 만든 이미지도 들어 있습니다. 나머지는 [API 가이드](./docs/api.md)에서 다룹니다. API 키, 스트리밍, 대화 메모리, 파일 업로드, 오류, 그리고 키를 여러분의 서버에만 두는 실행 가능한 예제 웹 앱이 있습니다. 오래 걸리는 턴은 같은 키로 `POST /api/v1/harnesses/<name>/runs/async`에서 백그라운드로 시작하고 답변은 나중에 가져올 수 있으며, 하네스를 cron 일정으로 실행할 수도 있습니다: [API 키로 앱에서 실행하기](./docs/how-to/harnesses.md#run-it-from-your-app-with-an-api-key), [일정으로 실행하기](./docs/how-to/harnesses.md#run-it-on-a-schedule). 참고: [하네스용 Prediction API](./docs/how-to/harnesses.md#prediction-api), [챗플로우에서 하네스 호출하기](./docs/how-to/harnesses.md#call-the-harness-from-a-chatflow).

[키 생성 및 관리](./docs/how-to/access-keys.md). [액세스 키 제어와 제한](./docs/reference/access-keys.md).

## 모든 플로우를 MCP 서버로

<a id="every-flow-an-mcp-server"></a>

다른 에이전트가 여러분의 Live 플로우를 MCP로 호출할 수 있습니다. 편집한 내용은 게시할 때까지 초안에 남고, 무엇이 바뀌었는지는 먼저 나란히 다시 실행해 확인할 수 있습니다.

-   **켜기 전에는 꺼져 있습니다.** 플로우의 **MCP Server**를 켜면 Streamable HTTP 엔드포인트(`/api/v1/mcp/<flow id>`)와 베어러 토큰이 생깁니다.
-   **Live(게시된) 플로우만, 플로우 하나가 도구 호출 한 번입니다.** 호출은 게시된 버전을 실행하고 초안은 실행하지 않으며 이전 호출을 기억하지 않습니다. 플로우의 Rate Limit가 적용되고, 1 MB를 넘는 요청 본문은 거부됩니다.
-   **mcp-remote를 통한 MCP 클라이언트.** MCP 서버를 로컬 명령으로 실행하는 클라이언트는 `npx mcp-remote $CUTTLELY_URL/api/v1/mcp/<flow id> --header "Authorization: Bearer <MCP token>"`로 연결합니다. [mcp-remote로 연결하기](./docs/api.md#connect-with-mcp-remote)

[MCP 엔드포인트 참고 문서](./docs/api.md#mcp-endpoint)

## IBM watsonx Orchestrate에서 플로우 호출하기

<a id="call-a-flow-from-ibm-watsonx-orchestrate"></a>

게시된 챗플로우를 외부 에이전트로 등록하면 Orchestrate 네이티브 에이전트가 협업자로서 질문을 넘깁니다. 플로우를 비공개로 설정하고 예측 접근 권한이 있는 키를 사용합니다. 적용이 꺼져 있는 동안에는 기존 키 연결이 필요합니다. 플로우를 원격 MCP 툴킷으로 가져오는 방법도 문서로 나와 있습니다. [Orchestrate에서 챗플로우 호출하기](./docs/how-to/orchestrate.md) · [챗플로우를 Orchestrate 툴킷으로 사용하기](./docs/how-to/orchestrate-mcp.md)

## 작은 컨텍스트, 큰 답변

<a id="small-context-big-answers"></a>

긴 채팅, 큰 테이블, 긴 규칙집이 있다고 해서 프롬프트가 길어져야 하는 것은 아닙니다. 각 에이전트는 자기 일에 필요한 것만 보고, 모든 실행은 사용한 토큰을 보여 줍니다.

-   **스페셜리스트마다 자기 일을 맡깁니다.** 흔한 방식은 모든 에이전트에게 채팅 전체를 넘깁니다. Harness Prime은 스페셜리스트마다 그것만으로 완결되는 작업을 최근 대화의 짧은 요약과 함께 작성해 줍니다.
-   **데이터는 데이터베이스에 둡니다.** 흔한 방식은 쿼리 결과를 프롬프트에 붙여 넣습니다. 애널리스트는 한 페이지 분량의 행만 돌려줍니다. "더 보여 줘"라고 하면 다음 페이지가 나옵니다. 앞선 페이지는 다음 프롬프트에 들어가지 않습니다.
-   **체크한 테이블만.** 흔한 방식은 데이터베이스 스키마 전체를 프롬프트에 붙여 넣습니다. URL로 연결한 데이터베이스에서 PostgreSQL MCP 노드의 **Tables and views**에서 테이블과 뷰를 체크하면, 애널리스트의 프롬프트에는 각각에 대해 열 이름이 담긴 한 줄만 들어갑니다. `describe` 도구는 애널리스트가 필요할 때 테이블 하나의 열, 키, 텍스트 값 샘플을 돌려줍니다. 내부 벤치마크에서, 가상의 베이커리 데이터베이스의 테이블과 뷰 20개 중 6개를 체크하자 애널리스트의 프롬프트가 2,562토큰에서 663토큰으로 줄었습니다. `scripts/analyst-schema-tokens.mjs`로 다시 실행할 수 있습니다. 목록 아래 **Rules** 상자에는 어떤 뷰가 어떤 질문에 답하는지 같은, 그 애널리스트를 위한 지시를 2,000자까지 쓸 수 있습니다. Rules는 모델에 대한 지시일 뿐, 체크한 테이블을 넓히거나 쓰기를 허용하지 못합니다. [직접 규칙 쓰기](./docs/how-to/analyst.md#write-your-own-rules).
-   **규칙은 필요할 때 불러옵니다.** 흔한 방식은 모든 지시를 거대한 시스템 프롬프트 하나에 넣습니다. 긴 규칙은 플레이북에 넣습니다. 스페셜리스트는 질문에 필요할 때만 그것을 엽니다.
-   **짧은 인계.** 흔한 방식은 최종 답변을 쓰는 프롬프트에 문서 전체를 붙여 넣습니다. Harness Prime은 각 스페셜리스트 답변 중 상한이 정해진 일부만 읽으며, 출처 이름과 짧은 발췌가 함께 붙습니다. 문서는 응답에 담겨 앱으로 돌아갑니다.
-   **모든 토큰이 보입니다.** Run 카드에는 입력 토큰과 출력 토큰, 모델이 보고하는 경우 캐시된 토큰, 각 단계에 걸린 시간이 나옵니다. API 응답에도 같은 숫자가 담깁니다. Publish 검사는 Live와 초안을 각각 사용한 토큰과 시간과 함께 나란히 보여 줍니다.

[Cuttlely가 컨텍스트를 작게 유지하는 방법](./docs/how-to/context-and-tokens.md)

## 팀이 사용하는 도구

<a id="tools-your-teams-use"></a>

### 지식 파이프라인(ETL): 여러분의 데이터에서 나오는 답변

파일, CSV, 코드 저장소를 불러와 정리하고 나눈 뒤, 임베딩을 만들어 검색용으로 저장합니다. 실행할 때마다 바뀐 부분만 임베딩하고, 스케줄로 실행할 수 있으며, 로컬 임베딩을 쓰면 제공자 키가 없어도 됩니다. 팀과 챗플로우는 **ETL Retriever**로 결과를 검색합니다. [ETL 가이드](./docs/how-to/etl.md)

![실행을 마친 Outdoor Catalog. Run 카드에는 succeeded라고 표시되고, 33 embedded, 0 errors입니다.](./docs/images/etl/etl-run-done.png)

### 챗플로우: 바로 내놓을 수 있는 어시스턴트 하나

채팅 모델, 답변하는 에이전트나 체인, 메모리, 도구를 하나의 캔버스에 담습니다. 챗플로우마다 Prediction API, 웹사이트용 임베드, 공유 가능한 링크가 생기며, **Harness** 카드가 있는 챗플로우는 그 뒤에 팀 전체를 둡니다. [캔버스 가이드](./docs/how-to/canvas.md)

![처음 저장한 뒤의 같은 챗플로우(다크 테마). 헤더에는 Draft, not live yet이라고 표시됩니다. 오른쪽에 테스트 채팅이 열려 있고, What is 18 times 24?에 계산기 칩과 함께 18 times 24 is 432라고 답합니다.](./docs/images/canvas/build-with-ai-chat.png)

### 에이전트플로우: 단계별 워크플로

단계별로 실행되며 채팅 메시지, 폼, 웹훅, 스케줄로 시작할 수 있는 워크플로입니다. 카드를 선택하면 사이드 패널에 설정이 열립니다. [캔버스 가이드](./docs/how-to/canvas.md#workflows)

![다크 테마의 Bakery greeting 워크플로. Start가 Reply에 연결되어 있습니다. Reply 카드가 선택되어 있고, Welcome to the bakery! Ask me about today's bread.라고 적힌 Message 필드가 캔버스 오른쪽에 고정된 사이드 패널에 보입니다.](./docs/images/canvas/canvas-workflow-panel.png)

### 어디에나 기본 탑재

-   **모든 캔버스에 Build with AI.** 팀, 어시스턴트, 파이프라인, 워크플로를 설명하면 첫 버전이 캔버스에 올라옵니다. 모든 부품과 연결은 그 전에 검사됩니다. 만드는 데 쓰는 모델은 여러분의 자격 증명 중 하나입니다. [팀 만들기](./docs/how-to/harnesses.md#build-a-team-with-ai), [챗플로우 만들기](./docs/how-to/canvas.md#build-a-chatflow-with-ai), [파이프라인 만들기](./docs/how-to/etl.md#build-a-pipeline-with-ai)
-   **에이전트 런타임 기본 포함.** 스페셜리스트는 Cuttlely와 함께 제공되고 함께 시작되는 에이전트 런타임에서, 같은 서버 위에서 실행됩니다. 따로 설치하거나 호스팅할 것이 없습니다. [하네스 가이드](./docs/how-to/harnesses.md#agent-runtime-health)

## 처음 10분

<a id="your-first-10-minutes"></a>
<a id="chat-with-a-team-in-minutes"></a>

[Grasp 시각적 캔버스](./docs/how-to/dashflows.md#design-on-the-canvas)에는 질문 입력란과 차트 목록이 있습니다. Dashflows는 기본적으로 켜져 있습니다. 관리자는 **Server Settings → Advanced**에서 설정할 수 있습니다. 이미 명시적으로 꺼 둔 설정은 그대로입니다.

필요한 것은 Docker, 모델 키 하나, 연습 데이터셋을 위한 읽기 전용 PostgreSQL 연결입니다. 모델 단계에서는 OpenAI를 사용합니다. **Credentials**에 나열된 채팅 모델 제공자라면 어떤 것이든 같은 방식으로 사용할 수 있습니다. PostgreSQL이 아직 없으면 5단계에서 가상의 고객 지원 팀을 엽니다. 그 경로에는 모델 키만 필요합니다. 코드를 작성할 필요는 없습니다.

1. Cuttlely를 받아 실행합니다.

    ```bash
    git clone https://github.com/cuttlely/cuttlely.git
    cd cuttlely
    docker compose up -d
    ```

    Compose는 게시된 Cuttlely 이미지를 가져옵니다. 가져올 수 없으면 대신 체크아웃에서 이미지를 빌드하는데, 처음에는 몇 분이 걸리며 긴 빌드 단계마다 네 단계 중 몇 번째인지 표시됩니다. `docker compose ps`는 Cuttlely가 준비될 때까지 `(health: starting)`을, 준비되면 `(healthy)`를 보여 줍니다. [http://localhost:43117](http://localhost:43117)을 일찍 열면 **Cuttlely is starting** 페이지가 나오고, 준비되면 Cuttlely가 자동으로 열립니다.

    Node 20+와 Docker가 있으면 클론을 건너뛸 수 있습니다. `npx cuttlely start`가 이미지를 가져와 실행합니다.

    ```bash
    npx cuttlely start
    ```

    이 명령은 `ghcr.io/cuttlely/cuttlely`를 가져오고, 준비되면 [http://localhost:43117](http://localhost:43117)을 엽니다. `stop`, `status`, `logs`, `upgrade`는 [npm으로 설치하기](./docs/how-to/docker.md#install-with-npm)에 있습니다.

    Docker가 없다면 Node 24로 [소스에서 빌드하기](./docs/how-to/from-source.md)를 사용할 수 있습니다(`.nvmrc`는 24.15.0으로 고정되어 있습니다).

2. 실행되면 서버가 일회용 설정 링크와 설정 코드가 담긴 준비 완료 블록을 출력합니다. 이 코드는 첫 계정만 만들며, 호스트에서 로컬 로그인이 이미 켜져 있어야 합니다. Docker와 `npx cuttlely start`는 기본적으로 이를 켭니다. 다음 명령으로 코드를 확인합니다.

    ```bash
    docker compose logs cuttlely | grep "Setup code"
    ```

    `npx cuttlely start`로 시작했나요? 대신 `npx cuttlely logs`를 실행하세요. 설정 코드의 만료 시각을 포함한 서버 로그의 시각은 UTC입니다.

    아직 아무것도 없나요? 아직 시작하는 중입니다. 몇 초 뒤에 명령을 다시 실행하세요. 호스트에서 로그인이 켜져 있지 않다면 [로그인](./docs/how-to/sign-in.md)을 참고하세요.

3. 링크를 열고 계정을 만듭니다. 비밀번호는 8자 이상이어야 하며 소문자, 대문자, 숫자, 특수 문자를 하나 이상 포함해야 합니다. 로그인된 상태로 **Chatflows**가 열립니다. 이 단계는 첫 계정만 만들며 인스턴스 운영자를 지정하지 않습니다. 운영자 CLAIM은 나중에 별도로 진행합니다: [인스턴스 운영자 지정하기](./docs/how-to/instance-operator.md).
4. **Grasp → Open Dashflows**를 엽니다. 워크스페이스 데이터 소스로 [계약 갱신 대시보드의 합계를 확인](./docs/how-to/dashflows-tutorials.md#check-the-renewal-total)하거나 [샘플 스프레드시트](./docs/how-to/dashflows-tutorials.md#try-the-sample-file)를 사용합니다. SQL로 지역별 예제를 재현하려면 [거래 다섯 건을 사용하는 실습](./docs/how-to/dashflows-tutorials.md#prepare-the-practice-dataset)을 따라 하세요.
5. PostgreSQL이 아직 없으면 데모를 사용해 봅니다. **Chatflows**에 **Try the demo** 카드가 보입니다. **Add a model key**를 선택하고, **OpenAI API**를 고른 뒤 이름을 붙이고 키를 붙여 넣은 다음 **Add**를 선택합니다. 키는 암호화되어 저장됩니다. 이어서 **Try the demo**를 선택하면 미리 만들어진 고객 지원 팀이 채팅이 열린 상태로 열립니다. 첫 번째 스타터 질문, 즉 늦게 도착한 에스프레소 머신에 대한 불만을 선택합니다. Run 카드에는 Harness Prime이 고객 스페셜리스트와 운영 스페셜리스트에게 작업을 보낸 다음 정책 스페셜리스트에게 보내는 과정이 나오고, 답변에는 결정, 고객에게 보낼 회신, 조치, 근거가 담깁니다. 모든 데이터는 가상의 것입니다. 각 단계와 같은 카드에 있는 빵집 퀵스타트는 [Try the demo](./docs/how-to/try-the-demo.md)에서 볼 수 있습니다.

    ![첫 번째 스타터 질문 뒤의 고객 지원 팀 채팅. Run 카드에는 Harness Prime이 customer, operations, policy 순으로 작업을 보냈고 모두 done이라고 표시됩니다. 결정에서는 지연이 Larkfield Home의 책임이라고 하며, 배송비 환불, 2026-10-08에 도착하는 Express 재배송, 리콜, 스토어 크레딧, Customer Care Lead의 전화를 제시합니다.](./docs/images/try-the-demo/customer-care-run.png)

6. 나만의 팀을 만듭니다. **Harness · Agent Team**을 열고 **New agent team**을 선택한 다음 **Build with AI**(반짝이 버튼)를 선택합니다. **Chat model that builds**에는 여러분의 모델과 키가 이미 선택되어 있습니다. 예시 하나를 고르고 **Build**를 선택한 뒤, 채팅을 열고 스타터 질문을 선택합니다.
7. 다음부터는 [http://localhost:43117/signin](http://localhost:43117/signin)에서 **Sign in**으로 로그인합니다.

다음 단계: [팀 뒤에 파이프라인 두기](./docs/how-to/etl.md), [스페셜리스트에게 전용 테이블 주기](./docs/how-to/analyst.md), [챗플로우 게시하기](./docs/how-to/canvas.md#build-a-chatflow-with-ai). Docker 설정, 볼륨, 업그레이드는 [Docker](./docs/how-to/docker.md)에 있습니다. 코드를 바꾸려면 [소스에서 빌드하고 개발 서버 실행하기](./docs/how-to/from-source.md)를 참고하세요.

## 가이드

<a id="guides"></a>

-   [Docker](./docs/how-to/docker.md). SQLite를 사용해 컨테이너 하나로 Cuttlely를 설치하고 실행합니다. `npx cuttlely`도 같은 이미지를 시작합니다.
-   [소스에서 빌드하고 개발 서버 실행하기](./docs/how-to/from-source.md). Cuttlely를 직접 빌드해 실행하고, 라이브 리로드로 코드를 바꿉니다.
-   [하네스](./docs/how-to/harnesses.md). 에이전트 팀을 만들고, 사용해 보고, 챗플로우에서 호출합니다.
-   1.8.0 이전 설치를 CHROMATA로 옮깁니다. 그 릴리스는 Hermes Agent Runtime을 사용합니다. Cuttlely 2.0.0 이후는 이미 CHROMATA를 사용합니다. [CHROMATA 호환성 안내](./docs/reference/kraken-native-runtime.md).
-   [컨텍스트와 토큰](./docs/how-to/context-and-tokens.md). 팀이 각 프롬프트를 눈앞의 일로만 한정하는 방법과, 실행이 사용한 토큰을 보여 주는 위치.
-   [애널리스트 모드](./docs/how-to/analyst.md). 스페셜리스트에게 전용 데이터베이스를 줍니다.
-   [ETL](./docs/how-to/etl.md). 여러분의 데이터를 불러오고, 임베딩하고, 검색합니다.
-   [캔버스 카드](./docs/how-to/canvas.md). 챗플로우, 에이전트플로우, Build with AI.
-   [버전 기록](./docs/how-to/versioning.md). 초안, Publish 검사, 복원, Dev에서 Prod로.
-   [평가](./docs/how-to/evaluations.md). 테스트 세트를 만들고, 답변을 채점하고, 통과할 때까지 Publish를 기다리게 합니다.
-   [실제 답변을 테스트로 만들기](./docs/how-to/tests-from-answers.md). 평가가 달린 답변 하나, 또는 특정 기간의 답변들을 테스트 세트의 행으로 저장합니다.
-   [답변이 바뀌면 빌드 실패시키기](./docs/how-to/ci-gate.md). `cuttlely check`로 파이프라인에서 Publish 검사를 실행합니다.
-   [채팅 공유 및 임베드](./docs/how-to/share-and-embed.md). 공개 링크나 웹사이트의 채팅을 여러분의 Cuttlely 서버에서 제공합니다.
-   [여러분의 웹 앱에서 API 사용하기](./docs/api.md). 여러분의 사이트나 앱에서 플로우를 호출합니다. 실행 가능한 예제가 포함되어 있습니다.
-   [Render](./docs/how-to/render.md). Postgres를 사용하는 호스팅 설치.

소스에서 실행하는 방법과 API 레퍼런스를 포함한 전체 문서는 [docs/README.md](./docs/README.md)에 있습니다.

## 기존 플로우 가져오기

<a id="bring-your-existing-flows"></a>

다른 도구로 만든 플로우가 있나요? **Chatflows**의 **Import** 메뉴는 내보내기 파일을 검사한 뒤 알맞은 캔버스에서 한 번에 플로우 하나씩 엽니다. 자격 증명은 다시 고릅니다. 무엇이 그대로 옮겨지고 무엇이 아직 지원되지 않는지는 [기존 플로우 가져오기](./docs/bring-your-flows.md)에 있습니다.

## 기여하기

<a id="contributing"></a>

[CONTRIBUTING.md](./CONTRIBUTING.md)와 [소스에서 빌드하고 개발 서버 실행하기](./docs/how-to/from-source.md)를 참고하세요. 풀 리퀘스트 전에 Node 24에서 `pnpm verify`를 실행하세요. [병합 검사와 Markdown 전용 변경 시 간소화된 검증](./CONTRIBUTING.md#verify-before-a-pull-request)도 참고하세요. 보안 신고는 [SECURITY.md](./SECURITY.md)로 보내 주세요. 모듈 경계 지도는 [ARCHITECTURE.md](./ARCHITECTURE.md)에 있습니다.

## 소개 및 크레딧

<a id="about-and-credits"></a>

Cuttlely는 Apache 2.0 라이선스의 오픈소스입니다. 릴리스마다 바뀐 내용은 [변경 기록](./CHANGELOG.md)에, 어떤 버전이 수정을 받는지는 [릴리스와 지원](./docs/releases.md)에 있습니다. 1.3.1에는 1.3.0까지의 버전을 위한 보안 수정 두 건이 들어 있습니다: [GHSA-2v98-33pc-jj6f](https://github.com/cuttlely/cuttlely/security/advisories/GHSA-2v98-33pc-jj6f), [GHSA-4p9j-8j59-gwr7](https://github.com/cuttlely/cuttlely/security/advisories/GHSA-4p9j-8j59-gwr7). 라이선스 전문은 [LICENSE.md](./LICENSE.md)에, 저작자 표시는 [NOTICE](./NOTICE)에 있습니다.

Cuttlely에는 Flowise와 React Flow의 오픈소스 작업이 포함되어 있습니다. [CREDITS.md](./CREDITS.md)에 각 프로젝트의 라이선스와 링크가 정리되어 있습니다.

## 연락처

<a id="contact"></a>

질문, 파트너십, 언론 문의: [info@cuttlely.com](mailto:info@cuttlely.com). 버그와 기능 아이디어는 [issues](https://github.com/cuttlely/cuttlely/issues)에, 취약점은 [SECURITY.md](./SECURITY.md)를 통해 알려 주세요.
