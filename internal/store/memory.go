package store

import (
	"context"
	"sort"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/zrz616/testpulse/internal/domain"
)

// MemoryStore is a thread-safe in-memory implementation for quick local runs & tests.
type MemoryStore struct {
	mu           sync.RWMutex
	projects     map[string]domain.Project
	environments map[string]domain.Environment
	testCases    map[string]domain.TestCase
	testPlans    map[string]domain.TestPlan
	planItems    map[string]domain.PlanItem
	testRuns     map[string]domain.TestRun
	runResults   map[string]domain.RunResult
	baselines    map[string]domain.PerfBaseline // key: projectID + ":" + suiteID
	defects      map[string]domain.DefectLink
	schedules    map[string]domain.Schedule
}

func NewMemoryStore() *MemoryStore {
	return &MemoryStore{
		projects:     make(map[string]domain.Project),
		environments: make(map[string]domain.Environment),
		testCases:    make(map[string]domain.TestCase),
		testPlans:    make(map[string]domain.TestPlan),
		planItems:    make(map[string]domain.PlanItem),
		testRuns:     make(map[string]domain.TestRun),
		runResults:   make(map[string]domain.RunResult),
		baselines:    make(map[string]domain.PerfBaseline),
		defects:      make(map[string]domain.DefectLink),
		schedules:    make(map[string]domain.Schedule),
	}
}

func (s *MemoryStore) Close() {}

func (s *MemoryStore) CreateProject(_ context.Context, p domain.Project) (domain.Project, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, existing := range s.projects {
		if existing.Name == p.Name {
			return domain.Project{}, ErrConflict
		}
	}
	now := time.Now().UTC()
	if p.ID == "" {
		p.ID = uuid.NewString()
	}
	if p.DefaultBranch == "" {
		p.DefaultBranch = "main"
	}
	if p.ExcludeBranches == nil {
		p.ExcludeBranches = []string{}
	}
	p.CreatedAt = now
	p.UpdatedAt = now
	s.projects[p.ID] = p
	return p, nil
}

func (s *MemoryStore) GetProject(_ context.Context, id string) (domain.Project, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	p, ok := s.projects[id]
	if !ok {
		return domain.Project{}, ErrNotFound
	}
	return p, nil
}

func (s *MemoryStore) ListProjects(_ context.Context) ([]domain.Project, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]domain.Project, 0, len(s.projects))
	for _, p := range s.projects {
		out = append(out, p)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt.After(out[j].CreatedAt) })
	return out, nil
}

func (s *MemoryStore) UpdateProject(_ context.Context, p domain.Project) (domain.Project, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	cur, ok := s.projects[p.ID]
	if !ok {
		return domain.Project{}, ErrNotFound
	}
	p.CreatedAt = cur.CreatedAt
	if p.ExcludeBranches == nil {
		p.ExcludeBranches = []string{}
	}
	p.UpdatedAt = time.Now().UTC()
	s.projects[p.ID] = p
	return p, nil
}

func (s *MemoryStore) DeleteProject(_ context.Context, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.projects[id]; !ok {
		return ErrNotFound
	}
	delete(s.projects, id)
	return nil
}

func (s *MemoryStore) CreateEnvironment(_ context.Context, env domain.Environment) (domain.Environment, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, e := range s.environments {
		if e.ProjectID == env.ProjectID && e.Name == env.Name {
			return domain.Environment{}, ErrConflict
		}
	}
	now := time.Now().UTC()
	if env.ID == "" {
		env.ID = uuid.NewString()
	}
	if env.Variables == nil {
		env.Variables = map[string]string{}
	}
	if env.SecretRefs == nil {
		env.SecretRefs = map[string]string{}
	}
	env.CreatedAt = now
	env.UpdatedAt = now
	s.environments[env.ID] = env
	return env, nil
}

func (s *MemoryStore) GetEnvironment(_ context.Context, id string) (domain.Environment, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	e, ok := s.environments[id]
	if !ok {
		return domain.Environment{}, ErrNotFound
	}
	return e, nil
}

