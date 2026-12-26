output "project_id" {
  description = "Vercel project id: VERCEL_PROJECT_ID in this environment's GitHub Environment."
  value       = vercel_project.this.id
}
