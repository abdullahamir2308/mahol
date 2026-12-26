# Production root module (workspace mahol-production). It owns everything of production: the Supabase
# project (created by hand, taken over here), its own Vercel project `mahol`, the monitors and the GitHub
# environment. It needs nothing from the staging root. Applied by hand by Abdullah, never from a coding
# session and never by a workflow. The order is in infra/MANUAL.md, "Production, step by step".

# The project is made in the dashboard first, because its API keys are needed below. Terraform takes it
# over instead of creating a second one: the first plan must say "1 to import".
import {
  for_each = var.supabase_project_ref == null ? toset([]) : toset([var.supabase_project_ref])
  to       = module.supabase.supabase_project.this
  id       = each.value
}

module "supabase" {
  source = "../../modules/supabase_project"

  organization_id          = var.supabase_organization_id
  name                     = "mahol-prod"
  region                   = "ap-south-1"
  instance_size            = var.supabase_instance_size
  database_password        = var.supabase_database_password
  site_url                 = var.base_url
  additional_redirect_urls = var.additional_redirect_urls
  disable_signup           = var.disable_signup

  # People sign in with Google or with a code by e-mail. Phone codes stay off unless `phone_sign_in` is set
  # (docs/runbooks/deploy.md, "Phone codes in production"). No test OTP numbers here, ever.
  google_client_id       = var.google_client_id
  send_email_hook_secret = var.send_email_hook_secret
  phone_sign_in          = var.phone_sign_in
  twilio_verify          = var.twilio_verify

  # Off until the first release has applied the migrations that create the hook function
  # (infra/MANUAL.md, "Supabase": order). Then set the workspace variable to true and apply.
  before_user_created_hook = var.before_user_created_hook
}

module "vercel" {
  source = "../../modules/vercel_project"

  project_name = "mahol"
  domain       = var.domain

  # Never here: ENABLE_DEBUG_ROUTES, FLAG_OVERRIDES, SMOKE_BYPASS_SECRET (release.yml refuses them). The
  # server key and the limiter's pepper are not here either: release.yml passes them at deploy time.
  env_vars = merge(
    {
      NEXT_PUBLIC_SUPABASE_URL             = module.supabase.api_url
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = var.supabase_publishable_key
      NEXT_PUBLIC_SUPABASE_ANON_KEY        = var.supabase_anon_key
      NEXT_PUBLIC_SITE_URL                 = var.base_url
      APP_ENV                              = "production"
      NEXT_PUBLIC_APP_ENV                  = "production" # the browser's copy of APP_ENV (Sentry environment tag)
      NEXT_PUBLIC_GOOGLE_CLIENT_ID         = var.google_client_id
      NEXT_PUBLIC_TURNSTILE_SITE_KEY       = var.turnstile_site_key
    },
    # Observability. Left out while the account does not exist: the app then disables the service.
    var.sentry_dsn == null ? {} : { NEXT_PUBLIC_SENTRY_DSN = var.sentry_dsn },
    var.posthog_key == null ? {} : { NEXT_PUBLIC_POSTHOG_KEY = var.posthog_key },
    var.posthog_host == null ? {} : { NEXT_PUBLIC_POSTHOG_HOST = var.posthog_host },
  )

  secret_env_vars = {
    TURNSTILE_SECRET_KEY = var.turnstile_secret_key
    LOG_HASH_SALT        = var.log_hash_salt
  }
}

module "monitoring" {
  source = "../../modules/monitoring"

  environment             = "production"
  base_url                = var.base_url
  check_frequency_seconds = 180                # the free plan's shortest
  alert_by_call           = var.alert_by_phone # e-mail only until there is a paid plan

  heartbeat               = true
  heartbeat_paused        = var.heartbeat_paused
  backup_heartbeat        = true
  backup_heartbeat_paused = var.backup_heartbeat_paused

  plan_page_path = var.canary_plan_id == null ? null : "/p/${var.canary_plan_id}"
  sign_in_path   = var.sign_in_path
}

module "github" {
  source = "../../modules/github"

  repository  = var.github_repository
  environment = "production"

  # The names release.yml reads (scripts/supabase/check-release-settings.mjs lists what is required).
  environment_variables = merge(
    {
      SUPABASE_PROJECT_REF = module.supabase.project_ref
      SUPABASE_PLAN        = var.supabase_plan
      VERCEL_PROJECT_ID    = module.vercel.project_id
      PRODUCTION_URL       = var.base_url
      VAPID_SUBJECT        = var.vapid_subject
      SEND_EMAIL_HOOK      = "on"
      EMAIL_PROVIDER       = var.email_provider
      EMAIL_FROM           = var.email_from
    },
    var.vercel_team == null ? {} : { VERCEL_ORG_ID = var.vercel_team },
    var.domain == null ? {} : { PRODUCTION_DOMAIN = var.domain },
    var.send_sms_hook ? { SEND_SMS_HOOK = "on" } : {},
    # Source map upload: release.yml skips it with a notice while these are unset.
    var.sentry_organization == null ? {} : { SENTRY_ORG = var.sentry_organization },
    var.sentry_project == null ? {} : { SENTRY_PROJECT = var.sentry_project },
  )

  # SUPABASE_ACCESS_TOKEN and VERCEL_TOKEN are deliberately not managed here: `gh secret set --env production`.
  environment_secrets = merge(
    {
      SUPABASE_DB_PASSWORD   = var.supabase_database_password
      SUPABASE_SECRET_KEY    = var.supabase_secret_key
      RATE_LIMIT_PEPPER      = var.rate_limit_pepper
      PURGE_SECRET           = var.purge_secret
      NOTIFY_SECRET          = var.notify_secret
      VAPID_PUBLIC_KEY       = var.vapid_public_key
      VAPID_PRIVATE_KEY      = var.vapid_private_key
      SEND_EMAIL_HOOK_SECRET = var.send_email_hook_secret
      RESEND_API_KEY         = var.resend_api_key
    },
    var.sentry_ci_auth_token == null ? {} : { SENTRY_AUTH_TOKEN = var.sentry_ci_auth_token },
  )

  manage_environment_protection = var.manage_github_environment_protection
  reviewer_user_ids             = var.github_reviewer_user_ids
  # Branch protection is owned by the staging root (one repository, one rule set).
  manage_branch_protection = false
}

# The environment of backup.yml and deletion-ledger.yml. Its own, because required reviewers on `production`
# would hold the nightly run. Only `main` may use it: it holds the database password. The workflows and the
# release check refuse without that rule. The R2 keys and heartbeat URLs are set by hand (restore.md).
module "github_backup" {
  source = "../../modules/github"

  repository          = var.github_repository
  environment         = "backup"
  deployment_branches = ["main"]

  environment_secrets = {
    SUPABASE_DB_PASSWORD = var.supabase_database_password
  }
  manage_branch_protection = false
}