func (s *MemoryStore) ListEnvironments(_ context.Context, projectID string) ([]domain.Environment, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]domain.Environment, 0)
	for _, e := range s.environments {
		if projectID == "" || e.ProjectID == projectID {
			out = append(out, e)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out, nil
}

func (s *MemoryStore) UpdateEnvironment(_ context.Context, env domain.Environment) (domain.Environment, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	cur, ok := s.environments[env.ID]
	if !ok {
		return domain.Environment{}, ErrNotFound
	}
	env.CreatedAt = cur.CreatedAt
	env.UpdatedAt = time.Now().UTC()
	s.environments[env.ID] = env
	return env, nil
}

func (s *MemoryStore) DeleteEnvironment(_ context.Context, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.environments[id]; !ok {
		return ErrNotFound
	}
	delete(s.environments, id)
	return nil
}

func (s *MemoryStore) CreateTestCase(_ context.Context, tc domain.TestCase) (domain.TestCase, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().UTC()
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
	if tc.Tags == nil {
		tc.Tags = []string{}
	}
	tc.CreatedAt = now
	tc.UpdatedAt = now
	s.testCases[tc.ID] = tc
	return tc, nil
}

func (s *MemoryStore) UpsertAutomatedCase(_ context.Context, tc domain.TestCase) (domain.TestCase, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().UTC()
	for id, existing := range s.testCases {
		if existing.ProjectID == tc.ProjectID && existing.Kind == "automated" && existing.SourcePath == tc.SourcePath && existing.SuiteID == tc.SuiteID {
			tc.ID = id
			tc.CreatedAt = existing.CreatedAt
			tc.UpdatedAt = now
			s.testCases[id] = tc
			return tc, nil
		}
	}
	tc.ID = uuid.NewString()
	tc.Kind = "automated"
	if tc.Priority == "" {
		tc.Priority = "P1"
	}
	tc.CreatedAt = now
	tc.UpdatedAt = now
	s.testCases[tc.ID] = tc
	return tc, nil
}

func (s *MemoryStore) UpsertGitManualCase(_ context.Context, tc domain.TestCase) (domain.TestCase, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().UTC()
	if tc.ModulePath == "" {
		tc.ModulePath = "general"
	}
	if tc.Priority == "" {
		tc.Priority = "P1"
	}
	if tc.Tags == nil {
		tc.Tags = []string{}
	}
	tc.Kind = "manual"
	if tc.SourcePath != "" {
		for id, existing := range s.testCases {
			if existing.ProjectID == tc.ProjectID && existing.Kind == "manual" && existing.SourcePath == tc.SourcePath {
				tc.ID = id
				tc.CreatedAt = existing.CreatedAt
				tc.UpdatedAt = now
				s.testCases[id] = tc
				return tc, nil
			}
		}
	}
	if tc.ID == "" {
		tc.ID = uuid.NewString()
	}
	tc.CreatedAt = now
	tc.UpdatedAt = now
	s.testCases[tc.ID] = tc
	return tc, nil
}

func (s *MemoryStore) ListTestCases(_ context.Context, projectID string) ([]domain.TestCase, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]domain.TestCase, 0)
	for _, tc := range s.testCases {
		if projectID == "" || tc.ProjectID == projectID {
			out = append(out, tc)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].ModulePath != out[j].ModulePath {
			return out[i].ModulePath < out[j].ModulePath
		}
		return out[i].Title < out[j].Title
	})
	return out, nil
}

func (s *MemoryStore) UpdateTestCase(_ context.Context, tc domain.TestCase) (domain.TestCase, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	cur, ok := s.testCases[tc.ID]
	if !ok {
		return domain.TestCase{}, ErrNotFound
	}
	tc.CreatedAt = cur.CreatedAt
	tc.UpdatedAt = time.Now().UTC()
	s.testCases[tc.ID] = tc
	return tc, nil
}

func (s *MemoryStore) DeleteTestCase(_ context.Context, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.testCases[id]; !ok {
		return ErrNotFound
	}
	delete(s.testCases, id)
	return nil
}

