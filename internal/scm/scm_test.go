package scm

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestGitLabProviderNormalizesInternalHostname(t *testing.T) {
	var gotStatusState string
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && strings.Contains(r.URL.Path, "/statuses/"):
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			gotStatusState = body["state"]
			w.WriteHeader(http.StatusCreated)
		case r.Method == http.MethodPost && strings.Contains(r.URL.Path, "/issues"):
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"iid":42,"web_url":"http://75165a8b2605/vincent/ci-test/-/issues/42","state":"opened"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer ts.Close()

	gl := NewGitLabProvider(ts.URL, "vincent/ci-test", "glpat-test")
	if err := gl.UpdateCommitStatus(context.Background(), CommitStatusInput{
		SHA:     "abcdef1",
		State:   StatusFailure,
		Context: "testpulse/smoke",
	}); err != nil {
		t.Fatalf("update status: %v", err)
	}
	if gotStatusState != "failed" {
		t.Fatalf("expected gitlab state 'failed', got %q", gotStatusState)
	}

	issue, err := gl.CreateIssue(context.Background(), IssueInput{Title: "Bug", Body: "Detail", Labels: []string{"bug"}})
	if err != nil {
		t.Fatalf("create issue: %v", err)
	}
	if issue.Number != "42" || !strings.HasPrefix(issue.URL, ts.URL) {
		t.Fatalf("expected normalized issue URL with %s, got %+v", ts.URL, issue)
	}
}
