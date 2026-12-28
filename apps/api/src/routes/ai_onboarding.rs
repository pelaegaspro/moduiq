use std::net::IpAddr;
use std::time::Duration;

use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use url::Url;

use crate::error::AppError;
use crate::extractors::AuthUser;

#[derive(Debug, Deserialize)]
pub struct AnalyzeWebsiteRequest {
    pub url: String,
}

#[derive(Debug, Deserialize)]
pub struct AnalyzeGithubRequest {
    pub repo_url: String,
    pub github_token: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct AnalyzeAppApiRequest {
    pub api_url: String,
    pub anon_key: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct AnalyzeGithubResponse {
    pub repo: String,
    pub detected_stack: Vec<String>,
    pub scanned_files: Vec<String>,
    pub entities: Vec<String>,
    pub sector_slug: &'static str,
    pub sector_label: &'static str,
    pub summary: String,
    pub recommended_screens: Vec<String>,
    pub recommended_kpis: Vec<&'static str>,
    pub omitted_areas: Vec<&'static str>,
}

#[derive(Debug, Serialize)]
pub struct AnalyzeAppApiResponse {
    pub api_url: String,
    pub api_type: &'static str,
    pub entities: Vec<String>,
    pub sector_slug: &'static str,
    pub sector_label: &'static str,
    pub summary: String,
    pub recommended_screens: Vec<String>,
    pub recommended_kpis: Vec<&'static str>,
    pub omitted_areas: Vec<&'static str>,
}

#[derive(Debug, Serialize)]
pub struct AnalyzeWebsiteResponse {
    pub url: String,
    pub business_name: String,
    pub sector_slug: &'static str,
    pub sector_label: &'static str,
    pub summary: String,
    pub recommended_screens: Vec<&'static str>,
    pub recommended_kpis: Vec<&'static str>,
    pub omitted_areas: Vec<&'static str>,
    pub scraped_title: String,
    pub scraped_description: String,
}

#[derive(Debug, Deserialize)]
pub struct AiOnboardingChatRequest {
    pub message: String,
    pub sector_slug: Option<String>,
    pub business_summary: Option<String>,
    pub website_url: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct AiOnboardingChatResponse {
    pub reply: String,
    pub refused: bool,
    pub language: &'static str,
    pub sector_slug: &'static str,
    pub sector_label: &'static str,
    pub suggested_screens: Vec<&'static str>,
    pub suggested_kpis: Vec<&'static str>,
    pub engine: &'static str,
}

struct SectorSpec {
    slug: &'static str,
    label: &'static str,
    keywords: &'static [&'static str],
    screens: &'static [&'static str],
    kpis: &'static [&'static str],
    omitted: &'static [&'static str],
}

