output "alert_names" {
  description = "Sentry alert rules managed here, per environment."
  value = {
    staging    = module.staging.alert_names
    production = module.production.alert_names
  }
}
