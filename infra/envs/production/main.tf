# Production root module (workspace mahol-production). Apply AFTER staging: it attaches to the
# Vercel project the staging root created. Applied by hand by Abdullah from HCP Terraform, never
# from a coding session and never by an automatic workflow (docs/runbooks/deploy.md).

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
  twilio_verify            = var.twilio_verify
  # Off until the first release has applied the migrations that create the hook function
  # (infra/MANUAL.md, "Supabase": order). Then set the workspace variable to true and apply.
  before_user_created_hook = var.before_user_created_hook
  # No test OTP numbers in production.
}

module "vercel" {
  source = "../../modules/vercel_project"

  environment    = "production"
  create_project = false
  project_id     = var.vercel_project_id
  domain         = var.domain

  # ENABLE_DEBUG_ROUTES is deliberately never set here, and the debug routes refuse to run in
  # production regardless (apps/web/app/api/debug/guard.ts).
  env_vars = merge(
    {
      NEXT_PUBLIC_SUPABASE_URL             = module.supabase.api_url
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = var.supabase_publishable_key
      NEXT_PUBLIC_SUPABASE_ANON_KEY        = var.supabase_anon_key
      NEXT_PUBLIC_SITE_URL                 = var.base_url
      APP_ENV                              = "production"
      NEXT_PUBLIC_APP_ENV                  = "production" # the browser's copy of APP_ENV (Sentry environment tag)
    },
    # Observability. Left out while the account does not exist: the app then disables the service.
    var.sentry_dsn == null ? {} : { NEXT_PUBLIC_SENTRY_DSN = var.sentry_dsn },
    var.posthog_key == null ? {} : { NEXT_PUBLIC_POSTHOG_KEY = var.posthog_key },
    var.posthog_host == null ? {} : { NEXT_PUBLIC_POSTHOG_HOST = var.posthog_host },
  )

  secret_env_vars = {
    SUPABASE_SERVICE_ROLE_KEY = var.supabase_service_role_key
    SUPABASE_SECRET_KEY       = var.supabase_secret_key
  }
}

module "monitoring" {
  source = "../../modules/monitoring"

  environment             = "production"
  base_url                = var.base_url
  check_frequency_seconds = 60
  alert_by_call           = true # P1: site down calls Abdullah (docs/ops.md §9.3)

  plan_page_path = var.canary_plan_id == null ? null : "/p/${var.canary_plan_id}"
  sign_in_path   = var.sign_in_path
}

module "github" {
  source = "../../modules/github"

  repository  = var.github_repository
  environment = "production"

  environment_variables = merge(
    {
      SUPABASE_PROJECT_REF                 = module.supabase.project_ref
      NEXT_PUBLIC_SUPABASE_URL             = module.supabase.api_url
      NEXT_PUBLIC_SUPABASE_ANON_KEY        = var.supabase_anon_key
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = var.supabase_publishable_key
      VERCEL_PROJECT_ID                    = var.vercel_project_id
      PRODUCTION_URL                       = var.base_url
    },
    var.vercel_team == null ? {} : { VERCEL_ORG_ID = var.vercel_team },
    var.domain == null ? {} : { PRODUCTION_DOMAIN = var.domain },
    # Source map upload: release.yml skips it with a notice while these are unset.
    var.sentry_organization == null ? {} : { SENTRY_ORG = var.sentry_organization },
    var.sentry_project == null ? {} : { SENTRY_PROJECT = var.sentry_project },
  )

  environment_secrets = merge(
    {
      SUPABASE_DB_PASSWORD      = var.supabase_database_password
      SUPABASE_SERVICE_ROLE_KEY = var.supabase_service_role_key
      SUPABASE_SECRET_KEY       = var.supabase_secret_key
    },
    var.sentry_ci_auth_token == null ? {} : { SENTRY_AUTH_TOKEN = var.sentry_ci_auth_token },
  )

  manage_environment_protection = var.manage_github_environment_protection
  reviewer_user_ids             = var.github_reviewer_user_ids
  # Branch protection is owned by the staging root (one repository, one rule set).
  manage_branch_protection = false
}
