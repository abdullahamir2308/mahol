resource "supabase_project" "this" {
  organization_id   = var.organization_id
  name              = var.name
  region            = var.region
  instance_size     = var.instance_size
  database_password = var.database_password

  lifecycle {
    # The password is chosen once. Rotate it in the dashboard, then update the workspace variable.
    ignore_changes = [database_password]
  }
}

locals {
  # Keys follow the Supabase Management API (UpdateAuthConfigBody, PostgREST config). They are only
  # validated by the API, so the first apply of a new key is the real test (infra/README.md).
  auth_settings = merge(
    {
      site_url               = var.site_url
      uri_allow_list         = join(",", var.additional_redirect_urls)
      disable_signup         = var.disable_signup
      external_phone_enabled = var.twilio_verify != null || var.test_otp != null
    },
    var.twilio_verify == null ? {} : {
      sms_provider                          = "twilio_verify"
      sms_twilio_verify_account_sid         = var.twilio_verify.account_sid
      sms_twilio_verify_auth_token          = var.twilio_verify.auth_token
      sms_twilio_verify_message_service_sid = var.twilio_verify.message_service_sid
    },
    var.test_otp == null ? {} : {
      sms_test_otp = var.test_otp
    },
    # Before User Created hook (docs/runbooks/deploy.md, "Auth hooks"): phone country and invite-only
    # gate. The function comes from a migration, so apply this after the first `db push`. The Send
    # SMS hook is deliberately not set: a Postgres Send SMS hook cannot deliver SMS on hosted projects.
    var.before_user_created_hook ? {
      hook_before_user_created_enabled = true
      hook_before_user_created_uri     = "pg-functions://postgres/private/hook_before_user_created"
    } : {},
  )

  # Expose only `public` over the Data API; private schemas (meeting points, moderation) stay hidden.
  api_settings = {
    db_schema            = "public"
    db_extra_search_path = "public,extensions"
    max_rows             = 1000
  }
}

resource "supabase_settings" "this" {
  count = var.manage_settings ? 1 : 0

  project_ref = supabase_project.this.id
  api         = jsonencode(local.api_settings)
  auth        = jsonencode(local.auth_settings)

  lifecycle {
    precondition {
      # Allow-list: test OTPs only on a project whose name contains "staging".
      condition     = var.test_otp == null || can(regex("(?i)staging", var.name))
      error_message = "test_otp is staging only (docs/00-overview.md §3.6): allowed only when the project name contains \"staging\"."
    }
  }
}
