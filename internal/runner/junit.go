package runner

import (
	"encoding/xml"
	"fmt"
	"strings"

	"github.com/zrz616/testpulse/internal/domain"
)

type junitSuites struct {
	XMLName xml.Name     `xml:"testsuites"`
	Suites  []junitSuite `xml:"testsuite"`
}

type junitSuite struct {
	XMLName   xml.Name    `xml:"testsuite"`
	Name      string      `xml:"name,attr"`
	Time      float64     `xml:"time,attr"`
	TestCases []junitCase `xml:"testcase"`
}

type junitCase struct {
	ClassName string        `xml:"classname,attr"`
	Name      string        `xml:"name,attr"`
	Time      float64       `xml:"time,attr"`
	Failure   *junitFailure `xml:"failure"`
	Error     *junitFailure `xml:"error"`
	Skipped   *struct{}     `xml:"skipped"`
}

type junitFailure struct {
	Message string `xml:"message,attr"`
	Body    string `xml:",chardata"`
}

// ParseJUnitXML normalizes standard JUnit XML (Go, pytest, Vitest, Cargo) into RunResults.
func ParseJUnitXML(raw []byte) ([]domain.RunResult, domain.RunSummary, error) {
	var suites []junitSuite

	var multi junitSuites
	if err := xml.Unmarshal(raw, &multi); err == nil && len(multi.Suites) > 0 {
		suites = multi.Suites
	} else {
		var single junitSuite
		if err := xml.Unmarshal(raw, &single); err != nil {
			return nil, domain.RunSummary{}, fmt.Errorf("parse junit xml: %w", err)
		}
		suites = []junitSuite{single}
	}

	var results []domain.RunResult
	var totalDuration int64
	for _, s := range suites {
		for _, tc := range s.TestCases {
			durMs := int64(tc.Time * 1000)
			totalDuration += durMs
			key := tc.Name
			if tc.ClassName != "" {
				key = tc.ClassName + "::" + tc.Name
			}
			r := domain.RunResult{
				CaseKey:    key,
				Name:       tc.Name,
				Status:     domain.ResultPassed,
				DurationMs: durMs,
			}
			if tc.Skipped != nil {
				r.Status = domain.ResultSkipped
			} else if tc.Failure != nil {
				r.Status = domain.ResultFailed
				r.Detail.ErrorMessage = strings.TrimSpace(tc.Failure.Message)
				r.Detail.RawOutput = strings.TrimSpace(tc.Failure.Body)
			} else if tc.Error != nil {
				r.Status = domain.ResultFailed
				r.Detail.ErrorMessage = strings.TrimSpace(tc.Error.Message)
				r.Detail.RawOutput = strings.TrimSpace(tc.Error.Body)
			}
			results = append(results, r)
		}
	}
	return results, ComputeSummary(results, totalDuration), nil
}
