package runner

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/zrz616/testpulse/internal/domain"
)

// HurlRunner executes .hurl suites using the native `hurl` binary when present,
// or falls back seamlessly to TestPulse's built-in Go Hurl-subset engine so local
// runs work with zero external dependencies.
type HurlRunner struct {
	Client *http.Client
}

func NewHurlRunner() *HurlRunner {
	return &HurlRunner{
		Client: &http.Client{Timeout: 30 * time.Second},
	}
}

func (h *HurlRunner) Type() domain.RunnerType { return domain.RunnerHurl }

func (h *HurlRunner) Execute(ctx context.Context, req ExecutionRequest) (ExecutionOutput, error) {
	targetPath := req.Suite.Path
	if !filepath.IsAbs(targetPath) {
		targetPath = filepath.Join(req.WorkspaceDir, targetPath)
	}
	files, err := collectHurlFiles(targetPath)
	if err != nil {
		return ExecutionOutput{}, err
	}
	if len(files) == 0 {
		return ExecutionOutput{}, fmt.Errorf("no .hurl files found under %s", targetPath)
	}

	if _, lookErr := exec.LookPath("hurl"); lookErr == nil && req.ExecutorMode != "native" {
		return h.executeWithHurlBinary(ctx, req, files)
	}
	return h.executeNativeSubset(ctx, req, files)
}

func collectHurlFiles(path string) ([]string, error) {
	info, err := os.Stat(path)
	if err != nil {
		return nil, fmt.Errorf("stat suite path %s: %w", path, err)
	}
	if !info.IsDir() {
		return []string{path}, nil
	}
	var files []string
	err = filepath.WalkDir(path, func(p string, d os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if !d.IsDir() && (strings.HasSuffix(d.Name(), ".hurl") || strings.HasSuffix(d.Name(), ".http")) {
			files = append(files, p)
		}
		return nil
	})
	sort.Strings(files)
	return files, err
}

func (h *HurlRunner) executeWithHurlBinary(ctx context.Context, req ExecutionRequest, files []string) (ExecutionOutput, error) {
	start := time.Now()
	reportDir, err := os.MkdirTemp("", "testpulse-hurl-*")
	if err != nil {
		return ExecutionOutput{}, err
	}
	defer os.RemoveAll(reportDir)

	args := []string{"--test", "--report-json", reportDir}
	if req.TargetBaseURL != "" {
		args = append(args, "--variable", "base_url="+strings.TrimRight(req.TargetBaseURL, "/"))
	}
	for k, v := range req.Variables {
		args = append(args, "--variable", fmt.Sprintf("%s=%s", k, v))
	}
	args = append(args, files...)

	if req.LogFunc != nil {
		req.LogFunc(fmt.Sprintf("[hurl] running %d file(s) via hurl binary", len(files)))
	}
	cmd := exec.CommandContext(ctx, "hurl", args...)
	cmd.Dir = req.WorkspaceDir
	outBytes, runErr := cmd.CombinedOutput()
	logs := string(outBytes)
	if req.LogFunc != nil {
		for _, line := range strings.Split(strings.TrimSpace(logs), "\n") {
			if line != "" {
				req.LogFunc(line)
			}
		}
	}

	reportBytes, readErr := os.ReadFile(filepath.Join(reportDir, "report.json"))
	if readErr != nil {
		// Fall back if report wasn't generated
		status := domain.ResultPassed
		if runErr != nil {
			status = domain.ResultFailed
		}
		res := []domain.RunResult{{
			CaseKey:    req.Suite.ID,
			Name:       req.Suite.Name,
			Status:     status,
			DurationMs: time.Since(start).Milliseconds(),
			Detail:     domain.ResultDetail{RawOutput: logs},
		}}
		summary := ComputeSummary(res, time.Since(start).Milliseconds())
		return ExecutionOutput{Results: res, Summary: summary, Logs: logs, Passed: runErr == nil}, nil
	}

	results, parseErr := ParseHurlJSONReport(reportBytes)
	if parseErr != nil {
		return ExecutionOutput{}, parseErr
	}
	summary := ComputeSummary(results, time.Since(start).Milliseconds())
	return ExecutionOutput{
		Results: results,
		Summary: summary,
		Logs:    logs,
		Passed:  summary.Failed == 0 && runErr == nil,
	}, nil
}

