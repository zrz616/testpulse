package domain

import "time"

type SCMType string

const (
	SCMGitHub SCMType = "github"
	SCMGitLab SCMType = "gitlab"
	SCMLocal  SCMType = "local"
)

type RunnerType string

const (
	RunnerHurl  RunnerType = "hurl"
	RunnerHTTP  RunnerType = "http"
	RunnerK6    RunnerType = "k6"
	RunnerJUnit RunnerType = "junit"
)

type RunStatus string

const (
	RunQueued    RunStatus = "queued"
	RunRunning   RunStatus = "running"
	RunPassed    RunStatus = "passed"
	RunFailed    RunStatus = "failed"
	RunError     RunStatus = "error"
	RunCancelled RunStatus = "cancelled"
)

type ResultStatus string

const (
	ResultPassed  ResultStatus = "passed"
	ResultFailed  ResultStatus = "failed"
	ResultSkipped ResultStatus = "skipped"
)

type ManualStatus string

const (
	ManualPending ManualStatus = "pending"
	ManualPass    ManualStatus = "pass"
	ManualFail    ManualStatus = "fail"
	ManualBlocked ManualStatus = "blocked"
)

type Project struct {
	ID               string    `json:"id"`
	Name             string    `json:"name"`
	Description      string    `json:"description"`
	SCMType          SCMType   `json:"scm_type"`
	RepoURL          string    `json:"repo_url"`
	SCMBaseURL       string    `json:"scm_base_url,omitempty"`
	DefaultBranch    string    `json:"default_branch"`
	ExcludeBranches  []string  `json:"exclude_branches,omitempty"`
	SCMCredentialRef string    `json:"scm_credential_ref,omitempty"`
	FeishuWebhookURL string    `json:"feishu_webhook_url,omitempty"`
	CreatedAt        time.Time `json:"created_at"`
	UpdatedAt        time.Time `json:"updated_at"`
}

type Environment struct {
	ID         string            `json:"id"`
	ProjectID  string            `json:"project_id"`
	Name       string            `json:"name"`
	BaseURL    string            `json:"base_url"`
	Variables  map[string]string `json:"variables"`
	SecretRefs map[string]string `json:"secret_refs,omitempty"`
	CreatedAt  time.Time         `json:"created_at"`
	UpdatedAt  time.Time         `json:"updated_at"`
}

type ManualStep struct {
	Action   string `json:"action" yaml:"action"`
	Expected string `json:"expected" yaml:"expected"`
}

type TestCase struct {
	ID         string       `json:"id"`
	ProjectID  string       `json:"project_id"`
	ModulePath string       `json:"module_path"`
	Title      string       `json:"title"`
	Kind       string       `json:"kind"` // manual | automated
	SourcePath string       `json:"source_path,omitempty"`
	SuiteID    string       `json:"suite_id,omitempty"`
	Priority   string       `json:"priority"` // P0 | P1 | P2 | P3
	Tags       []string     `json:"tags"`
	Steps      []ManualStep `json:"steps,omitempty"`
	CreatedAt  time.Time    `json:"created_at"`
	UpdatedAt  time.Time    `json:"updated_at"`
}

