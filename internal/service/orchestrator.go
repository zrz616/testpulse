package service

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/zrz616/testpulse/internal/config"
	"github.com/zrz616/testpulse/internal/domain"
	"github.com/zrz616/testpulse/internal/notify"
	"github.com/zrz616/testpulse/internal/runner"
	"github.com/zrz616/testpulse/internal/scm"
	"github.com/zrz616/testpulse/internal/store"
)

// LogHub fans out real-time execution logs to SSE subscribers.
type LogHub struct {
	mu   sync.RWMutex
	subs map[string]map[chan string]struct{}
}

func NewLogHub() *LogHub {
	return &LogHub{subs: make(map[string]map[chan string]struct{})}
}

func (h *LogHub) Subscribe(runID string) (chan string, func()) {
	ch := make(chan string, 128)
	h.mu.Lock()
	if h.subs[runID] == nil {
		h.subs[runID] = make(map[chan string]struct{})
	}
	h.subs[runID][ch] = struct{}{}
	h.mu.Unlock()
	return ch, func() {
		h.mu.Lock()
		delete(h.subs[runID], ch)
		if len(h.subs[runID]) == 0 {
			delete(h.subs, runID)
		}
		h.mu.Unlock()
		close(ch)
	}
}

func (h *LogHub) Publish(runID, line string) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	for ch := range h.subs[runID] {
		select {
		case ch <- line:
		default:
		}
	}
}

type TriggerRunRequest struct {
	ProjectID     string            `json:"project_id"`
	PlanID        string            `json:"plan_id,omitempty"`
	EnvironmentID string            `json:"environment_id,omitempty"`
	SuiteID       string            `json:"suite_id"`
	TriggerSource string            `json:"trigger_source,omitempty"`
	GitRef        string            `json:"git_ref,omitempty"`
	CommitSHA     string            `json:"commit_sha,omitempty"`
	PRNumber      int               `json:"pr_number,omitempty"`
	TargetBaseURL string            `json:"target_base_url,omitempty"`
	Variables     map[string]string `json:"variables,omitempty"`
	VUsOverride   int               `json:"vus,omitempty"`
	DurOverride   string            `json:"duration,omitempty"`
	Sync          bool              `json:"sync,omitempty"`
}

// Orchestrator coordinates SCM checkout, manifest resolution, runner execution, and callbacks.
type Orchestrator struct {
	Cfg      config.Config
	Store    store.Store
	SCM      scm.Factory
	Feishu   *notify.FeishuNotifier
	Runners  map[domain.RunnerType]runner.Runner
	LogHub   *LogHub

	cancelMu sync.Mutex
	cancels  map[string]context.CancelFunc
}

func NewOrchestrator(cfg config.Config, st store.Store) *Orchestrator {
	hurlRunner := runner.NewHurlRunner()
	k6Runner := runner.NewK6Runner()
	return &Orchestrator{
		Cfg:   cfg,
		Store: st,
		SCM: scm.Factory{
			GitHubToken:   cfg.GitHubToken,
			GitLabToken:   cfg.GitLabToken,
			GitLabBaseURL: cfg.GitLabBaseURL,
		},
		Feishu: notify.NewFeishuNotifier(),
		Runners: map[domain.RunnerType]runner.Runner{
			domain.RunnerHurl: hurlRunner,
			domain.RunnerHTTP: hurlRunner,
			domain.RunnerK6:   k6Runner,
		},
		LogHub:  NewLogHub(),
		cancels: make(map[string]context.CancelFunc),
	}
}

// CancelRun cancels an active execution context and marks the run as cancelled.
func (o *Orchestrator) CancelRun(ctx context.Context, runID string) (domain.TestRun, error) {
	run, err := o.Store.GetTestRun(ctx, runID)
	if err != nil {
		return domain.TestRun{}, err
	}
	o.cancelMu.Lock()
	cancel, ok := o.cancels[runID]
	o.cancelMu.Unlock()
	if ok {
		cancel()
	}
	if run.Status == domain.RunQueued || run.Status == domain.RunRunning {
		fin := time.Now().UTC()
		run.Status = domain.RunCancelled
		run.FinishedAt = &fin
		run.Logs += "\n[cancelled] Run cancelled by user.\n"
		_ = o.Store.UpdateTestRun(ctx, run)
		o.LogHub.Publish(runID, "[cancelled] Run cancelled by user.")
	}
	return run, nil
}

type SyncResult struct {
	Manifest        *domain.Manifest `json:"manifest,omitempty"`
	GitRef          string           `json:"git_ref"`
	SyncedAutomated int              `json:"synced_automated"`
	SyncedManual    int              `json:"synced_manual"`
	SyncedCases     int              `json:"synced_cases"`
}