// ParseHurlJSONReport converts Hurl's `--report-json` report.json into normalized RunResults.
func ParseHurlJSONReport(raw []byte) ([]domain.RunResult, error) {
	var entries []struct {
		Filename string `json:"filename"`
		Success  bool   `json:"success"`
		Time     int64  `json:"time"`
		Entries  []struct {
			Index   int `json:"index"`
			Request struct {
				Method  string `json:"method"`
				URL     string `json:"url"`
				Headers []struct {
					Name  string `json:"name"`
					Value string `json:"value"`
				} `json:"headers"`
			} `json:"request"`
			Response struct {
				Status  int `json:"status"`
				Headers []struct {
					Name  string `json:"name"`
					Value string `json:"value"`
				} `json:"headers"`
			} `json:"response"`
			Time       int64 `json:"time"`
			Assertions []struct {
				Success bool   `json:"success"`
				Message string `json:"message"`
			} `json:"assertions"`
		} `json:"entries"`
	}
	if err := json.Unmarshal(raw, &entries); err != nil {
		return nil, fmt.Errorf("parse hurl report.json: %w", err)
	}

	var results []domain.RunResult
	for _, fileReport := range entries {
		if len(fileReport.Entries) == 0 {
			st := domain.ResultPassed
			if !fileReport.Success {
				st = domain.ResultFailed
			}
			results = append(results, domain.RunResult{
				CaseKey:    fileReport.Filename,
				Name:       filepath.Base(fileReport.Filename),
				Status:     st,
				DurationMs: fileReport.Time,
			})
			continue
		}
		for _, e := range fileReport.Entries {
			reqHdrs := make(map[string]string, len(e.Request.Headers))
			for _, hdr := range e.Request.Headers {
				reqHdrs[hdr.Name] = hdr.Value
			}
			respHdrs := make(map[string]string, len(e.Response.Headers))
			for _, hdr := range e.Response.Headers {
				respHdrs[hdr.Name] = hdr.Value
			}
			passed := true
			var asserts []domain.AssertionResult
			for _, a := range e.Assertions {
				if !a.Success {
					passed = false
				}
				asserts = append(asserts, domain.AssertionResult{
					Expression: a.Message,
					Passed:     a.Success,
					Message:    a.Message,
				})
			}
			st := domain.ResultPassed
			if !passed {
				st = domain.ResultFailed
			}
			results = append(results, domain.RunResult{
				CaseKey:    fmt.Sprintf("%s#%d", filepath.Base(fileReport.Filename), e.Index),
				Name:       fmt.Sprintf("%s %s", e.Request.Method, e.Request.URL),
				Status:     st,
				DurationMs: e.Time,
				Detail: domain.ResultDetail{
					Assertions: asserts,
					HTTP: &domain.HTTPSnapshot{
						Method:          e.Request.Method,
						URL:             e.Request.URL,
						RequestHeaders:  SanitizeHeaders(reqHdrs),
						StatusCode:      e.Response.Status,
						ResponseHeaders: SanitizeHeaders(respHdrs),
						CurlCommand:     BuildCurlCommand(e.Request.Method, e.Request.URL, reqHdrs, ""),
					},
				},
			})
		}
	}
	return results, nil
}

// --- Built-in Native Go Hurl-subset Executor ---

type hurlStep struct {
	Name           string
	Method         string
	URL            string
	Headers        map[string]string
	Body           string
	ExpectedStatus int
	Asserts        []string
	Captures       map[string]string // varName -> jsonpath
}

var httpMethodRe = regexp.MustCompile(`^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(.+)$`)
var httpStatusRe = regexp.MustCompile(`^HTTP(?:/[\d.]+)?\s+(\d{3})$`)