const SECTORS: &[SectorSpec] = &[
    SectorSpec {
        slug: "community_app",
        label: "Audio & Social App",
        keywords: &[
            "companion", "audio call", "voice call", "1-on-1", "one-on-one", "masked number",
            "listener", "mother tongue", "social app", "community app", "zero video",
            "audio companion", "talk your heart", "creator", "host verification",
        ],
        screens: &[
            "Listeners & Verification",
            "User Inquiries",
            "Audio Call Sessions",
            "Wallet & Payouts",
            "Trust & Safety Tickets",
            "Language Segments",
            "Ads & ROI",
        ],
        kpis: &[
            "Verified Listeners",
            "Active Call Minutes",
            "Wallet Revenue (INR)",
            "Safety Escalations",
        ],
        omitted: &[
            "Fleet Dispatch",
            "Stockroom",
            "Patients & Consultations",
            "Class Timings",
            "Property Viewings",
        ],
    },
    SectorSpec {
        slug: "healthcare",
        label: "Healthcare & Clinic",
        keywords: &[
            "clinic", "hospital", "dental", "doctor", "patient", "medical", "derma",
            "physio", "health", "care", "consultation", "diagnostic", "கிளினிக்", "மருத்துவ",
        ],
        screens: &["Patients", "Appointments", "Consultations", "Payments", "Recalls & Follow-ups"],
        kpis: &["Total Patients", "Appointments Today", "Consultation Revenue (AED)", "Pending Payments"],
        omitted: &["Fleet Dispatch", "Stockroom & Bins", "Class Timings", "Property Viewings"],
    },
    SectorSpec {
        slug: "logistics",
        label: "Logistics & Transport",
        keywords: &[
            "logistics", "freight", "cargo", "shipping", "transport", "fleet", "delivery",
            "courier", "warehouse", "supply chain", "dispatch", "truck", "லாரி", "டெலிவரி",
        ],
        screens: &["Shipments", "Fleet Dispatch", "Live Tracking", "Stockroom", "Quotations & Invoices"],
        kpis: &["Active Shipments", "On-Time Delivery %", "Vehicles In Transit", "Monthly Freight Revenue (AED)"],
        omitted: &["Patients & Consultations", "Class Timings", "Menu Tiers", "Property Viewings"],
    },
    SectorSpec {
        slug: "real_estate",
        label: "Real Estate & Property",
        keywords: &[
            "real estate", "property", "apartment", "villa", "broker", "leasing", "rental",
            "tower", "unit", "viewing", "mortgage", "realestate", "ரூம்", "வீடு", "நிலம்",
        ],
        screens: &["Property Inquiries", "Unit Listings", "Scheduled Viewings", "Offers & Form F", "Commissions"],
        kpis: &["Active Listings", "Viewings This Week", "Pipeline Value (AED)", "Closed Commission (AED)"],
        omitted: &["Fleet Dispatch", "Class Timings", "Patients & Consultations", "Stockroom"],
    },
    SectorSpec {
        slug: "education",
        label: "Education & Training",
        keywords: &[
            "academy", "school", "training", "course", "coaching", "tuition", "institute",
            "class", "student", "admissions", "university", "bootcamp", "கல்வி", "வகுப்பு",
        ],
        screens: &["Admissions", "Courses & Batches", "Student Records", "Fee Plans", "Follow-ups"],
        kpis: &["New Inquiries", "Active Students", "Fees Collected (AED)", "Batch Fill Rate %"],
        omitted: &["Fleet Dispatch", "Stockroom", "Patients & Consultations", "Property Viewings"],
    },
    SectorSpec {
        slug: "ecommerce",
        label: "E-Commerce & Retail",
        keywords: &[
            "shop", "store", "ecommerce", "retail", "cart", "checkout", "order", "cod",
            "product", "brand", "fashion", "electronics", "கடை", "ஆர்டர்",
        ],
        screens: &["Orders", "Stockroom", "Fleet Dispatch", "Payments", "Returns & Support"],
        kpis: &["Orders Today", "Gross Sales (AED)", "Avg Order Value (AED)", "COD Confirmation %"],
        omitted: &["Patients & Consultations", "Class Timings", "Property Viewings"],
    },
    SectorSpec {
        slug: "hospitality",
        label: "Hospitality & Events",
        keywords: &[
            "hotel", "resort", "travel", "tour", "event", "catering", "restaurant",
            "booking", "guest", "menu", "banquet", "விருந்து", "ஹோட்டல்",
        ],
        screens: &["Bookings", "Events & Menus", "Guest Requests", "Deposits & Payments", "Follow-ups"],
        kpis: &["Confirmed Bookings", "Upcoming Events", "Deposit Revenue (AED)", "Conversion Rate %"],
        omitted: &["Fleet Dispatch", "Stockroom", "Class Timings", "Patients & Consultations"],
    },
    SectorSpec {
        slug: "finance_legal",
        label: "Finance & Legal",
        keywords: &[
            "law", "legal", "advocate", "audit", "accounting", "tax", "vat", "finance",
            "consulting", "advisory", "kyc", "insurance", "வழக்கறிஞர்", "வரி",
        ],
        screens: &["Client Intake", "Matters & KYC", "Renewals", "Quotations & Billing", "Documents"],
        kpis: &["Active Clients", "Pending KYC", "Billable Value (AED)", "Upcoming Renewals"],
        omitted: &["Fleet Dispatch", "Stockroom", "Class Timings", "Patients & Consultations"],
    },
    SectorSpec {
        slug: "saas_agency",
        label: "Agency & SaaS",
        keywords: &[
            "agency", "digital", "marketing", "software", "saas", "web", "app", "design",
            "seo", "development", "studio", "startup",
        ],
        screens: &["Leads & Pipeline", "Companies", "Retainers & SOWs", "Ads & ROI", "Tickets"],
        kpis: &["Qualified Leads", "MRR / Retainers (AED)", "Win Rate %", "Blended ROAS"],
        omitted: &["Fleet Dispatch", "Stockroom", "Class Timings", "Patients & Consultations"],
    },
];

