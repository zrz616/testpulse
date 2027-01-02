package api

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/zrz616/testpulse/internal/domain"
	"github.com/zrz616/testpulse/internal/scm"
	"github.com/zrz616/testpulse/internal/service"
	"github.com/zrz616/testpulse/internal/store"
)

type Server struct {
	Store store.Store
	Orch  *service.Orchestrator
	UI    http.Handler
}

func NewServer(st store.Store, orch *service.Orchestrator, ui http.Handler) *Server {
	return &Server{Store: st, Orch: orch, UI: ui}
}

func (s *Server) Routes() http.Handler {
	mux := http.NewServeMux()

	// Health & Dashboard
	mux.HandleFunc("GET /api/v1/health", s.handleHealth)
	mux.HandleFunc("GET /api/v1/dashboard", s.handleDashboard)

	// SCM Discovery (cluster-configured GitHub / GitLab status & repositories)
	mux.HandleFunc("GET /api/v1/scm/status", s.handleSCMStatus)
	mux.HandleFunc("GET /api/v1/scm/repos", s.handleListSCMRepos)

	// Projects
	mux.HandleFunc("GET /api/v1/projects", s.handleListProjects)
	mux.HandleFunc("POST /api/v1/projects", s.handleCreateProject)
	mux.HandleFunc("GET /api/v1/projects/{id}", s.handleGetProject)
	mux.HandleFunc("PUT /api/v1/projects/{id}", s.handleUpdateProject)
	mux.HandleFunc("DELETE /api/v1/projects/{id}", s.handleDeleteProject)
	mux.HandleFunc("GET /api/v1/projects/{id}/refs", s.handleListProjectRefs)
	mux.HandleFunc("GET /api/v1/projects/{id}/file", s.handleGetProjectFile)
	mux.HandleFunc("POST /api/v1/projects/{id}/sync", s.handleSyncManifest)
	mux.HandleFunc("POST /api/v1/projects/{id}/junit", s.handleIngestJUnit)

	// YAML Validation
	mux.HandleFunc("POST /api/v1/validate/yaml", s.handleValidateYAML)

	// Environments
	mux.HandleFunc("GET /api/v1/projects/{id}/environments", s.handleListEnvironments)
	mux.HandleFunc("POST /api/v1/projects/{id}/environments", s.handleCreateEnvironment)
	mux.HandleFunc("PUT /api/v1/environments/{id}", s.handleUpdateEnvironment)
	mux.HandleFunc("DELETE /api/v1/environments/{id}", s.handleDeleteEnvironment)

	// Test Cases
	mux.HandleFunc("GET /api/v1/projects/{id}/cases", s.handleListCases)
	mux.HandleFunc("POST /api/v1/projects/{id}/cases", s.handleCreateCase)
	mux.HandleFunc("POST /api/v1/projects/{id}/cases/import-yaml", s.handleImportManualYAML)
	mux.HandleFunc("PUT /api/v1/cases/{id}", s.handleUpdateCase)
	mux.HandleFunc("DELETE /api/v1/cases/{id}", s.handleDeleteCase)

	// Test Plans & Manual Acceptance
	mux.HandleFunc("GET /api/v1/projects/{id}/plans", s.handleListPlans)
	mux.HandleFunc("POST /api/v1/projects/{id}/plans", s.handleCreatePlan)
	mux.HandleFunc("GET /api/v1/plans/{id}", s.handleGetPlanDetail)
	mux.HandleFunc("PATCH /api/v1/plans/{id}", s.handleUpdatePlanStatus)
	mux.HandleFunc("POST /api/v1/plans/{id}/publish", s.handlePublishPlan)
	mux.HandleFunc("PATCH /api/v1/plan-items/{id}", s.handleUpdatePlanItem)
	mux.HandleFunc("POST /api/v1/plan-items/{id}/defect", s.handleCreatePlanItemDefect)

	// Test Runs & Reports
	mux.HandleFunc("GET /api/v1/runs", s.handleListRuns)
	mux.HandleFunc("POST /api/v1/runs", s.handleTriggerRun)
	mux.HandleFunc("POST /api/v1/k6/quick-run", s.handleQuickK6Run)
	mux.HandleFunc("GET /api/v1/runs/{id}", s.handleGetRunDetail)
	mux.HandleFunc("POST /api/v1/runs/{id}/cancel", s.handleCancelRun)
	mux.HandleFunc("GET /api/v1/runs/{id}/events", s.handleRunEvents)

	// Schedules
	mux.HandleFunc("GET /api/v1/projects/{id}/schedules", s.handleListSchedules)
	mux.HandleFunc("POST /api/v1/projects/{id}/schedules", s.handleCreateSchedule)
	mux.HandleFunc("PATCH /api/v1/schedules/{id}", s.handleUpdateSchedule)
	mux.HandleFunc("DELETE /api/v1/schedules/{id}", s.handleDeleteSchedule)

	// SCM Webhooks (auto-trigger tagged suites from GitHub / GitLab events)
	mux.HandleFunc("POST /api/v1/webhooks/github", s.handleGitHubWebhook)
	mux.HandleFunc("POST /api/v1/webhooks/gitlab", s.handleGitLabWebhook)

	// Performance Baselines
	mux.HandleFunc("GET /api/v1/projects/{id}/baselines", s.handleListBaselines)
	mux.HandleFunc("POST /api/v1/runs/{id}/baseline", s.handlePromoteBaseline)

	// Defect Creation
	mux.HandleFunc("POST /api/v1/results/{id}/defect", s.handleCreateDefect)

	// Web UI SPA fallback
	if s.UI != nil {
		mux.Handle("/", s.UI)
	}

	return withCORS(s.withOptionalAPIKey(mux))
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "service": "testpulse"})
}

