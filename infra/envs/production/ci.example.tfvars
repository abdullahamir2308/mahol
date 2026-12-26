# DUMMY values so CI can run `terraform plan` without any account (.github/workflows/infra.yml).
# Nothing here is real or secret. Real values live in the HCP Terraform workspace.
supabase_access_token      = "dummy-supabase-access-token"
vercel_api_token           = "0123456789abcdef01234567" # the provider checks the format: 24 hex characters
betterstack_api_token      = "dummy-betterstack-token"
github_token               = ""   # empty = anonymous client, enough to plan without credentials
supabase_project_ref       = null # no project to take over: the plan shows a new one
supabase_organization_id   = "dummy-org"
supabase_database_password = "dummy-database-password"
supabase_publishable_key   = "dummy-publishable-key"
supabase_anon_key          = "dummy-anon-key"
supabase_secret_key        = "dummy-secret-key"
base_url                   = "https://production.example.test"
domain                     = "production.example.test"
canary_plan_id             = "00000000-0000-0000-0000-000000000000" # exercises the plan page monitor
google_client_id           = "000000000000-dummy.apps.googleusercontent.com"
send_email_hook_secret     = "v1,whsec_ZHVtbXlkdW1teWR1bW15ZHVtbXlkdW1teWR1bW15" # the word "dummy" in base64
email_from                 = "codes@production.example.test"
resend_api_key             = "dummy-resend-key"
turnstile_site_key         = "dummy-turnstile-site-key"
turnstile_secret_key       = "dummy-turnstile-secret-key"
rate_limit_pepper          = "dummy-pepper"
log_hash_salt              = "dummy-salt"
purge_secret               = "dummy-purge-secret"
notify_secret              = "dummy-notify-secret"
vapid_public_key           = "dummy-vapid-public-key"
vapid_private_key          = "dummy-vapid-private-key"
vapid_subject              = "https://production.example.test"

# Off by default; on here so the plan shows the approval rule too.
manage_github_environment_protection = true
github_reviewer_user_ids             = [1]
