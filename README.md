# TestPulse

**Git-Native 持续测试与用例管理系统** — 面向小团队研发流打造，以业务仓库为单一事实源，原生支持 **Git YAML 手工测试用例**、**Hurl** 接口功能测试、**k6** 压测与性能基线对比、**JUnit XML** 单测汇聚、**GitHub / GitLab** 双向回写与 **飞书** 告警卡片。

---

## 核心工作流（3 步上手）

1. **导入仓库**：在顶部栏点击 **「+ 导入仓库」**，自动复用集群已连接的 GitHub / GitLab 凭证，勾选业务仓库即可一键导入（自动同步默认分支）。
2. **切换分支 / PR**：在顶部栏的 **分支 / PR 下拉框** 中切换 `main`、特性分支或进行中的 PR，点击 **「同步当前分支」** 即可拉取该分支的自动化套件与 YAML 手工用例。
3. **执行与验收**：
   - 自动化测试：触发 Hurl / k6 套件，或通过 CLI / Webhook 在 CI 中自动执行并回写 Commit Status、PR 评论与飞书卡片。
   - 人工验收：进入 **「用例与验收计划 → 新建验收计划」**，勾选 **「从目标分支拉取 `tests/manual/*.yaml`（分支版本快照）」**，逐条打勾/记备注/提 Issue，并一键提交 `QA Approved / Changes Requested`。

---

## 如何导入测试用例

TestPulse 支持 **3 类测试资产导入**，全部遵循 **Repo-First（仓库为单一事实源）** 原则，同时保留 Web 端临时录入手工用例的能力。

### 推荐的业务仓库目录结构

```text
your-business-repo/
├── .testops.yaml                 # 测试清单：声明自动化套件、手工用例目录、排除分支
└── tests/
    ├── manual/                   # 手工测试用例（Git-Native YAML，支持多文件与子目录）
    │   ├── auth.yaml
    │   └── order/
    │       └── checkout.yaml
    ├── api/
    │   └── smoke/
    │       └── health.hurl       # Hurl 接口测试用例
    └── perf/
        └── smoke_load.js         # k6 压测脚本
```

---

### 一、导入「手工测试用例」

手工用例支持 **两种导入/维护方式**，两者可以共存且互不覆盖：

#### 方式 1：Git-Native YAML 导入（推荐，随分支与 PR 版本对齐）

在业务仓库的 `tests/manual/` 目录下创建任意数量 `.yaml` / `.yml` 文件（支持嵌套子目录；如需改目录名，可在 `.testops.yaml` 中设置 `manual_path`）：

```yaml
# tests/manual/auth.yaml
module: 认证与权限            # 模块名（可选，留空时默认取文件名）
cases:
  - id: login-invalid-pwd    # 文件内唯一 ID（可选，推荐显式指定以便长期追踪与幂等更新）
    title: 错误密码登录应返回明确提示
    priority: P0             # 可选：P0 | P1 | P2 | P3（默认 P1）
    tags: [auth, smoke]      # 可选标签
    steps:                   # 验证步骤与预期结果
      - action: 在登录页输入正确账号和错误密码后点击提交
        expected: 页面提示「用户名或密码错误」，不出现 500 报错
      - action: 连续输错 5 次密码
        expected: 触发限流提示，防止暴力破解

  - id: logout-clears-token
    title: 退出登录后历史 Token 立即失效
    priority: P1
    steps:
      - action: 点击退出登录并复用旧 Authorization 请求私有接口
        expected: 接口返回 HTTP 401
```

**字段说明：**

| 字段 | 必填 | 说明 |
| :--- | :---: | :--- |
| `module` | 否 | 所属模块名；留空时默认取 YAML 文件名（不含后缀） |
| `cases` | 是 | 用例数组，至少包含 1 条 |
| `cases[].id` | 否 | 文件内唯一标识；最终组合为 `source_path`（如 `tests/manual/auth.yaml#login-invalid-pwd`）作为幂等更新键 |
| `cases[].title` | 是 | 用例标题 |
| `cases[].priority` | 否 | `P0` / `P1` / `P2` / `P3`，默认 `P1` |
| `cases[].tags` | 否 | 字符串标签数组 |
| `cases[].steps` | 否 | 步骤数组，每项包含 `action`（操作步骤）和 `expected`（预期结果） |

