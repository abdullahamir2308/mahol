output "project_ref" {
  description = "Project reference (the subdomain id). Used by `supabase link` and CI."
  value       = supabase_project.this.id
}

output "api_url" {
  description = "Supabase API URL for NEXT_PUBLIC_SUPABASE_URL."
  value       = "https://${supabase_project.this.id}.supabase.co"
}
