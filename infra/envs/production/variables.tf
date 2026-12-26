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

# --- Supabase project: mahol-prod -------------------------------------------------------------
variable "supabase_project_ref" {
  description = "Ref of the project made by hand in the dashboard (20 letters, in its URL). Terraform takes it over instead of creating one. No default on purpose; only CI's dummy plan passes null, which plans a new project."
  type        = string

  validation {
    condition     = var.supabase_project_ref == null || can(regex("^[a-z0-9]{20}$", var.supabase_project_ref))
    error_message = "supabase_project_ref must be the 20-character project ref."
  }
}

variable "supabase_plan" {
  description = "Plan of the Supabase organization: free or pro. On free a release needs our own backup from the last 24 hours. release.yml compares it with the real plan."
  type        = string
  default     = "free"

  validation {
    condition     = contains(["free", "pro"], var.supabase_plan)
    error_message = "supabase_plan must be free or pro."
  }
}

variable "supabase_organization_id" {
  description = "Supabase organization slug."
  type        = string
}

variable "supabase_instance_size" {
  description = "Compute size of mahol-prod. Null keeps what the project has, the only choice on the free plan."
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

variable "supabase_secret_key" {
  description = "Secret API key (server only). release.yml passes it to the web app at deploy time."
  type        = string
  sensitive   = true
}

# --- Sign-in ----------------------------------------------------------------------------------
variable "google_client_id" {
  description = "OAuth client id of production's Google button (public): <number>-<letters>.apps.googleusercontent.com."
  type        = string
}

variable "send_email_hook_secret" {
  description = "Secret shared by Auth's Send Email hook and the send-email function: v1,whsec_<base64>. A new value, not staging's."
  type        = string
  sensitive   = true
}

variable "email_provider" {
  description = "Adapter of the send-email function that sends the codes."
  type        = string
  default     = "resend"
}

variable "email_from" {
  description = "Sender of the codes, an address on the domain confirmed at the e-mail provider, for example codes@example.com."
  type        = string
}

variable "resend_api_key" {
  description = "Resend API key that may only send. A key of its own, not staging's."
  type        = string
  sensitive   = true
}

variable "turnstile_site_key" {
  description = "Cloudflare Turnstile site key of production's widget (public)."
  type        = string
}

variable "turnstile_secret_key" {
  description = "Cloudflare Turnstile secret key of production's widget."
  type        = string
  sensitive   = true
}

variable "send_sms_hook" {
  description = "Make the next release switch Auth's Send SMS hook on. The first of the two steps to phone codes (docs/runbooks/deploy.md, \"Phone codes in production\")."
  type        = bool
  default     = false
}

variable "phone_sign_in" {
  description = "Allow sign-in with a phone number. The second step: only after a release has switched the Send SMS hook on. Before that, anyone could make Auth send messages at our cost."
  type        = bool
  default     = false

  validation {
    condition     = !var.phone_sign_in || var.send_sms_hook
    error_message = "phone_sign_in needs send_sms_hook = true, and a release in between (docs/runbooks/deploy.md, \"Phone codes in production\")."
  }
}

# --- Secrets of the app and its functions. New random values, never staging's ------------------
variable "rate_limit_pepper" {
  description = "Key for the hashed limiter keys (openssl rand -hex 32)."
  type        = string
  sensitive   = true
}

variable "log_hash_salt" {
  description = "Salt for user ids in logs (openssl rand -hex 32)."
  type        = string
  sensitive   = true
}

variable "purge_secret" {
  description = "Shared secret of the purge-verifications function (openssl rand -hex 32)."
  type        = string
  sensitive   = true
}

variable "notify_secret" {
  description = "Shared secret of the notify function (openssl rand -hex 32)."
  type        = string
  sensitive   = true
}

variable "vapid_public_key" {
  description = "Web Push public key (pnpm --filter @mahol/web vapid:generate)."
  type        = string
}

variable "vapid_private_key" {
  description = "Web Push private key of the same pair."
  type        = string
  sensitive   = true
}

variable "vapid_subject" {
  description = "Contact for push services: mailto:<address> or https://<site>."
  type        = string
}

variable "twilio_verify" {
  description = "Twilio Verify credentials, only for phone codes (`phone_sign_in`). Null leaves the SMS provider as it is."
  type = object({
    account_sid         = string
    auth_token          = string
    message_service_sid = string
  })
  default   = null
  sensitive = true
}

variable "disable_signup" {
  description = "Block every new account at the Auth layer, invited people included. Keep true until before_user_created_hook is true, then false: from there the hook decides (invite-only, legal lock, ban list). release.yml refuses to run with both off (infra/MANUAL.md)."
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

variable "alert_by_phone" {
  description = "Phone calls for the health, landing page and plan page monitors and the heartbeat. Needs a paid Better Stack plan."
  type        = bool
  default     = false
}

variable "heartbeat_paused" {
  description = "Keep the heartbeat silent until the database job that reports in is running (docs/runbooks/oncall.md)."
  type        = bool
  default     = true
}

variable "backup_heartbeat_paused" {
  description = "Keep the backup heartbeat silent until a first backup is stored (docs/runbooks/restore.md, \"Set up\")."
  type        = bool
  default     = true
}

variable "sign_in_path" {
  description = "Path of the sign-in page for the Better Stack monitor. Keep in step with the route built in W1.4."
  type        = string
  default     = "/sign-in"
}

# --- GitHub protection (off until Abdullah switches it on; free, because the repository is public) --
variable "manage_github_environment_protection" {
  description = "Manage required reviewers on the `production` environment: a release then waits for an approval. Until then release.yml has only its software gate. docs/runbooks/deploy.md."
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
