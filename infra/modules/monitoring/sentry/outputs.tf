output "alert_names" {
  description = "Names of the Sentry alert rules created."
  value       = [sentry_alert.error_spike.name, sentry_alert.error_rate.name]
}
