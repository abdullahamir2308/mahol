output "project_ref" {
  description = "Project reference (the subdomain id). Used by `supabase link` and CI."
  value       = supabase_project.this.id
}

output "api_url" {
  description = "Supabase API URL for NEXT_PUBLIC_SUPABASE_URL."
  value       = "https://${supabase_project.this.id}.supabase.co"
}

output "auth_settings_review" {
  description = "The Auth settings without their secrets. The plan hides the whole `auth` value because it contains some, so read them here."
  value = nonsensitive({
    for key, value in local.auth_settings : key => tostring(value)
    if !can(regex("secret|token", key))
  })
}