func (s *Server) handleDashboard(w http.ResponseWriter, r *http.Request) {
	stats, err := s.Store.GetDashboardStats(r.Context())
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, stats)
}

func (s *Server) handleListProjects(w http.ResponseWriter, r *http.Request) {
	items, err := s.Store.ListProjects(r.Context())
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleCreateProject(w http.ResponseWriter, r *http.Request) {
	var p domain.Project
	if err := decodeJSON(r, &p); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	if strings.TrimSpace(p.Name) == "" || strings.TrimSpace(p.RepoURL) == "" {
		writeBadRequest(w, "name and repo_url are required")
		return
	}
	if p.SCMType == "" {
		p.SCMType = domain.SCMGitHub
	}
	created, err := s.Store.CreateProject(r.Context(), p)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, created)
}

func (s *Server) handleGetProject(w http.ResponseWriter, r *http.Request) {
	p, err := s.Store.GetProject(r.Context(), r.PathValue("id"))
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func (s *Server) handleUpdateProject(w http.ResponseWriter, r *http.Request) {
	var p domain.Project
	if err := decodeJSON(r, &p); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	p.ID = r.PathValue("id")
	updated, err := s.Store.UpdateProject(r.Context(), p)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleDeleteProject(w http.ResponseWriter, r *http.Request) {
	if err := s.Store.DeleteProject(r.Context(), r.PathValue("id")); err != nil {
		writeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleSCMStatus(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	gh := s.Orch.SCM.CheckGitHubStatus(ctx)
	gl := s.Orch.SCM.CheckGitLabStatus(ctx, r.URL.Query().Get("gitlab_base_url"))
	writeJSON(w, http.StatusOK, map[string]any{
		"github": gh,
		"gitlab": gl,
	})
}

func (s *Server) handleListSCMRepos(w http.ResponseWriter, r *http.Request) {
	scmType := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("scm_type")))
	if scmType == "" {
		scmType = "github"
	}
	q := r.URL.Query().Get("q")
	switch scmType {
	case "github":
		repos, err := s.Orch.SCM.ListGitHubRepos(r.Context(), q)
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, repos)
	case "gitlab":
		repos, err := s.Orch.SCM.ListGitLabRepos(r.Context(), r.URL.Query().Get("base_url"), q)
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, repos)
	default:
		writeBadRequest(w, "scm_type must be github or gitlab")
	}
}

func isBranchExcluded(branch, defaultBranch string, patterns []string) bool {
	if branch == "" || branch == defaultBranch {
		return false
	}
	b := strings.ToLower(strings.TrimSpace(branch))
	for _, pat := range patterns {
		p := strings.ToLower(strings.TrimSpace(pat))
		if p == "" {
			continue
		}
		if matchWildcard(b, p) {
			return true
		}
	}
	return false
}

