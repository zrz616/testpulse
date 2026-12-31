package api

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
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

func TestManualQAFeedbackDefectAndVerdictPublish(t *testing.T) {
	var gotIssueBody, gotPRComment, gotFeishuCard string

	mockGitHub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		raw, _ := io.ReadAll(r.Body)
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/repos/zrz616/admin-video/issues":
			var body map[string]any
			_ = json.Unmarshal(raw, &body)
			gotIssueBody, _ = body["body"].(string)
			w.WriteHeader(http.StatusCreated)
			_, _ = w.Write([]byte(`{"number":88,"html_url":"https://github.com/zrz616/admin-video/issues/88","state":"open"}`))
		case r.Method == http.MethodPost && r.URL.Path == "/repos/zrz616/admin-video/issues/61/comments":
			var body map[string]string
			_ = json.Unmarshal(raw, &body)
			gotPRComment = body["body"]
			w.WriteHeader(http.StatusCreated)
			_, _ = w.Write([]byte(`{"id":1}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer mockGitHub.Close()

	mockFeishu := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		gotFeishuCard = string(raw)
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"code":0}`))
	}))
	defer mockFeishu.Close()

	st := store.NewMemoryStore()
	cfg := config.Config{PublicURL: "https://testpulse.tapmaster.io", GitHubToken: "ghp_test"}
	orch := service.NewOrchestrator(cfg, st)
	srv := NewServer(st, orch, nil)
	ts := httptest.NewServer(srv.Routes())
	defer ts.Close()

	// 1. Project + manual case + acceptance plan bound to PR #61
	var proj domain.Project
	postJSON(t, ts.URL+"/api/v1/projects", map[string]any{
		"name":               "admin-video",
		"scm_type":           "github",
		"repo_url":           "https://github.com/zrz616/admin-video",
		"scm_base_url":       mockGitHub.URL,
		"feishu_webhook_url": mockFeishu.URL,
	}, http.StatusCreated, &proj)

	var tc domain.TestCase
	postJSON(t, ts.URL+"/api/v1/projects/"+proj.ID+"/cases", map[string]any{
		"module_path": "auth",
		"title":       "登录页验证码错误提示",
		"priority":    "P0",
	}, http.StatusCreated, &tc)

	var plan domain.TestPlan
	postJSON(t, ts.URL+"/api/v1/projects/"+proj.ID+"/plans", map[string]any{
		"name":      "PR #61 验收",
		"git_ref":   "feat/login-fix",
		"pr_number": 61,
		"case_ids":  []string{tc.ID},
	}, http.StatusCreated, &plan)

	resp, _ := http.Get(ts.URL + "/api/v1/plans/" + plan.ID)
	var detail struct {
		Items []domain.PlanItem `json:"items"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&detail)
	resp.Body.Close()
	itemID := detail.Items[0].ID

	// 2. QA records fail + assignee + notes
	patchBody, _ := json.Marshal(map[string]any{
		"manual_status": "fail",
		"assignee":      "vincent",
		"notes":         "输入错误验证码后页面无提示直接 500",
	})
	req, _ := http.NewRequest(http.MethodPatch, ts.URL+"/api/v1/plan-items/"+itemID, bytes.NewReader(patchBody))
	req.Header.Set("Content-Type", "application/json")
	patchResp, err := http.DefaultClient.Do(req)
	if err != nil || patchResp.StatusCode != http.StatusOK {
		t.Fatalf("patch plan item failed: err=%v status=%v", err, patchResp)
	}
	patchResp.Body.Close()

	// 3. One-click create GitHub Issue from failed manual item
	var defect domain.DefectLink
	postJSON(t, ts.URL+"/api/v1/plan-items/"+itemID+"/defect", map[string]any{}, http.StatusCreated, &defect)
	if defect.IssueNumber != "88" || !strings.Contains(gotIssueBody, "输入错误验证码后页面无提示直接 500") {
		t.Fatalf("unexpected defect=%+v issueBody=%s", defect, gotIssueBody)
	}

	// 4. Publish QA Verdict -> updates plan status, posts PR comment & Feishu card
	var pubResp service.PublishPlanResponse
	postJSON(t, ts.URL+"/api/v1/plans/"+plan.ID+"/publish", map[string]any{
		"verdict":         "changes_requested",
		"summary_notes":   "登录异常需先修复再合入",
		"post_pr_comment": true,
		"notify_feishu":   true,
	}, http.StatusOK, &pubResp)

	if !pubResp.PRCommentPosted || !pubResp.FeishuSent || pubResp.Plan.Status != "failed" {
		t.Fatalf("unexpected publish response: %+v", pubResp)
	}
	if !strings.Contains(gotPRComment, "Issue #88") || !strings.Contains(gotPRComment, "Changes Requested") {
		t.Fatalf("PR comment missing defect or verdict: %s", gotPRComment)
	}
	if !strings.Contains(gotFeishuCard, "Changes Requested") || !strings.Contains(gotFeishuCard, "登录异常需先修复再合入") {
		t.Fatalf("Feishu card missing verdict or summary: %s", gotFeishuCard)
	}
}

func TestAPIKeyAuthAndWebhookDispatch(t *testing.T) {
	st := store.NewMemoryStore()
	cfg := config.Config{
		ExecutorMode:  "native",
		APIKey:        "secret-api-key",
		WebhookSecret: "wh-secret",
	}
	orch := service.NewOrchestrator(cfg, st)
	srv := NewServer(st, orch, nil)
	ts := httptest.NewServer(srv.Routes())
	defer ts.Close()

	// 1. Health endpoint must remain public even when APIKey is enabled
	hResp, err := http.Get(ts.URL + "/api/v1/health")
	if err != nil || hResp.StatusCode != http.StatusOK {
		t.Fatalf("health should be 200 without auth, got err=%v resp=%v", err, hResp)
	}
	hResp.Body.Close()

	// 2. Protected endpoint rejects missing key and accepts Bearer key
	unauthResp, _ := http.Get(ts.URL + "/api/v1/projects")
	if unauthResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 without API key, got %d", unauthResp.StatusCode)
	}
	unauthResp.Body.Close()

	req, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/v1/projects", nil)
	req.Header.Set("Authorization", "Bearer secret-api-key")
	authResp, _ := http.DefaultClient.Do(req)
	if authResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 with valid Bearer key, got %d", authResp.StatusCode)
	}
	authResp.Body.Close()

	// 3. GitLab Webhook validates X-Gitlab-Token and dispatches tagged suite
	proj, _ := st.CreateProject(req.Context(), domain.Project{
		Name:    "ci-test",
		SCMType: domain.SCMGitLab,
		RepoURL: "https://gitlab.example.com/vincent/ci-test",
	})
	_, _ = st.UpsertAutomatedCase(req.Context(), domain.TestCase{
		ProjectID:  proj.ID,
		Title:      "PR Smoke",
		Kind:       "automated",
		SourcePath: "tests/api/smoke",
		SuiteID:    "smoke-api",
		Tags:       []string{"pr"},
	})

	whPayload := `{"object_kind":"merge_request","project":{"path_with_namespace":"vincent/ci-test"},"object_attributes":{"action":"open","iid":7,"source_branch":"feat/demo","last_commit":{"id":"abc1234"}}}`
	badWhReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/v1/webhooks/gitlab", strings.NewReader(whPayload))
	badWhReq.Header.Set("X-Gitlab-Token", "wrong")
	badWhResp, _ := http.DefaultClient.Do(badWhReq)
	if badWhResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for wrong gitlab webhook token, got %d", badWhResp.StatusCode)
	}
	badWhResp.Body.Close()

	okWhReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/v1/webhooks/gitlab", strings.NewReader(whPayload))
	okWhReq.Header.Set("X-Gitlab-Token", "wh-secret")
	okWhResp, err := http.DefaultClient.Do(okWhReq)
	if err != nil || okWhResp.StatusCode != http.StatusAccepted {
		t.Fatalf("expected 202 for valid gitlab webhook, got err=%v resp=%v", err, okWhResp)
	}
	var whOut struct {
		TriggeredRuns []domain.TestRun `json:"triggered_runs"`
	}
	_ = json.NewDecoder(okWhResp.Body).Decode(&whOut)
	okWhResp.Body.Close()
	if len(whOut.TriggeredRuns) != 1 || whOut.TriggeredRuns[0].PRNumber != 7 {
		t.Fatalf("expected 1 webhook run for MR #7, got %+v", whOut.TriggeredRuns)
	}

	// 4. Cancel the triggered run cleanly
	cancelReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/v1/runs/"+whOut.TriggeredRuns[0].ID+"/cancel", nil)
	cancelReq.Header.Set("Authorization", "Bearer secret-api-key")
	cancelResp, err := http.DefaultClient.Do(cancelReq)
	if err != nil || cancelResp.StatusCode != http.StatusOK {
		t.Fatalf("cancel run failed: err=%v resp=%v", err, cancelResp)
	}
	cancelResp.Body.Close()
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
