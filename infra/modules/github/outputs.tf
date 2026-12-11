output "environment" {
  description = "Name of the managed GitHub Environment."
  value       = github_repository_environment.this.environment
}
