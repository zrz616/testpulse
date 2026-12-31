package scm

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/zrz616/testpulse/internal/domain"
)

// GitLabProvider integrates with GitLab REST API v4.
// It normalizes web_url hostnames to baseURL so self-hosted instances behind proxies/CDNs
// (whose internal container hostname differs from the public URL) always return clickable links.
type GitLabProvider struct {
	baseURL     string
	projectPath string
	token       string
	client      *http.Client
}

func NewGitLabProvider(baseURL, projectPath, token string) *GitLabProvider {
	return &GitLabProvider{
		baseURL:     strings.TrimRight(baseURL, "/"),
		projectPath: strings.Trim(projectPath, "/"),
		token:       token,
		client:      &http.Client{Timeout: 20 * time.Second},
	}
}

func (g *GitLabProvider) Type() domain.SCMType { return domain.SCMGitLab }

func (g *GitLabProvider) encodedProject() string {
	return url.PathEscape(g.projectPath)
}

func (g *GitLabProvider) FetchFile(ctx context.Context, ref, path string) ([]byte, error) {
	if ref == "" {
		ref = "main"
	}
	endpoint := fmt.Sprintf("%s/api/v4/projects/%s/repository/files/%s/raw?ref=%s",
		g.baseURL, g.encodedProject(), url.PathEscape(strings.TrimLeft(path, "/")), url.QueryEscape(ref))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	if g.token != "" {
		req.Header.Set("PRIVATE-TOKEN", g.token)
	}
	res, err := g.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if err != nil {
		return nil, err
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return nil, fmt.Errorf("gitlab fetch %s: HTTP %d: %s", path, res.StatusCode, strings.TrimSpace(string(raw)))
	}
	return raw, nil
}

func (g *GitLabProvider) UpdateCommitStatus(ctx context.Context, input CommitStatusInput) error {
	if input.SHA == "" {
		return nil
	}
	state := string(input.State)
	if input.State == StatusFailure || input.State == StatusError {
		state = "failed"
	}
	endpoint := fmt.Sprintf("%s/api/v4/projects/%s/statuses/%s", g.baseURL, g.encodedProject(), input.SHA)
	payload := map[string]string{
		"state":       state,
		"name":        input.Context,
		"description": truncate(input.Description, 200),
		"target_url":  input.TargetURL,
	}
	return g.doJSON(ctx, http.MethodPost, endpoint, payload, nil)
}

func (g *GitLabProvider) PostPRComment(ctx context.Context, mrIID int, body string) error {
	if mrIID <= 0 {
		return nil
	}
	endpoint := fmt.Sprintf("%s/api/v4/projects/%s/merge_requests/%d/notes", g.baseURL, g.encodedProject(), mrIID)
	return g.doJSON(ctx, http.MethodPost, endpoint, map[string]string{"body": body}, nil)
}

func (g *GitLabProvider) CreateIssue(ctx context.Context, input IssueInput) (IssueOutput, error) {
	endpoint := fmt.Sprintf("%s/api/v4/projects/%s/issues", g.baseURL, g.encodedProject())
	payload := map[string]any{
		"title":       input.Title,
		"description": input.Body,
		"labels":      strings.Join(input.Labels, ","),
	}
	var resp struct {
		IID    int    `json:"iid"`
		WebURL string `json:"web_url"`
		State  string `json:"state"`
	}
	if err := g.doJSON(ctx, http.MethodPost, endpoint, payload, &resp); err != nil {
		return IssueOutput{}, err
	}
	return IssueOutput{
		Number: strconv.Itoa(resp.IID),
		URL:    g.normalizeWebURL(resp.WebURL),
		State:  resp.State,
	}, nil
}

func (g *GitLabProvider) normalizeWebURL(rawURL string) string {
	u, err := url.Parse(rawURL)
	if err != nil {
		return rawURL
	}
	base, err := url.Parse(g.baseURL)
	if err != nil || base.Host == "" {
		return rawURL
	}
	u.Scheme = base.Scheme
	u.Host = base.Host
	return u.String()
}

func (g *GitLabProvider) doJSON(ctx context.Context, method, endpoint string, body any, out any) error {
	var r io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		r = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint, r)
	if err != nil {
		return err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if g.token != "" {
		req.Header.Set("PRIVATE-TOKEN", g.token)
	}
	res, err := g.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 2<<20))
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return fmt.Errorf("gitlab %s %s: HTTP %d: %s", method, endpoint, res.StatusCode, strings.TrimSpace(string(raw)))
	}
	if out != nil && len(raw) > 0 {
		return json.Unmarshal(raw, out)
	}
	return nil
}

// LocalProvider reads repository files from a local filesystem directory (for local testing/demos).
type LocalProvider struct {
	rootDir string
}

func NewLocalProvider(rootDir string) *LocalProvider {
	return &LocalProvider{rootDir: rootDir}
}

func (l *LocalProvider) Type() domain.SCMType { return domain.SCMLocal }

func (l *LocalProvider) FetchFile(_ context.Context, _, path string) ([]byte, error) {
	return os.ReadFile(filepath.Join(l.rootDir, filepath.Clean(path)))
}

func (l *LocalProvider) UpdateCommitStatus(context.Context, CommitStatusInput) error { return nil }
func (l *LocalProvider) PostPRComment(context.Context, int, string) error            { return nil }
func (l *LocalProvider) CreateIssue(context.Context, IssueInput) (IssueOutput, error) {
	return IssueOutput{}, fmt.Errorf("local repository does not support remote issue creation")
}
