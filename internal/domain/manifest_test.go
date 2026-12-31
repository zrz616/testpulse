package domain

import "testing"

func TestParseManifest(t *testing.T) {
	raw := []byte(`
version: 1
suites:
  - id: smoke-api
    type: hurl
    path: tests/api/smoke
    tags: [pr, postsync]
  - id: peak-load
    type: k6
    script: tests/perf/peak.js
    defaults:
      vus: 50
      duration: 2m
    thresholds:
      p95_regression_pct: 15
`)
	m, err := ParseManifest(raw)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(m.Suites) != 2 {
		t.Fatalf("expected 2 suites, got %d", len(m.Suites))
	}
	s, ok := m.FindSuite("peak-load")
	if !ok || s.Defaults.VUs != 50 || s.Thresholds.P95RegressionPct != 15 {
		t.Fatalf("unexpected suite config: %+v", s)
	}
}

func TestParseManifestValidation(t *testing.T) {
	invalid := []byte(`
version: 1
suites:
  - id: dup
    type: hurl
    path: tests/a
  - id: dup
    type: hurl
    path: tests/b
`)
	if _, err := ParseManifest(invalid); err == nil {
		t.Fatalf("expected duplicate suite error")
	}
}