// SyncManifest syncs .testops.yaml automated suites AND tests/manual/*.yaml manual cases from a Git ref.
func (o *Orchestrator) SyncManifest(ctx context.Context, projectID, ref string) (SyncResult, error) {
	project, err := o.Store.GetProject(ctx, projectID)
	if err != nil {
		return SyncResult{}, err
	}
	if ref == "" {
		ref = project.DefaultBranch
	}
	if ref == "" {
		ref = "main"
	}

	res := SyncResult{GitRef: ref}
	workDir, cleanup, wsErr := o.prepareWorkspace(ctx, project, ref)
	if wsErr == nil {
		defer cleanup()

		var manifest *domain.Manifest
		manifestRaw, readErr := os.ReadFile(filepath.Join(workDir, ".testops.yaml"))
		if readErr == nil {
			m, pErr := domain.ParseManifest(manifestRaw)
			if pErr != nil {
				return SyncResult{}, pErr
			}
			manifest = m
			res.Manifest = manifest
			for _, suite := range manifest.Suites {
				src := suite.Path
				if src == "" {
					src = suite.Script
				}
				if _, uErr := o.Store.UpsertAutomatedCase(ctx, domain.TestCase{
					ProjectID:  project.ID,
					ModulePath: string(suite.Type),
					Title:      suite.Name,
					Kind:       "automated",
					SourcePath: src,
					SuiteID:    suite.ID,
					Priority:   "P1",
					Tags:       suite.Tags,
				}); uErr == nil {
					res.SyncedAutomated++
				}
			}
		} else if !os.IsNotExist(readErr) {
			return SyncResult{}, fmt.Errorf("read .testops.yaml: %w", readErr)
		}

		manualPath := "tests/manual"
		if manifest != nil && strings.TrimSpace(manifest.ManualPath) != "" {
			manualPath = manifest.ManualPath
		}
		manualCases, mErr := domain.LoadManualCasesFromDir(workDir, manualPath)
		if mErr != nil {
			return SyncResult{}, mErr
		}
		for _, mc := range manualCases {
			mc.ProjectID = project.ID
			if _, uErr := o.Store.UpsertGitManualCase(ctx, mc); uErr == nil {
				res.SyncedManual++
			}
		}

		if manifest == nil && len(manualCases) == 0 {
			return SyncResult{}, fmt.Errorf("ref %q contains neither .testops.yaml nor %s/*.yaml", ref, manualPath)
		}
		res.SyncedCases = res.SyncedAutomated + res.SyncedManual
		return res, nil
	}

	// Fallback: fetch only .testops.yaml via SCM API if git clone is unavailable.
	provider, err := o.SCM.ForProject(project)
	if err != nil {
		return SyncResult{}, fmt.Errorf("sync workspace failed (%v) and scm provider unavailable: %w", wsErr, err)
	}
	raw, err := provider.FetchFile(ctx, ref, ".testops.yaml")
	if err != nil {
		return SyncResult{}, fmt.Errorf("sync workspace failed (%v) and fetch .testops.yaml failed: %w", wsErr, err)
	}
	manifest, err := domain.ParseManifest(raw)
	if err != nil {
		return SyncResult{}, err
	}
	res.Manifest = manifest
	for _, suite := range manifest.Suites {
		src := suite.Path
		if src == "" {
			src = suite.Script
		}
		if _, uErr := o.Store.UpsertAutomatedCase(ctx, domain.TestCase{
			ProjectID:  project.ID,
			ModulePath: string(suite.Type),
			Title:      suite.Name,
			Kind:       "automated",
			SourcePath: src,
			SuiteID:    suite.ID,
			Priority:   "P1",
			Tags:       suite.Tags,
		}); uErr == nil {
			res.SyncedAutomated++
		}
	}
	res.SyncedCases = res.SyncedAutomated
	return res, nil
}

type CreatePlanRequest struct {
	Name        string   `json:"name"`
	Description string   `json:"description"`
	GitRef      string   `json:"git_ref"`
	PRNumber    int      `json:"pr_number"`
	CaseIDs     []string `json:"case_ids"`
	SyncFromGit bool     `json:"sync_from_git"`
}

// CreatePlan creates a TestPlan with per-item case snapshots; when SyncFromGit is true,
// it checks out req.GitRef and snapshots tests/manual/*.yaml from that exact branch/tag.
func (o *Orchestrator) CreatePlan(ctx context.Context, projectID string, req CreatePlanRequest) (domain.TestPlan, error) {
	project, err := o.Store.GetProject(ctx, projectID)
	if err != nil {
		return domain.TestPlan{}, err
	}
	gitRef := strings.TrimSpace(req.GitRef)
	if gitRef == "" {
		gitRef = project.DefaultBranch
	}
	if gitRef == "" {
		gitRef = "main"
	}

	snapshots := make([]domain.TestCase, 0, len(req.CaseIDs))
	seen := make(map[string]struct{})

	if req.SyncFromGit {
		workDir, cleanup, err := o.prepareWorkspace(ctx, project, gitRef)
		if err != nil {
			return domain.TestPlan{}, fmt.Errorf("checkout %s for manual YAML cases: %w", gitRef, err)
		}
		defer cleanup()

		manualPath := "tests/manual"
		if raw, rErr := os.ReadFile(filepath.Join(workDir, ".testops.yaml")); rErr == nil {
			if m, pErr := domain.ParseManifest(raw); pErr == nil && strings.TrimSpace(m.ManualPath) != "" {
				manualPath = m.ManualPath
			}
		}
		manualCases, err := domain.LoadManualCasesFromDir(workDir, manualPath)
		if err != nil {
			return domain.TestPlan{}, err
		}
		for _, mc := range manualCases {
			mc.ProjectID = project.ID
			upserted, err := o.Store.UpsertGitManualCase(ctx, mc)
			if err != nil {
				return domain.TestPlan{}, err
			}
			if _, dup := seen[upserted.ID]; !dup {
				seen[upserted.ID] = struct{}{}
				snapshots = append(snapshots, upserted)
			}
		}
	}

	if len(req.CaseIDs) > 0 {
		allCases, err := o.Store.ListTestCases(ctx, project.ID)
		if err != nil {
			return domain.TestPlan{}, err
		}
		byID := make(map[string]domain.TestCase, len(allCases))
		for _, tc := range allCases {
			byID[tc.ID] = tc
		}
		for _, cid := range req.CaseIDs {
			if _, dup := seen[cid]; dup {
				continue
			}
			if tc, ok := byID[cid]; ok {
				seen[cid] = struct{}{}
				snapshots = append(snapshots, tc)
			}
		}
	}

	return o.Store.CreateTestPlanWithSnapshots(ctx, domain.TestPlan{
		ProjectID:   project.ID,
		Name:        req.Name,
		Description: req.Description,
		GitRef:      gitRef,
		PRNumber:    req.PRNumber,
	}, snapshots)
}

