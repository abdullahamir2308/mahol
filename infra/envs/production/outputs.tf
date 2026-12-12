output "supabase_project_ref" {
  description = "Production project ref (SUPABASE_PROJECT_REF in the production GitHub environment)."
  value       = module.supabase.project_ref
}

output "health_monitor_id" {
  description = "Better Stack monitor for production /api/health."
  value       = module.monitoring.health_monitor_id
}

output "monitor_urls" {
  description = "Better Stack monitors of production (name to URL). plan_page appears once canary_plan_id is set."
  value       = module.monitoring.monitor_urls
}