func (s *MemoryStore) CreateTestPlan(ctx context.Context, plan domain.TestPlan, caseIDs []string) (domain.TestPlan, error) {
	s.mu.RLock()
	cases := make([]domain.TestCase, 0, len(caseIDs))
	for _, cid := range caseIDs {
		if tc, ok := s.testCases[cid]; ok {
			cases = append(cases, tc)
		}
	}
	s.mu.RUnlock()
	return s.CreateTestPlanWithSnapshots(ctx, plan, cases)
}

func (s *MemoryStore) CreateTestPlanWithSnapshots(_ context.Context, plan domain.TestPlan, cases []domain.TestCase) (domain.TestPlan, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().UTC()
	if plan.ID == "" {
		plan.ID = uuid.NewString()
	}
	if plan.Status == "" {
		plan.Status = "open"
	}
	if plan.GitRef == "" {
		plan.GitRef = "main"
	}
	plan.CreatedAt = now
	plan.UpdatedAt = now
	s.testPlans[plan.ID] = plan

	seen := make(map[string]struct{}, len(cases))
	for _, tc := range cases {
		if tc.ID == "" {
			continue
		}
		if _, dup := seen[tc.ID]; dup {
			continue
		}
		seen[tc.ID] = struct{}{}
		stepsCopy := make([]domain.ManualStep, len(tc.Steps))
		copy(stepsCopy, tc.Steps)
		item := domain.PlanItem{
			ID:           uuid.NewString(),
			PlanID:       plan.ID,
			CaseID:       tc.ID,
			CaseTitle:    tc.Title,
			ModulePath:   tc.ModulePath,
			Kind:         tc.Kind,
			SourcePath:   tc.SourcePath,
			Priority:     tc.Priority,
			Steps:        stepsCopy,
			ManualStatus: domain.ManualPending,
			UpdatedAt:    now,
		}
		s.planItems[item.ID] = item
	}
	return plan, nil
}

func (s *MemoryStore) GetTestPlan(_ context.Context, id string) (domain.TestPlan, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	p, ok := s.testPlans[id]
	if !ok {
		return domain.TestPlan{}, ErrNotFound
	}
	return p, nil
}

func (s *MemoryStore) ListTestPlans(_ context.Context, projectID string) ([]domain.TestPlan, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]domain.TestPlan, 0)
	for _, p := range s.testPlans {
		if projectID == "" || p.ProjectID == projectID {
			out = append(out, p)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt.After(out[j].CreatedAt) })
	return out, nil
}

func (s *MemoryStore) UpdateTestPlanStatus(_ context.Context, id string, status string) (domain.TestPlan, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p, ok := s.testPlans[id]
	if !ok {
		return domain.TestPlan{}, ErrNotFound
	}
	p.Status = status
	p.UpdatedAt = time.Now().UTC()
	s.testPlans[id] = p
	return p, nil
}

func (s *MemoryStore) ListPlanItems(_ context.Context, planID string) ([]domain.PlanItem, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]domain.PlanItem, 0)
	for _, item := range s.planItems {
		if item.PlanID != planID {
			continue
		}
		if item.CaseTitle == "" {
			if tc, ok := s.testCases[item.CaseID]; ok {
				item.CaseTitle = tc.Title
				item.ModulePath = tc.ModulePath
				item.Kind = tc.Kind
				item.SourcePath = tc.SourcePath
				item.Priority = tc.Priority
				item.Steps = tc.Steps
			}
		}
		for _, d := range s.defects {
			if d.PlanItemID == item.ID {
				item.Defects = append(item.Defects, d)
			}
		}
		out = append(out, item)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ModulePath+out[i].CaseTitle < out[j].ModulePath+out[j].CaseTitle })
	return out, nil
}