// TriggerRun creates a TestRun record and launches execution (sync or async).
func (o *Orchestrator) TriggerRun(ctx context.Context, req TriggerRunRequest) (domain.TestRun, error) {
	project, err := o.Store.GetProject(ctx, req.ProjectID)
	if err != nil {
		return domain.TestRun{}, err
	}
	if req.GitRef == "" {
		req.GitRef = project.DefaultBranch
	}
	if req.TriggerSource == "" {
		req.TriggerSource = "manual"
	}

	vars := map[string]string{}
	baseURL := req.TargetBaseURL
	if req.EnvironmentID != "" {
		env, err := o.Store.GetEnvironment(ctx, req.EnvironmentID)
		if err != nil {
			return domain.TestRun{}, fmt.Errorf("load environment: %w", err)
		}
		for k, v := range env.Variables {
			vars[k] = v
		}
		if baseURL == "" {
			baseURL = env.BaseURL
		}
	}
	for k, v := range req.Variables {
		vars[k] = v
	}

	// Determine runner type early from manifest when reachable; default to hurl.
	runnerType := domain.RunnerHurl
	if provider, pErr := o.SCM.ForProject(project); pErr == nil {
		if raw, fErr := provider.FetchFile(ctx, req.GitRef, ".testops.yaml"); fErr == nil {
			if m, mErr := domain.ParseManifest(raw); mErr == nil {
				if suite, ok := m.FindSuite(req.SuiteID); ok {
					runnerType = suite.Type
				}
			}
		}
	}

	run, err := o.Store.CreateTestRun(ctx, domain.TestRun{
		ProjectID:     project.ID,
		PlanID:        req.PlanID,
		EnvironmentID: req.EnvironmentID,
		SuiteID:       req.SuiteID,
		RunnerType:    runnerType,
		TriggerSource: req.TriggerSource,
		GitRef:        req.GitRef,
		CommitSHA:     req.CommitSHA,
		PRNumber:      req.PRNumber,
		TargetBaseURL: baseURL,
		Status:        domain.RunQueued,
	})
	if err != nil {
		return domain.TestRun{}, err
	}

	if req.Sync {
		o.executeRun(ctx, project, run, vars, req.VUsOverride, req.DurOverride)
		return o.Store.GetTestRun(ctx, run.ID)
	}

	go o.executeRun(context.Background(), project, run, vars, req.VUsOverride, req.DurOverride)
	return run, nil
}

type QuickK6RunRequest struct {
	ProjectID    string `json:"project_id"`
	SuiteName    string `json:"suite_name,omitempty"`
	CustomScript string `json:"custom_script,omitempty"`
	Sync         bool   `json:"sync,omitempty"`
	runner.QuickK6Spec
}

// TriggerQuickK6Run executes an ad-hoc k6 load test (generated from QuickK6Spec or custom JS)
// without requiring the script to be committed to Git first.
func (o *Orchestrator) TriggerQuickK6Run(ctx context.Context, req QuickK6RunRequest) (domain.TestRun, error) {
	project, err := o.Store.GetProject(ctx, req.ProjectID)
	if err != nil {
		return domain.TestRun{}, err
	}
	scriptContent := strings.TrimSpace(req.CustomScript)
	if scriptContent == "" {
		scriptContent, err = runner.BuildQuickK6Script(req.QuickK6Spec)
		if err != nil {
			return domain.TestRun{}, err
		}
	}
	suiteID := strings.TrimSpace(req.SuiteName)
	if suiteID == "" {
		prof := strings.TrimSpace(req.Profile)
		if prof == "" {
			prof = "constant"
		}
		suiteID = "quick-k6-" + prof
	}

	run, err := o.Store.CreateTestRun(ctx, domain.TestRun{
		ProjectID:     project.ID,
		SuiteID:       suiteID,
		RunnerType:    domain.RunnerK6,
		TriggerSource: "manual",
		GitRef:        "quick-k6",
		TargetBaseURL: strings.TrimSpace(req.URL),
		Status:        domain.RunQueued,
	})
	if err != nil {
		return domain.TestRun{}, err
	}

	suiteCfg := domain.SuiteConfig{
		ID:     suiteID,
		Name:   suiteID,
		Type:   domain.RunnerK6,
		Script: "quick_load.js",
		Defaults: domain.K6Defaults{
			VUs:      req.VUs,
			Duration: req.Duration,
		},
		Thresholds: domain.ThresholdConfig{
			MaxErrorRate: req.MaxErrorRate,
		},
	}

	if req.Sync {
		o.executeInlineK6(ctx, project, run, suiteCfg, scriptContent)
		return o.Store.GetTestRun(ctx, run.ID)
	}
	go o.executeInlineK6(context.Background(), project, run, suiteCfg, scriptContent)
	return run, nil
}

