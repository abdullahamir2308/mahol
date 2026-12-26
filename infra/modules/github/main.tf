resource "github_repository_environment" "this" {
  repository  = var.repository
  environment = var.environment

  dynamic "reviewers" {
    for_each = var.manage_environment_protection && length(var.reviewer_user_ids) > 0 ? [1] : []
    content {
      users = var.reviewer_user_ids
    }
  }

  dynamic "deployment_branch_policy" {
    for_each = length(var.deployment_branches) > 0 ? [1] : []
    content {
      protected_branches     = false
      custom_branch_policies = true
    }
  }
}

resource "github_repository_environment_deployment_policy" "this" {
  for_each = toset(var.deployment_branches)

  repository     = var.repository
  environment    = github_repository_environment.this.environment
  branch_pattern = each.value
}

resource "github_actions_environment_variable" "this" {
  for_each = var.environment_variables

  repository    = var.repository
  environment   = github_repository_environment.this.environment
  variable_name = each.key
  value         = each.value
}

resource "github_actions_environment_secret" "this" {
  for_each = nonsensitive(toset(keys(var.environment_secrets)))

  repository  = var.repository
  environment = github_repository_environment.this.environment
  secret_name = each.key
  value       = var.environment_secrets[each.key]
}

resource "github_branch_protection" "default" {
  count = var.manage_branch_protection ? 1 : 0

  repository_id  = var.repository # the provider accepts the repository name here
  pattern        = var.branch
  enforce_admins = var.enforce_admins

  allows_deletions        = false
  allows_force_pushes     = false
  required_linear_history = true

  required_status_checks {
    strict   = true
    contexts = var.required_status_checks
  }

  required_pull_request_reviews {
    required_approving_review_count = var.required_approving_review_count
    require_code_owner_reviews      = var.require_code_owner_reviews
    dismiss_stale_reviews           = true
  }
}