func (s *MemoryStore) GetPlanItem(_ context.Context, itemID string) (domain.PlanItem, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	item, ok := s.planItems[itemID]
	if !ok {
		return domain.PlanItem{}, ErrNotFound
	}
	if item.CaseTitle == "" {
		if tc, ok := s.testCases[item.CaseID]; ok {
			item.CaseTitle = tc.Title
			item.ModulePath = tc.ModulePath
			item.Kind = tc.Kind
			item.SourcePath = tc.SourcePath
			item.Priority = tc.Priority
			item.Steps = tc.Steps
		}
	}
	for _, d := range s.defects {
		if d.PlanItemID == item.ID {
			item.Defects = append(item.Defects, d)
		}
	}
	return item, nil
}

func (s *MemoryStore) UpdatePlanItem(_ context.Context, itemID string, status domain.ManualStatus, assignee, notes string) (domain.PlanItem, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	item, ok := s.planItems[itemID]
	if !ok {
		return domain.PlanItem{}, ErrNotFound
	}
	item.ManualStatus = status
	item.Assignee = assignee
	item.Notes = notes
	item.UpdatedAt = time.Now().UTC()
	s.planItems[itemID] = item
	if item.CaseTitle == "" {
		if tc, ok := s.testCases[item.CaseID]; ok {
			item.CaseTitle = tc.Title
			item.ModulePath = tc.ModulePath
			item.Kind = tc.Kind
			item.SourcePath = tc.SourcePath
			item.Priority = tc.Priority
			item.Steps = tc.Steps
		}
	}
	for _, d := range s.defects {
		if d.PlanItemID == item.ID {
			item.Defects = append(item.Defects, d)
		}
	}
	return item, nil
}

func (s *MemoryStore) CreateTestRun(_ context.Context, run domain.TestRun) (domain.TestRun, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if run.ID == "" {
		run.ID = uuid.NewString()
	}
	if run.Status == "" {
		run.Status = domain.RunQueued
	}
	if run.TriggerSource == "" {
		run.TriggerSource = "manual"
	}
	run.CreatedAt = time.Now().UTC()
	s.testRuns[run.ID] = run
	return run, nil
}

func (s *MemoryStore) GetTestRun(_ context.Context, id string) (domain.TestRun, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	r, ok := s.testRuns[id]
	if !ok {
		return domain.TestRun{}, ErrNotFound
	}
	return r, nil
}

func (s *MemoryStore) ListTestRuns(_ context.Context, projectID string, limit int) ([]domain.TestRun, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]domain.TestRun, 0)
	for _, r := range s.testRuns {
		if projectID == "" || r.ProjectID == projectID {
			out = append(out, r)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt.After(out[j].CreatedAt) })
	if limit > 0 && len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

func (s *MemoryStore) UpdateTestRun(_ context.Context, run domain.TestRun) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.testRuns[run.ID]; !ok {
		return ErrNotFound
	}
	s.testRuns[run.ID] = run
	return nil
}

func (s *MemoryStore) SaveRunResults(_ context.Context, runID string, results []domain.RunResult) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().UTC()
	for _, r := range results {
		if r.ID == "" {
			r.ID = uuid.NewString()
		}
		r.RunID = runID
		r.CreatedAt = now
		s.runResults[r.ID] = r
	}
	return nil
}

func (s *MemoryStore) ListRunResults(_ context.Context, runID string) ([]domain.RunResult, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]domain.RunResult, 0)
	for _, r := range s.runResults {
		if r.RunID != runID {
			continue
		}
		for _, d := range s.defects {
			if d.ResultID == r.ID {
				r.Defects = append(r.Defects, d)
			}
		}
		out = append(out, r)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CaseKey < out[j].CaseKey })
	return out, nil
}

func (s *MemoryStore) GetRunResult(_ context.Context, resultID string) (domain.RunResult, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	r, ok := s.runResults[resultID]
	if !ok {
		return domain.RunResult{}, ErrNotFound
	}
	for _, d := range s.defects {
		if d.ResultID == r.ID {
			r.Defects = append(r.Defects, d)
		}
	}
	return r, nil
}

