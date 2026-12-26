# Better Stack uptime monitors for one environment (docs/ops.md §9.2, §9.3):
#
#   health     GET /api/health, keyword "status":"ok". Catches a proxy or error page that returns 200.
#   landing    GET /. Unlike /api/health it reads the database, so it also notices a paused project.
#   plan_page  GET a canary plan page (/p/<id>). The page every shared WhatsApp link opens (S5).
#              Created only when `plan_page_path` is set, because it needs a plan that always exists.
#   sign_in    GET the sign-in page (S2).
#
# And three heartbeats for what a web check can't see; silence raises the alert:
#   jobs    the database's health job reports in every 10 minutes while all is well (docs/runbooks/oncall.md).
#   backup  backup.yml reports in after a stored backup. Better Stack counts the 26 hours itself, so the alert
#           doesn't depend on GitHub's schedule, which can be late or be switched off.
#   ledger  deletion-ledger.yml reports every hourly run; a failure reports at once.
# All stay paused until the thing that reports in exists.
#
# §9.3 "Site down" is: health or plan page fails 2x from 2 regions, P1 (phone call). Two regions
# check each URL and `confirmation_period` keeps an incident from opening until the failure
# persisted for two checks. Sign-in is email + push by default (see `sign_in_alert_by_call`).

locals {
  monitors = merge(
    {
      health = {
        name             = "health"
        path             = "/api/health"
        monitor_type     = "keyword"
        required_keyword = "\"status\":\"ok\""
        follow_redirects = false
        call             = var.alert_by_call
      }
      landing = {
        name             = "landing page"
        path             = "/"
        monitor_type     = "status"
        required_keyword = null
        follow_redirects = true
        call             = var.alert_by_call
      }
      sign_in = {
        name             = "sign-in page"
        path             = var.sign_in_path
        monitor_type     = "status"
        required_keyword = null
        follow_redirects = true # locale routing may redirect /sign-in to /en/sign-in
        call             = var.sign_in_alert_by_call
      }
    },
    var.plan_page_path == null ? {} : {
      plan_page = {
        name             = "plan page"
        path             = var.plan_page_path
        monitor_type     = "status"
        required_keyword = null
        follow_redirects = true
        call             = var.alert_by_call
      }
    },
  )
}

# The health monitor used to be a standalone resource; keep its identity if it was ever applied.
moved {
  from = betteruptime_monitor.health
  to   = betteruptime_monitor.this["health"]
}

resource "betteruptime_monitor" "this" {
  for_each = local.monitors

  pronounceable_name = "Mahol ${var.environment} ${each.value.name}"
  monitor_type       = each.value.monitor_type
  url                = "${var.base_url}${each.value.path}"
  required_keyword   = each.value.required_keyword
  http_method        = "GET"
  verify_ssl         = true
  follow_redirects   = each.value.follow_redirects

  check_frequency     = var.check_frequency_seconds
  confirmation_period = var.confirmation_period_seconds
  recovery_period     = 180
  request_timeout     = 15
  regions             = var.regions

  email = true
  push  = var.alert_by_push
  call  = each.value.call
  sms   = var.alert_by_sms
}

resource "betteruptime_heartbeat" "jobs" {
  count = var.heartbeat ? 1 : 0

  name   = "Mahol ${var.environment} background jobs"
  period = 600
  grace  = 1200
  paused = var.heartbeat_paused

  email = true
  push  = var.alert_by_push
  call  = var.alert_by_call
  sms   = var.alert_by_sms
}

resource "betteruptime_heartbeat" "backup" {
  count = var.backup_heartbeat ? 1 : 0

  name   = "Mahol ${var.environment} nightly backup"
  period = 86400
  grace  = 7200 # alert when the last stored backup is 26 hours old
  paused = var.backup_heartbeat_paused

  email = true
  push  = var.alert_by_push
  call  = var.alert_by_call
  sms   = var.alert_by_sms
}

resource "betteruptime_heartbeat" "ledger" {
  count = var.backup_heartbeat ? 1 : 0

  name   = "Mahol ${var.environment} deletion ledger"
  period = 3600
  grace  = 10800 # GitHub's hourly schedule is often late
  paused = var.backup_heartbeat_paused

  email = true
  push  = var.alert_by_push
  call  = var.alert_by_call
  sms   = var.alert_by_sms
}
