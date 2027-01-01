package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/zrz616/testpulse/internal/domain"
)

// PostgresStore persists TestPulse data in PostgreSQL 16+.
type PostgresStore struct {
	pool *pgxpool.Pool
}

func NewPostgresStore(ctx context.Context, dsn string, migrationSQL string) (*PostgresStore, error) {
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		return nil, fmt.Errorf("connect postgres: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping postgres: %w", err)
	}
	if migrationSQL != "" {
		if _, err := pool.Exec(ctx, migrationSQL); err != nil {
			pool.Close()
			return nil, fmt.Errorf("apply migrations: %w", err)
		}
	}
	return &PostgresStore{pool: pool}, nil
}

func (s *PostgresStore) Close() {
	if s.pool != nil {
		s.pool.Close()
	}
}

func mapPGError(err error) error {
	if err == nil {
		return nil
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		return ErrConflict
	}
	return err
}

func (s *PostgresStore) CreateProject(ctx context.Context, p domain.Project) (domain.Project, error) {
	if p.ID == "" {
		p.ID = uuid.NewString()
	}
	if p.DefaultBranch == "" {
		p.DefaultBranch = "main"
	}
	exclJSON, _ := json.Marshal(nonNilSlice(p.ExcludeBranches))
	err := s.pool.QueryRow(ctx, `
		INSERT INTO projects (id, name, description, scm_type, repo_url, scm_base_url, default_branch, exclude_branches, scm_credential_ref, feishu_webhook_url)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
		RETURNING created_at, updated_at
	`, p.ID, p.Name, p.Description, p.SCMType, p.RepoURL, p.SCMBaseURL, p.DefaultBranch, exclJSON, p.SCMCredentialRef, p.FeishuWebhookURL).
		Scan(&p.CreatedAt, &p.UpdatedAt)
	return p, mapPGError(err)
}

func (s *PostgresStore) GetProject(ctx context.Context, id string) (domain.Project, error) {
	var p domain.Project
	var exclRaw []byte
	err := s.pool.QueryRow(ctx, `
		SELECT id, name, description, scm_type, repo_url, scm_base_url, default_branch, exclude_branches, scm_credential_ref, feishu_webhook_url, created_at, updated_at
		FROM projects WHERE id = $1
	`, id).Scan(&p.ID, &p.Name, &p.Description, &p.SCMType, &p.RepoURL, &p.SCMBaseURL, &p.DefaultBranch, &exclRaw, &p.SCMCredentialRef, &p.FeishuWebhookURL, &p.CreatedAt, &p.UpdatedAt)
	if err == nil {
		_ = json.Unmarshal(exclRaw, &p.ExcludeBranches)
	}
	return p, mapPGError(err)
}

func (s *PostgresStore) ListProjects(ctx context.Context) ([]domain.Project, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, name, description, scm_type, repo_url, scm_base_url, default_branch, exclude_branches, scm_credential_ref, feishu_webhook_url, created_at, updated_at
		FROM projects ORDER BY created_at DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.Project, 0)
	for rows.Next() {
		var p domain.Project
		var exclRaw []byte
		if err := rows.Scan(&p.ID, &p.Name, &p.Description, &p.SCMType, &p.RepoURL, &p.SCMBaseURL, &p.DefaultBranch, &exclRaw, &p.SCMCredentialRef, &p.FeishuWebhookURL, &p.CreatedAt, &p.UpdatedAt); err != nil {
			return nil, err
		}
		_ = json.Unmarshal(exclRaw, &p.ExcludeBranches)
		out = append(out, p)
	}
	return out, rows.Err()
}

func (s *PostgresStore) UpdateProject(ctx context.Context, p domain.Project) (domain.Project, error) {
	exclJSON, _ := json.Marshal(nonNilSlice(p.ExcludeBranches))
	err := s.pool.QueryRow(ctx, `
		UPDATE projects
		SET name=$2, description=$3, scm_type=$4, repo_url=$5, scm_base_url=$6, default_branch=$7, exclude_branches=$8, scm_credential_ref=$9, feishu_webhook_url=$10, updated_at=NOW()
		WHERE id=$1
		RETURNING created_at, updated_at
	`, p.ID, p.Name, p.Description, p.SCMType, p.RepoURL, p.SCMBaseURL, p.DefaultBranch, exclJSON, p.SCMCredentialRef, p.FeishuWebhookURL).
		Scan(&p.CreatedAt, &p.UpdatedAt)
	return p, mapPGError(err)
}

