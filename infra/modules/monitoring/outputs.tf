output "health_monitor_id" {
  description = "Better Stack monitor id for /api/health."
  value       = betteruptime_monitor.health.id
}

output "health_url" {
  description = "The URL being monitored."
  value       = betteruptime_monitor.health.url
}
