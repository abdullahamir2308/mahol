output "project_id" {
  description = "Vercel project id. The production root takes this as input; CI uses it as VERCEL_PROJECT_ID."
  value       = local.project_id
}
