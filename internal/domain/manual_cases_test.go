package domain

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestParseManualCaseYAMLValidAndDefaults(t *testing.T) {
	raw := []byte(`
cases:
  - id: login-1
    title: 错误密码登录提示
    steps:
      - action: 输入错误密码提交
        expected: 提示账号或密码错误
  - title: 空密码校验
    priority: p0
    tags: [auth, smoke]
`)
	cases, err := ParseManualCaseYAML(raw, "tests/manual/auth.yaml")
	if err != nil {
		t.Fatalf("ParseManualCaseYAML failed: %v", err)
	}
	if len(cases) != 2 {
		t.Fatalf("expected 2 cases, got %d", len(cases))
	}
	if cases[0].ModulePath != "auth" || cases[0].Priority != "P1" || cases[0].SourcePath != "tests/manual/auth.yaml#login-1" {
		t.Fatalf("unexpected case[0]: %+v", cases[0])
	}
	if len(cases[0].Steps) != 1 || cases[0].Steps[0].Action != "输入错误密码提交" {
		t.Fatalf("unexpected case[0].Steps: %+v", cases[0].Steps)
	}
	if cases[1].Priority != "P0" || cases[1].SourcePath != "tests/manual/auth.yaml#case-2" {
		t.Fatalf("unexpected case[1]: %+v", cases[1])
	}
}

func TestParseManualCaseYAMLErrors(t *testing.T) {
	tests := []struct {
		name string
		raw  string
		want string
	}{
		{
			name: "duplicate id",
			raw: `
module: auth
cases:
  - id: dup
    title: A
  - id: dup
    title: B
`,
			want: "duplicate case id",
		},
		{
			name: "invalid priority",
			raw: `
module: auth
cases:
  - id: c1
    title: A
    priority: P9
`,
			want: "invalid priority",
		},
		{
			name: "missing title",
			raw: `
module: auth
cases:
  - id: c1
    priority: P1
`,
			want: "title is required",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			_, err := ParseManualCaseYAML([]byte(tc.raw), "tests/manual/a.yaml")
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("expected error containing %q, got %v", tc.want, err)
			}
		})
	}
}

func TestLoadManualCasesFromDir(t *testing.T) {
	dir := t.TempDir()

	// Missing directory is optional -> nil, nil
	got, err := LoadManualCasesFromDir(dir, "tests/manual")
	if err != nil || len(got) != 0 {
		t.Fatalf("expected nil/empty for missing dir, got len=%d err=%v", len(got), err)
	}

	_ = os.MkdirAll(filepath.Join(dir, "tests/manual/sub"), 0755)
	_ = os.WriteFile(filepath.Join(dir, "tests/manual/a.yaml"), []byte(`
module: A
cases:
  - id: a1
    title: Case A1
`), 0644)
	_ = os.WriteFile(filepath.Join(dir, "tests/manual/sub/b.yml"), []byte(`
module: B
cases:
  - id: b1
    title: Case B1
    priority: P0
`), 0644)
	_ = os.WriteFile(filepath.Join(dir, "tests/manual/README.md"), []byte("ignore me"), 0644)

	cases, err := LoadManualCasesFromDir(dir, "")
	if err != nil {
		t.Fatalf("LoadManualCasesFromDir failed: %v", err)
	}
	if len(cases) != 2 {
		t.Fatalf("expected 2 cases, got %d", len(cases))
	}
	if cases[0].SourcePath != "tests/manual/a.yaml#a1" || cases[1].SourcePath != "tests/manual/sub/b.yml#b1" {
		t.Fatalf("unexpected source paths: %q, %q", cases[0].SourcePath, cases[1].SourcePath)
	}
}
