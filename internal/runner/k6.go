package runner

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/zrz616/testpulse/internal/domain"
)

// K6Runner executes k6 load & traffic simulation scripts locally or via Docker (`grafana/k6`).
type K6Runner struct{}

func NewK6Runner() *K6Runner { return &K6Runner{} }

func (k *K6Runner) Type() domain.RunnerType { return domain.RunnerK6 }

func (k *K6Runner) Execute(ctx context.Context, req ExecutionRequest) (ExecutionOutput, error) {
	start := time.Now()
	scriptPath := req.Suite.Script
	if scriptPath == "" {
		scriptPath = req.Suite.Path
	}
	absScript := scriptPath
	if !filepath.IsAbs(absScript) {
		absScript = filepath.Join(req.WorkspaceDir, absScript)
	}
	if _, err := os.Stat(absScript); err != nil {
		return ExecutionOutput{}, fmt.Errorf("k6 script not found at %s: %w", absScript, err)
	}

	tmpDir, err := os.MkdirTemp("", "testpulse-k6-*")
	if err != nil {
		return ExecutionOutput{}, err
	}
	defer os.RemoveAll(tmpDir)
	summaryFile := filepath.Join(tmpDir, "summary.json")

	envVars := map[string]string{
		"BASE_URL": strings.TrimRight(req.TargetBaseURL, "/"),
	}
	for ek, ev := range req.Variables {
		envVars[ek] = ev
	}
	vus := req.Suite.Defaults.VUs
	if req.VUsOverride > 0 {
		vus = req.VUsOverride
	}
	dur := req.Suite.Defaults.Duration
	if req.DurOverride != "" {
		dur = req.DurOverride
	}
	if vus > 0 {
		envVars["VUS"] = strconv.Itoa(vus)
	}
	if dur != "" {
		envVars["DURATION"] = dur
	}

	var cmd *exec.Cmd
	if _, err := exec.LookPath("k6"); err == nil && req.ExecutorMode != "docker" {
		args := []string{"run", "--summary-export", summaryFile}
		if vus > 0 {
			args = append(args, "--vus", strconv.Itoa(vus))
		}
		if dur != "" {
			args = append(args, "--duration", dur)
		}
		args = append(args, absScript)
		cmd = exec.CommandContext(ctx, "k6", args...)
		cmd.Env = os.Environ()
		for ek, ev := range envVars {
			cmd.Env = append(cmd.Env, fmt.Sprintf("%s=%s", ek, ev))
		}
	} else if _, err := exec.LookPath("docker"); err == nil {
		relScript, _ := filepath.Rel(req.WorkspaceDir, absScript)
		if relScript == "" || strings.HasPrefix(relScript, "..") {
			relScript = filepath.Base(absScript)
		}
		args := []string{
			"run", "--rm", "--network", "host",
			"-v", fmt.Sprintf("%s:/work:ro", req.WorkspaceDir),
			"-v", fmt.Sprintf("%s:/out", tmpDir),
		}
		for ek, ev := range envVars {
			args = append(args, "-e", fmt.Sprintf("%s=%s", ek, ev))
		}
		args = append(args, "grafana/k6:0.55.0", "run", "--summary-export", "/out/summary.json")
		if vus > 0 {
			args = append(args, "--vus", strconv.Itoa(vus))
		}
		if dur != "" {
			args = append(args, "--duration", dur)
		}
		args = append(args, "/work/"+relScript)
		cmd = exec.CommandContext(ctx, "docker", args...)
	} else {
		return ExecutionOutput{}, fmt.Errorf("neither k6 binary nor docker is available to run k6 suite %q", req.Suite.ID)
	}

	if req.LogFunc != nil {
		req.LogFunc(fmt.Sprintf("[k6] starting %s (vus=%d, duration=%s, target=%s)", scriptPath, vus, dur, req.TargetBaseURL))
	}
	outBytes, runErr := cmd.CombinedOutput()
	logs := string(outBytes)
	if req.LogFunc != nil {
		for _, line := range strings.Split(strings.TrimSpace(logs), "\n") {
			if line != "" {
				req.LogFunc(line)
			}
		}
	}

	summaryBytes, readErr := os.ReadFile(summaryFile)
	if readErr != nil {
		return ExecutionOutput{
			Logs:   logs,
			Passed: false,
			Results: []domain.RunResult{{
				CaseKey:    req.Suite.ID,
				Name:       req.Suite.Name,
				Status:     domain.ResultFailed,
				DurationMs: time.Since(start).Milliseconds(),
				Detail:     domain.ResultDetail{ErrorMessage: fmt.Sprintf("k6 failed: %v", runErr), RawOutput: logs},
			}},
			Summary: domain.RunSummary{Total: 1, Failed: 1, DurationMs: time.Since(start).Milliseconds()},
		}, nil
	}

	metrics, checkResults, err := ParseK6Summary(summaryBytes)
	if err != nil {
		return ExecutionOutput{}, err
	}
	passed := metrics.ThresholdsPassed && runErr == nil
	if req.Suite.Thresholds.MaxErrorRate > 0 && metrics.ErrorRate > req.Suite.Thresholds.MaxErrorRate {
		passed = false
	}

	if len(checkResults) == 0 {
		st := domain.ResultPassed
		if !passed {
			st = domain.ResultFailed
		}
		checkResults = []domain.RunResult{{
			CaseKey:    req.Suite.ID,
			Name:       fmt.Sprintf("%s (P95=%.1fms, RPS=%.1f)", req.Suite.Name, metrics.P95Ms, metrics.RPS),
			Status:     st,
			DurationMs: time.Since(start).Milliseconds(),
			Detail:     domain.ResultDetail{RawOutput: truncateStr(logs, 4096)},
		}}
	}

	summary := ComputeSummary(checkResults, time.Since(start).Milliseconds())
	summary.Perf = &metrics
	return ExecutionOutput{
		Results: checkResults,
		Summary: summary,
		Logs:    logs,
		Passed:  passed && summary.Failed == 0,
	}, nil
}