func (s *PostgresStore) DeleteProject(ctx context.Context, id string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM projects WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *PostgresStore) CreateEnvironment(ctx context.Context, env domain.Environment) (domain.Environment, error) {
	if env.ID == "" {
		env.ID = uuid.NewString()
	}
	varsJSON, _ := json.Marshal(nonNilMap(env.Variables))
	secJSON, _ := json.Marshal(nonNilMap(env.SecretRefs))
	err := s.pool.QueryRow(ctx, `
		INSERT INTO environments (id, project_id, name, base_url, variables, secret_refs)
		VALUES ($1,$2,$3,$4,$5,$6)
		RETURNING created_at, updated_at
	`, env.ID, env.ProjectID, env.Name, env.BaseURL, varsJSON, secJSON).Scan(&env.CreatedAt, &env.UpdatedAt)
	return env, mapPGError(err)
}

func (s *PostgresStore) GetEnvironment(ctx context.Context, id string) (domain.Environment, error) {
	var env domain.Environment
	var varsRaw, secRaw []byte
	err := s.pool.QueryRow(ctx, `
		SELECT id, project_id, name, base_url, variables, secret_refs, created_at, updated_at
		FROM environments WHERE id=$1
	`, id).Scan(&env.ID, &env.ProjectID, &env.Name, &env.BaseURL, &varsRaw, &secRaw, &env.CreatedAt, &env.UpdatedAt)
	if err != nil {
		return env, mapPGError(err)
	}
	_ = json.Unmarshal(varsRaw, &env.Variables)
	_ = json.Unmarshal(secRaw, &env.SecretRefs)
	return env, nil
}

func (s *PostgresStore) ListEnvironments(ctx context.Context, projectID string) ([]domain.Environment, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, project_id, name, base_url, variables, secret_refs, created_at, updated_at
		FROM environments
		WHERE ($1 = '' OR project_id::text = $1)
		ORDER BY name ASC
	`, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.Environment, 0)
	for rows.Next() {
		var env domain.Environment
		var varsRaw, secRaw []byte
		if err := rows.Scan(&env.ID, &env.ProjectID, &env.Name, &env.BaseURL, &varsRaw, &secRaw, &env.CreatedAt, &env.UpdatedAt); err != nil {
			return nil, err
		}
		_ = json.Unmarshal(varsRaw, &env.Variables)
		_ = json.Unmarshal(secRaw, &env.SecretRefs)
		out = append(out, env)
	}
	return out, rows.Err()
}

func (s *PostgresStore) UpdateEnvironment(ctx context.Context, env domain.Environment) (domain.Environment, error) {
	varsJSON, _ := json.Marshal(nonNilMap(env.Variables))
	secJSON, _ := json.Marshal(nonNilMap(env.SecretRefs))
	err := s.pool.QueryRow(ctx, `
		UPDATE environments SET name=$2, base_url=$3, variables=$4, secret_refs=$5, updated_at=NOW()
		WHERE id=$1
		RETURNING created_at, updated_at
	`, env.ID, env.Name, env.BaseURL, varsJSON, secJSON).Scan(&env.CreatedAt, &env.UpdatedAt)
	return env, mapPGError(err)
}

func (s *PostgresStore) DeleteEnvironment(ctx context.Context, id string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM environments WHERE id=$1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *PostgresStore) CreateTestCase(ctx context.Context, tc domain.TestCase) (domain.TestCase, error) {
	if tc.ID == "" {
		tc.ID = uuid.NewString()
	}
	if tc.ModulePath == "" {
		tc.ModulePath = "general"
	}
	if tc.Kind == "" {
		tc.Kind = "manual"
	}
	if tc.Priority == "" {
		tc.Priority = "P1"
	}
	tagsJSON, _ := json.Marshal(nonNilSlice(tc.Tags))
	stepsJSON, _ := json.Marshal(tc.Steps)
	err := s.pool.QueryRow(ctx, `
		INSERT INTO test_cases (id, project_id, module_path, title, kind, source_path, suite_id, priority, tags, steps)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
		RETURNING created_at, updated_at
	`, tc.ID, tc.ProjectID, tc.ModulePath, tc.Title, tc.Kind, tc.SourcePath, tc.SuiteID, tc.Priority, tagsJSON, stepsJSON).
		Scan(&tc.CreatedAt, &tc.UpdatedAt)
	return tc, mapPGError(err)
}

func (s *PostgresStore) UpsertAutomatedCase(ctx context.Context, tc domain.TestCase) (domain.TestCase, error) {
	var existingID string
	err := s.pool.QueryRow(ctx, `
		SELECT id FROM test_cases
		WHERE project_id=$1 AND kind='automated' AND source_path=$2 AND suite_id=$3
		LIMIT 1
	`, tc.ProjectID, tc.SourcePath, tc.SuiteID).Scan(&existingID)
	if err == nil {
		tc.ID = existingID
		return s.UpdateTestCase(ctx, tc)
	}
	tc.Kind = "automated"
	return s.CreateTestCase(ctx, tc)
}

func (s *PostgresStore) UpsertGitManualCase(ctx context.Context, tc domain.TestCase) (domain.TestCase, error) {
	tc.Kind = "manual"
	if tc.SourcePath != "" {
		var existingID string
		err := s.pool.QueryRow(ctx, `
			SELECT id FROM test_cases
			WHERE project_id=$1 AND kind='manual' AND source_path=$2
			LIMIT 1
		`, tc.ProjectID, tc.SourcePath).Scan(&existingID)
		if err == nil {
			tc.ID = existingID
			return s.UpdateTestCase(ctx, tc)
		}
	}
	return s.CreateTestCase(ctx, tc)
}

func (s *PostgresStore) ListTestCases(ctx context.Context, projectID string) ([]domain.TestCase, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, project_id, module_path, title, kind, source_path, suite_id, priority, tags, steps, created_at, updated_at
		FROM test_cases
		WHERE ($1 = '' OR project_id::text = $1)
		ORDER BY module_path ASC, title ASC
	`, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.TestCase, 0)
	for rows.Next() {
		var tc domain.TestCase
		var tagsRaw, stepsRaw []byte
		if err := rows.Scan(&tc.ID, &tc.ProjectID, &tc.ModulePath, &tc.Title, &tc.Kind, &tc.SourcePath, &tc.SuiteID, &tc.Priority, &tagsRaw, &stepsRaw, &tc.CreatedAt, &tc.UpdatedAt); err != nil {
			return nil, err
		}
		_ = json.Unmarshal(tagsRaw, &tc.Tags)
		_ = json.Unmarshal(stepsRaw, &tc.Steps)
		out = append(out, tc)
	}
	return out, rows.Err()
}