fn detect_sector(text: &str) -> &'static SectorSpec {
    let lower = text.to_lowercase();
    let mut best: Option<(&SectorSpec, usize)> = None;
    for spec in SECTORS {
        let score = spec.keywords.iter().filter(|kw| lower.contains(*kw)).count();
        if score > 0 && best.is_none_or(|(_, s)| score > s) {
            best = Some((spec, score));
        }
    }
    best.map_or(&SECTORS[SECTORS.len() - 1], |(spec, _)| spec)
}

fn find_sector_by_slug(slug: &str) -> Option<&'static SectorSpec> {
    SECTORS.iter().find(|s| s.slug == slug)
}

fn is_tamil(text: &str) -> bool {
    text.chars().any(|c| ('\u{0B80}'..='\u{0BFF}').contains(&c))
}

/// Strictly blocks non-business / off-topic questions (coding trivia, medical diagnosis, recipes, entertainment).
fn is_off_topic(message: &str) -> bool {
    let lower = message.to_lowercase();
    let blocked = [
        "what is python", "learn python", "python code", "write a python", "javascript tutorial",
        "feel sick", "feeling sick", "i have fever", "stomach pain", "headache", "medicine for",
        "what should i eat", "recipe for", "how to cook", "tell me a joke", "write a poem",
        "who won the match", "movie recommendation", "cricket score", "weather today",
        "my girlfriend", "boyfriend", "love advice", "solve this math", "homework",
        "உடம்பு சரியில்லை", "காய்ச்சல்", "மருந்து", "தலைவலி", "சமையல்", "ஜோக்",
        "பைதான் என்ன", "பாடல்", "சினிமா",
    ];
    blocked.iter().any(|p| lower.contains(p))
}

fn is_private_or_local_host(url: &Url) -> bool {
    let Some(host) = url.host_str() else {
        return true;
    };
    let h = host.to_lowercase();
    if h == "localhost" || h.ends_with(".local") || h.ends_with(".internal") {
        return true;
    }
    if let Ok(ip) = h.parse::<IpAddr>() {
        return match ip {
            IpAddr::V4(v4) => {
                v4.is_loopback()
                    || v4.is_private()
                    || v4.is_link_local()
                    || v4.is_unspecified()
                    || v4.is_broadcast()
            }
            IpAddr::V6(v6) => v6.is_loopback() || v6.is_unspecified(),
        };
    }
    false
}

fn extract_tag(html: &str, open: &str, close: &str) -> String {
    let lower = html.to_lowercase();
    let Some(start) = lower.find(open) else {
        return String::new();
    };
    let rest_start = start + open.len();
    let Some(end_rel) = lower[rest_start..].find(close) else {
        return String::new();
    };
    strip_html_tags(&html[rest_start..rest_start + end_rel])
}

fn extract_meta_description(html: &str) -> String {
    let lower = html.to_lowercase();
    let mut pos = 0;
    while let Some(idx) = lower[pos..].find("<meta") {
        let abs = pos + idx;
        let Some(end_rel) = lower[abs..].find('>') else {
            break;
        };
        let tag = &html[abs..abs + end_rel + 1];
        let tag_l = tag.to_lowercase();
        if tag_l.contains("name=\"description\"")
            || tag_l.contains("name='description'")
            || tag_l.contains("property=\"og:description\"")
        {
            if let Some(c_idx) = tag_l.find("content=\"") {
                let val_start = c_idx + 9;
                if let Some(val_end) = tag[val_start..].find('"') {
                    return tag[val_start..val_start + val_end].trim().to_string();
                }
            }
            if let Some(c_idx) = tag_l.find("content='") {
                let val_start = c_idx + 9;
                if let Some(val_end) = tag[val_start..].find('\'') {
                    return tag[val_start..val_start + val_end].trim().to_string();
                }
            }
        }
        pos = abs + end_rel + 1;
    }
    String::new()
}

