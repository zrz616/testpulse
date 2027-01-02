package runner

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/zrz616/testpulse/internal/domain"
)

func TestNativeHurlRunnerChainingAndSanitization(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/login":
			_, _ = w.Write([]byte(`{"token":"secret-jwt-123","user":{"name":"alice"}}`))
		case "/me":
			if r.Header.Get("Authorization") != "Bearer secret-jwt-123" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			_, _ = w.Write([]byte(`{"status":"ok","role":"admin"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer ts.Close()

	dir := t.TempDir()
	hurlContent := `
# Login and capture token
POST {{base_url}}/login
Content-Type: application/json
{"user":"alice"}
HTTP 200
[Captures]
auth_token: jsonpath "$.token"
[Asserts]
jsonpath "$.user.name" == "alice"

# Authorized profile check
GET {{base_url}}/me
Authorization: Bearer {{auth_token}}
HTTP 200
[Asserts]
jsonpath "$.status" == "ok"
header "Content-Type" contains "application/json"
duration < 2000
`
	if err := os.WriteFile(filepath.Join(dir, "auth.hurl"), []byte(hurlContent), 0644); err != nil {
		t.Fatal(err)
	}

	hr := NewHurlRunner()
	out, err := hr.Execute(context.Background(), ExecutionRequest{
		RunID:         "run-1",
		WorkspaceDir:  dir,
		Suite:         domain.SuiteConfig{ID: "smoke", Type: domain.RunnerHurl, Path: "."},
		TargetBaseURL: ts.URL,
		ExecutorMode:  "native",
	})
	if err != nil {
		t.Fatalf("execute hurl: %v", err)
	}
	if !out.Passed || out.Summary.Passed != 2 || out.Summary.Failed != 0 {
		t.Fatalf("expected 2 passed results, got %+v", out.Summary)
	}
	meSnap := out.Results[1].Detail.HTTP
	if meSnap == nil || meSnap.RequestHeaders["Authorization"] != "***REDACTED***" {
		t.Fatalf("expected Authorization header redacted, got %+v", meSnap)
	}
	if !strings.Contains(meSnap.CurlCommand, "<REDACTED>") {
		t.Fatalf("expected redacted curl command, got %s", meSnap.CurlCommand)
	}
}

func TestParseK6SummaryAndBaselineDiff(t *testing.T) {
	raw := []byte(`{
		"metrics": {
			"http_req_duration": {"values": {"avg": 45.2, "med": 38.0, "p(90)": 90.0, "p(95)": 135.0, "p(99)": 210.0}, "thresholds": {"p(95)<500": {"ok": true}}},
			"http_reqs": {"values": {"count": 1500, "rate": 100.0}},
			"http_req_failed": {"values": {"rate": 0.002}}
		},
		"root_group": {
			"checks": [{"name": "status is 200", "passes": 1500, "fails": 0}]
		}
	}`)
	metrics, checks, err := ParseK6Summary(raw)
	if err != nil {
		t.Fatalf("parse k6 summary: %v", err)
	}
	if metrics.P95Ms != 135.0 || metrics.RPS != 100.0 || !metrics.ThresholdsPassed || len(checks) != 1 {
		t.Fatalf("unexpected k6 metrics: %+v", metrics)
	}

	base := domain.PerfBaseline{
		RunID:   "base-1",
		GitTag:  "v1.0.0",
		Metrics: domain.PerfMetrics{P95Ms: 100.0, RPS: 120.0, ErrorRate: 0.001},
	}
	diff := ComparePerfBaseline(metrics, base, domain.ThresholdConfig{P95RegressionPct: 20})
	if !diff.Regressed || diff.P95DeltaPct < 34.9 {
		t.Fatalf("expected +35%% P95 regression, got %+v", diff)
	}
}

func TestParseJUnitXML(t *testing.T) {
	xmlData := []byte(`
<testsuites>
  <testsuite name="pkg/auth" time="0.42">
    <testcase classname="auth" name="TestLogin" time="0.12"/>
    <testcase classname="auth" name="TestExpiredToken" time="0.30">
      <failure message="expected 401 got 200">stack trace</failure>
    </testcase>
  </testsuite>
</testsuites>`)
	results, summary, err := ParseJUnitXML(xmlData)
	if err != nil {
		t.Fatalf("parse junit: %v", err)
	}
	if len(results) != 2 || summary.Passed != 1 || summary.Failed != 1 {
		t.Fatalf("unexpected junit summary: %+v", summary)
	}
}

func TestBuildQuickK6ScriptProfilesAndScenariosDetection(t *testing.T) {
	for _, tc := range []struct {
		profile string
		want    string
	}{
		{"constant", "executor: 'constant-vus'"},
		{"ramp", "executor: 'ramping-vus'"},
		{"qps", "executor: 'constant-arrival-rate'"},
		{"spike", "traffic_spike:"},
	} {
		script, err := BuildQuickK6Script(QuickK6Spec{
			Method:         "GET",
			URL:            "https://example.com/api/health",
			Profile:        tc.profile,
			VUs:            20,
			TargetRPS:      40,
			Duration:       "20s",
			ExpectedStatus: 200,
			P95ThresholdMs: 300,
		})
		if err != nil {
			t.Fatalf("profile %s failed: %v", tc.profile, err)
		}
		if !strings.Contains(script, tc.want) {
			t.Fatalf("profile %s missing %q in:\n%s", tc.profile, tc.want, script)
		}
		if !scriptUsesScenarios([]byte(script)) {
			t.Fatalf("expected scriptUsesScenarios=true for profile %s", tc.profile)
		}
	}

	if _, err := BuildQuickK6Script(QuickK6Spec{URL: "ftp://bad"}); err == nil {
		t.Fatal("expected error for non-http URL")
	}
}
