provider "supabase" {
  access_token = var.supabase_access_token
}

provider "vercel" {
  api_token = var.vercel_api_token
  team      = var.vercel_team
}

provider "betteruptime" {
  api_token = var.betterstack_api_token
}

provider "github" {
  owner = var.github_owner
  token = var.github_token
}
