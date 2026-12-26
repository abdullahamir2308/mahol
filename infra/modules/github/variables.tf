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

# Protection is OFF by default. The repository is public, so required reviewers and branch protection are
# free (checked 2026-12-26); on a private repository both need GitHub Pro. docs/runbooks/deploy.md.
variable "manage_environment_protection" {
  description = "Manage required reviewers on the environment. Free for a public repository."
  type        = bool
  default     = false
}

variable "reviewer_user_ids" {
  description = "Numeric GitHub user ids that must approve deployments to this environment."
  type        = list(number)
  default     = []
}

variable "deployment_branches" {
  description = "Branches that may use this environment and its secrets. Empty: every branch."
  type        = list(string)
  default     = []
}

variable "manage_branch_protection" {
  description = "Manage branch protection on the default branch. Free for a public repository. Set in ONE root only (staging)."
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
