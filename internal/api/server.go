package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/zrz616/testpulse/internal/domain"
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

	// Projects
	mux.HandleFunc("GET /api/v1/projects", s.handleListProjects)
	mux.HandleFunc("POST /api/v1/projects", s.handleCreateProject)
	mux.HandleFunc("GET /api/v1/projects/{id}", s.handleGetProject)
	mux.HandleFunc("PUT /api/v1/projects/{id}", s.handleUpdateProject)
	mux.HandleFunc("DELETE /api/v1/projects/{id}", s.handleDeleteProject)
	mux.HandleFunc("POST /api/v1/projects/{id}/sync", s.handleSyncManifest)
	mux.HandleFunc("POST /api/v1/projects/{id}/junit", s.handleIngestJUnit)

	// Environments
	mux.HandleFunc("GET /api/v1/projects/{id}/environments", s.handleListEnvironments)
	mux.HandleFunc("POST /api/v1/projects/{id}/environments", s.handleCreateEnvironment)
	mux.HandleFunc("DELETE /api/v1/environments/{id}", s.handleDeleteEnvironment)

	// Test Cases
	mux.HandleFunc("GET /api/v1/projects/{id}/cases", s.handleListCases)
	mux.HandleFunc("POST /api/v1/projects/{id}/cases", s.handleCreateCase)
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
	mux.HandleFunc("GET /api/v1/runs/{id}", s.handleGetRunDetail)
	mux.HandleFunc("GET /api/v1/runs/{id}/events", s.handleRunEvents)

	// Performance Baselines
	mux.HandleFunc("GET /api/v1/projects/{id}/baselines", s.handleListBaselines)
	mux.HandleFunc("POST /api/v1/runs/{id}/baseline", s.handlePromoteBaseline)

	// Defect Creation
	mux.HandleFunc("POST /api/v1/results/{id}/defect", s.handleCreateDefect)

	// Web UI SPA fallback
	if s.UI != nil {
		mux.Handle("/", s.UI)
	}

	return withCORS(mux)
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

func (s *Server) handleSyncManifest(w http.ResponseWriter, r *http.Request) {
	ref := r.URL.Query().Get("ref")
	manifest, synced, err := s.Orch.SyncManifest(r.Context(), r.PathValue("id"), ref)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"manifest":     manifest,
		"synced_cases": synced,
	})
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
	var req struct {
		Name        string   `json:"name"`
		Description string   `json:"description"`
		GitRef      string   `json:"git_ref"`
		PRNumber    int      `json:"pr_number"`
		CaseIDs     []string `json:"case_ids"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	if strings.TrimSpace(req.Name) == "" {
		writeBadRequest(w, "name is required")
		return
	}
	plan, err := s.Store.CreateTestPlan(r.Context(), domain.TestPlan{
		ProjectID:   r.PathValue("id"),
		Name:        req.Name,
		Description: req.Description,
		GitRef:      req.GitRef,
		PRNumber:    req.PRNumber,
	}, req.CaseIDs)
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
