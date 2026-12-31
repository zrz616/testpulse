# TestPulse

**Git-Native 持续测试与用例管理系统** — 面向小团队研发流打造，以业务仓库为单一事实源，原生支持 **Hurl** 接口功能测试、**k6** 压测与性能基线对比、**JUnit XML** 单测汇聚、**GitHub / GitLab** 双向回写与 **飞书** 告警卡片。

## 核心特性

- **Repo-First（`.testops.yaml`）**：接口测试（`.hurl`）与压测脚本（`k6`）直接存放在业务仓库中，随分支/PR/Tag 自动版本对齐。
- **可插拔 Runner 架构**：
  - **Hurl Runner**：优先调用系统 `hurl` 二进制；本地无 `hurl` 时自动回退到内置零依赖 Go `.hurl` 子集执行器，输出逐条断言、脱敏 HTTP 快照与一键复现 `curl`。
  - **k6 Runner**：支持本地 `k6` 或 Docker `grafana/k6` 执行，自动解析 `P50/P90/P95/P99/RPS/ErrorRate`，并对比历史性能基线拦截退化。
  - **JUnit XML 上报**：兼容 Go / Python / TypeScript / Rust 单测报告汇聚。
- **GitHub & GitLab 统一适配**：支持拉取仓库配置、更新 Commit Status、发送 PR/MR 折叠摘要评论、以及失败用例一键提 Issue（GitLab 适配层自动规范化自建实例的外部 Base URL）。
- **轻量用例库与人工 QA 验收闭环**：列表管理手工（支持步骤/预期）+ 自动化用例，按版本/PR 建验收清单（`pass / fail / blocked` + 验收人/备注 + 失败一键提 Issue），一键提交 **`QA Approved / Changes Requested`** 回写 PR/MR 评论与飞书卡片。
- **定时回归 & 原生 Webhook**：内置定时任务调度器（夜间接口回归/定时 k6 压测）、任务一键取消、SSE 实时日志流、GitHub/GitLab 原生 Webhook 触发与可选 `TESTPULSE_API_KEY` 鉴权。
- **极简部署 & CI/CD 模板**：Go 控制面 + `go:embed` 单镜像内置 React 前端 + PostgreSQL 16；仓库内置 K3s 部署清单（`deploy/k8s/`）、Argo CD `PostSync` Hook 与 Jenkinsfile 接入片段（`examples/cicd/`）。

## 快速开始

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

### 3. CLI 用法（适配 Jenkins / Argo CD PostSync）
```bash
# 校验业务仓库 .testops.yaml
./bin/testops-cli validate examples/sample-repo/.testops.yaml

# 触发测试并等待质量门禁结果（失败退出非 0）
./bin/testops-cli run \
  --server http://localhost:8080 \
  --project <PROJECT_ID> \
  --suite smoke-api \
  --base-url https://admin-video-pr-61.tapmaster.io \
  --ref feat/demo \
  --sha <COMMIT_SHA> \
  --pr 61 \
  --source argocd

# 上报 Go / pytest / Vitest / Cargo 的 JUnit XML
./bin/testops-cli ingest-junit \
  --server http://localhost:8080 \
  --project <PROJECT_ID> \
  --suite unit-tests \
  --file junit.xml
```
