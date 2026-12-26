variable "project_name" {
  description = "Vercel project name: mahol-staging or mahol."
  type        = string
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
  description = "Domain served by this environment (for example example.com). Null until the domain exists."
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
