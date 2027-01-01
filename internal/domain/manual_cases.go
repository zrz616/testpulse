package domain

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"gopkg.in/yaml.v3"
)

// ManualCaseFile represents a Git-managed YAML manual test case file (e.g. tests/manual/auth.yaml).
type ManualCaseFile struct {
	Module string            `yaml:"module" json:"module"`
	Cases  []ManualCaseEntry `yaml:"cases" json:"cases"`
}

type ManualCaseEntry struct {
	ID       string       `yaml:"id" json:"id"`
	Title    string       `yaml:"title" json:"title"`
	Priority string       `yaml:"priority" json:"priority"`
	Tags     []string     `yaml:"tags" json:"tags"`
	Steps    []ManualStep `yaml:"steps" json:"steps"`
}

// ParseManualCaseYAML parses and validates one tests/manual/*.yaml document.
func ParseManualCaseYAML(raw []byte, relPath string) ([]TestCase, error) {
	var doc ManualCaseFile
	if err := yaml.Unmarshal(raw, &doc); err != nil {
		return nil, fmt.Errorf("parse manual case yaml %s: %w", relPath, err)
	}
	moduleName := strings.TrimSpace(doc.Module)
	if moduleName == "" {
		base := filepath.Base(relPath)
		moduleName = strings.TrimSuffix(base, filepath.Ext(base))
	}
	if len(doc.Cases) == 0 {
		return nil, fmt.Errorf("%s: must define at least one case under 'cases'", relPath)
	}

	seen := make(map[string]struct{}, len(doc.Cases))
	out := make([]TestCase, 0, len(doc.Cases))
	for i, c := range doc.Cases {
		title := strings.TrimSpace(c.Title)
		if title == "" {
			return nil, fmt.Errorf("%s: cases[%d].title is required", relPath, i)
		}
		caseID := strings.TrimSpace(c.ID)
		if caseID == "" {
			caseID = fmt.Sprintf("case-%d", i+1)
		}
		if _, dup := seen[caseID]; dup {
			return nil, fmt.Errorf("%s: duplicate case id %q", relPath, caseID)
		}
		seen[caseID] = struct{}{}

		prio := strings.ToUpper(strings.TrimSpace(c.Priority))
		switch prio {
		case "P0", "P1", "P2", "P3":
		case "":
			prio = "P1"
		default:
			return nil, fmt.Errorf("%s: case %q has invalid priority %q (use P0-P3)", relPath, caseID, c.Priority)
		}

		tags := c.Tags
		if tags == nil {
			tags = []string{}
		}
		out = append(out, TestCase{
			ModulePath: moduleName,
			Title:      title,
			Kind:       "manual",
			SourcePath: filepath.ToSlash(relPath) + "#" + caseID,
			Priority:   prio,
			Tags:       tags,
			Steps:      c.Steps,
		})
	}
	return out, nil
}

// LoadManualCasesFromDir recursively discovers and parses all *.yaml / *.yml files under manualDir.
// Returns nil, nil if the directory does not exist (manual YAML cases are optional per repo).
func LoadManualCasesFromDir(repoRoot, manualRelDir string) ([]TestCase, error) {
	if strings.TrimSpace(manualRelDir) == "" {
		manualRelDir = "tests/manual"
	}
	absDir := filepath.Join(repoRoot, manualRelDir)
	info, err := os.Stat(absDir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	if !info.IsDir() {
		return nil, fmt.Errorf("manual_path %q is not a directory", manualRelDir)
	}

	var files []string
	err = filepath.WalkDir(absDir, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() {
			return nil
		}
		ext := strings.ToLower(filepath.Ext(d.Name()))
		if ext == ".yaml" || ext == ".yml" {
			files = append(files, p)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	sort.Strings(files)

	var all []TestCase
	for _, f := range files {
		raw, err := os.ReadFile(f)
		if err != nil {
			return nil, err
		}
		rel, err := filepath.Rel(repoRoot, f)
		if err != nil {
			rel = filepath.Base(f)
		}
		parsed, err := ParseManualCaseYAML(raw, rel)
		if err != nil {
			return nil, err
		}
		all = append(all, parsed...)
	}
	return all, nil
}