func (s *MemoryStore) SetPerfBaseline(_ context.Context, b domain.PerfBaseline) (domain.PerfBaseline, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if b.ID == "" {
		b.ID = uuid.NewString()
	}
	b.CreatedAt = time.Now().UTC()
	s.baselines[b.ProjectID+":"+b.SuiteID] = b
	return b, nil
}

func (s *MemoryStore) GetPerfBaseline(_ context.Context, projectID, suiteID string) (domain.PerfBaseline, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	b, ok := s.baselines[projectID+":"+suiteID]
	if !ok {
		return domain.PerfBaseline{}, ErrNotFound
	}
	return b, nil
}

func (s *MemoryStore) ListPerfBaselines(_ context.Context, projectID string) ([]domain.PerfBaseline, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]domain.PerfBaseline, 0)
	for _, b := range s.baselines {
		if projectID == "" || b.ProjectID == projectID {
			out = append(out, b)
		}
	}
	return out, nil
}

func (s *MemoryStore) CreateDefectLink(_ context.Context, link domain.DefectLink) (domain.DefectLink, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if link.ID == "" {
		link.ID = uuid.NewString()
	}
	if link.IssueState == "" {
		link.IssueState = "open"
	}
	link.CreatedAt = time.Now().UTC()
	s.defects[link.ID] = link
	return link, nil
}

func (s *MemoryStore) CreateSchedule(_ context.Context, sch domain.Schedule) (domain.Schedule, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().UTC()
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
		sch.NextRunAt = now.Add(time.Duration(sch.IntervalMins) * time.Minute)
	}
	sch.CreatedAt = now
	sch.UpdatedAt = now
	s.schedules[sch.ID] = sch
	return sch, nil
}

func (s *MemoryStore) ListSchedules(_ context.Context, projectID string) ([]domain.Schedule, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]domain.Schedule, 0)
	for _, sc := range s.schedules {
		if projectID == "" || sc.ProjectID == projectID {
			out = append(out, sc)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt.After(out[j].CreatedAt) })
	return out, nil
}

func (s *MemoryStore) UpdateSchedule(_ context.Context, sch domain.Schedule) (domain.Schedule, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	cur, ok := s.schedules[sch.ID]
	if !ok {
		return domain.Schedule{}, ErrNotFound
	}
	sch.CreatedAt = cur.CreatedAt
	sch.UpdatedAt = time.Now().UTC()
	s.schedules[sch.ID] = sch
	return sch, nil
}

func (s *MemoryStore) DeleteSchedule(_ context.Context, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.schedules[id]; !ok {
		return ErrNotFound
	}
	delete(s.schedules, id)
	return nil
}

func (s *MemoryStore) ListDueSchedules(_ context.Context) ([]domain.Schedule, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	now := time.Now().UTC()
	out := make([]domain.Schedule, 0)
	for _, sc := range s.schedules {
		if sc.Enabled && !sc.NextRunAt.After(now) {
			out = append(out, sc)
		}
	}
	return out, nil
}

func (s *MemoryStore) GetDashboardStats(_ context.Context) (domain.DashboardStats, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	runs := make([]domain.TestRun, 0, len(s.testRuns))
	active := 0
	finished := 0
	passedRuns := 0
	for _, r := range s.testRuns {
		runs = append(runs, r)
		if r.Status == domain.RunQueued || r.Status == domain.RunRunning {
			active++
		} else {
			finished++
			if r.Status == domain.RunPassed {
				passedRuns++
			}
		}
	}
	sort.Slice(runs, func(i, j int) bool { return runs[i].CreatedAt.After(runs[j].CreatedAt) })
	if len(runs) > 10 {
		runs = runs[:10]
	}
	passRate := 0.0
	if finished > 0 {
		passRate = float64(passedRuns) / float64(finished) * 100
	}
	return domain.DashboardStats{
		ProjectCount:     len(s.projects),
		TestCaseCount:    len(s.testCases),
		TestPlanCount:    len(s.testPlans),
		TotalRuns:        len(s.testRuns),
		RecentPassRate:   passRate,
		ActiveRuns:       active,
		RecentRuns:       runs,
		RecentDefectsCnt: len(s.defects),
	}, nil
}
