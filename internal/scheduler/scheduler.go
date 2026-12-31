package scheduler

import (
	"context"
	"log"
	"time"

	"github.com/zrz616/testpulse/internal/service"
	"github.com/zrz616/testpulse/internal/store"
)

// Scheduler periodically checks due Schedule records and triggers TestPulse runs.
type Scheduler struct {
	Store store.Store
	Orch  *service.Orchestrator
	Tick  time.Duration
}

func New(st store.Store, orch *service.Orchestrator) *Scheduler {
	return &Scheduler{
		Store: st,
		Orch:  orch,
		Tick:  30 * time.Second,
	}
}

// Start runs the scheduler loop until ctx is cancelled.
func (s *Scheduler) Start(ctx context.Context) {
	ticker := time.NewTicker(s.Tick)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.RunDue(ctx)
		}
	}
}

// RunDue finds all enabled schedules with next_run_at <= now and triggers them.
func (s *Scheduler) RunDue(ctx context.Context) int {
	due, err := s.Store.ListDueSchedules(ctx)
	if err != nil {
		log.Printf("[scheduler] list due schedules: %v", err)
		return 0
	}
	triggered := 0
	now := time.Now().UTC()
	for _, sc := range due {
		sc.LastRunAt = &now
		sc.NextRunAt = now.Add(time.Duration(sc.IntervalMins) * time.Minute)
		if _, err := s.Store.UpdateSchedule(ctx, sc); err != nil {
			log.Printf("[scheduler] update schedule %s: %v", sc.ID, err)
			continue
		}
		_, err := s.Orch.TriggerRun(ctx, service.TriggerRunRequest{
			ProjectID:     sc.ProjectID,
			EnvironmentID: sc.EnvironmentID,
			SuiteID:       sc.SuiteID,
			GitRef:        sc.GitRef,
			TriggerSource: "cron",
		})
		if err != nil {
			log.Printf("[scheduler] trigger schedule %s (%s): %v", sc.Name, sc.SuiteID, err)
			continue
		}
		triggered++
	}
	return triggered
}
