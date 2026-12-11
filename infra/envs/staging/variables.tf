# Every secret is a variable. Real values live in the HCP Terraform workspace `mahol-staging`
# (marked sensitive there), never in the repository. CI plans with ci.example.tfvars (dummy values).

# --- Credentials for the providers ------------------------------------------------------------
variable "supabase_access_token" {
  description = "Supabase personal access token (Terraform manages projects with it)."
  type        = string
  sensitive   = true
}

variable "vercel_api_token" {
  description = "Vercel API token."
  type        = string
  sensitive   = true
}

variable "vercel_team" {
  description = "Vercel team id (team_...), also written to the GitHub environment as VERCEL_ORG_ID. Null for a personal account. The provider reads the team at plan time, so CI's dummy plan leaves it null."
  type        = string
  default     = null
}

variable "betterstack_api_token" {
  description = "Better Stack Uptime API token."
  type        = string
  sensitive   = true
}

variable "github_token" {
  description = "GitHub token that can administer the repository (fine-grained: administration, environments, secrets and variables)."
  type        = string
  sensitive   = true
}

variable "github_owner" {
  description = "GitHub account that owns the repository."
  type        = string
  default     = "abdullahamir2308"
}

variable "github_repository" {
  description = "Repository name without the owner."
  type        = string
  default     = "mahol"
}

# --- Supabase project: mahol-staging ----------------------------------------------------------
variable "supabase_organization_id" {
  description = "Supabase organization slug."
  type        = string
}

variable "supabase_instance_size" {
  description = "Compute size. Staging uses the smallest (docs/ops.md §12)."
  type        = string
  default     = null
}

variable "supabase_database_password" {
  description = "Postgres password of mahol-staging (also pushed to the GitHub environment secret SUPABASE_DB_PASSWORD)."
  type        = string
  sensitive   = true
}

variable "supabase_publishable_key" {
  description = "Publishable (public) API key of the project. Public by design, so not sensitive."
  type        = string
}

variable "supabase_anon_key" {
  description = "Legacy anon API key. Public by design, so not sensitive."
  type        = string
}

variable "supabase_service_role_key" {
  description = "Legacy service-role key. Server only: Vercel server env and CI, never client code."
  type        = string
  sensitive   = true
}

variable "supabase_secret_key" {
  description = "Secret API key (server only)."
  type        = string
  sensitive   = true
}

variable "twilio_verify" {
  description = "Twilio Verify credentials for phone OTP. Null skips them (configure by hand, infra/MANUAL.md)."
  type = object({
    account_sid         = string
    auth_token          = string
    message_service_sid = string
  })
  default   = null
  sensitive = true
}

variable "test_otp" {
  description = "Fixed OTPs for test numbers, 'phone=code,phone=code'. Staging only (docs/00-overview.md §3.6)."
  type        = string
  default     = null
}

# --- Web --------------------------------------------------------------------------------------
variable "base_url" {
  description = "Public https URL of staging without a trailing slash: https://staging.<DOMAIN>, or the *.vercel.app URL until the domain exists."
  type        = string
}

variable "domain" {
  description = "staging.<DOMAIN>. Null until the domain is bought and DNS is set up."
  type        = string
  default     = null
}

variable "additional_redirect_urls" {
  description = "Extra Auth redirect URLs (preview URLs)."
  type        = list(string)
  default     = []
}

# --- GitHub protection (OFF: needs GitHub Pro on a private repository) --------------------------
variable "manage_github_branch_protection" {
  description = "Manage branch protection on main. The API returns 403 on the free plan. Manual steps: docs/runbooks/deploy.md."
  type        = bool
  default     = false
}

variable "manage_github_environment_protection" {
  description = "Manage required reviewers on the GitHub environments. Needs GitHub Pro. Manual steps: docs/runbooks/deploy.md."
  type        = bool
  default     = false
}

variable "github_reviewer_user_ids" {
  description = "Numeric GitHub user ids of required reviewers (used only when environment protection is managed)."
  type        = list(number)
  default     = []
}