func (o *Orchestrator) executeInlineK6(parentCtx context.Context, project domain.Project, run domain.TestRun, suite domain.SuiteConfig, scriptContent string) {
	ctx, cancel := context.WithCancel(parentCtx)
	o.cancelMu.Lock()
	o.cancels[run.ID] = cancel
	o.cancelMu.Unlock()
	defer func() {
		cancel()
		o.cancelMu.Lock()
		delete(o.cancels, run.ID)
		o.cancelMu.Unlock()
	}()

	now := time.Now().UTC()
	run.Status = domain.RunRunning
	run.StartedAt = &now
	_ = o.Store.UpdateTestRun(ctx, run)

	var logBuilder strings.Builder
	logf := func(line string) {
		ts := time.Now().Format("15:04:05")
		entry := fmt.Sprintf("[%s] %s", ts, line)
		logBuilder.WriteString(entry + "\n")
		o.LogHub.Publish(run.ID, entry)
	}

	reportURL := fmt.Sprintf("%s/#/runs/%s", o.Cfg.PublicURL, run.ID)
	failRun := func(err error) {
		fin := time.Now().UTC()
		if errors.Is(err, context.Canceled) || ctx.Err() == context.Canceled {
			run.Status = domain.RunCancelled
			logf("CANCELLED: quick k6 run aborted")
		} else {
			run.Status = domain.RunError
			logf("ERROR: " + err.Error())
		}
		run.FinishedAt = &fin
		run.Logs = logBuilder.String()
		_ = o.Store.UpdateTestRun(context.Background(), run)
		o.postCallbacks(context.Background(), nil, project, run, reportURL)
	}

	workDir, err := os.MkdirTemp("", "testpulse-quick-k6-*")
	if err != nil {
		failRun(err)
		return
	}
	defer os.RemoveAll(workDir)

	if err := os.WriteFile(filepath.Join(workDir, "quick_load.js"), []byte(scriptContent), 0644); err != nil {
		failRun(err)
		return
	}

	rImpl, ok := o.Runners[domain.RunnerK6]
	if !ok {
		failRun(fmt.Errorf("k6 runner not registered"))
		return
	}
	execOut, err := rImpl.Execute(ctx, runner.ExecutionRequest{
		RunID:         run.ID,
		WorkspaceDir:  workDir,
		Suite:         suite,
		TargetBaseURL: run.TargetBaseURL,
		ExecutorMode:  o.Cfg.ExecutorMode,
		LogFunc:       logf,
	})
	if err != nil {
		failRun(err)
		return
	}

	passed := execOut.Passed
	if execOut.Summary.Perf != nil {
		if base, bErr := o.Store.GetPerfBaseline(ctx, project.ID, suite.ID); bErr == nil {
			diff := runner.ComparePerfBaseline(*execOut.Summary.Perf, base, suite.Thresholds)
			execOut.Summary.BaselineDiff = &diff
			if diff.Regressed {
				passed = false
				logf("BASELINE REGRESSION: " + diff.Reason)
			}
		}
	}

	if err := o.Store.SaveRunResults(ctx, run.ID, execOut.Results); err != nil {
		logf("warn: save results failed: " + err.Error())
	}

	fin := time.Now().UTC()
	run.FinishedAt = &fin
	run.Summary = execOut.Summary
	run.Logs = logBuilder.String()
	if passed {
		run.Status = domain.RunPassed
	} else {
		run.Status = domain.RunFailed
	}
	_ = o.Store.UpdateTestRun(ctx, run)
	o.postCallbacks(ctx, nil, project, run, reportURL)
}

