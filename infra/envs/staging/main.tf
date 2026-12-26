# Staging root module (workspace mahol-staging). It describes staging as it is; everything in it was made
# by hand or by CI, and this root is planned but NOT applied (docs/phases/phase-2.6.md §5B.5). Before a
# first apply, import what exists (infra/README.md). The two roots share only the repository's branch
# protection, which this one owns.

module "supabase" {
  source = "../../modules/supabase_project"

  organization_id          = var.supabase_organization_id
  name                     = "mahol-staging"
  region                   = "ap-south-1"
  instance_size            = var.supabase_instance_size
  database_password        = var.supabase_database_password
  site_url                 = var.base_url
  additional_redirect_urls = concat(["http://localhost:3000/**"], var.additional_redirect_urls)
  phone_sign_in            = true # the 8 test numbers
  twilio_verify            = var.twilio_verify
  test_otp                 = var.test_otp
  # Also applied by CI (deploy-staging.yml, scripts/supabase/hosted-auth-config.mjs) with the same values.
  before_user_created_hook = true
}

module "vercel" {
  source = "../../modules/vercel_project"

  project_name = "mahol-staging"
  domain       = var.domain

  env_vars = merge(
    {
      NEXT_PUBLIC_SUPABASE_URL             = module.supabase.api_url
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = var.supabase_publishable_key
      NEXT_PUBLIC_SUPABASE_ANON_KEY        = var.supabase_anon_key
      NEXT_PUBLIC_SITE_URL                 = var.base_url
      APP_ENV                              = "staging"
      NEXT_PUBLIC_APP_ENV                  = "staging" # the browser's copy of APP_ENV (Sentry environment tag)
      NEXT_PUBLIC_TURNSTILE_SITE_KEY       = var.turnstile_site_key
    },
    # Observability. Left out while the account does not exist: the app then disables the service.
    var.sentry_dsn == null ? {} : { NEXT_PUBLIC_SENTRY_DSN = var.sentry_dsn },
    var.posthog_key == null ? {} : { NEXT_PUBLIC_POSTHOG_KEY = var.posthog_key },
    var.posthog_host == null ? {} : { NEXT_PUBLIC_POSTHOG_HOST = var.posthog_host },
  )

  # deploy-staging.yml passes the server key at deploy time, so it is not here.
  secret_env_vars = {
    TURNSTILE_SECRET_KEY = var.turnstile_secret_key
    LOG_HASH_SALT        = var.log_hash_salt
  }
}

module "monitoring" {
  source = "../../modules/monitoring"

  environment             = "staging"
  base_url                = var.base_url
  check_frequency_seconds = 180
  alert_by_call           = false

  plan_page_path = var.canary_plan_id == null ? null : "/p/${var.canary_plan_id}"
  sign_in_path   = var.sign_in_path
}

module "github" {
  source = "../../modules/github"

  repository  = var.github_repository
  environment = "staging"

  # The GitHub environment `staging` already exists with these values set by hand: import them
  # before the first apply (infra/README.md). Bootstrap tokens (SUPABASE_ACCESS_TOKEN, VERCEL_TOKEN)
  # are deliberately not managed here: set them with `gh secret set --env staging`.
  environment_variables = merge(
    {
      SUPABASE_PROJECT_REF                 = module.supabase.project_ref
      NEXT_PUBLIC_SUPABASE_URL             = module.supabase.api_url
      NEXT_PUBLIC_SUPABASE_ANON_KEY        = var.supabase_anon_key
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = var.supabase_publishable_key
      VERCEL_PROJECT_ID                    = module.vercel.project_id
      STAGING_URL                          = var.base_url
    },
    var.vercel_team == null ? {} : { VERCEL_ORG_ID = var.vercel_team },
    var.domain == null ? {} : { STAGING_DOMAIN = var.domain },
    # Source map upload: deploy-staging.yml skips it with a notice while these are unset.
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
  manage_branch_protection      = var.manage_github_branch_protection
}
