# One Vercel project serves both environments (docs/ops.md §11.1):
#   staging    -> a Vercel custom environment named "staging" (+ the Preview environment, which also
#                 points at the staging database, docs/00-overview.md §3.6)
#   production -> the Production environment
# Production deploys come only from release.yml, never from a Git push, so Git-triggered builds of
# `main` are switched off with ignore_command. Pull requests still get preview deployments.

locals {
  project_id = var.create_project ? vercel_project.this[0].id : var.project_id
  is_staging = var.environment == "staging"

  staging_environment_id = one(vercel_custom_environment.staging[*].id)

  # Where each variable is written: "staging" is the custom environment, "preview" and "production"
  # are Vercel's built-in targets. Resources key (for_each) on these static names because the
  # custom environment id is only known after apply.
  scopes = local.is_staging ? ["staging", "preview"] : ["production"]

  plain_vars = {
    for pair in setproduct(local.scopes, keys(var.env_vars)) :
    "${pair[0]}/${pair[1]}" => { scope = pair[0], key = pair[1] }
  }
  secret_vars = {
    for pair in setproduct(local.scopes, nonsensitive(keys(var.secret_env_vars))) :
    "${pair[0]}/${pair[1]}" => { scope = pair[0], key = pair[1] }
  }
}

resource "vercel_project" "this" {
  count = var.create_project ? 1 : 0

  name           = var.project_name
  framework      = "nextjs"
  root_directory = var.root_directory

  git_repository = {
    type              = "github"
    repo              = var.git_repository
    production_branch = "main"
  }

  resource_config = {
    function_default_regions = [var.function_region]
  }

  # Exit 0 = skip the build. Skips pushes to main (staging and production are deployed by
  # deploy-staging.yml and release.yml); every other branch (PR previews) builds.
  ignore_command = "[ \"$VERCEL_GIT_COMMIT_REF\" = \"main\" ]"
}

resource "vercel_custom_environment" "staging" {
  count = local.is_staging ? 1 : 0

  project_id  = local.project_id
  name        = "staging"
  description = "Staging: deployed from main by deploy-staging.yml, uses the mahol-staging Supabase project."
}

resource "vercel_project_environment_variable" "plain" {
  for_each = local.plain_vars

  project_id             = local.project_id
  key                    = each.value.key
  value                  = var.env_vars[each.value.key]
  sensitive              = false
  target                 = each.value.scope == "staging" ? null : [each.value.scope]
  custom_environment_ids = each.value.scope == "staging" ? [local.staging_environment_id] : null
}

resource "vercel_project_environment_variable" "secret" {
  for_each = local.secret_vars

  project_id             = local.project_id
  key                    = each.value.key
  value                  = var.secret_env_vars[each.value.key]
  sensitive              = true
  target                 = each.value.scope == "staging" ? null : [each.value.scope]
  custom_environment_ids = each.value.scope == "staging" ? [local.staging_environment_id] : null
}

resource "vercel_project_domain" "this" {
  count = var.domain == null ? 0 : 1

  project_id            = local.project_id
  domain                = var.domain
  custom_environment_id = local.staging_environment_id
}
