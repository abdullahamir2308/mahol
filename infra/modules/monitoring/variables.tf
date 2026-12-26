variable "environment" {
  description = "Environment label used in monitor and alert names (staging or production)."
  type        = string

  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be staging or production (it is also the Sentry environment filter)."
  }
}

variable "base_url" {
  description = "Public base URL of the web app without a trailing slash, for example https://staging.example.com."
  type        = string

  validation {
    condition     = can(regex("^https://[^/]+$", var.base_url))
    error_message = "base_url must be an https URL without a path or trailing slash."
  }
}

# --- Better Stack ------------------------------------------------------------------------------
variable "check_frequency_seconds" {
  description = "How often each region checks the endpoint."
  type        = number
  default     = 180
}

variable "confirmation_period_seconds" {
  description = "How long a failure must persist before alerting. 120 = two missed checks (docs/ops.md §9.3: fails 2x)."
  type        = number
  default     = 120
}

variable "regions" {
  description = "Better Stack check regions: us, eu, as, au. Two regions per docs/ops.md §9.3."
  type        = list(string)
  default     = ["eu", "as"]
}

variable "alert_by_call" {
  description = "Phone call on a confirmed outage of the health or plan page monitor. Production P1 only (docs/ops.md §9.3)."
  type        = bool
  default     = false
}

variable "alert_by_push" {
  description = "Push messages to the Better Stack app as well as e-mail. Off: the free plan alerts by e-mail."
  type        = bool
  default     = false
}

variable "alert_by_sms" {
  description = "SMS on a confirmed outage."
  type        = bool
  default     = false
}

variable "plan_page_path" {
  description = "Path of a plan page that always exists, for example /p/<uuid> of a canary plan (docs/runbooks/oncall.md, Canary plan). Null skips the plan page monitor: without a plan the page answers 404 and the monitor would be red."
  type        = string
  default     = null

  validation {
    condition     = var.plan_page_path == null || can(regex("^/[^ ]*$", var.plan_page_path))
    error_message = "plan_page_path must start with / and contain no spaces."
  }
}

variable "sign_in_path" {
  description = "Path of the sign-in page (S2). Must match the route built in W1.4."
  type        = string
  default     = "/sign-in"

  validation {
    condition     = can(regex("^/[^ ]*$", var.sign_in_path))
    error_message = "sign_in_path must start with / and contain no spaces."
  }
}

variable "sign_in_alert_by_call" {
  description = "Phone call when the sign-in page is down. Off by default: docs/ops.md §9.3 makes only health and the plan page P1 (call)."
  type        = bool
  default     = false
}

variable "heartbeat" {
  description = "Create the heartbeat for the background jobs."
  type        = bool
  default     = false
}

variable "heartbeat_paused" {
  description = "Keep the heartbeat silent. False only once the database job that reports in is running."
  type        = bool
  default     = true
}

variable "backup_heartbeat" {
  description = "Create the heartbeats that backup.yml and deletion-ledger.yml report to (production only)."
  type        = bool
  default     = false
}

variable "backup_heartbeat_paused" {
  description = "Keep the backup heartbeat silent. False once a first backup has been stored (docs/runbooks/restore.md)."
  type        = bool
  default     = true
}
