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

func TestGitManualCasesSyncAndBranchSnapshotIsolation(t *testing.T) {
	st := store.NewMemoryStore()
	cfg := config.Config{ExecutorMode: "native", PublicURL: "http://localhost:8080"}
	orch := service.NewOrchestrator(cfg, st)
	srv := NewServer(st, orch, nil)
	ts := httptest.NewServer(srv.Routes())
	defer ts.Close()

	repoDir := t.TempDir()
	_ = os.MkdirAll(filepath.Join(repoDir, "tests/api/smoke"), 0755)
	_ = os.MkdirAll(filepath.Join(repoDir, "tests/manual"), 0755)
	_ = os.WriteFile(filepath.Join(repoDir, ".testops.yaml"), []byte(`
version: 1
manual_path: tests/manual
suites:
  - id: smoke-api
    name: Smoke API
    type: hurl
    path: tests/api/smoke
    tags: [smoke]
`), 0644)
	_ = os.WriteFile(filepath.Join(repoDir, "tests/manual/auth.yaml"), []byte(`
module: 认证模块
cases:
  - id: login-1
    title: 错误密码登录校验 v1
    priority: P0
    tags: [auth]
    steps:
      - action: 输入错误密码
        expected: 返回 401 且界面提示清晰
`), 0644)

	var proj domain.Project
	postJSON(t, ts.URL+"/api/v1/projects", map[string]any{
		"name":     "git-manual-demo",
		"scm_type": "local",
		"repo_url": repoDir,
	}, http.StatusCreated, &proj)

	// Add a Web ad-hoc manual case (source_path == "")
	var webCase domain.TestCase
	postJSON(t, ts.URL+"/api/v1/projects/"+proj.ID+"/cases", map[string]any{
		"module_path": "临时检查",
		"title":       "Web 临时验收项",
		"priority":    "P1",
	}, http.StatusCreated, &webCase)

	// 1. Sync from Git: should import 1 automated + 1 Git manual YAML without touching webCase
	var syncResp service.SyncResult
	postJSON(t, ts.URL+"/api/v1/projects/"+proj.ID+"/sync?ref=main", nil, http.StatusOK, &syncResp)
	if syncResp.SyncedAutomated != 1 || syncResp.SyncedManual != 1 || syncResp.SyncedCases != 2 {
		t.Fatalf("unexpected sync result: %+v", syncResp)
	}

	// 2. Create Plan A with sync_from_git=true + webCase
	var planA domain.TestPlan
	postJSON(t, ts.URL+"/api/v1/projects/"+proj.ID+"/plans", map[string]any{
		"name":          "PR #10 验收（v1）",
		"git_ref":       "main",
		"sync_from_git": true,
		"case_ids":      []string{webCase.ID},
	}, http.StatusCreated, &planA)

	// 3. Mutate tests/manual/auth.yaml to v2 (simulating another branch)
	_ = os.WriteFile(filepath.Join(repoDir, "tests/manual/auth.yaml"), []byte(`
module: 认证模块
cases:
  - id: login-1
    title: 错误密码登录与风控校验 v2
    priority: P0
    tags: [auth, security]
    steps:
      - action: 输入错误密码
        expected: 返回 401 且界面提示清晰
      - action: 连续输错 5 次
        expected: 触发风控限流
`), 0644)

	// 4. Create Plan B with sync_from_git=true (empty case_ids)
	var planB domain.TestPlan
	postJSON(t, ts.URL+"/api/v1/projects/"+proj.ID+"/plans", map[string]any{
		"name":          "PR #11 验收（v2）",
		"git_ref":       "feat/risk-control",
		"sync_from_git": true,
	}, http.StatusCreated, &planB)

	// 5. Verify Plan A kept its v1 snapshot while Plan B has v2!
	getPlanItems := func(planID string) []domain.PlanItem {
		resp, err := http.Get(ts.URL + "/api/v1/plans/" + planID)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var d struct {
			Items []domain.PlanItem `json:"items"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&d)
		return d.Items
	}

	itemsA := getPlanItems(planA.ID)
	if len(itemsA) != 2 {
		t.Fatalf("expected 2 items in planA (1 git + 1 web), got %d", len(itemsA))
	}
	var gitItemA *domain.PlanItem
	for i := range itemsA {
		if itemsA[i].SourcePath == "tests/manual/auth.yaml#login-1" {
			gitItemA = &itemsA[i]
		}
	}
	if gitItemA == nil || gitItemA.CaseTitle != "错误密码登录校验 v1" || len(gitItemA.Steps) != 1 {
		t.Fatalf("planA snapshot was clobbered or missing: %+v", gitItemA)
	}

	itemsB := getPlanItems(planB.ID)
	if len(itemsB) != 1 || itemsB[0].CaseTitle != "错误密码登录与风控校验 v2" || len(itemsB[0].Steps) != 2 {
		t.Fatalf("planB did not capture v2 snapshot: %+v", itemsB)
	}

	// 6. Verify test_cases catalog was upserted in place (still 3 total: 1 automated + 1 git manual + 1 web manual)
	casesResp, _ := http.Get(ts.URL + "/api/v1/projects/" + proj.ID + "/cases")
	defer casesResp.Body.Close()
	var allCases []domain.TestCase
	_ = json.NewDecoder(casesResp.Body).Decode(&allCases)
	if len(allCases) != 3 {
		t.Fatalf("expected 3 total cases after upsert, got %d", len(allCases))
	}
}

func TestSCMDiscoveryStatusReposAndProjectRefs(t *testing.T) {
	mockGitHub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/user":
			_, _ = w.Write([]byte(`{"login":"zrz616"}`))
		case "/user/repos":
			_, _ = w.Write([]byte(`[{"name":"testpulse","full_name":"zrz616/testpulse","description":"Git-native testing","html_url":"https://github.com/zrz616/testpulse","default_branch":"main","private":false}]`))
		case "/repos/zrz616/testpulse/branches":
			_, _ = w.Write([]byte(`[{"name":"feat/git-manual-cases","commit":{"sha":"abc1234"}},{"name":"gitops-test","commit":{"sha":"1111111"}},{"name":"gh-pages","commit":{"sha":"2222222"}},{"name":"dependabot/go_modules/foo","commit":{"sha":"3333333"}},{"name":"main","protected":true,"commit":{"sha":"def5678"}}]`))
		case "/repos/zrz616/testpulse/pulls":
			_, _ = w.Write([]byte(`[{"number":2,"title":"feat: Git-native YAML manual cases","html_url":"https://github.com/zrz616/testpulse/pull/2","user":{"login":"zrz616"},"head":{"ref":"feat/git-manual-cases","sha":"abc1234"}},{"number":3,"title":"chore(deps): bump foo","html_url":"https://github.com/zrz616/testpulse/pull/3","user":{"login":"dependabot"},"head":{"ref":"dependabot/go_modules/foo","sha":"3333333"}}]`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer mockGitHub.Close()

	st := store.NewMemoryStore()
	cfg := config.Config{GitHubToken: "ghp_mock"}
	orch := service.NewOrchestrator(cfg, st)
	orch.SCM.GitHubBaseURL = mockGitHub.URL
	srv := NewServer(st, orch, nil)
	ts := httptest.NewServer(srv.Routes())
	defer ts.Close()

	// 1. /api/v1/scm/status reports connected GitHub identity
	resp, err := http.Get(ts.URL + "/api/v1/scm/status")
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("scm status failed: err=%v resp=%v", err, resp)
	}
	var stOut struct {
		GitHub struct {
			Connected bool   `json:"connected"`
			Username  string `json:"username"`
		} `json:"github"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&stOut)
	resp.Body.Close()
	if !stOut.GitHub.Connected || stOut.GitHub.Username != "zrz616" {
		t.Fatalf("unexpected scm status: %+v", stOut)
	}

	// 2. /api/v1/scm/repos lists discoverable GitHub repositories
	repoResp, _ := http.Get(ts.URL + "/api/v1/scm/repos?scm_type=github")
	var repos []map[string]any
	_ = json.NewDecoder(repoResp.Body).Decode(&repos)
	repoResp.Body.Close()
	if len(repos) != 1 || repos[0]["full_name"] != "zrz616/testpulse" {
		t.Fatalf("unexpected scm repos: %+v", repos)
	}

	// 3. /api/v1/projects/{id}/refs returns all branches when no exclusion configured,
	//    and filters strictly by configured exclude_branches (project / env / .testops.yaml).
	var proj domain.Project
	postJSON(t, ts.URL+"/api/v1/projects", map[string]any{
		"name":             "testpulse",
		"scm_type":         "github",
		"repo_url":         "https://github.com/zrz616/testpulse",
		"default_branch":   "main",
		"exclude_branches": []string{"gitops-*", "gh-pages", "dependabot/*"},
	}, http.StatusCreated, &proj)

	refsResp, err := http.Get(ts.URL + "/api/v1/projects/" + proj.ID + "/refs")
	if err != nil || refsResp.StatusCode != http.StatusOK {
		t.Fatalf("project refs failed: err=%v resp=%v", err, refsResp)
	}
	var refs struct {
		DefaultBranch string `json:"default_branch"`
		Branches      []struct {
			Name string `json:"name"`
		} `json:"branches"`
		PullRequests []struct {
			Number int    `json:"number"`
			Branch string `json:"branch"`
		} `json:"pull_requests"`
	}
	_ = json.NewDecoder(refsResp.Body).Decode(&refs)
	refsResp.Body.Close()
	if len(refs.Branches) != 2 || refs.Branches[0].Name != "main" {
		t.Fatalf("expected default branch first and configured excludes filtered, got %+v", refs.Branches)
	}
	if len(refs.PullRequests) != 1 || refs.PullRequests[0].Number != 2 || refs.PullRequests[0].Branch != "feat/git-manual-cases" {
		t.Fatalf("unexpected open PRs: %+v", refs.PullRequests)
	}

	// Clearing exclude_branches returns all 5 branches (nothing hardcoded!)
	allResp, _ := http.Get(ts.URL + "/api/v1/projects/" + proj.ID + "/refs?include_excluded=true")
	var allRefs struct {
		Branches []struct {
			Name string `json:"name"`
		} `json:"branches"`
	}
	_ = json.NewDecoder(allResp.Body).Decode(&allRefs)
	allResp.Body.Close()
	if len(allRefs.Branches) != 5 {
		t.Fatalf("expected all 5 branches when include_excluded=true, got %d", len(allRefs.Branches))
	}
}

func TestValidateAndImportManualYAML(t *testing.T) {
	st := store.NewMemoryStore()
	cfg := config.Config{ExecutorMode: "native"}
	orch := service.NewOrchestrator(cfg, st)
	srv := NewServer(st, orch, nil)
	ts := httptest.NewServer(srv.Routes())
	defer ts.Close()

	// 1. Validate valid manual YAML
	var valOK struct {
		Valid bool `json:"valid"`
		Count int  `json:"count"`
	}
	postJSON(t, ts.URL+"/api/v1/validate/yaml", map[string]any{
		"kind": "manual",
		"content": `module: 登录
cases:
  - id: c1
    title: 正常登录
    priority: P0
    steps:
      - action: 输入正确账号密码
        expected: 跳转到首页`,
	}, http.StatusOK, &valOK)
	if !valOK.Valid || valOK.Count != 1 {
		t.Fatalf("expected valid=true count=1, got %+v", valOK)
	}

	// 2. Validate invalid manifest YAML returns valid=false with clear error
	var valBad struct {
		Valid bool   `json:"valid"`
		Error string `json:"error"`
	}
	postJSON(t, ts.URL+"/api/v1/validate/yaml", map[string]any{
		"kind":    "manifest",
		"content": "version: 1\nsuites: []\n",
	}, http.StatusOK, &valBad)
	if valBad.Valid || valBad.Error == "" {
		t.Fatalf("expected valid=false with error, got %+v", valBad)
	}

	// 3. Import manual YAML directly into project
	var proj domain.Project
	postJSON(t, ts.URL+"/api/v1/projects", map[string]any{
		"name":     "yaml-import-demo",
		"scm_type": "local",
		"repo_url": t.TempDir(),
	}, http.StatusCreated, &proj)

	var impOut struct {
		Imported int `json:"imported"`
	}
	postJSON(t, ts.URL+"/api/v1/projects/"+proj.ID+"/cases/import-yaml", map[string]any{
		"content": `module: 订单
cases:
  - id: o1
    title: 创建订单校验
    priority: P1`,
	}, http.StatusCreated, &impOut)
	if impOut.Imported != 1 {
		t.Fatalf("expected 1 imported case, got %+v", impOut)
	}

	// 4. Quick k6 run validation rejects invalid URL cleanly
	postJSON(t, ts.URL+"/api/v1/k6/quick-run", map[string]any{
		"project_id": proj.ID,
		"url":        "not-a-url",
	}, http.StatusBadRequest, nil)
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
