package notify

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/zrz616/testpulse/internal/domain"
)

// FeishuNotifier sends TestPulse run summaries to a Feishu (Lark) custom bot webhook.
type FeishuNotifier struct {
	client *http.Client
}

func NewFeishuNotifier() *FeishuNotifier {
	return &FeishuNotifier{
		client: &http.Client{Timeout: 10 * time.Second},
	}
}

func (n *FeishuNotifier) SendRunCard(ctx context.Context, webhookURL string, project domain.Project, run domain.TestRun, reportURL string) error {
	if strings.TrimSpace(webhookURL) == "" {
		return nil
	}
	payload := BuildFeishuCardPayload(project, run, reportURL)
	b, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, webhookURL, bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := n.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 64<<10))
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return fmt.Errorf("feishu webhook HTTP %d: %s", res.StatusCode, strings.TrimSpace(string(raw)))
	}
	return nil
}

func BuildFeishuCardPayload(project domain.Project, run domain.TestRun, reportURL string) map[string]any {
	template := "green"
	icon := "✅"
	if run.Status != domain.RunPassed {
		template = "red"
		icon = "❌"
	}

	title := fmt.Sprintf("%s TestPulse %s · %s (%s)", icon, strings.ToUpper(string(run.Status)), project.Name, run.SuiteID)

	var lines []string
	lines = append(lines,
		fmt.Sprintf("**分支/版本**：`%s` %s", run.GitRef, shortSHA(run.CommitSHA)),
		fmt.Sprintf("**目标环境**：%s", run.TargetBaseURL),
		fmt.Sprintf("**执行引擎**：`%s` · 触发来源：`%s`", run.RunnerType, run.TriggerSource),
		fmt.Sprintf("**结果统计**：通过 **%d** / 失败 **%d** / 总计 **%d**（通过率 **%.1f%%**，耗时 `%dms`）",
			run.Summary.Passed, run.Summary.Failed, run.Summary.Total, run.Summary.PassRate, run.Summary.DurationMs),
	)
	if run.Summary.Perf != nil {
		p := run.Summary.Perf
		lines = append(lines, fmt.Sprintf("**k6 性能摘要**：P95 `%.1fms` · P99 `%.1fms` · RPS `%.1f` · 错误率 `%.2f%%`",
			p.P95Ms, p.P99Ms, p.RPS, p.ErrorRate*100))
	}
	if run.Summary.BaselineDiff != nil {
		d := run.Summary.BaselineDiff
		lines = append(lines, fmt.Sprintf("**基线对比**：P95 `%+.1f%%` · RPS `%+.1f%%`（%s）",
			d.P95DeltaPct, d.RPSDeltaPct, d.Reason))
	}

	elements := []any{
		map[string]any{
			"tag":     "markdown",
			"content": strings.Join(lines, "\n"),
		},
	}
	if reportURL != "" {
		elements = append(elements, map[string]any{
			"tag": "action",
			"actions": []any{
				map[string]any{
					"tag":  "button",
					"type": "primary",
					"text": map[string]any{"tag": "plain_text", "content": "查看完整测试报告"},
					"url":  reportURL,
				},
			},
		})
	}

	return map[string]any{
		"msg_type": "interactive",
		"card": map[string]any{
			"header": map[string]any{
				"template": template,
				"title": map[string]any{
					"tag":     "plain_text",
					"content": title,
				},
			},
			"elements": elements,
		},
	}
}

func (n *FeishuNotifier) SendPlanCard(ctx context.Context, webhookURL string, project domain.Project, plan domain.TestPlan, verdict string, markdownBody string, planURL string) error {
	if strings.TrimSpace(webhookURL) == "" {
		return nil
	}
	payload := BuildFeishuPlanCardPayload(project, plan, verdict, markdownBody, planURL)
	return n.postCard(ctx, webhookURL, payload)
}

func (n *FeishuNotifier) postCard(ctx context.Context, webhookURL string, payload map[string]any) error {
	b, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, webhookURL, bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := n.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 64<<10))
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return fmt.Errorf("feishu webhook HTTP %d: %s", res.StatusCode, strings.TrimSpace(string(raw)))
	}
	return nil
}

func BuildFeishuPlanCardPayload(project domain.Project, plan domain.TestPlan, verdict string, markdownBody string, planURL string) map[string]any {
	template := "green"
	badge := "✅ QA Approved"
	if verdict != "approved" {
		template = "red"
		badge = "❌ Changes Requested"
	}
	title := fmt.Sprintf("%s · %s / %s", badge, project.Name, plan.Name)
	elements := []any{
		map[string]any{
			"tag":     "markdown",
			"content": markdownBody,
		},
	}
	if planURL != "" {
		elements = append(elements, map[string]any{
			"tag": "action",
			"actions": []any{
				map[string]any{
					"tag":  "button",
					"type": "primary",
					"text": map[string]any{"tag": "plain_text", "content": "查看验收计划详情"},
					"url":  planURL,
				},
			},
		})
	}
	return map[string]any{
		"msg_type": "interactive",
		"card": map[string]any{
			"header": map[string]any{
				"template": template,
				"title": map[string]any{
					"tag":     "plain_text",
					"content": title,
				},
			},
			"elements": elements,
		},
	}
}

func shortSHA(sha string) string {
	if len(sha) > 7 {
		return "(`" + sha[:7] + "`)"
	}
	if sha != "" {
		return "(`" + sha + "`)"
	}
	return ""
}
