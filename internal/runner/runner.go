package runner

import (
	"context"
	"fmt"
	"sort"
	"strings"

	"github.com/zrz616/testpulse/internal/domain"
)

// ExecutionRequest encapsulates everything a runner needs to execute a suite.
type ExecutionRequest struct {
	RunID         string
	WorkspaceDir  string
	Suite         domain.SuiteConfig
	TargetBaseURL string
	Variables     map[string]string
	VUsOverride   int
	DurOverride   string
	ExecutorMode  string // "local" | "docker"
	LogFunc       func(line string)
}

// ExecutionOutput is the normalized contract returned by every Runner plugin.
type ExecutionOutput struct {
	Results []domain.RunResult
	Summary domain.RunSummary
	Logs    string
	Passed  bool
}

// Runner executes a test suite and returns structured results.
type Runner interface {
	Type() domain.RunnerType
	Execute(ctx context.Context, req ExecutionRequest) (ExecutionOutput, error)
}

var sensitiveHeaders = map[string]bool{
	"authorization": true,
	"cookie":        true,
	"set-cookie":    true,
	"x-api-key":     true,
	"private-token": true,
	"x-auth-token":  true,
}

// SanitizeHeaders masks sensitive header values before persisting snapshots.
func SanitizeHeaders(in map[string]string) map[string]string {
	if len(in) == 0 {
		return nil
	}
	out := make(map[string]string, len(in))
	for k, v := range in {
		if sensitiveHeaders[strings.ToLower(strings.TrimSpace(k))] {
			out[k] = "***REDACTED***"
		} else {
			out[k] = v
		}
	}
	return out
}

// BuildCurlCommand produces a safe, copy-pasteable curl replay command.
func BuildCurlCommand(method, targetURL string, headers map[string]string, body string) string {
	var parts []string
	parts = append(parts, fmt.Sprintf("curl -X %s '%s'", method, targetURL))
	keys := make([]string, 0, len(headers))
	for k := range headers {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		val := headers[k]
		if sensitiveHeaders[strings.ToLower(k)] {
			val = "<REDACTED>"
		}
		parts = append(parts, fmt.Sprintf("-H '%s: %s'", k, val))
	}
	if strings.TrimSpace(body) != "" {
		escaped := strings.ReplaceAll(body, "'", "'\\''")
		parts = append(parts, fmt.Sprintf("-d '%s'", escaped))
	}
	return strings.Join(parts, " \\\n  ")
}

// ComputeSummary tallies pass/fail/skip metrics from normalized results.
func ComputeSummary(results []domain.RunResult, durationMs int64) domain.RunSummary {
	s := domain.RunSummary{
		Total:      len(results),
		DurationMs: durationMs,
	}
	for _, r := range results {
		switch r.Status {
		case domain.ResultPassed:
			s.Passed++
		case domain.ResultFailed:
			s.Failed++
		case domain.ResultSkipped:
			s.Skipped++
		}
	}
	if s.Total > 0 {
		s.PassRate = float64(s.Passed) / float64(s.Total) * 100
	}
	return s
}