func parseHurlFile(raw string) []hurlStep {
	lines := strings.Split(strings.ReplaceAll(raw, "\r\n", "\n"), "\n")
	var steps []hurlStep
	var cur *hurlStep
	section := "request" // request | body | asserts | captures
	pendingName := ""

	flush := func() {
		if cur != nil {
			cur.Body = strings.TrimSpace(cur.Body)
			steps = append(steps, *cur)
			cur = nil
		}
	}

	for _, rawLine := range lines {
		trimmed := strings.TrimSpace(rawLine)
		if trimmed == "" {
			if cur != nil && section == "request" && (cur.Method == "POST" || cur.Method == "PUT" || cur.Method == "PATCH") {
				section = "body"
			}
			continue
		}
		if strings.HasPrefix(trimmed, "#") {
			if cur == nil || section == "asserts" || section == "captures" {
				label := strings.TrimSpace(strings.TrimLeft(trimmed, "#"))
				if label != "" && !strings.HasPrefix(label, "@") {
					pendingName = label
				}
			}
			continue
		}

		if m := httpMethodRe.FindStringSubmatch(trimmed); m != nil {
			flush()
			name := pendingName
			if name == "" {
				name = m[1] + " " + m[2]
			}
			pendingName = ""
			cur = &hurlStep{
				Name:     name,
				Method:   m[1],
				URL:      strings.TrimSpace(m[2]),
				Headers:  map[string]string{},
				Captures: map[string]string{},
			}
			section = "request"
			continue
		}
		if cur == nil {
			continue
		}

		if m := httpStatusRe.FindStringSubmatch(trimmed); m != nil {
			code, _ := strconv.Atoi(m[1])
			cur.ExpectedStatus = code
			section = "response"
			continue
		}

		switch strings.ToLower(trimmed) {
		case "[asserts]":
			section = "asserts"
			continue
		case "[captures]":
			section = "captures"
			continue
		}

		switch section {
		case "request":
			if idx := strings.Index(trimmed, ":"); idx > 0 && !strings.HasPrefix(trimmed, "{") && !strings.HasPrefix(trimmed, "[") {
				k := strings.TrimSpace(trimmed[:idx])
				v := strings.TrimSpace(trimmed[idx+1:])
				cur.Headers[k] = v
			} else {
				section = "body"
				cur.Body += rawLine + "\n"
			}
		case "body":
			cur.Body += rawLine + "\n"
		case "asserts":
			cur.Asserts = append(cur.Asserts, trimmed)
		case "captures":
			if idx := strings.Index(trimmed, ":"); idx > 0 {
				varName := strings.TrimSpace(trimmed[:idx])
				expr := strings.TrimSpace(trimmed[idx+1:])
				cur.Captures[varName] = expr
			}
		}
	}
	flush()
	return steps
}

func (h *HurlRunner) executeNativeSubset(ctx context.Context, req ExecutionRequest, files []string) (ExecutionOutput, error) {
	start := time.Now()
	var logBuf bytes.Buffer
	logLine := func(msg string) {
		logBuf.WriteString(msg + "\n")
		if req.LogFunc != nil {
			req.LogFunc(msg)
		}
	}

	vars := make(map[string]string, len(req.Variables)+1)
	for k, v := range req.Variables {
		vars[k] = v
	}
	if req.TargetBaseURL != "" {
		vars["base_url"] = strings.TrimRight(req.TargetBaseURL, "/")
	}

	logLine(fmt.Sprintf("[native-hurl] executing %d file(s) against %s", len(files), vars["base_url"]))

	var results []domain.RunResult
	for _, f := range files {
		raw, err := os.ReadFile(f)
		if err != nil {
			return ExecutionOutput{}, err
		}
		steps := parseHurlFile(string(raw))
		for idx, st := range steps {
			res := h.runSingleStep(ctx, filepath.Base(f), idx+1, st, vars)
			logLine(fmt.Sprintf("  [%s] %s (%dms)", strings.ToUpper(string(res.Status)), res.Name, res.DurationMs))
			results = append(results, res)
		}
	}

	summary := ComputeSummary(results, time.Since(start).Milliseconds())
	return ExecutionOutput{
		Results: results,
		Summary: summary,
		Logs:    logBuf.String(),
		Passed:  summary.Failed == 0,
	}, nil
}

