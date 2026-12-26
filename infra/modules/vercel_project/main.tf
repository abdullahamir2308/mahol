# One Vercel project per environment (docs/DECISIONS.md, 2026-12-12): `mahol-staging` and `mahol`. The
# project's Production target IS that environment, because the Hobby plan has no custom environments. There
# is no Git connection: only deploy-staging.yml and release.yml deploy, with `vercel deploy --prebuilt`.

resource "vercel_project" "this" {
  name           = var.project_name
  framework      = "nextjs"
  root_directory = var.root_directory
  node_version   = "24.x"

  # Nothing builds from Git, so a preview could only appear by accident, with this environment's values.
  preview_deployments_disabled = true

  resource_config = {
    function_default_regions = [var.function_region]
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "vercel_project_environment_variable" "plain" {
  for_each = var.env_vars

  project_id = vercel_project.this.id
  key        = each.key
  value      = each.value
  sensitive  = false
  target     = ["production"]
}

resource "vercel_project_environment_variable" "secret" {
  for_each = nonsensitive(toset(keys(var.secret_env_vars)))

  project_id = vercel_project.this.id
  key        = each.key
  value      = var.secret_env_vars[each.key]
  sensitive  = true
  target     = ["production"]
}

resource "vercel_project_domain" "this" {
  count = var.domain == null ? 0 : 1

  project_id = vercel_project.this.id
  domain     = var.domain
}