// ParseK6Summary parses the JSON produced by `k6 run --summary-export`.
func ParseK6Summary(raw []byte) (domain.PerfMetrics, []domain.RunResult, error) {
	var doc struct {
		Metrics map[string]struct {
			Values     map[string]float64 `json:"values"`
			Thresholds map[string]struct {
				OK bool `json:"ok"`
			} `json:"thresholds"`
		} `json:"metrics"`
		RootGroup struct {
			Checks []struct {
				Name   string `json:"name"`
				Path   string `json:"path"`
				Passes int64  `json:"passes"`
				Fails  int64  `json:"fails"`
			} `json:"checks"`
		} `json:"root_group"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		return domain.PerfMetrics{}, nil, fmt.Errorf("parse k6 summary json: %w", err)
	}

	m := domain.PerfMetrics{ThresholdsPassed: true}
	if dur, ok := doc.Metrics["http_req_duration"]; ok {
		m.AvgMs = dur.Values["avg"]
		m.P50Ms = dur.Values["med"]
		m.P90Ms = dur.Values["p(90)"]
		m.P95Ms = dur.Values["p(95)"]
		m.P99Ms = dur.Values["p(99)"]
	}
	if reqs, ok := doc.Metrics["http_reqs"]; ok {
		m.TotalRequests = int64(reqs.Values["count"])
		m.RPS = reqs.Values["rate"]
	}
	if failed, ok := doc.Metrics["http_req_failed"]; ok {
		// k6 uses "rate" (or "value" in older versions)
		if v, exists := failed.Values["rate"]; exists {
			m.ErrorRate = v
		} else {
			m.ErrorRate = failed.Values["value"]
		}
	}

	for _, metric := range doc.Metrics {
		for _, th := range metric.Thresholds {
			if !th.OK {
				m.ThresholdsPassed = false
			}
		}
	}

	var results []domain.RunResult
	for i, chk := range doc.RootGroup.Checks {
		st := domain.ResultPassed
		if chk.Fails > 0 {
			st = domain.ResultFailed
		}
		results = append(results, domain.RunResult{
			CaseKey: fmt.Sprintf("k6-check-%d", i+1),
			Name:    chk.Name,
			Status:  st,
			Detail: domain.ResultDetail{
				Assertions: []domain.AssertionResult{{
					Expression: chk.Name,
					Expected:   "0 fails",
					Actual:     fmt.Sprintf("%d passes / %d fails", chk.Passes, chk.Fails),
					Passed:     chk.Fails == 0,
				}},
			},
		})
	}
	return m, results, nil
}

// ComparePerfBaseline evaluates performance regression against a saved baseline.
func ComparePerfBaseline(current domain.PerfMetrics, base domain.PerfBaseline, thresholds domain.ThresholdConfig) domain.BaselineDiff {
	diff := domain.BaselineDiff{
		BaselineRunID:  base.RunID,
		BaselineTag:    base.GitTag,
		ErrorRateDelta: current.ErrorRate - base.Metrics.ErrorRate,
	}
	if base.Metrics.P95Ms > 0 {
		diff.P95DeltaPct = (current.P95Ms - base.Metrics.P95Ms) / base.Metrics.P95Ms * 100
	}
	if base.Metrics.RPS > 0 {
		diff.RPSDeltaPct = (current.RPS - base.Metrics.RPS) / base.Metrics.RPS * 100
	}

	limit := thresholds.P95RegressionPct
	if limit <= 0 {
		limit = 20 // default 20% P95 regression alert
	}
	if diff.P95DeltaPct > limit {
		diff.Regressed = true
		diff.Reason = fmt.Sprintf("P95 延迟退化 +%.1f%% (超过阈值 %.0f%%)", diff.P95DeltaPct, limit)
	} else {
		diff.Reason = "性能表现稳定，符合基线预期"
	}
	return diff
}