func (o *Orchestrator) executeRun(parentCtx context.Context, project domain.Project, run domain.TestRun, vars map[string]string, vusOverride int, durOverride string) {
	ctx, cancel := context.WithCancel(parentCtx)
	o.cancelMu.Lock()
	o.cancels[run.ID] = cancel
	o.cancelMu.Unlock()
	defer func() {
		cancel()
		o.cancelMu.Lock()
		delete(o.cancels, run.ID)
		o.cancelMu.Unlock()
	}()

	now := time.Now().UTC()
	run.Status = domain.RunRunning
	run.StartedAt = &now
	_ = o.Store.UpdateTestRun(ctx, run)

	var logBuilder strings.Builder
	logf := func(line string) {
		ts := time.Now().Format("15:04:05")
		entry := fmt.Sprintf("[%s] %s", ts, line)
		logBuilder.WriteString(entry + "\n")
		o.LogHub.Publish(run.ID, entry)
	}

	reportURL := fmt.Sprintf("%s/#/runs/%s", o.Cfg.PublicURL, run.ID)
	provider, _ := o.SCM.ForProject(project)
	if provider != nil && run.CommitSHA != "" {
		_ = provider.UpdateCommitStatus(ctx, scm.CommitStatusInput{
			SHA:         run.CommitSHA,
			State:       scm.StatusPending,
			Context:     "testpulse/" + run.SuiteID,
			Description: "TestPulse suite running...",
			TargetURL:   reportURL,
		})
	}

	failRun := func(err error) {
		fin := time.Now().UTC()
		if errors.Is(err, context.Canceled) || ctx.Err() == context.Canceled {
			run.Status = domain.RunCancelled
			logf("CANCELLED: run aborted")
		} else {
			run.Status = domain.RunError
			logf("ERROR: " + err.Error())
		}
		run.FinishedAt = &fin
		run.Logs = logBuilder.String()
		_ = o.Store.UpdateTestRun(context.Background(), run)
		o.postCallbacks(context.Background(), provider, project, run, reportURL)
	}

	workDir, cleanup, err := o.prepareWorkspace(ctx, project, run.GitRef)
	if err != nil {
		failRun(err)
		return
	}
	defer cleanup()

	manifestBytes, err := os.ReadFile(filepath.Join(workDir, ".testops.yaml"))
	if err != nil {
		failRun(fmt.Errorf("read .testops.yaml: %w", err))
		return
	}
	manifest, err := domain.ParseManifest(manifestBytes)
	if err != nil {
		failRun(err)
		return
	}
	suite, ok := manifest.FindSuite(run.SuiteID)
	if !ok {
		failRun(fmt.Errorf("suite %q not found in .testops.yaml", run.SuiteID))
		return
	}
	run.RunnerType = suite.Type

	rImpl, ok := o.Runners[suite.Type]
	if !ok {
		failRun(fmt.Errorf("no runner registered for type %q", suite.Type))
		return
	}

	execOut, err := rImpl.Execute(ctx, runner.ExecutionRequest{
		RunID:         run.ID,
		WorkspaceDir:  workDir,
		Suite:         *suite,
		TargetBaseURL: run.TargetBaseURL,
		Variables:     vars,
		VUsOverride:   vusOverride,
		DurOverride:   durOverride,
		ExecutorMode:  o.Cfg.ExecutorMode,
		LogFunc:       logf,
	})
	if err != nil {
		failRun(err)
		return
	}

	// Compare k6 metrics against saved performance baseline if one exists
	passed := execOut.Passed
	if suite.Type == domain.RunnerK6 && execOut.Summary.Perf != nil {
		if base, bErr := o.Store.GetPerfBaseline(ctx, project.ID, suite.ID); bErr == nil {
			diff := runner.ComparePerfBaseline(*execOut.Summary.Perf, base, suite.Thresholds)
			execOut.Summary.BaselineDiff = &diff
			if diff.Regressed {
				passed = false
				logf("BASELINE REGRESSION: " + diff.Reason)
			}
		}
	}

	if err := o.Store.SaveRunResults(ctx, run.ID, execOut.Results); err != nil {
		logf("warn: save results failed: " + err.Error())
	}

	fin := time.Now().UTC()
	run.FinishedAt = &fin
	run.Summary = execOut.Summary
	run.Logs = logBuilder.String()
	if passed {
		run.Status = domain.RunPassed
	} else {
		run.Status = domain.RunFailed
	}
	_ = o.Store.UpdateTestRun(ctx, run)
	o.postCallbacks(ctx, provider, project, run, reportURL)
}

func (o *Orchestrator) postCallbacks(ctx context.Context, provider scm.Provider, project domain.Project, run domain.TestRun, reportURL string) {
	if provider != nil {
		if run.CommitSHA != "" {
			st := scm.StatusSuccess
			desc := fmt.Sprintf("Passed %d/%d (%.1f%%)", run.Summary.Passed, run.Summary.Total, run.Summary.PassRate)
			if run.Status != domain.RunPassed {
				st = scm.StatusFailure
				desc = fmt.Sprintf("Failed %d/%d — see report", run.Summary.Failed, run.Summary.Total)
			}
			_ = provider.UpdateCommitStatus(ctx, scm.CommitStatusInput{
				SHA:         run.CommitSHA,
				State:       st,
				Context:     "testpulse/" + run.SuiteID,
				Description: desc,
				TargetURL:   reportURL,
			})
		}
		if run.PRNumber > 0 {
			comment := formatPRComment(project, run, reportURL)
			_ = provider.PostPRComment(ctx, run.PRNumber, comment)
		}
	}

	webhook := project.FeishuWebhookURL
	if webhook == "" {
		webhook = o.Cfg.FeishuWebhookURL
	}
	if webhook != "" {
		_ = o.Feishu.SendRunCard(ctx, webhook, project, run, reportURL)
	}
}

