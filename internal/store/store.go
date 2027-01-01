package store

import (
	"context"
	"errors"

	"github.com/zrz616/testpulse/internal/domain"
)

var (
	ErrNotFound = errors.New("not found")
	ErrConflict = errors.New("already exists")
)

// Store defines persistence operations for TestPulse.
type Store interface {
	Close()

	// Projects
	CreateProject(ctx context.Context, p domain.Project) (domain.Project, error)
	GetProject(ctx context.Context, id string) (domain.Project, error)
	ListProjects(ctx context.Context) ([]domain.Project, error)
	UpdateProject(ctx context.Context, p domain.Project) (domain.Project, error)
	DeleteProject(ctx context.Context, id string) error

	// Environments
	CreateEnvironment(ctx context.Context, env domain.Environment) (domain.Environment, error)
	GetEnvironment(ctx context.Context, id string) (domain.Environment, error)
	ListEnvironments(ctx context.Context, projectID string) ([]domain.Environment, error)
	UpdateEnvironment(ctx context.Context, env domain.Environment) (domain.Environment, error)
	DeleteEnvironment(ctx context.Context, id string) error

	// Test Cases
	CreateTestCase(ctx context.Context, tc domain.TestCase) (domain.TestCase, error)
	UpsertAutomatedCase(ctx context.Context, tc domain.TestCase) (domain.TestCase, error)
	UpsertGitManualCase(ctx context.Context, tc domain.TestCase) (domain.TestCase, error)
	ListTestCases(ctx context.Context, projectID string) ([]domain.TestCase, error)
	UpdateTestCase(ctx context.Context, tc domain.TestCase) (domain.TestCase, error)
	DeleteTestCase(ctx context.Context, id string) error

	// Test Plans & Items
	CreateTestPlan(ctx context.Context, plan domain.TestPlan, caseIDs []string) (domain.TestPlan, error)
	CreateTestPlanWithSnapshots(ctx context.Context, plan domain.TestPlan, cases []domain.TestCase) (domain.TestPlan, error)
	GetTestPlan(ctx context.Context, id string) (domain.TestPlan, error)
	ListTestPlans(ctx context.Context, projectID string) ([]domain.TestPlan, error)
	UpdateTestPlanStatus(ctx context.Context, id string, status string) (domain.TestPlan, error)
	ListPlanItems(ctx context.Context, planID string) ([]domain.PlanItem, error)
	GetPlanItem(ctx context.Context, itemID string) (domain.PlanItem, error)
	UpdatePlanItem(ctx context.Context, itemID string, status domain.ManualStatus, assignee, notes string) (domain.PlanItem, error)

	// Test Runs & Results
	CreateTestRun(ctx context.Context, run domain.TestRun) (domain.TestRun, error)
	GetTestRun(ctx context.Context, id string) (domain.TestRun, error)
	ListTestRuns(ctx context.Context, projectID string, limit int) ([]domain.TestRun, error)
	UpdateTestRun(ctx context.Context, run domain.TestRun) error
	SaveRunResults(ctx context.Context, runID string, results []domain.RunResult) error
	ListRunResults(ctx context.Context, runID string) ([]domain.RunResult, error)
	GetRunResult(ctx context.Context, resultID string) (domain.RunResult, error)

	// Perf Baselines
	SetPerfBaseline(ctx context.Context, b domain.PerfBaseline) (domain.PerfBaseline, error)
	GetPerfBaseline(ctx context.Context, projectID, suiteID string) (domain.PerfBaseline, error)
	ListPerfBaselines(ctx context.Context, projectID string) ([]domain.PerfBaseline, error)

	// Defect Links
	CreateDefectLink(ctx context.Context, link domain.DefectLink) (domain.DefectLink, error)

	// Schedules
	CreateSchedule(ctx context.Context, sch domain.Schedule) (domain.Schedule, error)
	ListSchedules(ctx context.Context, projectID string) ([]domain.Schedule, error)
	UpdateSchedule(ctx context.Context, sch domain.Schedule) (domain.Schedule, error)
	DeleteSchedule(ctx context.Context, id string) error
	ListDueSchedules(ctx context.Context) ([]domain.Schedule, error)

	// Dashboard
	GetDashboardStats(ctx context.Context) (domain.DashboardStats, error)
}