// matchWildcard matches '*' against any sequence of characters (including '/').
func matchWildcard(s, pattern string) bool {
	if pattern == "*" {
		return true
	}
	parts := strings.Split(pattern, "*")
	if len(parts) == 1 {
		return s == pattern
	}
	if !strings.HasPrefix(s, parts[0]) {
		return false
	}
	rest := s[len(parts[0]):]
	for _, mid := range parts[1 : len(parts)-1] {
		idx := strings.Index(rest, mid)
		if idx < 0 {
			return false
		}
		rest = rest[idx+len(mid):]
	}
	return strings.HasSuffix(rest, parts[len(parts)-1])
}

func (s *Server) handleListProjectRefs(w http.ResponseWriter, r *http.Request) {
	project, err := s.Store.GetProject(r.Context(), r.PathValue("id"))
	if err != nil {
		writeErr(w, err)
		return
	}
	defBranch := project.DefaultBranch
	if defBranch == "" {
		defBranch = "main"
	}
	provider, err := s.Orch.SCM.ForProject(project)
	if err != nil {
		writeErr(w, err)
		return
	}
	branches, brErr := provider.ListBranches(r.Context())
	prs, _ := provider.ListOpenPRs(r.Context())
	if brErr != nil && len(branches) == 0 {
		// Graceful fallback: still return default branch so UI stays usable offline
		branches = []scm.BranchInfo{{Name: defBranch}}
	}
	if prs == nil {
		prs = []scm.PullRequestInfo{}
	}

	includeExcluded := strings.EqualFold(r.URL.Query().Get("include_excluded"), "true")
	if !includeExcluded {
		var patterns []string
		if s.Orch != nil && len(s.Orch.Cfg.ExcludeBranches) > 0 {
			patterns = append(patterns, s.Orch.Cfg.ExcludeBranches...)
		}
		if len(project.ExcludeBranches) > 0 {
			patterns = append(patterns, project.ExcludeBranches...)
		}
		if raw, fErr := provider.FetchFile(r.Context(), defBranch, ".testops.yaml"); fErr == nil {
			if m, mErr := domain.ParseManifest(raw); mErr == nil && len(m.ExcludeBranches) > 0 {
				patterns = append(patterns, m.ExcludeBranches...)
			}
		}
		if len(patterns) > 0 {
			filteredBranches := make([]scm.BranchInfo, 0, len(branches))
			for _, b := range branches {
				if !isBranchExcluded(b.Name, defBranch, patterns) {
					filteredBranches = append(filteredBranches, b)
				}
			}
			branches = filteredBranches

			filteredPRs := make([]scm.PullRequestInfo, 0, len(prs))
			for _, pr := range prs {
				if !isBranchExcluded(pr.Branch, defBranch, patterns) {
					filteredPRs = append(filteredPRs, pr)
				}
			}
			prs = filteredPRs
		}
	}

	// Ensure default branch is present and sorted first
	hasDef := false
	for i, b := range branches {
		if b.Name == defBranch {
			hasDef = true
			if i > 0 {
				branches[0], branches[i] = branches[i], branches[0]
			}
			break
		}
	}
	if !hasDef {
		branches = append([]scm.BranchInfo{{Name: defBranch}}, branches...)
	}
	writeJSON(w, http.StatusOK, scm.ProjectRefs{
		DefaultBranch: defBranch,
		Branches:      branches,
		PullRequests:  prs,
	})
}

func (s *Server) handleGetProjectFile(w http.ResponseWriter, r *http.Request) {
	project, err := s.Store.GetProject(r.Context(), r.PathValue("id"))
	if err != nil {
		writeErr(w, err)
		return
	}
	filePath := strings.TrimSpace(r.URL.Query().Get("path"))
	if filePath == "" {
		filePath = ".testops.yaml"
	}
	// Strip optional #case-id fragment from Git YAML source_path values
	if idx := strings.Index(filePath, "#"); idx >= 0 {
		filePath = filePath[:idx]
	}
	if strings.Contains(filePath, "..") || strings.HasPrefix(filePath, "/") {
		writeBadRequest(w, "invalid file path")
		return
	}
	ref := strings.TrimSpace(r.URL.Query().Get("ref"))
	if ref == "" {
		ref = project.DefaultBranch
	}
	if ref == "" {
		ref = "main"
	}
	provider, err := s.Orch.SCM.ForProject(project)
	if err != nil {
		writeErr(w, err)
		return
	}
	raw, err := provider.FetchFile(r.Context(), ref, filePath)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"path":    filePath,
		"ref":     ref,
		"content": string(raw),
	})
}