func formatPRComment(project domain.Project, run domain.TestRun, reportURL string) string {
	badge := "✅ PASSED"
	if run.Status != domain.RunPassed {
		badge = "❌ FAILED"
	}
	var b strings.Builder
	b.WriteString(fmt.Sprintf("### %s — TestPulse (`%s` / `%s`)\n\n", badge, project.Name, run.SuiteID))
	b.WriteString(fmt.Sprintf("| Metric | Value |\n| :--- | :--- |\n"))
	b.WriteString(fmt.Sprintf("| **Target** | `%s` |\n", run.TargetBaseURL))
	b.WriteString(fmt.Sprintf("| **Runner** | `%s` |\n", run.RunnerType))
	b.WriteString(fmt.Sprintf("| **Cases** | %d passed / %d failed / %d total (%.1f%%) |\n", run.Summary.Passed, run.Summary.Failed, run.Summary.Total, run.Summary.PassRate))
	b.WriteString(fmt.Sprintf("| **Duration** | %dms |\n", run.Summary.DurationMs))
	if run.Summary.Perf != nil {
		p := run.Summary.Perf
		b.WriteString(fmt.Sprintf("| **k6 Perf** | P95 `%.1fms` · RPS `%.1f` · Error `%.2f%%` |\n", p.P95Ms, p.RPS, p.ErrorRate*100))
	}
	if reportURL != "" {
		b.WriteString(fmt.Sprintf("\n[查看完整测试报告 & 一键复现快照](%s)\n", reportURL))
	}
	return b.String()
}

func (o *Orchestrator) prepareWorkspace(ctx context.Context, project domain.Project, ref string) (string, func(), error) {
	if project.SCMType == domain.SCMLocal {
		return project.RepoURL, func() {}, nil
	}
	tmpDir, err := os.MkdirTemp("", "testpulse-repo-*")
	if err != nil {
		return "", func() {}, err
	}
	cleanup := func() { _ = os.RemoveAll(tmpDir) }

	cloneURL := project.RepoURL
	token := o.Cfg.GitHubToken
	user := "x-access-token"
	if project.SCMType == domain.SCMGitLab {
		token = o.Cfg.GitLabToken
		user = "oauth2"
	}
	if project.SCMCredentialRef != "" {
		if v := os.Getenv(project.SCMCredentialRef); v != "" {
			token = v
		}
	}
	if token != "" && strings.HasPrefix(cloneURL, "https://") {
		cloneURL = strings.Replace(cloneURL, "https://", fmt.Sprintf("https://%s:%s@", user, token), 1)
	}

	args := []string{"clone", "--depth", "1"}
	if ref != "" {
		args = append(args, "--branch", ref)
	}
	args = append(args, cloneURL, tmpDir)
	cmd := exec.CommandContext(ctx, "git", args...)
	if out, err := cmd.CombinedOutput(); err != nil {
		cleanup()
		return "", func() {}, fmt.Errorf("git clone %s (ref=%s): %v: %s", project.RepoURL, ref, err, string(out))
	}
	return tmpDir, cleanup, nil
}

// CreateDefectFromResult opens a GitHub/GitLab Issue for a failed test result and links it.
func (o *Orchestrator) CreateDefectFromResult(ctx context.Context, resultID string, customTitle string) (domain.DefectLink, error) {
	res, err := o.Store.GetRunResult(ctx, resultID)
	if err != nil {
		return domain.DefectLink{}, err
	}
	run, err := o.Store.GetTestRun(ctx, res.RunID)
	if err != nil {
		return domain.DefectLink{}, err
	}
	project, err := o.Store.GetProject(ctx, run.ProjectID)
	if err != nil {
		return domain.DefectLink{}, err
	}
	provider, err := o.SCM.ForProject(project)
	if err != nil {
		return domain.DefectLink{}, err
	}
	title := strings.TrimSpace(customTitle)
	if title == "" {
		title = fmt.Sprintf("[TestPulse] %s failed in %s (%s)", res.Name, run.SuiteID, run.GitRef)
	}
	var body strings.Builder
	body.WriteString(fmt.Sprintf("**Run ID**: `%s`\n**Suite**: `%s`\n**Ref / SHA**: `%s` (`%s`)\n**Target URL**: %s\n\n",
		run.ID, run.SuiteID, run.GitRef, run.CommitSHA, run.TargetBaseURL))
	if res.Detail.ErrorMessage != "" {
		body.WriteString(fmt.Sprintf("### Error\n```\n%s\n```\n\n", res.Detail.ErrorMessage))
	}
	if res.Detail.HTTP != nil {
		body.WriteString(fmt.Sprintf("### HTTP Snapshot\n- **Request**: `%s %s`\n- **Status**: `%d`\n", res.Detail.HTTP.Method, res.Detail.HTTP.URL, res.Detail.HTTP.StatusCode))
		if res.Detail.HTTP.CurlCommand != "" {
			body.WriteString(fmt.Sprintf("\n#### Repro (`curl`)\n```bash\n%s\n```\n", res.Detail.HTTP.CurlCommand))
		}
		if res.Detail.HTTP.ResponseBody != "" {
			body.WriteString(fmt.Sprintf("\n#### Response Body\n```json\n%s\n```\n", res.Detail.HTTP.ResponseBody))
		}
	}

	out, err := provider.CreateIssue(ctx, scm.IssueInput{
		Title:  title,
		Body:   body.String(),
		Labels: []string{"bug", "testpulse"},
	})
	if err != nil {
		return domain.DefectLink{}, err
	}
	return o.Store.CreateDefectLink(ctx, domain.DefectLink{
		ResultID:    res.ID,
		SCMType:     project.SCMType,
		IssueNumber: out.Number,
		IssueURL:    out.URL,
		IssueState:  out.State,
	})
}

