package scm

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/zrz616/testpulse/internal/domain"
)

type GitHubProvider struct {
	baseURL string
	owner   string
	repo    string
	token   string
	client  *http.Client
}

func NewGitHubProvider(baseURL, owner, repo, token string) *GitHubProvider {
	if baseURL == "" {
		baseURL = "https://api.github.com"
	}
	return &GitHubProvider{
		baseURL: strings.TrimRight(baseURL, "/"),
		owner:   owner,
		repo:    repo,
		token:   token,
		client:  &http.Client{Timeout: 20 * time.Second},
	}
}

func (g *GitHubProvider) Type() domain.SCMType { return domain.SCMGitHub }

func (g *GitHubProvider) ListBranches(ctx context.Context) ([]BranchInfo, error) {
	endpoint := fmt.Sprintf("%s/repos/%s/%s/branches?per_page=100", g.baseURL, g.owner, g.repo)
	var raw []struct {
		Name      string `json:"name"`
		Protected bool   `json:"protected"`
		Commit    struct {
			SHA string `json:"sha"`
		} `json:"commit"`
	}
	if err := g.doJSON(ctx, http.MethodGet, endpoint, nil, &raw); err != nil {
		return nil, err
	}
	out := make([]BranchInfo, 0, len(raw))
	for _, b := range raw {
		out = append(out, BranchInfo{
			Name:      b.Name,
			CommitSHA: b.Commit.SHA,
			Protected: b.Protected,
		})
	}
	return out, nil
}

func (g *GitHubProvider) ListOpenPRs(ctx context.Context) ([]PullRequestInfo, error) {
	endpoint := fmt.Sprintf("%s/repos/%s/%s/pulls?state=open&per_page=50", g.baseURL, g.owner, g.repo)
	var raw []struct {
		Number  int    `json:"number"`
		Title   string `json:"title"`
		HTMLURL string `json:"html_url"`
		User    struct {
			Login string `json:"login"`
		} `json:"user"`
		Head struct {
			Ref string `json:"ref"`
			SHA string `json:"sha"`
		} `json:"head"`
	}
	if err := g.doJSON(ctx, http.MethodGet, endpoint, nil, &raw); err != nil {
		return nil, err
	}
	out := make([]PullRequestInfo, 0, len(raw))
	for _, pr := range raw {
		out = append(out, PullRequestInfo{
			Number:    pr.Number,
			Title:     pr.Title,
			Branch:    pr.Head.Ref,
			CommitSHA: pr.Head.SHA,
			URL:       pr.HTMLURL,
			Author:    pr.User.Login,
		})
	}
	return out, nil
}

func (f Factory) CheckGitHubStatus(ctx context.Context) ProviderStatus {
	base := f.GitHubBaseURL
	if base == "" {
		base = "https://api.github.com"
	}
	st := ProviderStatus{
		Configured: strings.TrimSpace(f.GitHubToken) != "",
		BaseURL:    "https://github.com",
	}
	if !st.Configured {
		return st
	}
	p := NewGitHubProvider(base, "", "", f.GitHubToken)
	var user struct {
		Login string `json:"login"`
	}
	if err := p.doJSON(ctx, http.MethodGet, p.baseURL+"/user", nil, &user); err != nil {
		st.Error = err.Error()
		return st
	}
	st.Connected = true
	st.Username = user.Login
	return st
}

