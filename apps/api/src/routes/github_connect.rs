use std::time::Duration;

use axum::extract::Query;
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

use crate::error::AppError;
use crate::extractors::AuthUser;

#[derive(Debug, Serialize)]
pub struct GithubAuthorizeResponse {
    pub oauth_configured: bool,
    pub redirect_url: Option<String>,
    pub message: String,
}

#[derive(Debug, Deserialize)]
pub struct GithubExchangeRequest {
    pub code: String,
}

#[derive(Debug, Deserialize)]
pub struct ListGithubReposRequest {
    pub username: Option<String>,
    pub access_token: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct GithubRepoItem {
    pub full_name: String,
    pub name: String,
    pub private: bool,
    pub language: Option<String>,
    pub description: Option<String>,
    pub updated_at: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct GithubReposResponse {
    pub login: String,
    pub repos: Vec<GithubRepoItem>,
    pub access_token: Option<String>,
}

fn pct_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => {
                use std::fmt::Write;
                let _ = write!(&mut out, "%{b:02X}");
            }
        }
    }
    out
}

fn parse_repos(val: &Value) -> Vec<GithubRepoItem> {
    val.as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|r| {
                    let full_name = r.get("full_name")?.as_str()?.to_string();
                    let name = r.get("name")?.as_str()?.to_string();
                    Some(GithubRepoItem {
                        full_name,
                        name,
                        private: r.get("private").and_then(|v| v.as_bool()).unwrap_or(false),
                        language: r.get("language").and_then(|v| v.as_str()).map(ToOwned::to_owned),
                        description: r
                            .get("description")
                            .and_then(|v| v.as_str())
                            .map(ToOwned::to_owned),
                        updated_at: r
                            .get("updated_at")
                            .and_then(|v| v.as_str())
                            .map(ToOwned::to_owned),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

#[derive(Debug, Deserialize)]
pub struct AuthorizeQuery {
    pub redirect_uri: Option<String>,
}

pub async fn github_authorize(
    _auth: AuthUser,
    Query(q): Query<AuthorizeQuery>,
) -> Result<Json<GithubAuthorizeResponse>, AppError> {
    let client_id = std::env::var("GITHUB_CLIENT_ID")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let Some(cid) = client_id else {
        return Ok(Json(GithubAuthorizeResponse {
            oauth_configured: false,
            redirect_url: None,
            message: "Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in C:\\ModuIQ\\.env to enable 1-click GitHub OAuth sign-in. You can also load public repos by username below.".to_string(),
        }));
    };

    let app_origin = std::env::var("NEXT_PUBLIC_APP_URL")
        .unwrap_or_else(|_| "http://localhost:3000".to_string());
    let callback = q
        .redirect_uri
        .filter(|s| s.starts_with("http://localhost:") || s.starts_with("https://"))
        .unwrap_or_else(|| format!("{}/onboarding/github", app_origin.trim_end_matches('/')));
    let state = Uuid::new_v4().simple().to_string();

    let url = format!(
        "https://github.com/login/oauth/authorize?client_id={}&redirect_uri={}&scope={}&state={}",
        pct_encode(&cid),
        pct_encode(&callback),
        pct_encode("read:user repo"),
        pct_encode(&state)
    );

    Ok(Json(GithubAuthorizeResponse {
        oauth_configured: true,
        redirect_url: Some(url),
        message: "Redirecting to GitHub to authorize repository access.".to_string(),
    }))
}

pub async fn github_exchange(
    _auth: AuthUser,
    Json(req): Json<GithubExchangeRequest>,
) -> Result<Json<GithubReposResponse>, AppError> {
    let code = req.code.trim();
    if code.is_empty() {
        return Err(AppError::bad_request("Missing GitHub authorization code."));
    }
    let client_id = std::env::var("GITHUB_CLIENT_ID")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::bad_request("GITHUB_CLIENT_ID is not configured on the server."))?;
    let client_secret = std::env::var("GITHUB_CLIENT_SECRET")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            AppError::bad_request("GITHUB_CLIENT_SECRET is not configured on the server.")
        })?;

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent("ModuIQ-GitHubConnect/1.0")
        .build()
        .map_err(|_| AppError::internal())?;

    let token_res = client
        .post("https://github.com/login/oauth/access_token")
        .header("Accept", "application/json")
        .json(&serde_json::json!({
            "client_id": client_id,
            "client_secret": client_secret,
            "code": code
        }))
        .send()
        .await
        .map_err(|_| AppError::bad_request("Failed to contact GitHub OAuth."))?;

    let token_json: Value = token_res
        .json()
        .await
        .map_err(|_| AppError::bad_request("Invalid OAuth response from GitHub."))?;
    let access_token = token_json
        .get("access_token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| AppError::bad_request("GitHub did not return an access token."))?
        .to_string();

    fetch_repos_with_token(&client, &access_token).await
}

async fn fetch_repos_with_token(
    client: &reqwest::Client,
    token: &str,
) -> Result<Json<GithubReposResponse>, AppError> {
    let user_res = client
        .get("https://api.github.com/user")
        .header("Accept", "application/vnd.github+json")
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| AppError::bad_request("Failed to read GitHub profile."))?;
    if !user_res.status().is_success() {
        return Err(AppError::bad_request("Invalid or expired GitHub token."));
    }
    let user_json: Value = user_res.json().await.map_err(|_| AppError::internal())?;
    let login = user_json
        .get("login")
        .and_then(|v| v.as_str())
        .unwrap_or("github-user")
        .to_string();

    let repos_res = client
        .get("https://api.github.com/user/repos?per_page=50&sort=updated&affiliation=owner,collaborator,organization_member")
        .header("Accept", "application/vnd.github+json")
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| AppError::bad_request("Failed to list GitHub repositories."))?;
    let repos_json: Value = repos_res.json().await.map_err(|_| AppError::internal())?;

    Ok(Json(GithubReposResponse {
        login,
        repos: parse_repos(&repos_json),
        access_token: Some(token.to_string()),
    }))
}

pub async fn list_github_repos(
    _auth: AuthUser,
    Json(req): Json<ListGithubReposRequest>,
) -> Result<Json<GithubReposResponse>, AppError> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent("ModuIQ-GitHubConnect/1.0")
        .build()
        .map_err(|_| AppError::internal())?;

    if let Some(tok) = req
        .access_token
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return fetch_repos_with_token(&client, tok).await;
    }

    let username = req
        .username
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::bad_request("Enter a GitHub username."))?;
    if !username
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(AppError::bad_request("Invalid GitHub username."));
    }

    let url = format!("https://api.github.com/users/{username}/repos?per_page=50&sort=updated");
    let res = client
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|_| AppError::bad_request("Failed to contact GitHub API."))?;
    if !res.status().is_success() {
        return Err(AppError::bad_request("GitHub user not found or rate-limited."));
    }
    let val: Value = res.json().await.map_err(|_| AppError::internal())?;

    Ok(Json(GithubReposResponse {
        login: username.to_string(),
        repos: parse_repos(&val),
        access_token: None,
    }))
}