**如何触发导入到 TestPulse：**
1. **方式 A（全量同步到用例库）**：顶部栏选好项目和目标分支/PR → 点击顶部 **「同步当前分支」**（或在「用例库」页点击同步），系统会拉取该分支的 `.testops.yaml` 和 `tests/manual/**/*.yaml`。
   - 重复同步同一 `source_path` 会**就地更新**，不会产生重复条目；
   - **不会影响**在 Web 界面手动录入的临时用例。
2. **方式 B（按分支直接生成验收快照，推荐用于 PR/发版验收）**：
   - 进入 **「用例与验收计划 → 新建验收计划」**，选择目标分支/PR，勾选 **「从目标分支拉取 `tests/manual/*.yaml`（分支版本快照）」**；
   - 即使当前用例库为空，也会实时检出该分支的 YAML 并将标题、步骤、来源路径固化到本次验收计划的 `case_snapshot` 中，**多分支并发验收互不覆盖**。
3. **本地/CI 提前校验格式**：
   ```bash
   ./bin/testops-cli validate .testops.yaml
   ```
   会自动同时校验 `.testops.yaml` 和 `tests/manual/**/*.yaml` 的语法、必填项、重复 ID 与优先级。

> 完整示例可参考仓库自带的 [tests/manual/testpulse.yaml](tests/manual/testpulse.yaml) 与 [examples/sample-repo/tests/manual/core.yaml](examples/sample-repo/tests/manual/core.yaml)。

#### 方式 2：Web 界面直接录入（适合临时补充）

- 进入 **「用例与验收计划 → 用例库」**，点击右上角 **「+ 新建手工用例」**，填写模块、优先级、标题及多条步骤/预期结果即可保存。
- 这类用例会标记为 `Web 手工`，与 `Git YAML` 用例共存，在新建验收计划时可自由组合勾选。

---

### 二、导入「自动化测试用例」（Hurl / k6）

在业务仓库根目录创建 `.testops.yaml`，声明你的接口测试和压测套件：

```yaml
version: 1
manual_path: tests/manual    # 可选，默认 tests/manual
exclude_branches:            # 可选，分支下拉框中隐藏无需测试的运维/文档分支（支持 * 通配符）
  - "gitops*"
  - "gh-pages"
  - "dependabot/*"

suites:
  - id: smoke-api
    name: API 冒烟测试
    type: hurl               # hurl | http | k6 | junit
    path: tests/api/smoke    # 目录或单个 .hurl 文件
    tags: [pr, postsync, smoke]
    timeout: 60s

  - id: perf-smoke
    name: k6 压测
    type: k6
    script: tests/perf/smoke_load.js
    tags: [release, manual]
    timeout: 3m
    defaults:
      vus: 10
      duration: 30s
    thresholds:
      p95_regression_pct: 20
      max_error_rate: 0.01
```

**示例 Hurl 文件（`tests/api/smoke/health.hurl`）：**
```hurl
# Verify health endpoint
GET {{base_url}}/api/v1/health
HTTP 200
[Asserts]
jsonpath "$.status" == "ok"
```

**如何导入与执行：**
1. 导入仓库时默认会自动同步 `.testops.yaml`；后续新增或修改套件后，点击顶部 **「同步当前分支」** 即可更新用例库中的自动化套件列表。
2. 点击 **「项目与环境 → 触发测试套件」**，选择套件、分支和目标环境即可立即运行；也可以通过 `testops-cli run` 或 GitHub/GitLab Webhook 在 CI/CD 中自动触发。

---

### 三、导入「多语言单测报告」（JUnit XML）

Go (`gotestsum`)、Python (`pytest --junitxml`)、TypeScript (`vitest --reporter=junit`)、Rust (`cargo nextest`) 的单元测试报告，可通过 CLI 或 API 一键上报到 TestPulse 汇聚展示：

```bash
./bin/testops-cli ingest-junit \
  --server https://testpulse.example.com \
  --project <PROJECT_ID> \
  --suite unit-tests \
  --ref main \
  --sha <COMMIT_SHA> \
  --file junit.xml
```

也可以在 Web 端 **「执行报告」** 页面直接上传/粘贴 JUnit XML。

---

## `tags` 说明与内置触发规则

在 `.testops.yaml`（自动化套件）和 `tests/manual/*.yaml`（手工用例）中都可以声明 `tags: [...]`。**`tags` 没有固定枚举限制**，分为「内置触发标签」和「自定义分类标签」两类：

### 1. 内置 Webhook 触发标签（仅对 `.testops.yaml` 自动化套件生效）

