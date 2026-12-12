terraform {
  required_version = ">= 1.9.0"

  required_providers {
    # Pinned to a minor: this provider ships breaking changes between 0.x minors.
    sentry = {
      source  = "jianyuan/sentry"
      version = "~> 0.18.0"
    }
  }
}