func (s *Server) handleValidateYAML(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Kind    string `json:"kind"` // "manifest" | "manual"
		Content string `json:"content"`
		Path    string `json:"path"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	switch strings.ToLower(strings.TrimSpace(req.Kind)) {
	case "manifest":
		m, err := domain.ParseManifest([]byte(req.Content))
		if err != nil {
			writeJSON(w, http.StatusOK, map[string]any{"valid": false, "error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"valid":    true,
			"suites":   len(m.Suites),
			"manifest": m,
		})
	case "manual", "":
		rel := strings.TrimSpace(req.Path)
		if rel == "" {
			rel = "tests/manual/custom.yaml"
		}
		cases, err := domain.ParseManualCaseYAML([]byte(req.Content), rel)
		if err != nil {
			writeJSON(w, http.StatusOK, map[string]any{"valid": false, "error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"valid": true,
			"count": len(cases),
			"cases": cases,
		})
	default:
		writeBadRequest(w, "kind must be 'manifest' or 'manual'")
	}
}

func (s *Server) handleImportManualYAML(w http.ResponseWriter, r *http.Request) {
	projectID := r.PathValue("id")
	if _, err := s.Store.GetProject(r.Context(), projectID); err != nil {
		writeErr(w, err)
		return
	}
	var req struct {
		Content string `json:"content"`
		Path    string `json:"path"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	rel := strings.TrimSpace(req.Path)
	useGitUpsert := rel != ""
	if rel == "" {
		rel = "manual.yaml"
	}
	parsed, err := domain.ParseManualCaseYAML([]byte(req.Content), rel)
	if err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	imported := make([]domain.TestCase, 0, len(parsed))
	for _, tc := range parsed {
		tc.ProjectID = projectID
		if useGitUpsert {
			saved, uErr := s.Store.UpsertGitManualCase(r.Context(), tc)
			if uErr != nil {
				writeErr(w, uErr)
				return
			}
			imported = append(imported, saved)
		} else {
			tc.SourcePath = ""
			saved, cErr := s.Store.CreateTestCase(r.Context(), tc)
			if cErr != nil {
				writeErr(w, cErr)
				return
			}
			imported = append(imported, saved)
		}
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"imported": len(imported),
		"cases":    imported,
	})
}

func (s *Server) handleSyncManifest(w http.ResponseWriter, r *http.Request) {
	ref := r.URL.Query().Get("ref")
	res, err := s.Orch.SyncManifest(r.Context(), r.PathValue("id"), ref)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleIngestJUnit(w http.ResponseWriter, r *http.Request) {
	raw, err := io.ReadAll(io.LimitReader(r.Body, 10<<20))
	if err != nil {
		writeBadRequest(w, "read body failed")
		return
	}
	q := r.URL.Query()
	run, err := s.Orch.IngestJUnit(r.Context(), r.PathValue("id"), q.Get("suite_id"), q.Get("git_ref"), q.Get("commit_sha"), q.Get("trigger_source"), raw)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, run)
}

func (s *Server) handleListEnvironments(w http.ResponseWriter, r *http.Request) {
	items, err := s.Store.ListEnvironments(r.Context(), r.PathValue("id"))
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleCreateEnvironment(w http.ResponseWriter, r *http.Request) {
	var env domain.Environment
	if err := decodeJSON(r, &env); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	env.ProjectID = r.PathValue("id")
	if strings.TrimSpace(env.Name) == "" || strings.TrimSpace(env.BaseURL) == "" {
		writeBadRequest(w, "name and base_url are required")
		return
	}
	created, err := s.Store.CreateEnvironment(r.Context(), env)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, created)
}