func (h *HurlRunner) runSingleStep(ctx context.Context, file string, index int, st hurlStep, vars map[string]string) domain.RunResult {
	stepStart := time.Now()
	resolvedURL := interpolateVars(st.URL, vars)
	resolvedBody := interpolateVars(st.Body, vars)
	resolvedHdrs := make(map[string]string, len(st.Headers))
	for k, v := range st.Headers {
		resolvedHdrs[k] = interpolateVars(v, vars)
	}

	res := domain.RunResult{
		CaseKey: fmt.Sprintf("%s#%d", file, index),
		Name:    st.Name,
		Status:  domain.ResultPassed,
	}

	var bodyReader io.Reader
	if resolvedBody != "" {
		bodyReader = strings.NewReader(resolvedBody)
	}
	httpReq, err := http.NewRequestWithContext(ctx, st.Method, resolvedURL, bodyReader)
	if err != nil {
		res.Status = domain.ResultFailed
		res.DurationMs = time.Since(stepStart).Milliseconds()
		res.Detail.ErrorMessage = fmt.Sprintf("build request: %v", err)
		return res
	}
	for k, v := range resolvedHdrs {
		httpReq.Header.Set(k, v)
	}

	httpResp, err := h.Client.Do(httpReq)
	durationMs := time.Since(stepStart).Milliseconds()
	res.DurationMs = durationMs
	if err != nil {
		res.Status = domain.ResultFailed
		res.Detail.ErrorMessage = fmt.Sprintf("http error: %v", err)
		res.Detail.HTTP = &domain.HTTPSnapshot{
			Method:         st.Method,
			URL:            resolvedURL,
			RequestHeaders: SanitizeHeaders(resolvedHdrs),
			RequestBody:    resolvedBody,
			CurlCommand:    BuildCurlCommand(st.Method, resolvedURL, resolvedHdrs, resolvedBody),
		}
		return res
	}
	defer httpResp.Body.Close()
	respBodyBytes, _ := io.ReadAll(io.LimitReader(httpResp.Body, 256<<10))
	respBody := string(respBodyBytes)

	respHdrs := make(map[string]string, len(httpResp.Header))
	for k, vals := range httpResp.Header {
		respHdrs[k] = strings.Join(vals, ", ")
	}

	var assertions []domain.AssertionResult
	allPassed := true

	if st.ExpectedStatus > 0 {
		ok := httpResp.StatusCode == st.ExpectedStatus
		if !ok {
			allPassed = false
		}
		assertions = append(assertions, domain.AssertionResult{
			Expression: fmt.Sprintf("status == %d", st.ExpectedStatus),
			Expected:   strconv.Itoa(st.ExpectedStatus),
			Actual:     strconv.Itoa(httpResp.StatusCode),
			Passed:     ok,
		})
	}

	var parsedJSON any
	_ = json.Unmarshal(respBodyBytes, &parsedJSON)

	for _, expr := range st.Asserts {
		ar := evaluateAssertion(expr, httpResp.Header, respBody, parsedJSON, durationMs)
		if !ar.Passed {
			allPassed = false
		}
		assertions = append(assertions, ar)
	}

	// Capture variables for downstream requests in the same suite
	for varName, expr := range st.Captures {
		if strings.HasPrefix(expr, "jsonpath ") {
			path := strings.Trim(strings.TrimSpace(strings.TrimPrefix(expr, "jsonpath ")), `"`)
			if val, ok := extractSimpleJSONPath(parsedJSON, path); ok {
				vars[varName] = fmt.Sprintf("%v", val)
			}
		}
	}

	if !allPassed {
		res.Status = domain.ResultFailed
	}
	res.Detail = domain.ResultDetail{
		Assertions: assertions,
		HTTP: &domain.HTTPSnapshot{
			Method:          st.Method,
			URL:             resolvedURL,
			RequestHeaders:  SanitizeHeaders(resolvedHdrs),
			RequestBody:     resolvedBody,
			StatusCode:      httpResp.StatusCode,
			ResponseHeaders: SanitizeHeaders(respHdrs),
			ResponseBody:    truncateStr(respBody, 4096),
			CurlCommand:     BuildCurlCommand(st.Method, resolvedURL, resolvedHdrs, resolvedBody),
		},
	}
	return res
}

var varRe = regexp.MustCompile(`\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}`)

func interpolateVars(s string, vars map[string]string) string {
	return varRe.ReplaceAllStringFunc(s, func(match string) string {
		sub := varRe.FindStringSubmatch(match)
		if len(sub) == 2 {
			if val, ok := vars[sub[1]]; ok {
				return val
			}
		}
		return match
	})
}

