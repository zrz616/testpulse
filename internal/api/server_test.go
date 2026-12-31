package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/zrz616/testpulse/internal/config"
	"github.com/zrz616/testpulse/internal/domain"
	"github.com/zrz616/testpulse/internal/service"
	"github.com/zrz616/testpulse/internal/store"
)

func TestEndToEndProjectSyncRunAndPlanFlow(t *testing.T) {
	st := store.NewMemoryStore()
	cfg := config.Config{ExecutorMode: "native", PublicURL: "http://localhost:8080"}
	orch := service.NewOrchestrator(cfg, st)
	srv := NewServer(st, orch, nil)
	ts := httptest.NewServer(srv.Routes())
	defer ts.Close()

	// Create a temporary business repo with .testops.yaml + smoke.hurl pointing at ts.URL
	repoDir := t.TempDir()
	_ = os.MkdirAll(filepath.Join(repoDir, "tests/api/smoke"), 0755)
	_ = os.WriteFile(filepath.Join(repoDir, ".testops.yaml"), []byte(`
version: 1
suites:
  - id: smoke-api
    name: Smoke API
    type: hurl
    path: tests/api/smoke
    tags: [smoke]
`), 0644)
	_ = os.WriteFile(filepath.Join(repoDir, "tests/api/smoke/health.hurl"), []byte(`
# Verify health endpoint
GET {{base_url}}/api/v1/health
HTTP 200
[Asserts]
jsonpath "$.status" == "ok"
`), 0644)

	// 1. Create Project
	var proj domain.Project
	postJSON(t, ts.URL+"/api/v1/projects", map[string]any{
		"name":     "demo-svc",
		"scm_type": "local",
		"repo_url": repoDir,
	}, http.StatusCreated, &proj)

	// 2. Sync Manifest
	var syncResp struct {
		SyncedCases int `json:"synced_cases"`
	}
	postJSON(t, ts.URL+"/api/v1/projects/"+proj.ID+"/sync", nil, http.StatusOK, &syncResp)
	if syncResp.SyncedCases != 1 {
		t.Fatalf("expected 1 synced case, got %d", syncResp.SyncedCases)
	}

	// 3. Trigger Run synchronously against live API server
	var run domain.TestRun
	postJSON(t, ts.URL+"/api/v1/runs", map[string]any{
		"project_id":      proj.ID,
		"suite_id":        "smoke-api",
		"target_base_url": ts.URL,
		"sync":            true,
	}, http.StatusAccepted, &run)
	if run.Status != domain.RunPassed || run.Summary.Passed != 1 {
		t.Fatalf("expected passed run, got status=%s summary=%+v logs=%s", run.Status, run.Summary, run.Logs)
	}

	// 4. Create Manual Case + Acceptance Plan + Checkoff
	var tc domain.TestCase
	postJSON(t, ts.URL+"/api/v1/projects/"+proj.ID+"/cases", map[string]any{
		"module_path": "release",
		"title":       "Manual login check",
		"priority":    "P0",
	}, http.StatusCreated, &tc)

	var plan domain.TestPlan
	postJSON(t, ts.URL+"/api/v1/projects/"+proj.ID+"/plans", map[string]any{
		"name":     "v1.0.0 Acceptance",
		"git_ref":  "v1.0.0",
		"case_ids": []string{tc.ID},
	}, http.StatusCreated, &plan)

	resp, err := http.Get(ts.URL + "/api/v1/plans/" + plan.ID)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var planDetail struct {
		Items []domain.PlanItem `json:"items"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&planDetail)
	if len(planDetail.Items) != 1 {
		t.Fatalf("expected 1 plan item, got %d", len(planDetail.Items))
	}
}

func postJSON(t *testing.T, url string, body any, wantStatus int, dst any) {
	t.Helper()
	var raw []byte
	if body != nil {
		raw, _ = json.Marshal(body)
	}
	resp, err := http.Post(url, "application/json", bytes.NewReader(raw))
	if err != nil {
		t.Fatalf("POST %s: %v", url, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != wantStatus {
		t.Fatalf("POST %s: got HTTP %d, want %d", url, resp.StatusCode, wantStatus)
	}
	if dst != nil {
		if err := json.NewDecoder(resp.Body).Decode(dst); err != nil {
			t.Fatalf("decode %s: %v", url, err)
		}
	}
}
