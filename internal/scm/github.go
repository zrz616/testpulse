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
