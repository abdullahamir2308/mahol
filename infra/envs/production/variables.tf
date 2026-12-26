# Every secret is a variable. Real values live in the HCP Terraform workspace `mahol-production`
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
  description = "Vercel team id (team_...), also written to the GitHub environment as VERCEL_ORG_ID. Null for a personal account."
  type        = string
  default     = null
}

variable "betterstack_api_token" {
  description = "Better Stack Uptime API token."
  type        = string
  sensitive   = true
}

variable "github_token" {
  description = "GitHub token that can administer the repository environments."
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

# --- Shared with staging ----------------------------------------------------------------------
variable "vercel_project_id" {
  description = "Id of the Vercel project created by the staging root (output `vercel_project_id` of workspace mahol-staging). Apply staging first."
  type        = string
}

# --- Supabase project: mahol-prod -------------------------------------------------------------
variable "supabase_organization_id" {
  description = "Supabase organization slug."
  type        = string
}

variable "supabase_instance_size" {
  description = "Compute size of mahol-prod (Pro plan, docs/00-overview.md §3.6)."
  type        = string
  default     = null
}

variable "supabase_database_password" {
  description = "Postgres password of mahol-prod (also pushed to the GitHub environment secret SUPABASE_DB_PASSWORD)."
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

variable "disable_signup" {
  description = "Block every new account at the Auth layer, phone sign-up and invited people included. Keep true until before_user_created_hook is true, then false: from there the hook decides (invite-only, legal lock, ban list). release.yml refuses to run with both off (infra/MANUAL.md)."
  type        = bool
  default     = true
}

# --- Web --------------------------------------------------------------------------------------
variable "base_url" {
  description = "Public https URL of production without a trailing slash: https://<DOMAIN>, or the *.vercel.app URL until the domain exists."
  type        = string
}

variable "domain" {
  description = "<DOMAIN>. Null until the domain is bought and DNS is set up."
  type        = string
  default     = null
}

variable "additional_redirect_urls" {
  description = "Extra Auth redirect URLs."
  type        = list(string)
  default     = []
}

# --- Observability (docs/ops.md §9, docs/runbooks/oncall.md) ----------------------------------
# All of these are optional: the app and the pipeline run without them and simply skip the service.
variable "sentry_organization" {
  description = "Sentry organisation slug. Written to the GitHub environment variable SENTRY_ORG (source map upload). Null until the account exists."
  type        = string
  default     = null
}

variable "sentry_project" {
  description = "Sentry project slug of the web app. Written to the GitHub environment variable SENTRY_PROJECT (source map upload). Null until the project exists."
  type        = string
  default     = null
}

variable "sentry_dsn" {
  description = "Sentry DSN of the project (public by design, so not sensitive). Becomes NEXT_PUBLIC_SENTRY_DSN in Vercel. Null = Sentry disabled in the app."
  type        = string
  default     = null
}

variable "sentry_ci_auth_token" {
  description = "Sentry organisation auth token that CI uses to upload source maps (scopes: project:releases, org:read). Written to the GitHub environment secret SENTRY_AUTH_TOKEN. Null = CI skips the upload with a notice."
  type        = string
  default     = null
  sensitive   = true
}

variable "posthog_key" {
  description = "PostHog project API key (phc_...), public by design. One PostHog project per environment. Becomes NEXT_PUBLIC_POSTHOG_KEY in Vercel. Null = analytics and flags disabled (flags return their safe defaults)."
  type        = string
  default     = null
}

variable "posthog_host" {
  description = "PostHog ingest host of that project, for example https://eu.i.posthog.com. Null uses the app default (US cloud)."
  type        = string
  default     = null
}

variable "canary_plan_id" {
  description = "Id of a plan that always exists and is public, for the Better Stack plan page monitor (docs/runbooks/oncall.md, Canary plan). Null skips that monitor."
  type        = string
  default     = null
}

variable "sign_in_path" {
  description = "Path of the sign-in page for the Better Stack monitor. Keep in step with the route built in W1.4."
  type        = string
  default     = "/sign-in"
}

# --- GitHub protection (OFF: needs GitHub Pro on a private repository) --------------------------
variable "manage_github_environment_protection" {
  description = "Manage required reviewers on the `production` environment. Needs GitHub Pro. Until then release.yml uses its software gate. Manual steps: docs/runbooks/deploy.md."
  type        = bool
  default     = false
}

variable "github_reviewer_user_ids" {
  description = "Numeric GitHub user ids of required reviewers (used only when environment protection is managed)."
  type        = list(number)
  default     = []
}

variable "before_user_created_hook" {
  description = "Enable the Auth Before User Created hook (private.hook_before_user_created). Keep false until the first release has run the migrations that create the function, then true (infra/MANUAL.md)."
  type        = bool
  default     = false
}
