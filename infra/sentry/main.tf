# Sentry alert rules for both environments (docs/ops.md §9.3, "Error spike"; runbook:
# docs/runbooks/oncall.md, "Sentry alert rules").
#
# A root of its own, not part of envs/staging or envs/production, because the Sentry provider calls the
# Sentry API the moment it is configured. The two environment roots are planned in CI with dummy
# credentials (infra.yml), and a dummy Sentry token would fail that plan. This root needs a real
# token, so it is validated in CI (fmt) and planned and applied by hand once the Sentry account and
# project exist. Nothing here is applied by a coding session or a workflow.
#
# The Sentry organisation and project are created by hand (infra/MANUAL.md style); Terraform manages
# only the alert rules, one set per environment, filtered on the `environment` tag the app sends.

module "staging" {
  source = "../modules/monitoring/sentry"

  environment                  = "staging"
  organization                 = var.sentry_organization
  project                      = var.sentry_project
  alert_user_id                = var.sentry_alert_user_id
  error_spike_events           = var.error_spike_events
  error_spike_interval         = var.error_spike_interval
  error_rate_threshold_percent = var.error_rate_threshold_percent
}

module "production" {
  source = "../modules/monitoring/sentry"

  environment                  = "production"
  organization                 = var.sentry_organization
  project                      = var.sentry_project
  alert_user_id                = var.sentry_alert_user_id
  error_spike_events           = var.error_spike_events
  error_spike_interval         = var.error_spike_interval
  error_rate_threshold_percent = var.error_rate_threshold_percent
}
