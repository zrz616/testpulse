package config

import (
	"os"
	"strings"
)

// Config holds runtime configuration for the TestPulse control plane.
type Config struct {
	Addr             string
	DatabaseURL      string
	ExecutorMode     string // "local", "docker", "k8s"
	PublicURL        string
	WorkspaceDir     string
	APIKey           string
	WebhookSecret    string
	GitHubToken      string
	GitLabToken      string
	GitLabBaseURL    string
	FeishuWebhookURL string
	NoProxyHosts     []string
	ExcludeBranches  []string
}

// Load reads configuration from environment variables with sensible local defaults.
func Load() Config {
	noProxyRaw := os.Getenv("NO_PROXY")
	var noProxy []string
	for _, host := range strings.Split(noProxyRaw, ",") {
		if h := strings.TrimSpace(host); h != "" {
			noProxy = append(noProxy, h)
		}
	}

	var excludeBranches []string
	for _, pat := range strings.Split(os.Getenv("TESTPULSE_EXCLUDE_BRANCHES"), ",") {
		if p := strings.TrimSpace(pat); p != "" {
			excludeBranches = append(excludeBranches, p)
		}
	}

	return Config{
		Addr:             envOrDefault("TESTPULSE_ADDR", ":8080"),
		DatabaseURL:      os.Getenv("TESTPULSE_DATABASE_URL"),
		ExecutorMode:     envOrDefault("TESTPULSE_EXECUTOR", "local"),
		PublicURL:        strings.TrimRight(envOrDefault("TESTPULSE_PUBLIC_URL", "http://localhost:8080"), "/"),
		WorkspaceDir:     envOrDefault("TESTPULSE_WORKSPACE_DIR", "/tmp/testpulse-work"),
		APIKey:           strings.TrimSpace(os.Getenv("TESTPULSE_API_KEY")),
		WebhookSecret:    strings.TrimSpace(os.Getenv("TESTPULSE_WEBHOOK_SECRET")),
		GitHubToken:      os.Getenv("GITHUB_TOKEN"),
		GitLabToken:      os.Getenv("GITLAB_TOKEN"),
		GitLabBaseURL:    strings.TrimRight(strings.TrimSpace(os.Getenv("GITLAB_BASE_URL")), "/"),
		FeishuWebhookURL: os.Getenv("FEISHU_WEBHOOK_URL"),
		NoProxyHosts:     noProxy,
		ExcludeBranches:  excludeBranches,
	}
}

func envOrDefault(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}
