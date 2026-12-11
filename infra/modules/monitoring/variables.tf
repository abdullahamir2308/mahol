variable "environment" {
  description = "Environment label used in the monitor name (staging or production)."
  type        = string
}

variable "base_url" {
  description = "Public base URL of the web app without a trailing slash, for example https://staging.example.com."
  type        = string

  validation {
    condition     = can(regex("^https://[^/]+$", var.base_url))
    error_message = "base_url must be an https URL without a path or trailing slash."
  }
}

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
  description = "Phone call on a confirmed outage. Production P1 only (docs/ops.md §9.3)."
  type        = bool
  default     = false
}

variable "alert_by_sms" {
  description = "SMS on a confirmed outage."
  type        = bool
  default     = false
}