func (s *Server) handleUpdateEnvironment(w http.ResponseWriter, r *http.Request) {
	var env domain.Environment
	if err := decodeJSON(r, &env); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	env.ID = r.PathValue("id")
	if strings.TrimSpace(env.Name) == "" || strings.TrimSpace(env.BaseURL) == "" {
		writeBadRequest(w, "name and base_url are required")
		return
	}
	updated, err := s.Store.UpdateEnvironment(r.Context(), env)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleDeleteEnvironment(w http.ResponseWriter, r *http.Request) {
	if err := s.Store.DeleteEnvironment(r.Context(), r.PathValue("id")); err != nil {
		writeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleListCases(w http.ResponseWriter, r *http.Request) {
	items, err := s.Store.ListTestCases(r.Context(), r.PathValue("id"))
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleCreateCase(w http.ResponseWriter, r *http.Request) {
	var tc domain.TestCase
	if err := decodeJSON(r, &tc); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	tc.ProjectID = r.PathValue("id")
	if strings.TrimSpace(tc.Title) == "" {
		writeBadRequest(w, "title is required")
		return
	}
	created, err := s.Store.CreateTestCase(r.Context(), tc)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, created)
}

func (s *Server) handleUpdateCase(w http.ResponseWriter, r *http.Request) {
	var tc domain.TestCase
	if err := decodeJSON(r, &tc); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	tc.ID = r.PathValue("id")
	updated, err := s.Store.UpdateTestCase(r.Context(), tc)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleDeleteCase(w http.ResponseWriter, r *http.Request) {
	if err := s.Store.DeleteTestCase(r.Context(), r.PathValue("id")); err != nil {
		writeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleListPlans(w http.ResponseWriter, r *http.Request) {
	items, err := s.Store.ListTestPlans(r.Context(), r.PathValue("id"))
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleCreatePlan(w http.ResponseWriter, r *http.Request) {
	var req service.CreatePlanRequest
	if err := decodeJSON(r, &req); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	if strings.TrimSpace(req.Name) == "" {
		writeBadRequest(w, "name is required")
		return
	}
	plan, err := s.Orch.CreatePlan(r.Context(), r.PathValue("id"), req)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, plan)
}

func (s *Server) handleGetPlanDetail(w http.ResponseWriter, r *http.Request) {
	plan, err := s.Store.GetTestPlan(r.Context(), r.PathValue("id"))
	if err != nil {
		writeErr(w, err)
		return
	}
	items, err := s.Store.ListPlanItems(r.Context(), plan.ID)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"plan":  plan,
		"items": items,
	})
}

func (s *Server) handleUpdatePlanStatus(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Status string `json:"status"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	updated, err := s.Store.UpdateTestPlanStatus(r.Context(), r.PathValue("id"), req.Status)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleUpdatePlanItem(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ManualStatus domain.ManualStatus `json:"manual_status"`
		Assignee     string              `json:"assignee"`
		Notes        string              `json:"notes"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	updated, err := s.Store.UpdatePlanItem(r.Context(), r.PathValue("id"), req.ManualStatus, req.Assignee, req.Notes)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleCreatePlanItemDefect(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Title string `json:"title"`
	}
	_ = decodeJSON(r, &req)
	link, err := s.Orch.CreateDefectFromPlanItem(r.Context(), r.PathValue("id"), req.Title)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, link)
}

func (s *Server) handlePublishPlan(w http.ResponseWriter, r *http.Request) {
	var req service.PublishPlanRequest
	if err := decodeJSON(r, &req); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	resp, err := s.Orch.PublishPlanVerdict(r.Context(), r.PathValue("id"), req)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleListRuns(w http.ResponseWriter, r *http.Request) {
	projectID := r.URL.Query().Get("project_id")
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 {
		limit = 50
	}
	items, err := s.Store.ListTestRuns(r.Context(), projectID, limit)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleTriggerRun(w http.ResponseWriter, r *http.Request) {
	var req service.TriggerRunRequest
	if err := decodeJSON(r, &req); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	if req.ProjectID == "" || req.SuiteID == "" {
		writeBadRequest(w, "project_id and suite_id are required")
		return
	}
	run, err := s.Orch.TriggerRun(r.Context(), req)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusAccepted, run)
}

func (s *Server) handleQuickK6Run(w http.ResponseWriter, r *http.Request) {
	var req service.QuickK6RunRequest
	if err := decodeJSON(r, &req); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	if strings.TrimSpace(req.ProjectID) == "" {
		writeBadRequest(w, "project_id is required")
		return
	}
	if strings.TrimSpace(req.CustomScript) == "" && strings.TrimSpace(req.URL) == "" {
		writeBadRequest(w, "url or custom_script is required")
		return
	}
	run, err := s.Orch.TriggerQuickK6Run(r.Context(), req)
	if err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	writeJSON(w, http.StatusAccepted, run)
}

func (s *Server) handleGetRunDetail(w http.ResponseWriter, r *http.Request) {
	run, err := s.Store.GetTestRun(r.Context(), r.PathValue("id"))
	if err != nil {
		writeErr(w, err)
		return
	}
	results, err := s.Store.ListRunResults(r.Context(), run.ID)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"run":     run,
		"results": results,
	})
}

func (s *Server) handleCancelRun(w http.ResponseWriter, r *http.Request) {
	run, err := s.Orch.CancelRun(r.Context(), r.PathValue("id"))
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, run)
}

func (s *Server) handleListSchedules(w http.ResponseWriter, r *http.Request) {
	items, err := s.Store.ListSchedules(r.Context(), r.PathValue("id"))
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleCreateSchedule(w http.ResponseWriter, r *http.Request) {
	var sch domain.Schedule
	if err := decodeJSON(r, &sch); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	sch.ProjectID = r.PathValue("id")
	if strings.TrimSpace(sch.Name) == "" || strings.TrimSpace(sch.SuiteID) == "" {
		writeBadRequest(w, "name and suite_id are required")
		return
	}
	if sch.IntervalMins <= 0 {
		sch.IntervalMins = 60
	}
	sch.Enabled = true
	sch.NextRunAt = time.Now().UTC().Add(time.Duration(sch.IntervalMins) * time.Minute)
	created, err := s.Store.CreateSchedule(r.Context(), sch)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, created)
}

func (s *Server) handleUpdateSchedule(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Enabled      *bool  `json:"enabled"`
		IntervalMins *int   `json:"interval_mins"`
		Name         string `json:"name"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	all, err := s.Store.ListSchedules(r.Context(), "")
	if err != nil {
		writeErr(w, err)
		return
	}
	id := r.PathValue("id")
	for _, sc := range all {
		if sc.ID != id {
			continue
		}
		if req.Enabled != nil {
			sc.Enabled = *req.Enabled
		}
		if req.IntervalMins != nil && *req.IntervalMins > 0 {
			sc.IntervalMins = *req.IntervalMins
			sc.NextRunAt = time.Now().UTC().Add(time.Duration(sc.IntervalMins) * time.Minute)
		}
		if strings.TrimSpace(req.Name) != "" {
			sc.Name = strings.TrimSpace(req.Name)
		}
		updated, uErr := s.Store.UpdateSchedule(r.Context(), sc)
		if uErr != nil {
			writeErr(w, uErr)
			return
		}
		writeJSON(w, http.StatusOK, updated)
		return
	}
	writeErr(w, store.ErrNotFound)
}

func (s *Server) handleDeleteSchedule(w http.ResponseWriter, r *http.Request) {
	if err := s.Store.DeleteSchedule(r.Context(), r.PathValue("id")); err != nil {
		writeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleGitHubWebhook(w http.ResponseWriter, r *http.Request) {
	raw, err := io.ReadAll(io.LimitReader(r.Body, 4<<20))
	if err != nil {
		writeBadRequest(w, "read body failed")
		return
	}
	if secret := s.Orch.Cfg.WebhookSecret; secret != "" {
		sig := r.Header.Get("X-Hub-Signature-256")
		if !verifyGitHubHMAC(raw, secret, sig) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid github webhook signature"})
			return
		}
	}
	event := r.Header.Get("X-GitHub-Event")
	var payload struct {
		Action     string `json:"action"`
		Ref        string `json:"ref"`
		After      string `json:"after"`
		Number     int    `json:"number"`
		Repository struct {
			HTMLURL string `json:"html_url"`
			CloneURL string `json:"clone_url"`
		} `json:"repository"`
		PullRequest struct {
			Head struct {
				Ref string `json:"ref"`
				SHA string `json:"sha"`
			} `json:"head"`
		} `json:"pull_request"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil {
		writeBadRequest(w, "invalid json payload")
		return
	}

	repoURL := payload.Repository.HTMLURL
	if repoURL == "" {
		repoURL = payload.Repository.CloneURL
	}
	var gitRef, sha, matchTag string
	var prNum int
	switch event {
	case "push":
		gitRef = strings.TrimPrefix(payload.Ref, "refs/heads/")
		sha = payload.After
		matchTag = "main"
	case "pull_request":
		if payload.Action != "opened" && payload.Action != "synchronize" && payload.Action != "reopened" {
			writeJSON(w, http.StatusOK, map[string]any{"ignored": true, "reason": "pr action " + payload.Action})
			return
		}
		gitRef = payload.PullRequest.Head.Ref
		sha = payload.PullRequest.Head.SHA
		prNum = payload.Number
		matchTag = "pr"
	default:
		writeJSON(w, http.StatusOK, map[string]any{"ignored": true, "event": event})
		return
	}

	triggered, err := s.dispatchWebhookRuns(r, repoURL, gitRef, sha, prNum, matchTag)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"triggered_runs": triggered})
}

