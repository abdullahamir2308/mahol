# Real values live in the HCP Terraform workspace `mahol-sentry` (sensitive ones marked sensitive),
# never in the repository.
variable "sentry_auth_token" {
  description = "Sentry token that manages the alert rules (organisation or personal token with alerts:write, project:read, org:read). Not the CI source map token."
  type        = string
  sensitive   = true
}

variable "sentry_organization" {
  description = "Sentry organisation slug."
  type        = string
}

variable "sentry_project" {
  description = "Slug of the Sentry project of the web app (one project, both environments, told apart by the environment tag)."
  type        = string
}

variable "sentry_alert_user_id" {
  description = "Sentry user id (numeric, from the member's page URL) who receives the alert emails. Null falls back to the issue owners, then all members."
  type        = string
  default     = null
}

variable "error_spike_events" {
  description = "An issue seen more than this many times within `error_spike_interval` alerts (docs/ops.md §9.3: 20)."
  type        = number
  default     = 20
}

variable "error_spike_interval" {
  description = "Window for `error_spike_events`: 1m, 5m, 15m, 1h, 1d, 1w or 30d (Sentry has no 10 minute option)."
  type        = string
  default     = "15m"
}

variable "error_rate_threshold_percent" {
  description = "Hourly error count as a percent of the same hour one week earlier at which to alert. 200 = twice the baseline (docs/ops.md §9.3)."
  type        = number
  default     = 200
}
