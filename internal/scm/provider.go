package scm

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"strings"

	"github.com/zrz616/testpulse/internal/domain"
)

type CommitStatusState string

const (
	StatusPending CommitStatusState = "pending"
	StatusSuccess CommitStatusState = "success"
	StatusFailure CommitStatusState = "failure"
	StatusError   CommitStatusState = "error"
)

type CommitStatusInput struct {
	SHA         string
	State       CommitStatusState
	Context     string
	Description string
	TargetURL   string
}

type IssueInput struct {
	Title  string
	Body   string
	Labels []string
}

type IssueOutput struct {
	Number string
	URL    string
	State  string
}

// Provider abstracts GitHub and GitLab operations for TestPulse.
type Provider interface {
	Type() domain.SCMType
	FetchFile(ctx context.Context, ref, path string) ([]byte, error)
	UpdateCommitStatus(ctx context.Context, input CommitStatusInput) error
	PostPRComment(ctx context.Context, prNumber int, body string) error
	CreateIssue(ctx context.Context, input IssueInput) (IssueOutput, error)
}

// Factory constructs an SCM provider for a given project.
type Factory struct {
	GitHubToken string
	GitLabToken string
}

func (f Factory) ForProject(p domain.Project) (Provider, error) {
	switch p.SCMType {
	case domain.SCMGitHub:
		token := resolveToken(p.SCMCredentialRef, f.GitHubToken)
		owner, repo, baseURL, err := parseRepoCoordinates(p.RepoURL, p.SCMBaseURL, "https://api.github.com")
		if err != nil {
			return nil, err
		}
		return NewGitHubProvider(baseURL, owner, repo, token), nil
	case domain.SCMGitLab:
		token := resolveToken(p.SCMCredentialRef, f.GitLabToken)
		owner, repo, baseURL, err := parseRepoCoordinates(p.RepoURL, p.SCMBaseURL, "")
		if err != nil {
			return nil, err
		}
		return NewGitLabProvider(baseURL, owner+"/"+repo, token), nil
	case domain.SCMLocal:
		return NewLocalProvider(p.RepoURL), nil
	default:
		return nil, fmt.Errorf("unsupported scm_type %q", p.SCMType)
	}
}

func resolveToken(credRef, fallback string) string {
	if credRef != "" {
		if v := os.Getenv(credRef); v != "" {
			return v
		}
	}
	return fallback
}

// parseRepoCoordinates extracts owner/repo (or nested group/project) and normalized API base URL.
func parseRepoCoordinates(repoURL, overrideBase, defaultBase string) (string, string, string, error) {
	clean := strings.TrimSpace(repoURL)
	clean = strings.TrimSuffix(clean, ".git")
	u, err := url.Parse(clean)
	if err != nil || u.Host == "" {
		return "", "", "", fmt.Errorf("invalid repo_url %q", repoURL)
	}
	path := strings.Trim(u.Path, "/")
	parts := strings.Split(path, "/")
	if len(parts) < 2 {
		return "", "", "", fmt.Errorf("repo_url %q must include owner/repo", repoURL)
	}
	owner := strings.Join(parts[:len(parts)-1], "/")
	repo := parts[len(parts)-1]

	base := strings.TrimRight(overrideBase, "/")
	if base == "" {
		if defaultBase != "" && (u.Host == "github.com" || u.Host == "www.github.com") {
			base = defaultBase
		} else {
			base = fmt.Sprintf("%s://%s", u.Scheme, u.Host)
		}
	}
	return owner, repo, base, nil
}