当业务仓库配置了 TestPulse Webhook（`/api/v1/webhooks/github` 或 `/api/v1/webhooks/gitlab`）时，后端会严格匹配以下 **3 个**标签自动触发对应套件：

| Tag | 触发事件 | 说明 |
| :--- | :--- | :--- |
| `pr` | GitHub `pull_request` / GitLab `merge_request`（创建、更新、重开） | 仅在提 PR / MR 时自动执行，适合 PR 门禁与预览环境验证 |
| `main` | GitHub / GitLab `push` | 仅在 Push 事件时自动执行，适合合入主干后的回归验证 |
| `smoke` | **以上两类事件均触发** | 通用冒烟标签，无论 Push 还是 PR/MR 都会自动执行 |

> 仅通过 Web 界面手动点击「触发测试套件」或 `testops-cli run --suite <id>` 执行时，不受 `tags` 限制，按指定 `suite_id` 直接运行。

### 2. 自定义分类标签（自由填写，无硬编码行为）

除上述 3 个 Webhook 触发标签外，其余标签均无内置硬编码逻辑，可按你的团队习惯自由命名并随代码存入数据库 `test_cases.tags`：

- **常见约定示例**：
  - 按阶段：`postsync`（Argo CD PostSync 阶段参考）、`release`（发版前）、`regression`（全量回归）、`manual`（仅手动触发）
  - 按业务域：`auth`、`orders`、`billing`、`security`、`perf`、`git-native`
- **当前界面说明**：`tags` 已由后端完整解析持久化并通过 API 返回，目前 Web 界面尚未渲染标签徽章与按标签筛选交互（后续可按需开启）。

---

## 分支过滤配置（排除 GitOps 等非业务分支）

TestPulse **不会硬编码隐藏任何分支**，支持以下三层按需配置（合并生效，支持 `*` 通配符；项目默认分支永远不会被误排除）：

1. **项目级（Web 页面）**：在 **「项目与环境 → 编辑项目」** 的「排除分支规则」中填写（如 `gitops*, gh-pages, dependabot/*`），保存后顶部分支下拉框即时生效。
2. **仓库级（`.testops.yaml`）**：在业务仓库 `.testops.yaml` 中配置 `exclude_branches`。
3. **全局级（环境变量）**：通过 `TESTPULSE_EXCLUDE_BRANCHES`（逗号分隔）统一设置。

---

## 本地运行与 CLI 用法

### 1. 本地秒启（内存模式，零依赖）
```bash
make build
./bin/testpulse
# 打开 http://localhost:8080
```

### 2. Docker Compose（含 PostgreSQL 16）
```bash
docker compose up --build
```

### 3. CLI 常用命令
```bash
# 校验 .testops.yaml 与 tests/manual/*.yaml
./bin/testops-cli validate .testops.yaml

# 触发测试并等待门禁结果（失败退出非 0，适合 Jenkins / GitHub Actions / Argo CD PostSync）
./bin/testops-cli run \
  --server http://localhost:8080 \
  --project <PROJECT_ID> \
  --suite smoke-api \
  --base-url https://preview.example.com \
  --ref feat/demo \
  --sha <COMMIT_SHA> \
  --pr 61 \
  --source argocd

# 上报 JUnit XML 单测报告
./bin/testops-cli ingest-junit \
  --server http://localhost:8080 \
  --project <PROJECT_ID> \
  --suite unit-tests \
  --file junit.xml
```

### 4. 关键环境变量

| 环境变量 | 说明 |
| :--- | :--- |
| `TESTPULSE_DATABASE_URL` | PostgreSQL 16 连接串；留空则使用内存模式 |
| `TESTPULSE_PUBLIC_URL` | 外部访问地址（用于 PR 评论与飞书卡片中的报告跳转链接） |
| `TESTPULSE_API_KEY` | 可选全局 API Key，配置后所有 `/api/v1/*` 接口（除 health/webhooks）需鉴权 |
| `GITHUB_TOKEN` | GitHub PAT，用于仓库发现、拉取分支/PR、回写 Commit Status/评论与提 Issue |
| `GITLAB_TOKEN` / `GITLAB_BASE_URL` | GitLab PAT 与实例地址（如自建 GitLab），用于仓库发现与双向回写 |
| `FEISHU_WEBHOOK_URL` | 默认飞书群机器人 Webhook（也可在单个项目上单独覆写） |
| `TESTPULSE_EXCLUDE_BRANCHES` | 可选全局排除分支规则（逗号分隔，如 `gitops*,gh-pages`） |