// CreateDefectFromPlanItem opens a GitHub/GitLab Issue directly from a failed/blocked manual acceptance item.
func (o *Orchestrator) CreateDefectFromPlanItem(ctx context.Context, itemID string, customTitle string) (domain.DefectLink, error) {
	item, err := o.Store.GetPlanItem(ctx, itemID)
	if err != nil {
		return domain.DefectLink{}, err
	}
	plan, err := o.Store.GetTestPlan(ctx, item.PlanID)
	if err != nil {
		return domain.DefectLink{}, err
	}
	project, err := o.Store.GetProject(ctx, plan.ProjectID)
	if err != nil {
		return domain.DefectLink{}, err
	}
	provider, err := o.SCM.ForProject(project)
	if err != nil {
		return domain.DefectLink{}, err
	}

	title := strings.TrimSpace(customTitle)
	if title == "" {
		title = fmt.Sprintf("[QA] %s (%s / %s)", item.CaseTitle, plan.Name, plan.GitRef)
	}
	var body strings.Builder
	body.WriteString(fmt.Sprintf("**验收计划**：%s\n**版本/分支**：`%s`\n**模块 / 优先级**：`%s` / `%s`\n**人工状态**：`%s`\n",
		plan.Name, plan.GitRef, item.ModulePath, item.Priority, item.ManualStatus))
	if item.SourcePath != "" {
		body.WriteString(fmt.Sprintf("**用例来源（Git YAML）**：`%s`\n", item.SourcePath))
	}
	if item.Assignee != "" {
		body.WriteString(fmt.Sprintf("**验收人**：%s\n", item.Assignee))
	}
	if plan.PRNumber > 0 {
		body.WriteString(fmt.Sprintf("**关联 PR/MR**：#%d\n", plan.PRNumber))
	}
	if len(item.Steps) > 0 {
		body.WriteString("\n### 验证步骤\n")
		for i, st := range item.Steps {
			body.WriteString(fmt.Sprintf("%d. %s → 预期：%s\n", i+1, st.Action, st.Expected))
		}
	}
	if strings.TrimSpace(item.Notes) != "" {
		body.WriteString(fmt.Sprintf("\n### QA 验收备注\n%s\n", item.Notes))
	}

	out, err := provider.CreateIssue(ctx, scm.IssueInput{
		Title:  title,
		Body:   body.String(),
		Labels: []string{"bug", "qa-manual", "testpulse"},
	})
	if err != nil {
		return domain.DefectLink{}, err
	}
	return o.Store.CreateDefectLink(ctx, domain.DefectLink{
		PlanItemID:  item.ID,
		SCMType:     project.SCMType,
		IssueNumber: out.Number,
		IssueURL:    out.URL,
		IssueState:  out.State,
	})
}

type PublishPlanRequest struct {
	Verdict       string `json:"verdict"` // "approved" | "changes_requested"
	PRNumber      int    `json:"pr_number,omitempty"`
	SummaryNotes  string `json:"summary_notes,omitempty"`
	PostPRComment bool   `json:"post_pr_comment"`
	NotifyFeishu  bool   `json:"notify_feishu"`
}

type PlanVerdictSummary struct {
	Total   int `json:"total"`
	Pass    int `json:"pass"`
	Fail    int `json:"fail"`
	Blocked int `json:"blocked"`
	Pending int `json:"pending"`
}

type PublishPlanResponse struct {
	Plan            domain.TestPlan    `json:"plan"`
	Verdict         string             `json:"verdict"`
	Summary         PlanVerdictSummary `json:"summary"`
	PRCommentPosted bool               `json:"pr_comment_posted"`
	PRCommentError  string             `json:"pr_comment_error,omitempty"`
	FeishuSent      bool               `json:"feishu_sent"`
	FeishuError     string             `json:"feishu_error,omitempty"`
	Markdown        string             `json:"markdown"`
}

