output "health_monitor_id" {
  description = "Better Stack monitor id for /api/health."
  value       = betteruptime_monitor.this["health"].id
}

output "health_url" {
  description = "The URL being monitored for health."
  value       = betteruptime_monitor.this["health"].url
}

output "monitor_urls" {
  description = "Every Better Stack monitor of this environment: name to URL."
  value       = { for name, monitor in betteruptime_monitor.this : name => monitor.url }
}

output "plan_page_monitored" {
  description = "False until plan_page_path is set; the plan page monitor does not exist without it."
  value       = contains(keys(betteruptime_monitor.this), "plan_page")
}