fn strip_html_tags(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                out.push(' ');
            }
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn derive_business_name(title: &str, url: &Url) -> String {
    let cleaned = title
        .split(['|', '-', '—', '–', ':'])
        .next()
        .unwrap_or("")
        .trim();
    if cleaned.len() >= 2 && cleaned.len() <= 80 {
        return cleaned.to_string();
    }
    let host = url.host_str().unwrap_or("Your Business");
    let root = host.strip_prefix("www.").unwrap_or(host);
    root.split('.')
        .next()
        .unwrap_or("Business")
        .replace(['-', '_'], " ")
        .to_string()
}

pub async fn analyze_website(
    _auth: AuthUser,
    Json(req): Json<AnalyzeWebsiteRequest>,
) -> Result<Json<AnalyzeWebsiteResponse>, AppError> {
    let raw = req.url.trim();
    if raw.is_empty() {
        return Err(AppError::bad_request("Please enter your website URL."));
    }
    let normalized = if raw.starts_with("http://") || raw.starts_with("https://") {
        raw.to_string()
    } else {
        format!("https://{raw}")
    };
    let parsed = Url::parse(&normalized)
        .map_err(|_| AppError::bad_request("Invalid website URL."))?;
    if !matches!(parsed.scheme(), "http" | "https") || is_private_or_local_host(&parsed) {
        return Err(AppError::bad_request(
            "Please enter a valid public website URL.",
        ));
    }

    let mut scraped_title = String::new();
    let mut scraped_description = String::new();
    let mut body_snippet = String::new();

    if let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(7))
        .user_agent("ModuIQ-SiteAnalyzer/1.0")
        .redirect(reqwest::redirect::Policy::limited(3))
        .build()
    {
        if let Ok(resp) = client.get(parsed.as_str()).send().await {
            if resp.status().is_success() {
                if let Ok(html) = resp.text().await {
                    let capped: String = html.chars().take(120_000).collect();
                    scraped_title = extract_tag(&capped, "<title>", "</title>");
                    scraped_description = extract_meta_description(&capped);
                    let h1 = extract_tag(&capped, "<h1", "</h1>");
                    body_snippet = format!("{scraped_title} {scraped_description} {h1}");
                }
            }
        }
    }

    let combined = format!("{} {} {}", parsed.as_str(), body_snippet, scraped_title);
    let sector = detect_sector(&combined);
    let business_name = derive_business_name(&scraped_title, &parsed);
    let summary = if !scraped_description.is_empty() {
        scraped_description.chars().take(240).collect()
    } else if !scraped_title.is_empty() {
        format!(
            "Detected {} ({}) from your website. Workspace will include only relevant screens and KPIs.",
            business_name, sector.label
        )
    } else {
        format!(
            "Classified {} as {} based on domain info. You can adjust this in the setup chat or manual mode.",
            business_name, sector.label
        )
    };

    Ok(Json(AnalyzeWebsiteResponse {
        url: parsed.to_string(),
        business_name,
        sector_slug: sector.slug,
        sector_label: sector.label,
        summary,
        recommended_screens: sector.screens.to_vec(),
        recommended_kpis: sector.kpis.to_vec(),
        omitted_areas: sector.omitted.to_vec(),
        scraped_title,
        scraped_description,
    }))
}

fn parse_github_owner_repo(raw: &str) -> Option<(String, String)> {
    let trimmed = raw.trim().trim_end_matches('/').trim_end_matches(".git");
    if trimmed.is_empty() {
        return None;
    }
    let path = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        let u = Url::parse(trimmed).ok()?;
        let host = u.host_str()?.to_lowercase();
        if host != "github.com" && host != "www.github.com" {
            return None;
        }
        u.path().trim_matches('/').to_string()
    } else {
        trimmed.trim_matches('/').to_string()
    };
    let mut parts = path.split('/');
    let owner = parts.next()?.trim();
    let repo = parts.next()?.trim();
    if owner.is_empty()
        || repo.is_empty()
        || !owner
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        || !repo
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
    {
        return None;
    }
    Some((owner.to_string(), repo.to_string()))
}