// PublishPlanVerdict summarizes a TestPlan's manual acceptance items, updates plan status,
// and optionally posts the QA verdict to the PR/MR comment and/or Feishu webhook.
func (o *Orchestrator) PublishPlanVerdict(ctx context.Context, planID string, req PublishPlanRequest) (PublishPlanResponse, error) {
	plan, err := o.Store.GetTestPlan(ctx, planID)
	if err != nil {
		return PublishPlanResponse{}, err
	}
	project, err := o.Store.GetProject(ctx, plan.ProjectID)
	if err != nil {
		return PublishPlanResponse{}, err
	}
	items, err := o.Store.ListPlanItems(ctx, plan.ID)
	if err != nil {
		return PublishPlanResponse{}, err
	}

	var sum PlanVerdictSummary
	sum.Total = len(items)
	var problemItems []domain.PlanItem
	for _, it := range items {
		switch it.ManualStatus {
		case domain.ManualPass:
			sum.Pass++
		case domain.ManualFail:
			sum.Fail++
			problemItems = append(problemItems, it)
		case domain.ManualBlocked:
			sum.Blocked++
			problemItems = append(problemItems, it)
		default:
			sum.Pending++
		}
	}

	verdict := strings.ToLower(strings.TrimSpace(req.Verdict))
	if verdict == "" {
		if sum.Fail > 0 || sum.Blocked > 0 {
			verdict = "changes_requested"
		} else {
			verdict = "approved"
		}
	}
	planStatus := "passed"
	if verdict != "approved" {
		planStatus = "failed"
	}
	updatedPlan, err := o.Store.UpdateTestPlanStatus(ctx, plan.ID, planStatus)
	if err != nil {
		return PublishPlanResponse{}, err
	}

	prNum := req.PRNumber
	if prNum <= 0 {
		prNum = plan.PRNumber
	}

	planURL := fmt.Sprintf("%s/#/plans/%s", o.Cfg.PublicURL, plan.ID)
	md := formatPlanVerdictMarkdown(project, updatedPlan, verdict, sum, problemItems, req.SummaryNotes, planURL)

	resp := PublishPlanResponse{
		Plan:     updatedPlan,
		Verdict:  verdict,
		Summary:  sum,
		Markdown: md,
	}

	if req.PostPRComment && prNum > 0 {
		provider, pErr := o.SCM.ForProject(project)
		if pErr != nil {
			resp.PRCommentError = pErr.Error()
		} else if cErr := provider.PostPRComment(ctx, prNum, md); cErr != nil {
			resp.PRCommentError = cErr.Error()
		} else {
			resp.PRCommentPosted = true
		}
	}

	if req.NotifyFeishu {
		webhook := project.FeishuWebhookURL
		if webhook == "" {
			webhook = o.Cfg.FeishuWebhookURL
		}
		if webhook == "" {
			resp.FeishuError = "未配置项目或全局飞书 Webhook"
		} else if fErr := o.Feishu.SendPlanCard(ctx, webhook, project, updatedPlan, verdict, md, planURL); fErr != nil {
			resp.FeishuError = fErr.Error()
		} else {
			resp.FeishuSent = true
		}
	}

	return resp, nil
}

func formatPlanVerdictMarkdown(project domain.Project, plan domain.TestPlan, verdict string, sum PlanVerdictSummary, problems []domain.PlanItem, summaryNotes, planURL string) string {
	header := "✅ **QA Approved**"
	if verdict != "approved" {
		header = "❌ **Changes Requested**"
	}
	var b strings.Builder
	b.WriteString(fmt.Sprintf("### %s — %s / %s (`%s`)\n\n", header, project.Name, plan.Name, plan.GitRef))
	b.WriteString(fmt.Sprintf("- **验收统计**：通过 **%d** / 失败 **%d** / 阻塞 **%d** / 待测 **%d**（共 %d 条）\n",
		sum.Pass, sum.Fail, sum.Blocked, sum.Pending, sum.Total))
	if strings.TrimSpace(summaryNotes) != "" {
		b.WriteString(fmt.Sprintf("- **QA 总结**：%s\n", strings.TrimSpace(summaryNotes)))
	}
	if len(problems) > 0 {
		b.WriteString("\n#### 失败 / 阻塞项明细\n")
		for _, it := range problems {
			line := fmt.Sprintf("- `[%s]` **%s** (`%s`)", strings.ToUpper(string(it.ManualStatus)), it.CaseTitle, it.ModulePath)
			if it.Assignee != "" {
				line += fmt.Sprintf(" (@%s)", it.Assignee)
			}
			if strings.TrimSpace(it.Notes) != "" {
				line += fmt.Sprintf(" — %s", strings.TrimSpace(it.Notes))
			}
			for _, d := range it.Defects {
				line += fmt.Sprintf(" [Issue #%s](%s)", d.IssueNumber, d.IssueURL)
			}
			b.WriteString(line + "\n")
		}
	}
	if planURL != "" {
		b.WriteString(fmt.Sprintf("\n[在 TestPulse 查看完整验收清单](%s)\n", planURL))
	}
	return b.String()
}

// IngestJUnit saves an externally executed JUnit XML test report into TestPulse.
func (o *Orchestrator) IngestJUnit(ctx context.Context, projectID, suiteID, gitRef, commitSHA, triggerSource string, rawXML []byte) (domain.TestRun, error) {
	if _, err := o.Store.GetProject(ctx, projectID); err != nil {
		return domain.TestRun{}, err
	}
	results, summary, err := runner.ParseJUnitXML(rawXML)
	if err != nil {
		return domain.TestRun{}, err
	}
	now := time.Now().UTC()
	status := domain.RunPassed
	if summary.Failed > 0 {
		status = domain.RunFailed
	}
	if triggerSource == "" {
		triggerSource = "cli"
	}
	if suiteID == "" {
		suiteID = "unit-tests"
	}
	run, err := o.Store.CreateTestRun(ctx, domain.TestRun{
		ProjectID:     projectID,
		SuiteID:       suiteID,
		RunnerType:    domain.RunnerJUnit,
		TriggerSource: triggerSource,
		GitRef:        gitRef,
		CommitSHA:     commitSHA,
		Status:        status,
		Summary:       summary,
		StartedAt:     &now,
		FinishedAt:    &now,
	})
	if err != nil {
		return domain.TestRun{}, err
	}
	if err := o.Store.SaveRunResults(ctx, run.ID, results); err != nil {
		return run, err
	}
	return run, nil
}

// Ensure store.ErrNotFound stays importable/referenced cleanly.
var _ = errors.Is