func evaluateAssertion(expr string, headers http.Header, body string, parsedJSON any, durationMs int64) domain.AssertionResult {
	ar := domain.AssertionResult{Expression: expr}

	// duration < N
	if strings.HasPrefix(expr, "duration <") {
		limitStr := strings.TrimSpace(strings.TrimPrefix(expr, "duration <"))
		limit, err := strconv.ParseInt(limitStr, 10, 64)
		ar.Expected = "< " + limitStr + "ms"
		ar.Actual = fmt.Sprintf("%dms", durationMs)
		ar.Passed = err == nil && durationMs < limit
		return ar
	}

	// header "Name" contains "Val" or == "Val"
	if strings.HasPrefix(expr, "header ") {
		re := regexp.MustCompile(`^header\s+"([^"]+)"\s+(contains|==)\s+"([^"]*)"$`)
		if m := re.FindStringSubmatch(expr); m != nil {
			actual := headers.Get(m[1])
			ar.Expected = m[2] + " " + m[3]
			ar.Actual = actual
			if m[2] == "contains" {
				ar.Passed = strings.Contains(strings.ToLower(actual), strings.ToLower(m[3]))
			} else {
				ar.Passed = actual == m[3]
			}
			return ar
		}
	}

	// jsonpath "$.a.b" == "val" | contains "val" | exists
	if strings.HasPrefix(expr, "jsonpath ") {
		re := regexp.MustCompile(`^jsonpath\s+"([^"]+)"\s+(==|!=|contains|exists)(?:\s+(.+))?$`)
		if m := re.FindStringSubmatch(expr); m != nil {
			path, op, rawExp := m[1], m[2], strings.TrimSpace(m[3])
			exp := strings.Trim(rawExp, `"`)
			val, found := extractSimpleJSONPath(parsedJSON, path)
			actualStr := ""
			if found {
				actualStr = fmt.Sprintf("%v", val)
			}
			ar.Expected = op + " " + exp
			ar.Actual = actualStr
			switch op {
			case "exists":
				ar.Passed = found
			case "==":
				ar.Passed = found && actualStr == exp
			case "!=":
				ar.Passed = found && actualStr != exp
			case "contains":
				ar.Passed = found && strings.Contains(actualStr, exp)
			}
			return ar
		}
	}

	// body contains "text"
	if strings.HasPrefix(expr, "body contains ") {
		exp := strings.Trim(strings.TrimSpace(strings.TrimPrefix(expr, "body contains ")), `"`)
		ar.Expected = "contains " + exp
		ar.Actual = truncateStr(body, 120)
		ar.Passed = strings.Contains(body, exp)
		return ar
	}

	ar.Passed = false
	ar.Message = "unsupported assertion expression in native-hurl subset"
	return ar
}

// extractSimpleJSONPath resolves dot/index paths like $.status, $.data.items[0].id.
func extractSimpleJSONPath(root any, path string) (any, bool) {
	p := strings.TrimPrefix(strings.TrimSpace(path), "$")
	p = strings.TrimPrefix(p, ".")
	if p == "" {
		return root, root != nil
	}
	cur := root
	for _, seg := range strings.Split(p, ".") {
		if cur == nil {
			return nil, false
		}
		// Handle array indexing e.g. items[0]
		if idxStart := strings.Index(seg, "["); idxStart >= 0 && strings.HasSuffix(seg, "]") {
			field := seg[:idxStart]
			idxStr := seg[idxStart+1 : len(seg)-1]
			if field != "" {
				m, ok := cur.(map[string]any)
				if !ok {
					return nil, false
				}
				cur, ok = m[field]
				if !ok {
					return nil, false
				}
			}
			arr, ok := cur.([]any)
			idx, err := strconv.Atoi(idxStr)
			if !ok || err != nil || idx < 0 || idx >= len(arr) {
				return nil, false
			}
			cur = arr[idx]
			continue
		}
		m, ok := cur.(map[string]any)
		if !ok {
			return nil, false
		}
		cur, ok = m[seg]
		if !ok {
			return nil, false
		}
	}
	return cur, true
}

func truncateStr(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max] + "...(truncated)"
}