func (s *PostgresStore) UpdateTestCase(ctx context.Context, tc domain.TestCase) (domain.TestCase, error) {
	tagsJSON, _ := json.Marshal(nonNilSlice(tc.Tags))
	stepsJSON, _ := json.Marshal(tc.Steps)
	err := s.pool.QueryRow(ctx, `
		UPDATE test_cases
		SET module_path=$2, title=$3, kind=$4, source_path=$5, suite_id=$6, priority=$7, tags=$8, steps=$9, updated_at=NOW()
		WHERE id=$1
		RETURNING created_at, updated_at
	`, tc.ID, tc.ModulePath, tc.Title, tc.Kind, tc.SourcePath, tc.SuiteID, tc.Priority, tagsJSON, stepsJSON).
		Scan(&tc.CreatedAt, &tc.UpdatedAt)
	return tc, mapPGError(err)
}

func (s *PostgresStore) DeleteTestCase(ctx context.Context, id string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM test_cases WHERE id=$1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

type planCaseSnapshot struct {
	Title      string              `json:"title,omitempty"`
	ModulePath string              `json:"module_path,omitempty"`
	Kind       string              `json:"kind,omitempty"`
	SourcePath string              `json:"source_path,omitempty"`
	Priority   string              `json:"priority,omitempty"`
	Steps      []domain.ManualStep `json:"steps,omitempty"`
}

func (s *PostgresStore) CreateTestPlan(ctx context.Context, plan domain.TestPlan, caseIDs []string) (domain.TestPlan, error) {
	allCases, err := s.ListTestCases(ctx, plan.ProjectID)
	if err != nil {
		return plan, err
	}
	byID := make(map[string]domain.TestCase, len(allCases))
	for _, tc := range allCases {
		byID[tc.ID] = tc
	}
	selected := make([]domain.TestCase, 0, len(caseIDs))
	for _, cid := range caseIDs {
		if tc, ok := byID[cid]; ok {
			selected = append(selected, tc)
		}
	}
	return s.CreateTestPlanWithSnapshots(ctx, plan, selected)
}

func (s *PostgresStore) CreateTestPlanWithSnapshots(ctx context.Context, plan domain.TestPlan, cases []domain.TestCase) (domain.TestPlan, error) {
	if plan.ID == "" {
		plan.ID = uuid.NewString()
	}
	if plan.Status == "" {
		plan.Status = "open"
	}
	if plan.GitRef == "" {
		plan.GitRef = "main"
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return plan, err
	}
	defer tx.Rollback(ctx)

	err = tx.QueryRow(ctx, `
		INSERT INTO test_plans (id, project_id, name, description, git_ref, pr_number, status)
		VALUES ($1,$2,$3,$4,$5,$6,$7)
		RETURNING created_at, updated_at
	`, plan.ID, plan.ProjectID, plan.Name, plan.Description, plan.GitRef, plan.PRNumber, plan.Status).Scan(&plan.CreatedAt, &plan.UpdatedAt)
	if err != nil {
		return plan, mapPGError(err)
	}

	for _, tc := range cases {
		if tc.ID == "" {
			continue
		}
		snapJSON, _ := json.Marshal(planCaseSnapshot{
			Title:      tc.Title,
			ModulePath: tc.ModulePath,
			Kind:       tc.Kind,
			SourcePath: tc.SourcePath,
			Priority:   tc.Priority,
			Steps:      tc.Steps,
		})
		_, err = tx.Exec(ctx, `
			INSERT INTO plan_items (id, plan_id, case_id, case_snapshot, manual_status)
			VALUES ($1,$2,$3,$4,'pending')
			ON CONFLICT (plan_id, case_id) DO NOTHING
		`, uuid.NewString(), plan.ID, tc.ID, snapJSON)
		if err != nil {
			return plan, mapPGError(err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return plan, err
	}
	return plan, nil
}

func (s *PostgresStore) GetTestPlan(ctx context.Context, id string) (domain.TestPlan, error) {
	var p domain.TestPlan
	err := s.pool.QueryRow(ctx, `
		SELECT id, project_id, name, description, git_ref, pr_number, status, created_at, updated_at
		FROM test_plans WHERE id=$1
	`, id).Scan(&p.ID, &p.ProjectID, &p.Name, &p.Description, &p.GitRef, &p.PRNumber, &p.Status, &p.CreatedAt, &p.UpdatedAt)
	return p, mapPGError(err)
}

func (s *PostgresStore) ListTestPlans(ctx context.Context, projectID string) ([]domain.TestPlan, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, project_id, name, description, git_ref, pr_number, status, created_at, updated_at
		FROM test_plans
		WHERE ($1 = '' OR project_id::text = $1)
		ORDER BY created_at DESC
	`, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.TestPlan, 0)
	for rows.Next() {
		var p domain.TestPlan
		if err := rows.Scan(&p.ID, &p.ProjectID, &p.Name, &p.Description, &p.GitRef, &p.PRNumber, &p.Status, &p.CreatedAt, &p.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (s *PostgresStore) UpdateTestPlanStatus(ctx context.Context, id string, status string) (domain.TestPlan, error) {
	var p domain.TestPlan
	err := s.pool.QueryRow(ctx, `
		UPDATE test_plans SET status=$2, updated_at=NOW()
		WHERE id=$1
		RETURNING id, project_id, name, description, git_ref, pr_number, status, created_at, updated_at
	`, id, status).Scan(&p.ID, &p.ProjectID, &p.Name, &p.Description, &p.GitRef, &p.PRNumber, &p.Status, &p.CreatedAt, &p.UpdatedAt)
	return p, mapPGError(err)
}

func applyPlanSnapshot(item *domain.PlanItem, snapRaw, tcStepsRaw []byte) {
	var snap planCaseSnapshot
	if len(snapRaw) > 0 && json.Unmarshal(snapRaw, &snap) == nil && snap.Title != "" {
		item.CaseTitle = snap.Title
		item.ModulePath = snap.ModulePath
		item.Kind = snap.Kind
		item.SourcePath = snap.SourcePath
		item.Priority = snap.Priority
		item.Steps = snap.Steps
		return
	}
	if len(tcStepsRaw) > 0 {
		_ = json.Unmarshal(tcStepsRaw, &item.Steps)
	}
}

func (s *PostgresStore) ListPlanItems(ctx context.Context, planID string) ([]domain.PlanItem, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT pi.id, pi.plan_id, pi.case_id, tc.title, tc.module_path, tc.kind, tc.source_path, tc.priority, tc.steps, pi.case_snapshot, pi.manual_status, pi.assignee, pi.notes, pi.updated_at
		FROM plan_items pi
		JOIN test_cases tc ON tc.id = pi.case_id
		WHERE pi.plan_id = $1
		ORDER BY tc.module_path ASC, tc.title ASC
	`, planID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.PlanItem, 0)
	for rows.Next() {
		var item domain.PlanItem
		var tcStepsRaw, snapRaw []byte
		if err := rows.Scan(&item.ID, &item.PlanID, &item.CaseID, &item.CaseTitle, &item.ModulePath, &item.Kind, &item.SourcePath, &item.Priority, &tcStepsRaw, &snapRaw, &item.ManualStatus, &item.Assignee, &item.Notes, &item.UpdatedAt); err != nil {
			return nil, err
		}
		applyPlanSnapshot(&item, snapRaw, tcStepsRaw)
		out = append(out, item)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range out {
		out[i].Defects, _ = s.listDefectLinksByPlanItem(ctx, out[i].ID)
	}
	return out, nil
}

func (s *PostgresStore) GetPlanItem(ctx context.Context, itemID string) (domain.PlanItem, error) {
	var item domain.PlanItem
	var tcStepsRaw, snapRaw []byte
	err := s.pool.QueryRow(ctx, `
		SELECT pi.id, pi.plan_id, pi.case_id, tc.title, tc.module_path, tc.kind, tc.source_path, tc.priority, tc.steps, pi.case_snapshot, pi.manual_status, pi.assignee, pi.notes, pi.updated_at
		FROM plan_items pi
		JOIN test_cases tc ON tc.id = pi.case_id
		WHERE pi.id = $1
	`, itemID).Scan(&item.ID, &item.PlanID, &item.CaseID, &item.CaseTitle, &item.ModulePath, &item.Kind, &item.SourcePath, &item.Priority, &tcStepsRaw, &snapRaw, &item.ManualStatus, &item.Assignee, &item.Notes, &item.UpdatedAt)
	if err != nil {
		return item, mapPGError(err)
	}
	applyPlanSnapshot(&item, snapRaw, tcStepsRaw)
	item.Defects, _ = s.listDefectLinksByPlanItem(ctx, item.ID)
	return item, nil
}

func (s *PostgresStore) UpdatePlanItem(ctx context.Context, itemID string, status domain.ManualStatus, assignee, notes string) (domain.PlanItem, error) {
	var item domain.PlanItem
	err := s.pool.QueryRow(ctx, `
		UPDATE plan_items
		SET manual_status=$2, assignee=$3, notes=$4, updated_at=NOW()
		WHERE id=$1
		RETURNING id, plan_id, case_id, manual_status, assignee, notes, updated_at
	`, itemID, status, assignee, notes).Scan(&item.ID, &item.PlanID, &item.CaseID, &item.ManualStatus, &item.Assignee, &item.Notes, &item.UpdatedAt)
	if err != nil {
		return item, mapPGError(err)
	}
	return s.GetPlanItem(ctx, itemID)
}

func (s *PostgresStore) CreateTestRun(ctx context.Context, run domain.TestRun) (domain.TestRun, error) {
	if run.ID == "" {
		run.ID = uuid.NewString()
	}
	if run.Status == "" {
		run.Status = domain.RunQueued
	}
	summaryJSON, _ := json.Marshal(run.Summary)
	err := s.pool.QueryRow(ctx, `
		INSERT INTO test_runs (id, project_id, plan_id, environment_id, suite_id, runner_type, trigger_source, git_ref, commit_sha, pr_number, target_base_url, status, summary, logs, started_at, finished_at)
		VALUES ($1,$2,NULLIF($3,'')::uuid,NULLIF($4,'')::uuid,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
		RETURNING created_at
	`, run.ID, run.ProjectID, run.PlanID, run.EnvironmentID, run.SuiteID, run.RunnerType, run.TriggerSource, run.GitRef, run.CommitSHA, run.PRNumber, run.TargetBaseURL, run.Status, summaryJSON, run.Logs, run.StartedAt, run.FinishedAt).
		Scan(&run.CreatedAt)
	return run, mapPGError(err)
}

func (s *PostgresStore) GetTestRun(ctx context.Context, id string) (domain.TestRun, error) {
	var r domain.TestRun
	var planID, envID *string
	var summaryRaw []byte
	err := s.pool.QueryRow(ctx, `
		SELECT id, project_id, plan_id::text, environment_id::text, suite_id, runner_type, trigger_source, git_ref, commit_sha, pr_number, target_base_url, status, summary, logs, started_at, finished_at, created_at
		FROM test_runs WHERE id=$1
	`, id).Scan(&r.ID, &r.ProjectID, &planID, &envID, &r.SuiteID, &r.RunnerType, &r.TriggerSource, &r.GitRef, &r.CommitSHA, &r.PRNumber, &r.TargetBaseURL, &r.Status, &summaryRaw, &r.Logs, &r.StartedAt, &r.FinishedAt, &r.CreatedAt)
	if err != nil {
		return r, mapPGError(err)
	}
	if planID != nil {
		r.PlanID = *planID
	}
	if envID != nil {
		r.EnvironmentID = *envID
	}
	_ = json.Unmarshal(summaryRaw, &r.Summary)
	return r, nil
}

func (s *PostgresStore) ListTestRuns(ctx context.Context, projectID string, limit int) ([]domain.TestRun, error) {
	if limit <= 0 {
		limit = 50
	}
	rows, err := s.pool.Query(ctx, `
		SELECT id, project_id, plan_id::text, environment_id::text, suite_id, runner_type, trigger_source, git_ref, commit_sha, pr_number, target_base_url, status, summary, started_at, finished_at, created_at
		FROM test_runs
		WHERE ($1 = '' OR project_id::text = $1)
		ORDER BY created_at DESC
		LIMIT $2
	`, projectID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.TestRun, 0)
	for rows.Next() {
		var r domain.TestRun
		var planID, envID *string
		var summaryRaw []byte
		if err := rows.Scan(&r.ID, &r.ProjectID, &planID, &envID, &r.SuiteID, &r.RunnerType, &r.TriggerSource, &r.GitRef, &r.CommitSHA, &r.PRNumber, &r.TargetBaseURL, &r.Status, &summaryRaw, &r.StartedAt, &r.FinishedAt, &r.CreatedAt); err != nil {
			return nil, err
		}
		if planID != nil {
			r.PlanID = *planID
		}
		if envID != nil {
			r.EnvironmentID = *envID
		}
		_ = json.Unmarshal(summaryRaw, &r.Summary)
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *PostgresStore) UpdateTestRun(ctx context.Context, run domain.TestRun) error {
	summaryJSON, _ := json.Marshal(run.Summary)
	tag, err := s.pool.Exec(ctx, `
		UPDATE test_runs
		SET status=$2, summary=$3, logs=$4, started_at=$5, finished_at=$6
		WHERE id=$1
	`, run.ID, run.Status, summaryJSON, run.Logs, run.StartedAt, run.FinishedAt)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *PostgresStore) SaveRunResults(ctx context.Context, runID string, results []domain.RunResult) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	for _, r := range results {
		if r.ID == "" {
			r.ID = uuid.NewString()
		}
		detailJSON, _ := json.Marshal(r.Detail)
		_, err := tx.Exec(ctx, `
			INSERT INTO run_results (id, run_id, case_key, name, status, duration_ms, detail, artifact_url)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
		`, r.ID, runID, r.CaseKey, r.Name, r.Status, r.DurationMs, detailJSON, r.ArtifactURL)
		if err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

func (s *PostgresStore) ListRunResults(ctx context.Context, runID string) ([]domain.RunResult, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, run_id, case_key, name, status, duration_ms, detail, artifact_url, created_at
		FROM run_results
		WHERE run_id=$1
		ORDER BY case_key ASC
	`, runID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.RunResult, 0)
	for rows.Next() {
		var r domain.RunResult
		var detailRaw []byte
		if err := rows.Scan(&r.ID, &r.RunID, &r.CaseKey, &r.Name, &r.Status, &r.DurationMs, &detailRaw, &r.ArtifactURL, &r.CreatedAt); err != nil {
			return nil, err
		}
		_ = json.Unmarshal(detailRaw, &r.Detail)
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range out {
		defects, err := s.listDefectLinks(ctx, out[i].ID)
		if err == nil {
			out[i].Defects = defects
		}
	}
	return out, nil
}

func (s *PostgresStore) GetRunResult(ctx context.Context, resultID string) (domain.RunResult, error) {
	var r domain.RunResult
	var detailRaw []byte
	err := s.pool.QueryRow(ctx, `
		SELECT id, run_id, case_key, name, status, duration_ms, detail, artifact_url, created_at
		FROM run_results WHERE id=$1
	`, resultID).Scan(&r.ID, &r.RunID, &r.CaseKey, &r.Name, &r.Status, &r.DurationMs, &detailRaw, &r.ArtifactURL, &r.CreatedAt)
	if err != nil {
		return r, mapPGError(err)
	}
	_ = json.Unmarshal(detailRaw, &r.Detail)
	r.Defects, _ = s.listDefectLinks(ctx, r.ID)
	return r, nil
}

func (s *PostgresStore) listDefectLinks(ctx context.Context, resultID string) ([]domain.DefectLink, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, COALESCE(result_id::text,''), COALESCE(plan_item_id::text,''), scm_type, issue_number, issue_url, issue_state, created_at
		FROM defect_links WHERE result_id=$1 ORDER BY created_at DESC
	`, resultID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.DefectLink, 0)
	for rows.Next() {
		var d domain.DefectLink
		if err := rows.Scan(&d.ID, &d.ResultID, &d.PlanItemID, &d.SCMType, &d.IssueNumber, &d.IssueURL, &d.IssueState, &d.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

func (s *PostgresStore) listDefectLinksByPlanItem(ctx context.Context, planItemID string) ([]domain.DefectLink, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, COALESCE(result_id::text,''), COALESCE(plan_item_id::text,''), scm_type, issue_number, issue_url, issue_state, created_at
		FROM defect_links WHERE plan_item_id=$1 ORDER BY created_at DESC
	`, planItemID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.DefectLink, 0)
	for rows.Next() {
		var d domain.DefectLink
		if err := rows.Scan(&d.ID, &d.ResultID, &d.PlanItemID, &d.SCMType, &d.IssueNumber, &d.IssueURL, &d.IssueState, &d.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

func (s *PostgresStore) SetPerfBaseline(ctx context.Context, b domain.PerfBaseline) (domain.PerfBaseline, error) {
	if b.ID == "" {
		b.ID = uuid.NewString()
	}
	metricsJSON, _ := json.Marshal(b.Metrics)
	err := s.pool.QueryRow(ctx, `
		INSERT INTO perf_baselines (id, project_id, suite_id, run_id, git_tag, metrics)
		VALUES ($1,$2,$3,$4,$5,$6)
		ON CONFLICT (project_id, suite_id) DO UPDATE
		SET run_id=EXCLUDED.run_id, git_tag=EXCLUDED.git_tag, metrics=EXCLUDED.metrics, created_at=NOW()
		RETURNING id, created_at
	`, b.ID, b.ProjectID, b.SuiteID, b.RunID, b.GitTag, metricsJSON).Scan(&b.ID, &b.CreatedAt)
	return b, mapPGError(err)
}

func (s *PostgresStore) GetPerfBaseline(ctx context.Context, projectID, suiteID string) (domain.PerfBaseline, error) {
	var b domain.PerfBaseline
	var metricsRaw []byte
	err := s.pool.QueryRow(ctx, `
		SELECT id, project_id, suite_id, run_id, git_tag, metrics, created_at
		FROM perf_baselines WHERE project_id=$1 AND suite_id=$2
	`, projectID, suiteID).Scan(&b.ID, &b.ProjectID, &b.SuiteID, &b.RunID, &b.GitTag, &metricsRaw, &b.CreatedAt)
	if err != nil {
		return b, mapPGError(err)
	}
	_ = json.Unmarshal(metricsRaw, &b.Metrics)
	return b, nil
}

func (s *PostgresStore) ListPerfBaselines(ctx context.Context, projectID string) ([]domain.PerfBaseline, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, project_id, suite_id, run_id, git_tag, metrics, created_at
		FROM perf_baselines WHERE ($1 = '' OR project_id::text = $1)
		ORDER BY created_at DESC
	`, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.PerfBaseline, 0)
	for rows.Next() {
		var b domain.PerfBaseline
		var metricsRaw []byte
		if err := rows.Scan(&b.ID, &b.ProjectID, &b.SuiteID, &b.RunID, &b.GitTag, &metricsRaw, &b.CreatedAt); err != nil {
			return nil, err
		}
		_ = json.Unmarshal(metricsRaw, &b.Metrics)
		out = append(out, b)
	}
	return out, rows.Err()
}

func (s *PostgresStore) CreateDefectLink(ctx context.Context, link domain.DefectLink) (domain.DefectLink, error) {
	if link.ID == "" {
		link.ID = uuid.NewString()
	}
	if link.IssueState == "" {
		link.IssueState = "open"
	}
	err := s.pool.QueryRow(ctx, `
		INSERT INTO defect_links (id, result_id, plan_item_id, scm_type, issue_number, issue_url, issue_state)
		VALUES ($1,NULLIF($2,'')::uuid,NULLIF($3,'')::uuid,$4,$5,$6,$7)
		RETURNING created_at
	`, link.ID, link.ResultID, link.PlanItemID, link.SCMType, link.IssueNumber, link.IssueURL, link.IssueState).Scan(&link.CreatedAt)
	return link, mapPGError(err)
}

func (s *PostgresStore) CreateSchedule(ctx context.Context, sch domain.Schedule) (domain.Schedule, error) {
	if sch.ID == "" {
		sch.ID = uuid.NewString()
	}
	if sch.GitRef == "" {
		sch.GitRef = "main"
	}
	if sch.IntervalMins <= 0 {
		sch.IntervalMins = 60
	}
	if sch.NextRunAt.IsZero() {
		sch.NextRunAt = time.Now().UTC().Add(time.Duration(sch.IntervalMins) * time.Minute)
	}
	err := s.pool.QueryRow(ctx, `
		INSERT INTO schedules (id, project_id, environment_id, name, suite_id, git_ref, interval_mins, enabled, last_run_at, next_run_at)
		VALUES ($1,$2,NULLIF($3,'')::uuid,$4,$5,$6,$7,$8,$9,$10)
		RETURNING created_at, updated_at
	`, sch.ID, sch.ProjectID, sch.EnvironmentID, sch.Name, sch.SuiteID, sch.GitRef, sch.IntervalMins, sch.Enabled, sch.LastRunAt, sch.NextRunAt).
		Scan(&sch.CreatedAt, &sch.UpdatedAt)
	return sch, mapPGError(err)
}

func (s *PostgresStore) ListSchedules(ctx context.Context, projectID string) ([]domain.Schedule, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, project_id, COALESCE(environment_id::text,''), name, suite_id, git_ref, interval_mins, enabled, last_run_at, next_run_at, created_at, updated_at
		FROM schedules
		WHERE ($1 = '' OR project_id::text = $1)
		ORDER BY created_at DESC
	`, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.Schedule, 0)
	for rows.Next() {
		var sc domain.Schedule
		if err := rows.Scan(&sc.ID, &sc.ProjectID, &sc.EnvironmentID, &sc.Name, &sc.SuiteID, &sc.GitRef, &sc.IntervalMins, &sc.Enabled, &sc.LastRunAt, &sc.NextRunAt, &sc.CreatedAt, &sc.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, sc)
	}
	return out, rows.Err()
}

func (s *PostgresStore) UpdateSchedule(ctx context.Context, sch domain.Schedule) (domain.Schedule, error) {
	err := s.pool.QueryRow(ctx, `
		UPDATE schedules
		SET environment_id=NULLIF($2,'')::uuid, name=$3, suite_id=$4, git_ref=$5, interval_mins=$6, enabled=$7, last_run_at=$8, next_run_at=$9, updated_at=NOW()
		WHERE id=$1
		RETURNING created_at, updated_at
	`, sch.ID, sch.EnvironmentID, sch.Name, sch.SuiteID, sch.GitRef, sch.IntervalMins, sch.Enabled, sch.LastRunAt, sch.NextRunAt).
		Scan(&sch.CreatedAt, &sch.UpdatedAt)
	return sch, mapPGError(err)
}

func (s *PostgresStore) DeleteSchedule(ctx context.Context, id string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM schedules WHERE id=$1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *PostgresStore) ListDueSchedules(ctx context.Context) ([]domain.Schedule, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, project_id, COALESCE(environment_id::text,''), name, suite_id, git_ref, interval_mins, enabled, last_run_at, next_run_at, created_at, updated_at
		FROM schedules
		WHERE enabled = TRUE AND next_run_at <= NOW()
		ORDER BY next_run_at ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.Schedule, 0)
	for rows.Next() {
		var sc domain.Schedule
		if err := rows.Scan(&sc.ID, &sc.ProjectID, &sc.EnvironmentID, &sc.Name, &sc.SuiteID, &sc.GitRef, &sc.IntervalMins, &sc.Enabled, &sc.LastRunAt, &sc.NextRunAt, &sc.CreatedAt, &sc.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, sc)
	}
	return out, rows.Err()
}

func (s *PostgresStore) GetDashboardStats(ctx context.Context) (domain.DashboardStats, error) {
	var stats domain.DashboardStats
	_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM projects`).Scan(&stats.ProjectCount)
	_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM test_cases`).Scan(&stats.TestCaseCount)
	_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM test_plans`).Scan(&stats.TestPlanCount)
	_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM test_runs`).Scan(&stats.TotalRuns)
	_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM test_runs WHERE status IN ('queued','running')`).Scan(&stats.ActiveRuns)
	_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM defect_links`).Scan(&stats.RecentDefectsCnt)

	var finished, passed int
	_ = s.pool.QueryRow(ctx, `
		SELECT COUNT(*) FILTER (WHERE status NOT IN ('queued','running')),
		       COUNT(*) FILTER (WHERE status = 'passed')
		FROM test_runs
		WHERE created_at > $1
	`, time.Now().AddDate(0, 0, -30)).Scan(&finished, &passed)
	if finished > 0 {
		stats.RecentPassRate = float64(passed) / float64(finished) * 100
	}
	runs, err := s.ListTestRuns(ctx, "", 10)
	if err == nil {
		stats.RecentRuns = runs
	}
	return stats, nil
}

func nonNilMap(m map[string]string) map[string]string {
	if m == nil {
		return map[string]string{}
	}
	return m
}

func nonNilSlice(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}
