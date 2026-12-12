variable "environment" {
  description = "staging or production. Also the Sentry environment the rules filter on."
  type        = string
}

variable "organization" {
  description = "Sentry organisation slug."
  type        = string
}

variable "project" {
  description = "Sentry project slug the rules belong to."
  type        = string
}

variable "alert_user_id" {
  description = "Sentry user id (numeric) who receives the alert emails. Null falls back to issue owners, then all members."
  type        = string
  default     = null
}

variable "error_spike_events" {
  description = "An issue seen more than this many times within `error_spike_interval` alerts (docs/ops.md §9.3: 20)."
  type        = number
  default     = 20

  validation {
    condition     = var.error_spike_events >= 1
    error_message = "error_spike_events must be at least 1."
  }
}

variable "error_spike_interval" {
  description = "Window for `error_spike_events`. Sentry offers 1m, 5m, 15m, 1h, 1d, 1w, 30d, so the 10 minutes of §9.3 become 15m: a wider window fires at least as often, never less."
  type        = string
  default     = "15m"

  validation {
    condition     = contains(["1m", "5m", "15m", "1h", "1d", "1w", "30d"], var.error_spike_interval)
    error_message = "error_spike_interval must be one of 1m, 5m, 15m, 1h, 1d, 1w, 30d."
  }
}

variable "error_rate_threshold_percent" {
  description = "Fires when the hourly error count is this percent of the same hour one week earlier. 200 = twice the baseline (docs/ops.md §9.3: > 2x)."
  type        = number
  default     = 200

  validation {
    condition     = var.error_rate_threshold_percent > 100
    error_message = "error_rate_threshold_percent must be above 100 (100 = the same as last week)."
  }
}