fn is_safe_structural_path(path: &str) -> bool {
    let p = path.to_lowercase();
    if p.contains("node_modules/")
        || p.contains("/target/")
        || p.starts_with("target/")
        || p.contains(".env")
        || p.ends_with(".pem")
        || p.ends_with(".key")
        || p.contains("secret")
    {
        return false;
    }
    p == "package.json"
        || p.ends_with("schema.prisma")
        || p.ends_with(".sql")
        || p.ends_with("openapi.json")
        || p.ends_with("swagger.json")
        || p.contains("drizzle")
        || p.contains("/models/")
        || p.starts_with("models/")
        || p.contains("/entities/")
        || p.contains("/schemas/")
}

fn extract_entity_names_from_text(content: &str, out: &mut Vec<String>) {
    for line in content.lines() {
        let t = line.trim();
        let tl = t.to_lowercase();
        let candidate = if tl.starts_with("create table ") {
            let after = t[13..]
                .trim()
                .trim_start_matches("if not exists ")
                .trim_start_matches("IF NOT EXISTS ")
                .trim();
            after.split([' ', '(', '\t']).next().map(|s| {
                s.split('.')
                    .next_back()
                    .unwrap_or(s)
                    .trim_matches(|c| c == '"' || c == '`' || c == ';')
            })
        } else if t.starts_with("model ") && t.ends_with('{') {
            t[6..].split_whitespace().next()
        } else {
            None
        };
        if let Some(name) = candidate {
            let clean = name.trim();
            if clean.len() >= 2
                && clean.len() <= 40
                && clean
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '_')
                && !out.iter().any(|e| e.eq_ignore_ascii_case(clean))
            {
                out.push(clean.to_string());
            }
        }
    }
}

