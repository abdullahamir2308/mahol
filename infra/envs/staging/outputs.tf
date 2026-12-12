output "supabase_project_ref" {
  description = "Staging project ref (SUPABASE_PROJECT_REF in the staging GitHub environment)."
  value       = module.supabase.project_ref
}

output "vercel_project_id" {
  description = "Vercel project id. Set it as the `vercel_project_id` variable of the production workspace."
  value       = module.vercel.project_id
}

output "health_monitor_id" {
  description = "Better Stack monitor for staging /api/health."
  value       = module.monitoring.health_monitor_id
}

output "monitor_urls" {
  description = "Better Stack monitors of staging (name to URL). plan_page appears once canary_plan_id is set."
  value       = module.monitoring.monitor_urls
}
