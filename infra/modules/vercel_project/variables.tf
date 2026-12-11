variable "environment" {
  description = "Which environment this module call configures. Staging also owns the project itself (create_project = true); production attaches to it."
  type        = string

  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be staging or production."
  }
}

variable "create_project" {
  description = "Create the single shared Vercel project (staging root) or attach to an existing one (production root)."
  type        = bool
}

variable "project_id" {
  description = "Existing Vercel project id. Required when create_project = false (the staging root outputs it)."
  type        = string
  default     = null

  validation {
    condition     = var.create_project || var.project_id != null
    error_message = "project_id is required when create_project is false."
  }
}

variable "project_name" {
  description = "Vercel project name (used only when create_project = true)."
  type        = string
  default     = "mahol"
}

variable "git_repository" {
  description = "owner/name of the GitHub repository linked to the project (used only when create_project = true)."
  type        = string
  default     = null
}

variable "root_directory" {
  description = "Directory of the Next.js app inside the monorepo."
  type        = string
  default     = "apps/web"
}

variable "function_region" {
  description = "Serverless function region. bom1 = Mumbai (docs/ops.md §11.1)."
  type        = string
  default     = "bom1"
}

variable "domain" {
  description = "Domain served by this environment (for example staging.example.com). Null until the domain exists."
  type        = string
  default     = null
}

variable "env_vars" {
  description = "Plain environment variables for this environment (NEXT_PUBLIC_*, URLs)."
  type        = map(string)
  default     = {}
}

variable "secret_env_vars" {
  description = "Secret environment variables for this environment. Stored in Vercel as sensitive (write-only)."
  type        = map(string)
  default     = {}
  sensitive   = true
}