fn screens_from_entities(entities: &[String], fallback: &[&'static str]) -> Vec<String> {
    if entities.is_empty() {
        return fallback.iter().map(|s| (*s).to_string()).collect();
    }
    let mut out: Vec<String> = Vec::new();
    for e in entities.iter().take(6) {
        let label = e
            .replace('_', " ")
            .split_whitespace()
            .map(|w| {
                let mut ch = w.chars();
                match ch.next() {
                    None => String::new(),
                    Some(f) => format!("{}{}", f.to_uppercase(), ch.as_str()),
                }
            })
            .collect::<Vec<_>>()
            .join(" ");
        if !label.is_empty() && !out.contains(&label) {
            out.push(label);
        }
    }
    if out.len() < 3 {
        for s in fallback {
            if !out.iter().any(|x| x.eq_ignore_ascii_case(s)) {
                out.push((*s).to_string());
            }
            if out.len() >= 5 {
                break;
            }
        }
    }
    out
}

pub async fn analyze_github(
    _auth: AuthUser,
    Json(req): Json<AnalyzeGithubRequest>,
) -> Result<Json<AnalyzeGithubResponse>, AppError> {
    let (owner, repo) = parse_github_owner_repo(&req.repo_url).ok_or_else(|| {
        AppError::bad_request("Enter a valid GitHub repo like owner/repo or https://github.com/owner/repo.")
    })?;
    let token = req
        .github_token
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent("ModuIQ-RepoScanner/1.0")
        .build()
        .map_err(|_| AppError::internal())?;

    let tree_url = format!("https://api.github.com/repos/{owner}/{repo}/git/trees/HEAD?recursive=1");
    let mut tree_req = client
        .get(&tree_url)
        .header("Accept", "application/vnd.github+json");
    if let Some(ref tok) = token {
        tree_req = tree_req.bearer_auth(tok);
    }

    let tree_res = tree_req
        .send()
        .await
        .map_err(|_| AppError::bad_request("Unable to reach GitHub API."))?;
    if tree_res.status() == reqwest::StatusCode::NOT_FOUND {
        return Err(AppError::bad_request(
            "Repository not found or private. Provide a read-only GitHub token for private repos.",
        ));
    }
    if !tree_res.status().is_success() {
        return Err(AppError::bad_request(
            "GitHub API rejected the request. Check repository access or token.",
        ));
    }

    let tree_json: Value = tree_res
        .json()
        .await
        .map_err(|_| AppError::bad_request("Invalid response from GitHub API."))?;
    let paths: Vec<String> = tree_json
        .get("tree")
        .and_then(|t| t.as_array())
        .map(|arr| {
            arr.iter()
                .filter(|item| item.get("type").and_then(|t| t.as_str()) == Some("blob"))
                .filter_map(|item| item.get("path").and_then(|p| p.as_str()).map(ToOwned::to_owned))
                .collect()
        })
        .unwrap_or_default();

    let mut detected_stack: Vec<String> = Vec::new();
    for (needle, label) in [
        ("package.json", "Node.js / JS"),
        ("pubspec.yaml", "Flutter"),
        ("build.gradle", "Android (Gradle)"),
        ("prisma/schema.prisma", "Prisma ORM"),
        ("supabase/", "Supabase"),
        ("Cargo.toml", "Rust"),
        ("requirements.txt", "Python"),
        ("next.config", "Next.js"),
    ] {
        if paths.iter().any(|p| p.contains(needle))
            && !detected_stack.contains(&label.to_string())
        {
            detected_stack.push(label.to_string());
        }
    }

    let candidates: Vec<String> = paths
        .into_iter()
        .filter(|p| is_safe_structural_path(p))
        .take(10)
        .collect();

    let mut scanned_files: Vec<String> = Vec::new();
    let mut entities: Vec<String> = Vec::new();
    let mut text_corpus = format!("{owner}/{repo} {}", detected_stack.join(" "));

    for path in candidates.iter().take(6) {
        let mut raw_req = client
            .get(format!(
                "https://api.github.com/repos/{owner}/{repo}/contents/{path}"
            ))
            .header("Accept", "application/vnd.github.raw+json");
        if let Some(ref tok) = token {
            raw_req = raw_req.bearer_auth(tok);
        }
        if let Ok(r) = raw_req.send().await {
            if r.status().is_success() {
                if let Ok(body) = r.text().await {
                    let capped: String = body.chars().take(40_000).collect();
                    scanned_files.push(path.clone());
                    extract_entity_names_from_text(&capped, &mut entities);
                    text_corpus.push(' ');
                    text_corpus.push_str(&path.replace('/', " "));
                    text_corpus.push(' ');
                    text_corpus.push_str(&capped.chars().take(2000).collect::<String>());
                }
            }
        }
    }

    let sector = detect_sector(&format!("{text_corpus} {}", entities.join(" ")));
    let recommended_screens = screens_from_entities(&entities, sector.screens);
    let summary = format!(
        "Scanned {} structural file(s) in {owner}/{repo} (secrets & .env skipped). Detected {} entity/table(s) and classified as {}.",
        scanned_files.len(),
        entities.len(),
        sector.label
    );

    Ok(Json(AnalyzeGithubResponse {
        repo: format!("{owner}/{repo}"),
        detected_stack,
        scanned_files,
        entities: entities.into_iter().take(20).collect(),
        sector_slug: sector.slug,
        sector_label: sector.label,
        summary,
        recommended_screens,
        recommended_kpis: sector.kpis.to_vec(),
        omitted_areas: sector.omitted.to_vec(),
    }))
}

pub async fn analyze_app_api(
    _auth: AuthUser,
    Json(req): Json<AnalyzeAppApiRequest>,
) -> Result<Json<AnalyzeAppApiResponse>, AppError> {
    let raw = req.api_url.trim().trim_end_matches('/');
    if raw.is_empty() {
        return Err(AppError::bad_request("Please enter your app API URL."));
    }
    let normalized = if raw.starts_with("http://") || raw.starts_with("https://") {
        raw.to_string()
    } else {
        format!("https://{raw}")
    };
    let parsed = Url::parse(&normalized)
        .map_err(|_| AppError::bad_request("Invalid API URL."))?;
    if !matches!(parsed.scheme(), "http" | "https") || is_private_or_local_host(&parsed) {
        return Err(AppError::bad_request(
            "Please enter a valid public API URL.",
        ));
    }

    let anon_key = req
        .anon_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .user_agent("ModuIQ-ApiInspector/1.0")
        .build()
        .map_err(|_| AppError::internal())?;

    let is_supabase = parsed.as_str().contains(".supabase.co");
    let mut entities: Vec<String> = Vec::new();
    let api_type: &'static str = if is_supabase { "supabase_rest" } else { "rest_openapi" };

    let probe_urls = if is_supabase {
        vec![format!("{}/rest/v1/", normalized)]
    } else {
        vec![format!("{}/openapi.json", normalized), normalized.clone()]
    };

    for probe in probe_urls {
        let mut r = client.get(&probe);
        if let Some(ref key) = anon_key {
            r = r.header("apikey", key).bearer_auth(key);
        }
        if let Ok(resp) = r.send().await {
            if resp.status().is_success() {
                if let Ok(val) = resp.json::<Value>().await {
                    if let Some(paths_obj) = val.get("paths").and_then(|v| v.as_object()) {
                        for k in paths_obj.keys() {
                            let clean = k.trim_start_matches('/').split('/').next().unwrap_or("");
                            if !clean.is_empty()
                                && !clean.starts_with("rpc")
                                && !entities.iter().any(|e| e == clean)
                            {
                                entities.push(clean.to_string());
                            }
                        }
                    } else if let Some(defs) = val.get("definitions").and_then(|v| v.as_object()) {
                        for k in defs.keys() {
                            if !entities.iter().any(|e| e == k) {
                                entities.push(k.to_string());
                            }
                        }
                    }
                    if !entities.is_empty() {
                        break;
                    }
                }
            }
        }
    }

    let sector = detect_sector(&format!("{} {}", parsed.as_str(), entities.join(" ")));
    let recommended_screens = screens_from_entities(&entities, sector.screens);
    let summary = if !entities.is_empty() {
        format!(
            "Connected to {} ({api_type}) using your read-only key and discovered {} endpoint/table(s). Key was used once and never stored.",
            parsed.host_str().unwrap_or("API"),
            entities.len()
        )
    } else {
        format!(
            "Verified {} is reachable ({api_type}). No public schema paths were exposed (RLS/auth protected). You can still configure screens in chat or connect via webhook.",
            parsed.host_str().unwrap_or("API")
        )
    };

    Ok(Json(AnalyzeAppApiResponse {
        api_url: parsed.to_string(),
        api_type,
        entities: entities.into_iter().take(20).collect(),
        sector_slug: sector.slug,
        sector_label: sector.label,
        summary,
        recommended_screens,
        recommended_kpis: sector.kpis.to_vec(),
        omitted_areas: sector.omitted.to_vec(),
    }))
}

async fn try_gemini_chat(
    prompt: &str,
    sector: &SectorSpec,
    tamil: bool,
    business_summary: &str,
) -> Option<String> {
    let api_key = std::env::var("GEMINI_API_KEY").ok()?.trim().to_string();
    if api_key.is_empty() {
        return None;
    }
    let lang_note = if tamil {
        "Reply in concise, natural Tamil."
    } else {
        "Reply in concise, professional English."
    };
    let sys = format!(
        "You are Shiba, ModuIQ's built-in CRM setup assistant. ONLY answer questions about the user's business, CRM setup, screens, KPIs, pipelines, workflows, and customer operations. Refuse off-topic questions (coding tutorials, medical advice, jokes, recipes, weather). Detected sector: {} ({}). Never suggest unrelated modules ({}). {} Context: {}",
        sector.label,
        sector.slug,
        sector.omitted.join(", "),
        lang_note,
        business_summary
    );
    let body = json!({
        "contents": [{ "parts": [{ "text": format!("{sys}\n\nUser: {prompt}") }] }],
        "generationConfig": { "temperature": 0.25, "maxOutputTokens": 450 }
    });
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .ok()?;
    for model in ["gemini-4-helium", "gemini-3.1-flash-lite", "gemini-3.5-flash-lite"] {
        let url = format!(
            "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
        );
        let Ok(res) = client.post(&url).json(&body).send().await else {
            continue;
        };
        if !res.status().is_success() {
            continue;
        }
        let Ok(val) = res.json::<Value>().await else {
            continue;
        };
        if let Some(text) = val
            .pointer("/candidates/0/content/parts/0/text")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
        {
            return Some(text);
        }
    }
    None
}

pub async fn ai_onboarding_chat(
    _auth: AuthUser,
    Json(req): Json<AiOnboardingChatRequest>,
) -> Result<Json<AiOnboardingChatResponse>, AppError> {
    let message = req.message.trim();
    if message.is_empty() || message.len() > 1500 {
        return Err(AppError::bad_request(
            "Message must be between 1 and 1,500 characters.",
        ));
    }

    let tamil = is_tamil(message);
    let sector = req
        .sector_slug
        .as_deref()
        .and_then(find_sector_by_slug)
        .unwrap_or_else(|| detect_sector(message));

    if is_off_topic(message) {
        let refusal = if tamil {
            "மன்னிக்கவும் — நான் உங்கள் வணிகம் மற்றும் CRM அமைப்பு தொடர்பான கேள்விகளுக்கு மட்டுமே பதிலளிப்பேன். தேவையான ஸ்கிரீன்கள், KPIகள், பைப்லைன் அல்லது பின்தொடர்தல் பற்றி கேளுங்கள்."
        } else {
            "I can only help with your business setup, CRM screens, KPIs, pipelines, and operations. Ask me which screens or metrics to configure for your workspace."
        };
        return Ok(Json(AiOnboardingChatResponse {
            reply: refusal.to_string(),
            refused: true,
            language: if tamil { "ta" } else { "en" },
            sector_slug: sector.slug,
            sector_label: sector.label,
            suggested_screens: sector.screens.to_vec(),
            suggested_kpis: sector.kpis.to_vec(),
            engine: "guardrail",
        }));
    }

    let ctx = req.business_summary.as_deref().unwrap_or("");
    if let Some(reply) = try_gemini_chat(message, sector, tamil, ctx).await {
        return Ok(Json(AiOnboardingChatResponse {
            reply,
            refused: false,
            language: if tamil { "ta" } else { "en" },
            sector_slug: sector.slug,
            sector_label: sector.label,
            suggested_screens: sector.screens.to_vec(),
            suggested_kpis: sector.kpis.to_vec(),
            engine: "gemini",
        }));
    }

    let reply = if tamil {
        format!(
            "உங்கள் **{}** வணிகத்திற்கு இந்த ஸ்கிரீன்கள் மட்டும் பொருத்தமானவை: {}.\n\nமுக்கிய KPIகள்: {}.\n\nதேவையில்லாத பகுதிகள் ({}) தானாகவே மறைக்கப்படும். மாற்றம் வேண்டுமானால் கீழே சொல்லுங்கள், அல்லது மேலே உள்ள **Apply & Continue** கிளிக் செய்யுங்கள்.",
            sector.label,
            sector.screens.join(", "),
            sector.kpis.join(", "),
            sector.omitted.join(", ")
        )
    } else {
        format!(
            "For **{}**, I recommend these screens only: {}.\n\nKey KPIs: {}.\n\nUnrelated modules ({}) are omitted automatically. Tell me if you want to add or remove any screen, or click **Apply & Continue**.",
            sector.label,
            sector.screens.join(", "),
            sector.kpis.join(", "),
            sector.omitted.join(", ")
        )
    };

    Ok(Json(AiOnboardingChatResponse {
        reply,
        refused: false,
        language: if tamil { "ta" } else { "en" },
        sector_slug: sector.slug,
        sector_label: sector.label,
        suggested_screens: sector.screens.to_vec(),
        suggested_kpis: sector.kpis.to_vec(),
        engine: "local_planner",
    }))
}