func (s *Server) handleGitLabWebhook(w http.ResponseWriter, r *http.Request) {
	if secret := s.Orch.Cfg.WebhookSecret; secret != "" {
		if r.Header.Get("X-Gitlab-Token") != secret {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid gitlab webhook token"})
			return
		}
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, 4<<20))
	if err != nil {
		writeBadRequest(w, "read body failed")
		return
	}
	var payload struct {
		ObjectKind string `json:"object_kind"`
		Ref        string `json:"ref"`
		After      string `json:"after"`
		Project    struct {
			WebURL          string `json:"web_url"`
			GitHTTPURL      string `json:"git_http_url"`
			PathWithNS      string `json:"path_with_namespace"`
		} `json:"project"`
		ObjectAttributes struct {
			Action       string `json:"action"`
			IID          int    `json:"iid"`
			SourceBranch string `json:"source_branch"`
			LastCommit   struct {
				ID string `json:"id"`
			} `json:"last_commit"`
		} `json:"object_attributes"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil {
		writeBadRequest(w, "invalid json payload")
		return
	}
	repoKey := payload.Project.PathWithNS
	if repoKey == "" {
		repoKey = payload.Project.WebURL
	}
	var gitRef, sha, matchTag string
	var prNum int
	switch payload.ObjectKind {
	case "push":
		gitRef = strings.TrimPrefix(payload.Ref, "refs/heads/")
		sha = payload.After
		matchTag = "main"
	case "merge_request":
		act := payload.ObjectAttributes.Action
		if act != "open" && act != "update" && act != "reopen" {
			writeJSON(w, http.StatusOK, map[string]any{"ignored": true, "reason": "mr action " + act})
			return
		}
		gitRef = payload.ObjectAttributes.SourceBranch
		sha = payload.ObjectAttributes.LastCommit.ID
		prNum = payload.ObjectAttributes.IID
		matchTag = "pr"
	default:
		writeJSON(w, http.StatusOK, map[string]any{"ignored": true, "object_kind": payload.ObjectKind})
		return
	}

	triggered, err := s.dispatchWebhookRuns(r, repoKey, gitRef, sha, prNum, matchTag)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"triggered_runs": triggered})
}

func (s *Server) dispatchWebhookRuns(r *http.Request, repoHint, gitRef, sha string, prNum int, matchTag string) ([]domain.TestRun, error) {
	projects, err := s.Store.ListProjects(r.Context())
	if err != nil {
		return nil, err
	}
	normHint := normalizeRepoMatch(repoHint)
	var matched *domain.Project
	for i := range projects {
		normProj := normalizeRepoMatch(projects[i].RepoURL)
		if normProj == normHint || strings.HasSuffix(normProj, "/"+normHint) || strings.HasSuffix(normHint, "/"+normProj) {
			matched = &projects[i]
			break
		}
	}
	if matched == nil {
		return []domain.TestRun{}, nil
	}

	cases, _ := s.Store.ListTestCases(r.Context(), matched.ID)
	envs, _ := s.Store.ListEnvironments(r.Context(), matched.ID)
	envID := ""
	if len(envs) > 0 {
		envID = envs[0].ID
	}

	seenSuites := map[string]bool{}
	var runs []domain.TestRun
	for _, tc := range cases {
		if tc.Kind != "automated" || tc.SuiteID == "" || seenSuites[tc.SuiteID] {
			continue
		}
		hasTag := false
		for _, t := range tc.Tags {
			if t == matchTag || t == "smoke" {
				hasTag = true
				break
			}
		}
		if !hasTag {
			continue
		}
		seenSuites[tc.SuiteID] = true
		run, err := s.Orch.TriggerRun(r.Context(), service.TriggerRunRequest{
			ProjectID:     matched.ID,
			EnvironmentID: envID,
			SuiteID:       tc.SuiteID,
			TriggerSource: "cli",
			GitRef:        gitRef,
			CommitSHA:     sha,
			PRNumber:      prNum,
		})
		if err == nil {
			runs = append(runs, run)
		}
	}
	return runs, nil
}

func normalizeRepoMatch(s string) string {
	s = strings.TrimSpace(strings.ToLower(s))
	s = strings.TrimSuffix(s, ".git")
	s = strings.TrimRight(s, "/")
	return s
}

func verifyGitHubHMAC(body []byte, secret, sigHeader string) bool {
	if !strings.HasPrefix(sigHeader, "sha256=") {
		return false
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(body)
	expected := "sha256=" + hex.EncodeToString(mac.Sum(nil))
	return hmac.Equal([]byte(expected), []byte(sigHeader))
}

func (s *Server) withOptionalAPIKey(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		key := ""
		if s.Orch != nil {
			key = s.Orch.Cfg.APIKey
		}
		if key != "" && strings.HasPrefix(r.URL.Path, "/api/v1/") &&
			r.URL.Path != "/api/v1/health" &&
			!strings.HasPrefix(r.URL.Path, "/api/v1/webhooks/") {
			auth := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
			if auth == "" {
				auth = r.Header.Get("X-API-Key")
			}
			if auth == "" {
				auth = r.URL.Query().Get("api_key")
			}
			if auth != key {
				writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized: invalid API key"})
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) handleRunEvents(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	runID := r.PathValue("id")
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")

	ch, unsub := s.Orch.LogHub.Subscribe(runID)
	defer unsub()

	for {
		select {
		case <-r.Context().Done():
			return
		case line := <-ch:
			fmt.Fprintf(w, "data: %s\n\n", line)
			flusher.Flush()
		}
	}
}

func (s *Server) handleListBaselines(w http.ResponseWriter, r *http.Request) {
	items, err := s.Store.ListPerfBaselines(r.Context(), r.PathValue("id"))
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handlePromoteBaseline(w http.ResponseWriter, r *http.Request) {
	run, err := s.Store.GetTestRun(r.Context(), r.PathValue("id"))
	if err != nil {
		writeErr(w, err)
		return
	}
	if run.Summary.Perf == nil {
		writeBadRequest(w, "this run does not contain k6 performance metrics")
		return
	}
	var req struct {
		GitTag string `json:"git_tag"`
	}
	_ = decodeJSON(r, &req)
	tag := req.GitTag
	if tag == "" {
		tag = run.GitRef
	}
	b, err := s.Store.SetPerfBaseline(r.Context(), domain.PerfBaseline{
		ProjectID: run.ProjectID,
		SuiteID:   run.SuiteID,
		RunID:     run.ID,
		GitTag:    tag,
		Metrics:   *run.Summary.Perf,
	})
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, b)
}

func (s *Server) handleCreateDefect(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Title string `json:"title"`
	}
	_ = decodeJSON(r, &req)
	link, err := s.Orch.CreateDefectFromResult(r.Context(), r.PathValue("id"), req.Title)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, link)
}

func decodeJSON(r *http.Request, dst any) error {
	defer r.Body.Close()
	return json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(dst)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeBadRequest(w http.ResponseWriter, msg string) {
	writeJSON(w, http.StatusBadRequest, map[string]string{"error": msg})
}

func writeErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": err.Error()})
	case errors.Is(err, store.ErrConflict):
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
	default:
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
	}
}

func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}
