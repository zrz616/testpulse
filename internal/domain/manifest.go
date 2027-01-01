package domain

import (
	"fmt"
	"strings"

	"gopkg.in/yaml.v3"
)

// Manifest represents the business repository's .testops.yaml file.
type Manifest struct {
	Version         int           `yaml:"version" json:"version"`
	ManualPath      string        `yaml:"manual_path,omitempty" json:"manual_path,omitempty"`
	ExcludeBranches []string      `yaml:"exclude_branches,omitempty" json:"exclude_branches,omitempty"`
	Suites          []SuiteConfig `yaml:"suites" json:"suites"`
}

type SuiteConfig struct {
	ID         string          `yaml:"id" json:"id"`
	Name       string          `yaml:"name" json:"name"`
	Type       RunnerType      `yaml:"type" json:"type"`
	Path       string          `yaml:"path" json:"path,omitempty"`
	Script     string          `yaml:"script" json:"script,omitempty"`
	Tags       []string        `yaml:"tags" json:"tags,omitempty"`
	Timeout    string          `yaml:"timeout" json:"timeout,omitempty"`
	Defaults   K6Defaults      `yaml:"defaults" json:"defaults,omitempty"`
	Thresholds ThresholdConfig `yaml:"thresholds" json:"thresholds,omitempty"`
}

type K6Defaults struct {
	VUs      int    `yaml:"vus" json:"vus,omitempty"`
	Duration string `yaml:"duration" json:"duration,omitempty"`
}

type ThresholdConfig struct {
	P95RegressionPct float64 `yaml:"p95_regression_pct" json:"p95_regression_pct,omitempty"`
	MaxErrorRate     float64 `yaml:"max_error_rate" json:"max_error_rate,omitempty"`
}

// ParseManifest parses and validates a .testops.yaml document.
func ParseManifest(raw []byte) (*Manifest, error) {
	var m Manifest
	if err := yaml.Unmarshal(raw, &m); err != nil {
		return nil, fmt.Errorf("parse .testops.yaml: %w", err)
	}
	if m.Version == 0 {
		m.Version = 1
	}
	if len(m.Suites) == 0 {
		return nil, fmt.Errorf("manifest must declare at least one suite")
	}

	seen := make(map[string]struct{}, len(m.Suites))
	for i := range m.Suites {
		s := &m.Suites[i]
		s.ID = strings.TrimSpace(s.ID)
		if s.ID == "" {
			return nil, fmt.Errorf("suite[%d]: id is required", i)
		}
		if _, dup := seen[s.ID]; dup {
			return nil, fmt.Errorf("duplicate suite id %q", s.ID)
		}
		seen[s.ID] = struct{}{}

		if s.Name == "" {
			s.Name = s.ID
		}
		switch s.Type {
		case RunnerHurl, RunnerHTTP:
			if strings.TrimSpace(s.Path) == "" {
				return nil, fmt.Errorf("suite %q (%s): path is required", s.ID, s.Type)
			}
		case RunnerK6:
			if strings.TrimSpace(s.Script) == "" && strings.TrimSpace(s.Path) == "" {
				return nil, fmt.Errorf("suite %q (k6): script is required", s.ID)
			}
		case RunnerJUnit:
			// JUnit suites can be externally uploaded via CLI/API without a repo path.
		default:
			return nil, fmt.Errorf("suite %q: unsupported type %q", s.ID, s.Type)
		}
	}
	return &m, nil
}

// FindSuite returns a suite by ID.
func (m *Manifest) FindSuite(id string) (*SuiteConfig, bool) {
	for i := range m.Suites {
		if m.Suites[i].ID == id {
			return &m.Suites[i], true
		}
	}
	return nil, false
}
