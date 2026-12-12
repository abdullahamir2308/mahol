terraform {
  required_version = ">= 1.9.0"

  required_providers {
    # Pinned to a minor: this provider ships breaking changes between 0.x minors.
    sentry = {
      source  = "jianyuan/sentry"
      version = "~> 0.18.0"
    }
  }

  # State lives in HCP Terraform, workspace "mahol-sentry" (docs/ops.md §11.1). Commented out until the
  # HCP organization exists, like the environment roots: with a `cloud` block `terraform init` needs
  # credentials. To enable: replace the organization, uncomment, run `terraform login` (it opens its
  # own prompt; never paste a token into chat), then `terraform init`.
  #
  # cloud {
  #   organization = "<hcp-organization>"
  #
  #   workspaces {
  #     name = "mahol-sentry"
  #   }
  # }
}
