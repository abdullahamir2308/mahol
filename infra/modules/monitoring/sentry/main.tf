# Sentry alert rules for one environment: the P1 "Error spike" row of docs/ops.md §9.3.
#
#   "new issue in prod with > 20 events/10 min"  -> error_spike: one issue seen > N times in a window
#   "or error rate > 2x baseline"                -> error_rate:  hourly error count vs the same hour a
#                                                   week earlier (7-day baseline, as release.yml uses)
#
# Built on the current provider resources (`sentry_alert` + monitors). The older `sentry_issue_alert`
# and `sentry_metric_alert` are deprecated by the provider and are not used.
#
# UNVERIFIED until applied against a real Sentry organisation (there is none yet): check in Sentry
# that error_rate reads "more than 100% higher than one week ago" (the threshold is stored as a
# percent OF the baseline, 200 = 2x) and that error_spike reads "more than 20 events in 15 minutes".
# Alerts reach Abdullah by email. Paging by phone goes through Better Stack: docs/runbooks/oncall.md.

locals {
  # A named user when we know one, otherwise the issue owners and, failing that, every member.
  email_action = {
    target_type      = var.alert_user_id == null ? "issue_owners" : "user"
    target_id        = var.alert_user_id
    fallthrough_type = var.alert_user_id == null ? "AllMembers" : null
  }

  # Sentry's priority levels for a monitor condition: 0 ok, 25 low, 50 medium, 75 high.
  priority_ok   = 0
  priority_high = 75
}

# The default monitor Sentry creates for every project: it tracks the project's error issues.
data "sentry_project_error_monitor" "this" {
  organization = var.organization
  project      = var.project
}

resource "sentry_alert" "error_spike" {
  organization      = var.organization
  name              = "[${var.environment}] error spike: an issue seen over ${var.error_spike_events} times in ${var.error_spike_interval}"
  environment       = var.environment
  frequency_minutes = 60 # at most one email per issue per hour
  monitor_ids       = [data.sentry_project_error_monitor.this.id]

  trigger_conditions = [
    {
      event_frequency_count = {
        value    = var.error_spike_events
        interval = var.error_spike_interval
      }
    },
  ]

  action_filters = [
    {
      logic_type = "all"
      actions    = [{ email = local.email_action }]
    },
  ]
}

resource "sentry_metric_monitor" "error_rate" {
  organization = var.organization
  project      = var.project
  name         = "[${var.environment}] error count vs the same hour last week"
  description  = "Opens an issue when errors in the last hour reach ${var.error_rate_threshold_percent}% of the same hour one week ago (docs/ops.md §9.3)."
  environment  = var.environment

  dataset             = "events"
  event_types         = ["error"]
  aggregate           = "count()"
  query               = ""
  time_window_seconds = 3600

  issue_detection = {
    type             = "percent"
    comparison_delta = 604800 # one week, in seconds
  }

  condition_group = {
    logic_type = "any"
    conditions = [
      {
        type             = "gt"
        comparison       = var.error_rate_threshold_percent
        condition_result = local.priority_high
      },
      {
        type             = "lte"
        comparison       = var.error_rate_threshold_percent
        condition_result = local.priority_ok
      },
    ]
  }
}

resource "sentry_alert" "error_rate" {
  organization      = var.organization
  name              = "[${var.environment}] error rate above ${var.error_rate_threshold_percent / 100}x the 7-day baseline"
  environment       = var.environment
  frequency_minutes = 60
  monitor_ids       = [sentry_metric_monitor.error_rate.id]

  trigger_conditions = [
    { first_seen_event = {} }, # the monitor opens a new issue when it trips
  ]

  action_filters = [
    {
      logic_type = "all"
      actions    = [{ email = local.email_action }]
    },
  ]
}
