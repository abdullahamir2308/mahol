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
}
