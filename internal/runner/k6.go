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
	scriptBytes, err := os.ReadFile(absScript)
	if err != nil {
		return ExecutionOutput{}, fmt.Errorf("k6 script not found at %s: %w", absScript, err)
	}
	usesScenarios := scriptUsesScenarios(scriptBytes)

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
		if !usesScenarios {
			if vus > 0 {
				args = append(args, "--vus", strconv.Itoa(vus))
			}
			if dur != "" {
				args = append(args, "--duration", dur)
			}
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
		if !usesScenarios {
			if vus > 0 {
				args = append(args, "--vus", strconv.Itoa(vus))
			}
			if dur != "" {
				args = append(args, "--duration", dur)
			}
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

func scriptUsesScenarios(raw []byte) bool {
	s := string(raw)
	return strings.Contains(s, "scenarios:") || strings.Contains(s, `"scenarios":`)
}

// QuickK6Spec describes an ad-hoc URL load test or traffic simulation triggered from Dashboard.
type QuickK6Spec struct {
	Method         string            `json:"method"`
	URL            string            `json:"url"`
	Headers        map[string]string `json:"headers,omitempty"`
	Body           string            `json:"body,omitempty"`
	Profile        string            `json:"profile"` // constant | ramp | qps | spike
	VUs            int               `json:"vus"`
	TargetRPS      int               `json:"target_rps"`
	Duration       string            `json:"duration"`
	ExpectedStatus int               `json:"expected_status"`
	P95ThresholdMs int               `json:"p95_threshold_ms"`
	MaxErrorRate   float64           `json:"max_error_rate"`
	ThinkTimeMs    int               `json:"think_time_ms"`
}

// BuildQuickK6Script renders a safe, idiomatic k6 script using native k6 scenarios.
func BuildQuickK6Script(spec QuickK6Spec) (string, error) {
	targetURL := strings.TrimSpace(spec.URL)
	if !strings.HasPrefix(targetURL, "http://") && !strings.HasPrefix(targetURL, "https://") {
		return "", fmt.Errorf("url must start with http:// or https://")
	}
	method := strings.ToUpper(strings.TrimSpace(spec.Method))
	switch method {
	case "", "GET":
		method = "GET"
	case "POST", "PUT", "PATCH", "DELETE", "HEAD":
	default:
		return "", fmt.Errorf("unsupported HTTP method %q", spec.Method)
	}

	profile := strings.ToLower(strings.TrimSpace(spec.Profile))
	if profile == "" {
		profile = "constant"
	}
	vus := spec.VUs
	if vus <= 0 {
		vus = 10
	}
	if vus > 500 {
		vus = 500
	}
	targetRPS := spec.TargetRPS
	if targetRPS <= 0 {
		targetRPS = 20
	}
	if targetRPS > 1000 {
		targetRPS = 1000
	}
	durStr := strings.TrimSpace(spec.Duration)
	if durStr == "" {
		durStr = "15s"
	}
	parsedDur, err := time.ParseDuration(durStr)
	if err != nil || parsedDur <= 0 {
		return "", fmt.Errorf("invalid duration %q (use e.g. 15s, 30s, 1m)", durStr)
	}
	if parsedDur > 10*time.Minute {
		parsedDur = 10 * time.Minute
		durStr = "10m"
	}
	expectedStatus := spec.ExpectedStatus
	if expectedStatus <= 0 {
		expectedStatus = 200
	}
	p95Limit := spec.P95ThresholdMs
	if p95Limit <= 0 {
		p95Limit = 500
	}
	maxErr := spec.MaxErrorRate
	if maxErr <= 0 {
		maxErr = 0.01
	}
	thinkMs := spec.ThinkTimeMs
	if thinkMs < 0 {
		thinkMs = 0
	}
	if thinkMs == 0 && profile != "qps" {
		thinkMs = 100
	}

	var scenarioBlock string
	switch profile {
	case "ramp":
		sec := int(parsedDur.Seconds())
		if sec < 6 {
			sec = 6
		}
		up := maxInt(2, sec/4)
		down := maxInt(2, sec/4)
		hold := maxInt(2, sec-up-down)
		scenarioBlock = fmt.Sprintf(`    ramping_load: {
      executor: 'ramping-vus',
      startVUs: 1,
      stages: [
        { duration: '%ds', target: %d },
        { duration: '%ds', target: %d },
        { duration: '%ds', target: 0 },
      ],
    },`, up, vus, hold, vus, down)
	case "qps":
		preVUs := maxInt(5, targetRPS/2)
		if preVUs > 200 {
			preVUs = 200
		}
		maxVUs := maxInt(preVUs*2, vus)
		if maxVUs > 500 {
			maxVUs = 500
		}
		scenarioBlock = fmt.Sprintf(`    constant_qps: {
      executor: 'constant-arrival-rate',
      rate: %d,
      timeUnit: '1s',
      duration: %q,
      preAllocatedVUs: %d,
      maxVUs: %d,
    },`, targetRPS, durStr, preVUs, maxVUs)
	case "spike":
		sec := int(parsedDur.Seconds())
		if sec < 8 {
			sec = 8
		}
		baseVUs := maxInt(1, vus/5)
		warm := maxInt(2, sec/5)
		surge := maxInt(2, sec/5)
		peak := maxInt(2, sec/3)
		cool := maxInt(2, sec-warm-surge-peak)
		scenarioBlock = fmt.Sprintf(`    traffic_spike: {
      executor: 'ramping-vus',
      startVUs: %d,
      stages: [
        { duration: '%ds', target: %d },
        { duration: '%ds', target: %d },
        { duration: '%ds', target: %d },
        { duration: '%ds', target: %d },
      ],
    },`, baseVUs, warm, baseVUs, surge, vus, peak, vus, cool, baseVUs)
	case "constant":
		scenarioBlock = fmt.Sprintf(`    constant_load: {
      executor: 'constant-vus',
      vus: %d,
      duration: %q,
    },`, vus, durStr)
	default:
		return "", fmt.Errorf("unsupported profile %q (use constant|ramp|qps|spike)", spec.Profile)
	}

	urlJSON, _ := json.Marshal(targetURL)
	methodJSON, _ := json.Marshal(method)
	headersJSON, _ := json.Marshal(spec.Headers)
	if len(spec.Headers) == 0 {
		headersJSON = []byte("{}")
	}
	var bodyExpr string
	if strings.TrimSpace(spec.Body) != "" {
		bJSON, _ := json.Marshal(spec.Body)
		bodyExpr = string(bJSON)
	} else {
		bodyExpr = "null"
	}

	sleepLine := ""
	if thinkMs > 0 && profile != "qps" {
		sleepLine = fmt.Sprintf("  sleep(%.3f);\n", float64(thinkMs)/1000.0)
	}

	script := fmt.Sprintf(`import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  scenarios: {
%s
  },
  thresholds: {
    http_req_failed: ['rate<%.4f'],
    http_req_duration: ['p(95)<%d'],
  },
};

const TARGET_URL = %s;
const METHOD = %s;
const HEADERS = %s;
const BODY = %s;

export default function () {
  const res = http.request(METHOD, TARGET_URL, BODY, { headers: HEADERS });
  check(res, {
    'status is %d': (r) => r.status === %d,
  });
%s}
`, scenarioBlock, maxErr, p95Limit, string(urlJSON), string(methodJSON), string(headersJSON), bodyExpr, expectedStatus, expectedStatus, sleepLine)

	return script, nil
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}
