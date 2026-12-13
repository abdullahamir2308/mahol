variable "organization_id" {
  description = "Supabase organization slug that owns the project."
  type        = string
}

variable "name" {
  description = "Project name, for example mahol-staging or mahol-prod."
  type        = string
}

variable "region" {
  description = "Supabase region. docs/ops.md §3.1 fixes ap-south-1 (Mumbai) for Pakistan latency."
  type        = string
  default     = "ap-south-1"
}

variable "instance_size" {
  description = "Compute size (for example micro or small). Null keeps the Supabase default for the plan."
  type        = string
  default     = null
}

variable "database_password" {
  description = "Postgres password. Set once at creation; Terraform never rotates it (see lifecycle)."
  type        = string
  sensitive   = true
}

variable "site_url" {
  description = "Auth site URL: where users land after email/OTP flows, for example https://staging.example.com."
  type        = string
}

variable "additional_redirect_urls" {
  description = "Extra allowed redirect URLs for Auth (preview URLs, localhost)."
  type        = list(string)
  default     = []
}

variable "disable_signup" {
  description = "Block new sign-ups at the Auth layer. Production starts invite-only (docs/phases/phase-1.md goal)."
  type        = bool
  default     = false
}

variable "twilio_verify" {
  description = "Twilio Verify credentials for phone OTP. Null leaves phone auth unconfigured (do it by hand, infra/MANUAL.md)."
  type = object({
    account_sid         = string
    auth_token          = string
    message_service_sid = string
  })
  default   = null
  sensitive = true
}

variable "test_otp" {
  description = "Fixed OTPs for test numbers, 'phone=code,phone=code' (docs/00-overview.md §3.6: staging only). Null disables."
  type        = string
  default     = null
}

variable "before_user_created_hook" {
  description = "Enable the Auth Before User Created hook (private.hook_before_user_created). Leave on in every environment; off only to debug sign-up."
  type        = bool
  default     = true
}

variable "manage_settings" {
  description = "Manage API and Auth settings with supabase_settings. Turn off to configure them in the dashboard."
  type        = bool
  default     = true
}
