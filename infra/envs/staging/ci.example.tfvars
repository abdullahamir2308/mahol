# DUMMY values so CI can run `terraform plan` without any account (.github/workflows/infra.yml).
# Nothing here is real or secret. Real values live in the HCP Terraform workspace.
supabase_access_token      = "dummy-supabase-access-token"
vercel_api_token           = "0123456789abcdef01234567" # the provider checks the format: 24 hex characters
betterstack_api_token      = "dummy-betterstack-token"
github_token               = "" # empty = anonymous client, enough to plan without credentials
supabase_organization_id   = "dummy-org"
supabase_database_password = "dummy-database-password"
supabase_publishable_key   = "dummy-publishable-key"
supabase_anon_key          = "dummy-anon-key"
supabase_service_role_key  = "dummy-service-role-key"
supabase_secret_key        = "dummy-secret-key"
base_url                   = "https://staging.example.test"
domain                     = "staging.example.test"
canary_plan_id             = "00000000-0000-0000-0000-000000000000" # exercises the plan page monitor
turnstile_site_key         = "dummy-turnstile-site-key"
turnstile_secret_key       = "dummy-turnstile-secret-key"
log_hash_salt              = "dummy-salt"