type TestPlan struct {
	ID          string    `json:"id"`
	ProjectID   string    `json:"project_id"`
	Name        string    `json:"name"`
	Description string    `json:"description"`
	GitRef      string    `json:"git_ref"`
	PRNumber    int       `json:"pr_number,omitempty"`
	Status      string    `json:"status"` // open | passed | failed | archived
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

type PlanItem struct {
	ID           string       `json:"id"`
	PlanID       string       `json:"plan_id"`
	CaseID       string       `json:"case_id"`
	CaseTitle    string       `json:"case_title,omitempty"`
	ModulePath   string       `json:"module_path,omitempty"`
	Kind         string       `json:"kind,omitempty"`
	SourcePath   string       `json:"source_path,omitempty"`
	Priority     string       `json:"priority,omitempty"`
	Steps        []ManualStep `json:"steps,omitempty"`
	ManualStatus ManualStatus `json:"manual_status"`
	Assignee     string       `json:"assignee"`
	Notes        string       `json:"notes"`
	Defects      []DefectLink `json:"defects,omitempty"`
	UpdatedAt    time.Time    `json:"updated_at"`
}

type PerfMetrics struct {
	P50Ms            float64 `json:"p50_ms"`
	P90Ms            float64 `json:"p90_ms"`
	P95Ms            float64 `json:"p95_ms"`
	P99Ms            float64 `json:"p99_ms"`
	AvgMs            float64 `json:"avg_ms"`
	RPS              float64 `json:"rps"`
	ErrorRate        float64 `json:"error_rate"`
	TotalRequests    int64   `json:"total_requests"`
	ThresholdsPassed bool    `json:"thresholds_passed"`
}

type BaselineDiff struct {
	BaselineRunID  string  `json:"baseline_run_id"`
	BaselineTag    string  `json:"baseline_tag,omitempty"`
	P95DeltaPct    float64 `json:"p95_delta_pct"`
	RPSDeltaPct    float64 `json:"rps_delta_pct"`
	ErrorRateDelta float64 `json:"error_rate_delta"`
	Regressed      bool    `json:"regressed"`
	Reason         string  `json:"reason,omitempty"`
}

type RunSummary struct {
	Total        int           `json:"total"`
	Passed       int           `json:"passed"`
	Failed       int           `json:"failed"`
	Skipped      int           `json:"skipped"`
	PassRate     float64       `json:"pass_rate"`
	DurationMs   int64         `json:"duration_ms"`
	Perf         *PerfMetrics  `json:"perf,omitempty"`
	BaselineDiff *BaselineDiff `json:"baseline_diff,omitempty"`
}

type TestRun struct {
	ID            string     `json:"id"`
	ProjectID     string     `json:"project_id"`
	PlanID        string     `json:"plan_id,omitempty"`
	EnvironmentID string     `json:"environment_id,omitempty"`
	SuiteID       string     `json:"suite_id"`
	RunnerType    RunnerType `json:"runner_type"`
	TriggerSource string     `json:"trigger_source"`
	GitRef        string     `json:"git_ref"`
	CommitSHA     string     `json:"commit_sha,omitempty"`
	PRNumber      int        `json:"pr_number,omitempty"`
	TargetBaseURL string     `json:"target_base_url"`
	Status        RunStatus  `json:"status"`
	Summary       RunSummary `json:"summary"`
	Logs          string     `json:"logs,omitempty"`
	StartedAt     *time.Time `json:"started_at,omitempty"`
	FinishedAt    *time.Time `json:"finished_at,omitempty"`
	CreatedAt     time.Time  `json:"created_at"`
}

type AssertionResult struct {
	Expression string `json:"expression"`
	Expected   string `json:"expected,omitempty"`
	Actual     string `json:"actual,omitempty"`
	Passed     bool   `json:"passed"`
	Message    string `json:"message,omitempty"`
}

type HTTPSnapshot struct {
	Method          string            `json:"method"`
	URL             string            `json:"url"`
	RequestHeaders  map[string]string `json:"request_headers,omitempty"`
	RequestBody     string            `json:"request_body,omitempty"`
	StatusCode      int               `json:"status_code"`
	ResponseHeaders map[string]string `json:"response_headers,omitempty"`
	ResponseBody    string            `json:"response_body,omitempty"`
	CurlCommand     string            `json:"curl_command,omitempty"`
}

type ResultDetail struct {
	ErrorMessage string            `json:"error_message,omitempty"`
	Assertions   []AssertionResult `json:"assertions,omitempty"`
	HTTP         *HTTPSnapshot     `json:"http,omitempty"`
	RawOutput    string            `json:"raw_output,omitempty"`
}

type RunResult struct {
	ID          string       `json:"id"`
	RunID       string       `json:"run_id"`
	CaseKey     string       `json:"case_key"`
	Name        string       `json:"name"`
	Status      ResultStatus `json:"status"`
	DurationMs  int64        `json:"duration_ms"`
	Detail      ResultDetail `json:"detail"`
	ArtifactURL string       `json:"artifact_url,omitempty"`
	Defects     []DefectLink `json:"defects,omitempty"`
	CreatedAt   time.Time    `json:"created_at"`
}

type PerfBaseline struct {
	ID        string      `json:"id"`
	ProjectID string      `json:"project_id"`
	SuiteID   string      `json:"suite_id"`
	RunID     string      `json:"run_id"`
	GitTag    string      `json:"git_tag"`
	Metrics   PerfMetrics `json:"metrics"`
	CreatedAt time.Time   `json:"created_at"`
}

type DefectLink struct {
	ID          string    `json:"id"`
	ResultID    string    `json:"result_id,omitempty"`
	PlanItemID  string    `json:"plan_item_id,omitempty"`
	SCMType     SCMType   `json:"scm_type"`
	IssueNumber string    `json:"issue_number"`
	IssueURL    string    `json:"issue_url"`
	IssueState  string    `json:"issue_state"`
	CreatedAt   time.Time `json:"created_at"`
}

type Schedule struct {
	ID            string     `json:"id"`
	ProjectID     string     `json:"project_id"`
	EnvironmentID string     `json:"environment_id,omitempty"`
	Name          string     `json:"name"`
	SuiteID       string     `json:"suite_id"`
	GitRef        string     `json:"git_ref"`
	IntervalMins  int        `json:"interval_mins"`
	Enabled       bool       `json:"enabled"`
	LastRunAt     *time.Time `json:"last_run_at,omitempty"`
	NextRunAt     time.Time  `json:"next_run_at"`
	CreatedAt     time.Time  `json:"created_at"`
	UpdatedAt     time.Time  `json:"updated_at"`
}

type DashboardStats struct {
	ProjectCount     int        `json:"project_count"`
	TestCaseCount    int        `json:"test_case_count"`
	TestPlanCount    int        `json:"test_plan_count"`
	TotalRuns        int        `json:"total_runs"`
	RecentPassRate   float64    `json:"recent_pass_rate"`
	ActiveRuns       int        `json:"active_runs"`
	RecentRuns       []TestRun  `json:"recent_runs"`
	RecentDefectsCnt int        `json:"recent_defects_count"`
}