func (f Factory) ListGitHubRepos(ctx context.Context, query string) ([]RepoSummary, error) {
	base := f.GitHubBaseURL
	if base == "" {
		base = "https://api.github.com"
	}
	p := NewGitHubProvider(base, "", "", f.GitHubToken)
	q := strings.TrimSpace(query)
	var endpoint string
	if strings.TrimSpace(f.GitHubToken) != "" {
		endpoint = p.baseURL + "/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator,organization_member"
	} else if q != "" && !strings.Contains(q, " ") && !strings.Contains(q, "/") {
		endpoint = fmt.Sprintf("%s/users/%s/repos?sort=updated&per_page=50", p.baseURL, url.PathEscape(q))
	} else {
		return []RepoSummary{}, nil
	}
	var raw []struct {
		Name          string `json:"name"`
		FullName      string `json:"full_name"`
		Description   string `json:"description"`
		HTMLURL       string `json:"html_url"`
		DefaultBranch string `json:"default_branch"`
		Private       bool   `json:"private"`
	}
	if err := p.doJSON(ctx, http.MethodGet, endpoint, nil, &raw); err != nil {
		return nil, err
	}
	ql := strings.ToLower(q)
	out := make([]RepoSummary, 0, len(raw))
	for _, r := range raw {
		if f.GitHubToken != "" && ql != "" &&
			!strings.Contains(strings.ToLower(r.FullName), ql) &&
			!strings.Contains(strings.ToLower(r.Description), ql) {
			continue
		}
		defBr := r.DefaultBranch
		if defBr == "" {
			defBr = "main"
		}
		out = append(out, RepoSummary{
			SCMType:       domain.SCMGitHub,
			Name:          r.Name,
			FullName:      r.FullName,
			Description:   r.Description,
			RepoURL:       r.HTMLURL,
			DefaultBranch: defBr,
			Private:       r.Private,
		})
	}
	return out, nil
}

func (g *GitHubProvider) FetchFile(ctx context.Context, ref, path string) ([]byte, error) {
	endpoint := fmt.Sprintf("%s/repos/%s/%s/contents/%s", g.baseURL, g.owner, g.repo, strings.TrimLeft(path, "/"))
	if ref != "" {
		endpoint += "?ref=" + url.QueryEscape(ref)
	}
	var resp struct {
		Content  string `json:"content"`
		Encoding string `json:"encoding"`
	}
	if err := g.doJSON(ctx, http.MethodGet, endpoint, nil, &resp); err != nil {
		return nil, err
	}
	if resp.Encoding == "base64" {
		cleaned := strings.ReplaceAll(resp.Content, "\n", "")
		return base64.StdEncoding.DecodeString(cleaned)
	}
	return []byte(resp.Content), nil
}

func (g *GitHubProvider) UpdateCommitStatus(ctx context.Context, input CommitStatusInput) error {
	if input.SHA == "" {
		return nil
	}
	endpoint := fmt.Sprintf("%s/repos/%s/%s/statuses/%s", g.baseURL, g.owner, g.repo, input.SHA)
	payload := map[string]string{
		"state":       string(input.State),
		"context":     input.Context,
		"description": truncate(input.Description, 140),
		"target_url":  input.TargetURL,
	}
	return g.doJSON(ctx, http.MethodPost, endpoint, payload, nil)
}

func (g *GitHubProvider) PostPRComment(ctx context.Context, prNumber int, body string) error {
	if prNumber <= 0 {
		return nil
	}
	endpoint := fmt.Sprintf("%s/repos/%s/%s/issues/%d/comments", g.baseURL, g.owner, g.repo, prNumber)
	return g.doJSON(ctx, http.MethodPost, endpoint, map[string]string{"body": body}, nil)
}

func (g *GitHubProvider) CreateIssue(ctx context.Context, input IssueInput) (IssueOutput, error) {
	endpoint := fmt.Sprintf("%s/repos/%s/%s/issues", g.baseURL, g.owner, g.repo)
	payload := map[string]any{
		"title":  input.Title,
		"body":   input.Body,
		"labels": input.Labels,
	}
	var resp struct {
		Number  int    `json:"number"`
		HTMLURL string `json:"html_url"`
		State   string `json:"state"`
	}
	if err := g.doJSON(ctx, http.MethodPost, endpoint, payload, &resp); err != nil {
		return IssueOutput{}, err
	}
	return IssueOutput{
		Number: strconv.Itoa(resp.Number),
		URL:    resp.HTMLURL,
		State:  resp.State,
	}, nil
}

func (g *GitHubProvider) doJSON(ctx context.Context, method, endpoint string, body any, out any) error {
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
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "TestPulse/1.0")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if g.token != "" {
		req.Header.Set("Authorization", "Bearer "+g.token)
	}
	res, err := g.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 2<<20))
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return fmt.Errorf("github %s %s: HTTP %d: %s", method, endpoint, res.StatusCode, strings.TrimSpace(string(raw)))
	}
	if out != nil && len(raw) > 0 {
		return json.Unmarshal(raw, out)
	}
	return nil
}

func truncate(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max-3] + "..."
}
