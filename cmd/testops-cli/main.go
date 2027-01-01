package main

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/zrz616/testpulse/internal/domain"
)

func main() {
	if len(os.Args) < 2 {
		usage()
		os.Exit(1)
	}
	switch os.Args[1] {
	case "validate":
		cmdValidate(os.Args[2:])
	case "run":
		cmdRun(os.Args[2:])
	case "ingest-junit":
		cmdIngestJUnit(os.Args[2:])
	default:
		usage()
		os.Exit(1)
	}
}

func usage() {
	fmt.Fprintf(os.Stderr, `testops-cli — TestPulse CI/CD & Local CLI

Usage:
  testops-cli validate [path-to-.testops.yaml]
  testops-cli run --server http://localhost:8080 --project <id> --suite <suite-id> [options]
  testops-cli ingest-junit --server http://localhost:8080 --project <id> --file junit.xml [options]
`)
}

func cmdValidate(args []string) {
	path := ".testops.yaml"
	if len(args) > 0 {
		path = args[0]
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		fatal("read %s: %v", path, err)
	}
	m, err := domain.ParseManifest(raw)
	if err != nil {
		fatal("invalid manifest: %v", err)
	}
	fmt.Printf("✅ %s is valid (%d suite(s)):\n", path, len(m.Suites))
	for _, s := range m.Suites {
		fmt.Printf("  - %-16s type=%-5s tags=%v\n", s.ID, s.Type, s.Tags)
	}

	repoDir := filepath.Dir(path)
	manualPath := m.ManualPath
	if strings.TrimSpace(manualPath) == "" {
		manualPath = "tests/manual"
	}
	manualCases, err := domain.LoadManualCasesFromDir(repoDir, manualPath)
	if err != nil {
		fatal("invalid manual YAML cases in %s: %v", manualPath, err)
	}
	if len(manualCases) > 0 {
		fmt.Printf("✅ %s is valid (%d manual case(s)):\n", manualPath, len(manualCases))
		for _, c := range manualCases {
			fmt.Printf("  - %-4s [%-12s] %s (%s)\n", c.Priority, c.ModulePath, c.Title, c.SourcePath)
		}
	}
}

func cmdRun(args []string) {
	fs := flag.NewFlagSet("run", flag.ExitOnError)
	server := fs.String("server", envOr("TESTPULSE_SERVER", "http://localhost:8080"), "TestPulse server URL")
	projectID := fs.String("project", "", "Project UUID")
	envID := fs.String("env", "", "Environment UUID (optional)")
	suiteID := fs.String("suite", "", "Suite ID from .testops.yaml")
	baseURL := fs.String("base-url", "", "Override target base URL (e.g., PR preview URL)")
	gitRef := fs.String("ref", "main", "Git branch/tag")
	commitSHA := fs.String("sha", "", "Commit SHA for SCM status callback")
	prNumber := fs.Int("pr", 0, "PR/MR number for comment callback")
	source := fs.String("source", "cli", "Trigger source (cli|jenkins|argocd|cron)")
	vus := fs.Int("vus", 0, "Override k6 VUs")
	duration := fs.String("duration", "", "Override k6 duration")
	wait := fs.Bool("wait", true, "Wait for completion and exit non-zero on failure")
	_ = fs.Parse(args)

	if *projectID == "" || *suiteID == "" {
		fatal("--project and --suite are required")
	}

	payload := map[string]any{
		"project_id":      *projectID,
		"environment_id":  *envID,
		"suite_id":        *suiteID,
		"target_base_url": *baseURL,
		"git_ref":         *gitRef,
		"commit_sha":      *commitSHA,
		"pr_number":       *prNumber,
		"trigger_source":  *source,
		"vus":             *vus,
		"duration":        *duration,
	}
	b, _ := json.Marshal(payload)
	endpoint := strings.TrimRight(*server, "/") + "/api/v1/runs"
	resp, err := doAuthRequest(http.MethodPost, endpoint, "application/json", bytes.NewReader(b))
	if err != nil {
		fatal("trigger run: %v", err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		fatal("server HTTP %d: %s", resp.StatusCode, string(raw))
	}
	var run domain.TestRun
	if err := json.Unmarshal(raw, &run); err != nil {
		fatal("decode response: %v", err)
	}
	fmt.Printf("Triggered TestPulse run %s (suite=%s, status=%s)\n", run.ID, run.SuiteID, run.Status)
	if !*wait {
		return
	}

	pollURL := fmt.Sprintf("%s/api/v1/runs/%s", strings.TrimRight(*server, "/"), run.ID)
	for {
		time.Sleep(1 * time.Second)
		r, err := doAuthRequest(http.MethodGet, pollURL, "", nil)
		if err != nil {
			fatal("poll run: %v", err)
		}
		data, _ := io.ReadAll(r.Body)
		r.Body.Close()
		var detail struct {
			Run domain.TestRun `json:"run"`
		}
		if err := json.Unmarshal(data, &detail); err != nil {
			fatal("decode poll response: %v", err)
		}
		cur := detail.Run
		if cur.Status == domain.RunQueued || cur.Status == domain.RunRunning {
			continue
		}
		fmt.Printf("Run %s finished: %s (passed=%d, failed=%d, total=%d, duration=%dms)\n",
			cur.ID, cur.Status, cur.Summary.Passed, cur.Summary.Failed, cur.Summary.Total, cur.Summary.DurationMs)
		fmt.Printf("Report: %s/#/runs/%s\n", strings.TrimRight(*server, "/"), cur.ID)
		if cur.Status != domain.RunPassed {
			os.Exit(2)
		}
		return
	}
}

func cmdIngestJUnit(args []string) {
	fs := flag.NewFlagSet("ingest-junit", flag.ExitOnError)
	server := fs.String("server", envOr("TESTPULSE_SERVER", "http://localhost:8080"), "TestPulse server URL")
	projectID := fs.String("project", "", "Project UUID")
	suiteID := fs.String("suite", "unit-tests", "Suite identifier")
	gitRef := fs.String("ref", "main", "Git ref")
	sha := fs.String("sha", "", "Commit SHA")
	filePath := fs.String("file", "", "Path to JUnit XML file")
	_ = fs.Parse(args)

	if *projectID == "" || *filePath == "" {
		fatal("--project and --file are required")
	}
	xmlBytes, err := os.ReadFile(*filePath)
	if err != nil {
		fatal("read junit file: %v", err)
	}
	endpoint := fmt.Sprintf("%s/api/v1/projects/%s/junit?suite_id=%s&git_ref=%s&commit_sha=%s",
		strings.TrimRight(*server, "/"), *projectID, *suiteID, *gitRef, *sha)
	resp, err := doAuthRequest(http.MethodPost, endpoint, "application/xml", bytes.NewReader(xmlBytes))
	if err != nil {
		fatal("upload junit: %v", err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		fatal("server HTTP %d: %s", resp.StatusCode, string(raw))
	}
	var run domain.TestRun
	_ = json.Unmarshal(raw, &run)
	fmt.Printf("Ingested JUnit run %s: %s (%d/%d passed)\n", run.ID, run.Status, run.Summary.Passed, run.Summary.Total)
}

func doAuthRequest(method, url, contentType string, body io.Reader) (*http.Response, error) {
	req, err := http.NewRequest(method, url, body)
	if err != nil {
		return nil, err
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	if key := strings.TrimSpace(os.Getenv("TESTPULSE_API_KEY")); key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	return http.DefaultClient.Do(req)
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func fatal(format string, args ...any) {
	fmt.Fprintf(os.Stderr, "error: "+format+"\n", args...)
	os.Exit(1)
}
