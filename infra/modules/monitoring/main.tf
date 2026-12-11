# Better Stack uptime monitor for GET /api/health (docs/ops.md §9.2, §9.3).
# The route answers {"status":"ok","version":...,"commit":...}; the keyword check catches a proxy or
# error page that still returns 200.
resource "betteruptime_monitor" "health" {
  pronounceable_name = "Mahol ${var.environment} health"
  monitor_type       = "keyword"
  url                = "${var.base_url}/api/health"
  required_keyword   = "\"status\":\"ok\""
  http_method        = "GET"
  verify_ssl         = true
  follow_redirects   = false

  check_frequency     = var.check_frequency_seconds
  confirmation_period = var.confirmation_period_seconds
  recovery_period     = 180
  request_timeout     = 15
  regions             = var.regions

  email = true
  push  = true
  call  = var.alert_by_call
  sms   = var.alert_by_sms
}
