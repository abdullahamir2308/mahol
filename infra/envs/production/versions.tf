terraform {
  required_version = ">= 1.9.0"

  required_providers {
    supabase = {
      source  = "supabase/supabase"
      version = "~> 1.12"
    }
    vercel = {
      source  = "vercel/vercel"
      version = "~> 5.31"
    }
    betteruptime = {
      source  = "BetterStackHQ/better-uptime"
      version = "~> 0.22"
    }
    github = {
      source  = "integrations/github"
      version = "~> 6.13"
    }
  }

  # State lives in HCP Terraform (docs/ops.md §11.1), workspace "mahol-production". Left commented
  # until the HCP organization exists: with a `cloud` block, `terraform init` needs credentials, and
  # CI validates with `terraform init -backend=false`. To enable: replace the organization, uncomment,
  # run `terraform login` (it opens its own prompt; never paste a token into chat), then `terraform init`.
  #
  # cloud {
  #   organization = "<hcp-organization>"
  #
  #   workspaces {
  #     name = "mahol-production"
  #   }
  # }
}
