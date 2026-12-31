# Health check smoke test (Hurl syntax — compatible with TestPulse native HTTP & Hurl runners)
GET {{base_url}}/api/v1/health
HTTP 200
[Asserts]
jsonpath "$.status" == "ok"
header "Content-Type" contains "application/json"
duration < 1000

# List projects endpoint
GET {{base_url}}/api/v1/projects
HTTP 200
[Asserts]
header "Content-Type" contains "application/json"
