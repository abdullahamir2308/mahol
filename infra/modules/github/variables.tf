variable "repository" {
  description = "Repository name without the owner, for example mahol."
  type        = string
}

variable "environment" {
  description = "GitHub Environment to manage: staging or production."
  type        = string
}

variable "environment_variables" {
  description = "Non-secret variables (vars.*) written to the GitHub Environment."
  type        = map(string)
  default     = {}
}

variable "environment_secrets" {
  description = "Secrets written to the GitHub Environment. Prefer leaving bootstrap tokens (Supabase access token, Vercel token) out and setting them with `gh secret set`."
  type        = map(string)
  default     = {}
  sensitive   = true
}

# Protection is OFF by default: required reviewers, wait timers and branch protection on a private
# repository need GitHub Pro (the API answers 403 on the free plan). The manual steps for when Pro
# is enabled are in docs/runbooks/deploy.md.
variable "manage_environment_protection" {
  description = "Manage required reviewers on the environment. Needs GitHub Pro for a private repository."
  type        = bool
  default     = false
}

variable "reviewer_user_ids" {
  description = "Numeric GitHub user ids that must approve deployments to this environment."
  type        = list(number)
  default     = []
}

variable "manage_branch_protection" {
  description = "Manage branch protection on the default branch. Needs GitHub Pro for a private repository. Set in ONE root only (staging)."
  type        = bool
  default     = false
}

variable "branch" {
  description = "Branch to protect."
  type        = string
  default     = "main"
}

variable "required_status_checks" {
  description = "Status checks that must pass before merging. `CI passed` is the aggregate job in ci.yml."
  type        = list(string)
  default     = ["CI passed"]
}

variable "required_approving_review_count" {
  description = "Approvals needed on a PR. With a single maintainer, 0 keeps PRs mergeable by the author; CODEOWNERS still routes review."
  type        = number
  default     = 0
}

variable "require_code_owner_reviews" {
  description = "Require approval from CODEOWNERS (migrations, infra, .github). The PR author cannot approve their own PR, so enable this once a second reviewer exists."
  type        = bool
  default     = false
}

variable "enforce_admins" {
  description = "Apply the rules to administrators too."
  type        = bool
  default     = false
}
