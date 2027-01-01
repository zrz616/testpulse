-- TestPulse initial schema (PostgreSQL 16+)
-- Matches the 8 core entities in the architecture blueprint.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS projects (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name                TEXT NOT NULL UNIQUE,
    description         TEXT NOT NULL DEFAULT '',
    scm_type            TEXT NOT NULL CHECK (scm_type IN ('github', 'gitlab', 'local')),
    repo_url            TEXT NOT NULL,
    scm_base_url        TEXT NOT NULL DEFAULT '',
    default_branch      TEXT NOT NULL DEFAULT 'main',
    exclude_branches    JSONB NOT NULL DEFAULT '[]'::jsonb,
    scm_credential_ref  TEXT NOT NULL DEFAULT '',
    feishu_webhook_url  TEXT NOT NULL DEFAULT '',
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS environments (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    base_url    TEXT NOT NULL,
    variables   JSONB NOT NULL DEFAULT '{}'::jsonb,
    secret_refs JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, name)
);

CREATE TABLE IF NOT EXISTS test_cases (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    module_path TEXT NOT NULL DEFAULT 'general',
    title       TEXT NOT NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('manual', 'automated')),
    source_path TEXT NOT NULL DEFAULT '',
    suite_id    TEXT NOT NULL DEFAULT '',
    priority    TEXT NOT NULL DEFAULT 'P1' CHECK (priority IN ('P0', 'P1', 'P2', 'P3')),
    tags        JSONB NOT NULL DEFAULT '[]'::jsonb,
    steps       JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_test_cases_project ON test_cases(project_id);

CREATE TABLE IF NOT EXISTS test_plans (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    git_ref     TEXT NOT NULL DEFAULT 'main',
    pr_number   INT NOT NULL DEFAULT 0,
    status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'passed', 'failed', 'archived')),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_test_plans_project ON test_plans(project_id);

CREATE TABLE IF NOT EXISTS plan_items (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    plan_id       UUID NOT NULL REFERENCES test_plans(id) ON DELETE CASCADE,
    case_id       UUID NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
    case_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    manual_status TEXT NOT NULL DEFAULT 'pending' CHECK (manual_status IN ('pending', 'pass', 'fail', 'blocked')),
    assignee      TEXT NOT NULL DEFAULT '',
    notes         TEXT NOT NULL DEFAULT '',
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (plan_id, case_id)
);

CREATE TABLE IF NOT EXISTS test_runs (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    plan_id         UUID REFERENCES test_plans(id) ON DELETE SET NULL,
    environment_id  UUID REFERENCES environments(id) ON DELETE SET NULL,
    suite_id        TEXT NOT NULL,
    runner_type     TEXT NOT NULL CHECK (runner_type IN ('hurl', 'http', 'k6', 'junit')),
    trigger_source  TEXT NOT NULL DEFAULT 'manual' CHECK (trigger_source IN ('manual', 'jenkins', 'argocd', 'cron', 'cli')),
    git_ref         TEXT NOT NULL DEFAULT 'main',
    commit_sha      TEXT NOT NULL DEFAULT '',
    pr_number       INT NOT NULL DEFAULT 0,
    target_base_url TEXT NOT NULL DEFAULT '',
    status          TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'passed', 'failed', 'error', 'cancelled')),
    summary         JSONB NOT NULL DEFAULT '{}'::jsonb,
    logs            TEXT NOT NULL DEFAULT '',
    started_at      TIMESTAMPTZ,
    finished_at     TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_test_runs_project_created ON test_runs(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS run_results (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id       UUID NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
    case_key     TEXT NOT NULL,
    name         TEXT NOT NULL,
    status       TEXT NOT NULL CHECK (status IN ('passed', 'failed', 'skipped')),
    duration_ms  BIGINT NOT NULL DEFAULT 0,
    detail       JSONB NOT NULL DEFAULT '{}'::jsonb,
    artifact_url TEXT NOT NULL DEFAULT '',
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_run_results_run ON run_results(run_id);

CREATE TABLE IF NOT EXISTS perf_baselines (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    suite_id   TEXT NOT NULL,
    run_id     UUID NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
    git_tag    TEXT NOT NULL DEFAULT '',
    metrics    JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, suite_id)
);

CREATE TABLE IF NOT EXISTS defect_links (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    result_id    UUID REFERENCES run_results(id) ON DELETE CASCADE,
    plan_item_id UUID REFERENCES plan_items(id) ON DELETE CASCADE,
    scm_type     TEXT NOT NULL CHECK (scm_type IN ('github', 'gitlab')),
    issue_number TEXT NOT NULL,
    issue_url    TEXT NOT NULL,
    issue_state  TEXT NOT NULL DEFAULT 'open',
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (result_id IS NOT NULL OR plan_item_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_defect_links_result ON defect_links(result_id);
CREATE INDEX IF NOT EXISTS idx_defect_links_plan_item ON defect_links(plan_item_id);

-- Idempotent upgrades for existing databases
ALTER TABLE projects ADD COLUMN IF NOT EXISTS exclude_branches JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE test_plans ADD COLUMN IF NOT EXISTS pr_number INT NOT NULL DEFAULT 0;
ALTER TABLE plan_items ADD COLUMN IF NOT EXISTS case_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE defect_links ALTER COLUMN result_id DROP NOT NULL;
ALTER TABLE defect_links ADD COLUMN IF NOT EXISTS plan_item_id UUID REFERENCES plan_items(id) ON DELETE CASCADE;

CREATE TABLE IF NOT EXISTS schedules (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    environment_id  UUID REFERENCES environments(id) ON DELETE SET NULL,
    name            TEXT NOT NULL,
    suite_id        TEXT NOT NULL,
    git_ref         TEXT NOT NULL DEFAULT 'main',
    interval_mins   INT NOT NULL DEFAULT 60 CHECK (interval_mins >= 1),
    enabled         BOOLEAN NOT NULL DEFAULT TRUE,
    last_run_at     TIMESTAMPTZ,
    next_run_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_schedules_project ON schedules(project_id);
