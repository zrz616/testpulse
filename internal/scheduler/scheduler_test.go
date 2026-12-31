package scheduler

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/zrz616/testpulse/internal/config"
	"github.com/zrz616/testpulse/internal/domain"
	"github.com/zrz616/testpulse/internal/service"
	"github.com/zrz616/testpulse/internal/store"
)

func TestSchedulerRunDue(t *testing.T) {
	st := store.NewMemoryStore()
	repoDir := t.TempDir()
	_ = os.MkdirAll(filepath.Join(repoDir, "tests"), 0755)
	_ = os.WriteFile(filepath.Join(repoDir, ".testops.yaml"), []byte(`
version: 1
suites:
  - id: nightly-smoke
    type: hurl
    path: tests
`), 0644)

	ctx := context.Background()
	proj, _ := st.CreateProject(ctx, domain.Project{
		Name:    "sched-demo",
		SCMType: domain.SCMLocal,
		RepoURL: repoDir,
	})
	_, _ = st.CreateSchedule(ctx, domain.Schedule{
		ProjectID:    proj.ID,
		Name:         "Nightly",
		SuiteID:      "nightly-smoke",
		IntervalMins: 60,
		Enabled:      true,
		NextRunAt:    time.Now().UTC().Add(-1 * time.Minute),
	})

	orch := service.NewOrchestrator(config.Config{ExecutorMode: "native"}, st)
	sched := New(st, orch)

	n := sched.RunDue(ctx)
	if n != 1 {
		t.Fatalf("expected 1 triggered schedule, got %d", n)
	}
	// Calling again immediately should trigger 0 since next_run_at was bumped forward
	if n2 := sched.RunDue(ctx); n2 != 0 {
		t.Fatalf("expected 0 on second immediate tick, got %d", n2)
	}
	runs, _ := st.ListTestRuns(ctx, proj.ID, 10)
	if len(runs) != 1 || runs[0].TriggerSource != "cron" {
		t.Fatalf("expected 1 cron run, got %+v", runs)
	}
}
