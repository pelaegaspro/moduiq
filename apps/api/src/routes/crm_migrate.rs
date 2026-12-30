use std::time::Duration;

use axum::extract::State;
use axum::Json;
use chrono::Utc;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;

#[derive(Debug, Deserialize)]
pub struct DirectCrmMigrateRequest {
    /// One of: "hubspot" | "pipedrive" | "zoho" | "salesforce" | "airtable"
    pub provider: String,
    pub api_token: String,
    /// Optional: Zoho region ("com"|"ae"|"in"|"eu"), Salesforce instance ("myorg.my.salesforce.com"),
    /// or Airtable "<baseId>/<tableName>".
    pub target_scope: Option<String>,
    /// "contacts" | "deals" | "both" (defaults to "both")
    #[serde(default = "default_entity_mode")]
    pub entity_mode: String,
    /// "update" | "skip" (defaults to "update")
    #[serde(default = "default_duplicate_mode")]
    pub duplicate_mode: String,
    #[serde(default = "default_limit")]
    pub max_records: usize,
    #[serde(default)]
    pub dry_run: bool,
}

fn default_entity_mode() -> String {
    "both".to_string()
}

fn default_duplicate_mode() -> String {
    "update".to_string()
}

fn default_limit() -> usize {
    500
}

#[derive(Debug, Clone, Serialize)]
pub struct NormalizedCrmRecord {
    pub external_id: String,
    pub record_type: String,
    pub full_name: String,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub company_name: Option<String>,
    pub stage: String,
    pub estimated_value_aed: f64,
    pub expected_close_date: Option<String>,
    pub notes: String,
}

#[derive(Debug, Serialize)]
pub struct DirectCrmMigrateResponse {
    pub provider: String,
    pub dry_run: bool,
    pub pages_fetched: usize,
    pub fetched_count: usize,
    pub created_count: usize,
    pub updated_count: usize,
    pub skipped_count: usize,
    pub preview: Vec<NormalizedCrmRecord>,
}

fn map_stage(raw: Option<&str>) -> String {
    let s = raw.unwrap_or("").trim().to_lowercase();
    if s.contains("won") || s.contains("customer") || s.contains("closedwon") {
        "won".to_string()
    } else if s.contains("lost") || s.contains("unqualified") || s.contains("closedlost") {
        "lost".to_string()
    } else if s.contains("negotiat") || s.contains("decision") || s.contains("contract") {
        "negotiation".to_string()
    } else if s.contains("propos") || s.contains("quote") || s.contains("present") {
        "proposal".to_string()
    } else if s.contains("qualif") || s.contains("opportunity") || s.contains("contacted") {
        "qualified".to_string()
    } else {
        "new".to_string()
    }
}

fn non_empty_str(v: Option<&Value>) -> Option<String> {
    v.and_then(|x| x.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

fn phone_digits(raw: &str) -> String {
    raw.chars().filter(|c| c.is_ascii_digit()).collect()
}

async fn fetch_paginated_records(
    provider: &str,
    token: &str,
    scope: Option<&str>,
    entity_mode: &str,
    max_records: usize,
) -> Result<(Vec<NormalizedCrmRecord>, usize), AppError> {
    let client = Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| AppError::internal())?;

    let mut out = Vec::new();
    let mut pages_fetched = 0usize;
    let include_contacts = entity_mode == "contacts" || entity_mode == "both";
    let include_deals = entity_mode == "deals" || entity_mode == "both";

    match provider {
        "hubspot" => {
            if include_contacts {
                let mut after: Option<String> = None;
                while out.len() < max_records {
                    let page_size = (max_records - out.len()).min(100);
                    let mut req_builder = client
                        .get("https://api.hubapi.com/crm/v3/objects/contacts")
                        .bearer_auth(token)
                        .query(&[
                            ("limit", page_size.to_string()),
                            ("properties", "firstname,lastname,email,phone,company,lifecyclestage,hs_lead_status".to_string()),
                        ]);
                    if let Some(ref cur) = after {
                        req_builder = req_builder.query(&[("after", cur.as_str())]);
                    }
                    let res = req_builder
                        .send()
                        .await
                        .map_err(|_| AppError::bad_request("Could not reach HubSpot API."))?;
                    if !res.status().is_success() {
                        return Err(AppError::bad_request(format!(
                            "HubSpot Contacts API rejected the request (HTTP {}). Check your token and scopes.",
                            res.status().as_u16()
                        )));
                    }
                    pages_fetched += 1;
                    let body: Value = res.json().await.map_err(|_| AppError::bad_request("Invalid JSON from HubSpot."))?;
                    for item in body.get("results").and_then(|v| v.as_array()).cloned().unwrap_or_default() {
                        let ext_id = non_empty_str(item.get("id")).unwrap_or_default();
                        let props = item.get("properties").unwrap_or(&Value::Null);
                        let first = non_empty_str(props.get("firstname")).unwrap_or_default();
                        let last = non_empty_str(props.get("lastname")).unwrap_or_default();
                        let email = non_empty_str(props.get("email")).map(|e| e.to_lowercase());
                        let phone = non_empty_str(props.get("phone"));
                        let company_name = non_empty_str(props.get("company"));
                        let full_name = format!("{first} {last}").trim().to_string();
                        let name = if full_name.is_empty() {
                            email.clone().or_else(|| phone.clone()).unwrap_or_else(|| "Imported Contact".into())
                        } else {
                            full_name
                        };
                        let stage = map_stage(
                            props.get("hs_lead_status").and_then(|v| v.as_str())
                                .or_else(|| props.get("lifecyclestage").and_then(|v| v.as_str())),
                        );
                        out.push(NormalizedCrmRecord {
                            external_id: format!("hs_contact:{ext_id}"),
                            record_type: "contact".into(),
                            full_name: name,
                            email,
                            phone,
                            company_name,
                            stage,
                            estimated_value_aed: 0.0,
                            expected_close_date: None,
                            notes: "Migrated from external CRM (Contacts)".into(),
                        });
                    }
                    after = non_empty_str(body.pointer("/paging/next/after"));
                    if after.is_none() {
                        break;
                    }
                }
            }
            if include_deals && out.len() < max_records {
                let mut after: Option<String> = None;
                while out.len() < max_records {
                    let page_size = (max_records - out.len()).min(100);
                    let mut req_builder = client
                        .get("https://api.hubapi.com/crm/v3/objects/deals")
                        .bearer_auth(token)
                        .query(&[
                            ("limit", page_size.to_string()),
                            ("properties", "dealname,amount,dealstage,closedate".to_string()),
                        ]);
                    if let Some(ref cur) = after {
                        req_builder = req_builder.query(&[("after", cur.as_str())]);
                    }
                    let res = req_builder
                        .send()
                        .await
                        .map_err(|_| AppError::bad_request("Could not reach HubSpot Deals API."))?;
                    if !res.status().is_success() {
                        return Err(AppError::bad_request(format!(
                            "HubSpot Deals API rejected the request (HTTP {}). Grant crm.objects.deals.read or select Contacts Only.",
                            res.status().as_u16()
                        )));
                    }
                    pages_fetched += 1;
                    let body: Value = res.json().await.map_err(|_| AppError::bad_request("Invalid JSON from HubSpot Deals."))?;
                    for item in body.get("results").and_then(|v| v.as_array()).cloned().unwrap_or_default() {
                        let ext_id = non_empty_str(item.get("id")).unwrap_or_default();
                        let props = item.get("properties").unwrap_or(&Value::Null);
                        let dealname = non_empty_str(props.get("dealname")).unwrap_or_else(|| "Imported Deal".into());
                        let amount = props.get("amount").and_then(|v| v.as_str()).and_then(|s| s.parse::<f64>().ok()).unwrap_or(0.0).max(0.0);
                        let stage = map_stage(props.get("dealstage").and_then(|v| v.as_str()));
                        let closedate = non_empty_str(props.get("closedate")).map(|d| d.chars().take(10).collect());
                        out.push(NormalizedCrmRecord {
                            external_id: format!("hs_deal:{ext_id}"),
                            record_type: "deal".into(),
                            full_name: dealname,
                            email: None,
                            phone: None,
                            company_name: None,
                            stage,
                            estimated_value_aed: amount,
                            expected_close_date: closedate,
                            notes: "Migrated from external CRM (Deals)".into(),
                        });
                    }
                    after = non_empty_str(body.pointer("/paging/next/after"));
                    if after.is_none() {
                        break;
                    }
                }
            }
            Ok((out, pages_fetched))
        }
        "pipedrive" => {
            let mut start = 0usize;
            while out.len() < max_records {
                let page_size = (max_records - out.len()).min(100);
                let res = client
                    .get("https://api.pipedrive.com/v1/deals")
                    .query(&[
                        ("start", start.to_string()),
                        ("limit", page_size.to_string()),
                        ("api_token", token.to_string()),
                    ])
                    .send()
                    .await
                    .map_err(|_| AppError::bad_request("Could not reach Pipedrive API."))?;
                if !res.status().is_success() {
                    return Err(AppError::bad_request(format!(
                        "Pipedrive API rejected the request (HTTP {}). Check your API token.",
                        res.status().as_u16()
                    )));
                }
                pages_fetched += 1;
                let body: Value = res.json().await.map_err(|_| AppError::bad_request("Invalid JSON from Pipedrive."))?;
                let items = body.get("data").and_then(|v| v.as_array()).cloned().unwrap_or_default();
                if items.is_empty() {
                    break;
                }
                for item in items {
                    let ext_id = item.get("id").map(|v| v.to_string()).unwrap_or_default();
                    let title = non_empty_str(item.get("title")).unwrap_or_else(|| "Imported Deal".into());
                    let person_name = non_empty_str(item.pointer("/person_id/name"));
                    let email = non_empty_str(item.pointer("/person_id/email/0/value")).map(|e| e.to_lowercase());
                    let phone = non_empty_str(item.pointer("/person_id/phone/0/value"));
                    let company_name = non_empty_str(item.pointer("/org_id/name"));
                    let value = item.get("value").and_then(|v| v.as_f64()).unwrap_or(0.0).max(0.0);
                    let stage = map_stage(item.get("status").and_then(|v| v.as_str()));
                    let close = non_empty_str(item.get("expected_close_date")).map(|d| d.chars().take(10).collect());
                    out.push(NormalizedCrmRecord {
                        external_id: format!("pd_deal:{ext_id}"),
                        record_type: "deal".into(),
                        full_name: person_name.unwrap_or_else(|| title.clone()),
                        email,
                        phone,
                        company_name,
                        stage,
                        estimated_value_aed: value,
                        expected_close_date: close,
                        notes: format!("Migrated from Pipedrive: {title}"),
                    });
                }
                let more = body.pointer("/additional_data/pagination/more_items_in_collection").and_then(|v| v.as_bool()).unwrap_or(false);
                if !more {
                    break;
                }
                start = body.pointer("/additional_data/pagination/next_start").and_then(|v| v.as_u64()).unwrap_or((start + page_size) as u64) as usize;
            }
            Ok((out, pages_fetched))
        }
        "zoho" => {
            let region = match scope.unwrap_or("com").trim().to_lowercase().as_str() {
                "ae" => "ae",
                "in" => "in",
                "eu" => "eu",
                _ => "com",
            };
            if include_contacts {
                let mut page = 1usize;
                while out.len() < max_records {
                    let per_page = (max_records - out.len()).min(200);
                    let url = format!("https://www.zohoapis.{region}/crm/v2/Leads?page={page}&per_page={per_page}");
                    let res = client
                        .get(&url)
                        .header("Authorization", format!("Zoho-oauthtoken {token}"))
                        .send()
                        .await
                        .map_err(|_| AppError::bad_request("Could not reach Zoho CRM API."))?;
                    if res.status() == reqwest::StatusCode::NO_CONTENT {
                        break;
                    }
                    if !res.status().is_success() {
                        return Err(AppError::bad_request(format!(
                            "Zoho CRM Leads API rejected the request (HTTP {}). Check your OAuth token, region ({region}), and ZohoCRM.modules.READ scope.",
                            res.status().as_u16()
                        )));
                    }
                    pages_fetched += 1;
                    let body: Value = res.json().await.map_err(|_| AppError::bad_request("Invalid JSON from Zoho CRM Leads."))?;
                    let items = body.get("data").and_then(|v| v.as_array()).cloned().unwrap_or_default();
                    if items.is_empty() {
                        break;
                    }
                    for item in items {
                        let ext_id = non_empty_str(item.get("id")).unwrap_or_default();
                        let first = non_empty_str(item.get("First_Name")).unwrap_or_default();
                        let last = non_empty_str(item.get("Last_Name")).unwrap_or_default();
                        let full_name = format!("{first} {last}").trim().to_string();
                        let email = non_empty_str(item.get("Email")).map(|e| e.to_lowercase());
                        let phone = non_empty_str(item.get("Phone")).or_else(|| non_empty_str(item.get("Mobile")));
                        let company_name = non_empty_str(item.get("Company"));
                        let stage = map_stage(item.get("Lead_Status").and_then(|v| v.as_str()));
                        out.push(NormalizedCrmRecord {
                            external_id: format!("zoho_lead:{ext_id}"),
                            record_type: "contact".into(),
                            full_name: if full_name.is_empty() { email.clone().unwrap_or_else(|| "Zoho Lead".into()) } else { full_name },
                            email,
                            phone,
                            company_name,
                            stage,
                            estimated_value_aed: 0.0,
                            expected_close_date: None,
                            notes: "Migrated directly from Zoho CRM (Leads)".into(),
                        });
                    }
                    let more = body.pointer("/info/more_records").and_then(|v| v.as_bool()).unwrap_or(false);
                    if !more {
                        break;
                    }
                    page += 1;
                }
            }
            if include_deals && out.len() < max_records {
                let mut page = 1usize;
                while out.len() < max_records {
                    let per_page = (max_records - out.len()).min(200);
                    let url = format!("https://www.zohoapis.{region}/crm/v2/Deals?page={page}&per_page={per_page}");
                    let res = client
                        .get(&url)
                        .header("Authorization", format!("Zoho-oauthtoken {token}"))
                        .send()
                        .await
                        .map_err(|_| AppError::bad_request("Could not reach Zoho CRM Deals API."))?;
                    if res.status() == reqwest::StatusCode::NO_CONTENT {
                        break;
                    }
                    if !res.status().is_success() {
                        return Err(AppError::bad_request(format!(
                            "Zoho CRM Deals API rejected the request (HTTP {}). Grant ZohoCRM.modules.deals.READ or select Contacts only.",
                            res.status().as_u16()
                        )));
                    }
                    pages_fetched += 1;
                    let body: Value = res.json().await.map_err(|_| AppError::bad_request("Invalid JSON from Zoho CRM Deals."))?;
                    let items = body.get("data").and_then(|v| v.as_array()).cloned().unwrap_or_default();
                    if items.is_empty() {
                        break;
                    }
                    for item in items {
                        let ext_id = non_empty_str(item.get("id")).unwrap_or_default();
                        let deal_name = non_empty_str(item.get("Deal_Name")).unwrap_or_else(|| "Zoho Deal".into());
                        let company_name = non_empty_str(item.pointer("/Account_Name/name"));
                        let amount = item.get("Amount").and_then(|v| v.as_f64()).unwrap_or(0.0).max(0.0);
                        let stage = map_stage(item.get("Stage").and_then(|v| v.as_str()));
                        let close = non_empty_str(item.get("Closing_Date")).map(|d| d.chars().take(10).collect());
                        out.push(NormalizedCrmRecord {
                            external_id: format!("zoho_deal:{ext_id}"),
                            record_type: "deal".into(),
                            full_name: deal_name,
                            email: None,
                            phone: None,
                            company_name,
                            stage,
                            estimated_value_aed: amount,
                            expected_close_date: close,
                            notes: "Migrated directly from Zoho CRM (Deals)".into(),
                        });
                    }
                    let more = body.pointer("/info/more_records").and_then(|v| v.as_bool()).unwrap_or(false);
                    if !more {
                        break;
                    }
                    page += 1;
                }
            }
            Ok((out, pages_fetched))
        }
        "salesforce" => {
            let host = scope
                .map(str::trim)
                .filter(|h| !h.is_empty())
                .and_then(|h| {
                    let parsed = url::Url::parse(&format!("https://{h}")).ok()?;
                    let host_str = parsed.host_str()?.to_lowercase();
                    if parsed.username() == ""
                        && parsed.password().is_none()
                        && parsed.path() == "/"
                        && parsed.query().is_none()
                        && (host_str.ends_with(".salesforce.com") || host_str.ends_with(".my.salesforce.com"))
                    {
                        Some(host_str)
                    } else {
                        None
                    }
                })
                .ok_or_else(|| {
                    AppError::bad_request("Provide your Salesforce instance host (e.g. yourorg.my.salesforce.com).")
                })?;
            let mut next_path = Some(format!(
                "/services/data/v59.0/query?q=SELECT+Id,Name,Email,Phone,Company,Status+FROM+Lead+LIMIT+{max_records}"
            ));
            while let Some(path) = next_path {
                if out.len() >= max_records || !path.starts_with("/services/data/") {
                    break;
                }
                let url = format!("https://{host}{path}");
                let res = client.get(&url).bearer_auth(token).send().await
                    .map_err(|_| AppError::bad_request("Could not reach Salesforce API."))?;
                if !res.status().is_success() {
                    return Err(AppError::bad_request(format!(
                        "Salesforce API rejected the request (HTTP {}). Check your access token.",
                        res.status().as_u16()
                    )));
                }
                pages_fetched += 1;
                let body: Value = res.json().await.map_err(|_| AppError::bad_request("Invalid JSON from Salesforce."))?;
                for item in body.get("records").and_then(|v| v.as_array()).cloned().unwrap_or_default() {
                    let ext_id = non_empty_str(item.get("Id")).unwrap_or_default();
                    let full_name = non_empty_str(item.get("Name")).unwrap_or_else(|| "Salesforce Lead".into());
                    let email = non_empty_str(item.get("Email")).map(|e| e.to_lowercase());
                    let phone = non_empty_str(item.get("Phone"));
                    let company_name = non_empty_str(item.get("Company"));
                    let stage = map_stage(item.get("Status").and_then(|v| v.as_str()));
                    out.push(NormalizedCrmRecord {
                        external_id: format!("sf_lead:{ext_id}"),
                        record_type: "contact".into(),
                        full_name,
                        email,
                        phone,
                        company_name,
                        stage,
                        estimated_value_aed: 0.0,
                        expected_close_date: None,
                        notes: "Migrated directly from Salesforce".into(),
                    });
                }
                next_path = non_empty_str(body.get("nextRecordsUrl"));
            }
            Ok((out, pages_fetched))
        }
        "airtable" => {
            let scope_val = scope.unwrap_or("").trim();
            let mut parts = scope_val.splitn(2, '/');
            let base_id = parts.next().unwrap_or("").trim();
            let table_name = parts.next().unwrap_or("").trim();
            if !base_id.starts_with("app")
                || !base_id.chars().all(|c| c.is_ascii_alphanumeric())
                || table_name.is_empty()
            {
                return Err(AppError::bad_request("For Airtable, provide Base & Table as appXXXX/TableName."));
            }
            let mut offset: Option<String> = None;
            while out.len() < max_records {
                let page_size = (max_records - out.len()).min(100);
                let mut req_builder = client
                    .get(format!("https://api.airtable.com/v0/{base_id}/{table_name}"))
                    .bearer_auth(token)
                    .query(&[("pageSize", page_size.to_string())]);
                if let Some(ref off) = offset {
                    req_builder = req_builder.query(&[("offset", off.as_str())]);
                }
                let res = req_builder
                    .send()
                    .await
                    .map_err(|_| AppError::bad_request("Could not reach Airtable API."))?;
                if !res.status().is_success() {
                    return Err(AppError::bad_request(format!(
                        "Airtable API rejected the request (HTTP {}). Check your PAT and Base/Table.",
                        res.status().as_u16()
                    )));
                }
                pages_fetched += 1;
                let body: Value = res.json().await.map_err(|_| AppError::bad_request("Invalid JSON from Airtable."))?;
                for item in body.get("records").and_then(|v| v.as_array()).cloned().unwrap_or_default() {
                    let ext_id = non_empty_str(item.get("id")).unwrap_or_default();
                    let f = item.get("fields").unwrap_or(&Value::Null);
                    let full_name = non_empty_str(f.get("Name"))
                        .or_else(|| non_empty_str(f.get("Full Name")))
                        .unwrap_or_else(|| "Airtable Contact".into());
                    let email = non_empty_str(f.get("Email")).map(|e| e.to_lowercase());
                    let phone = non_empty_str(f.get("Phone"));
                    let company_name = non_empty_str(f.get("Company"));
                    let stage = map_stage(f.get("Stage").or_else(|| f.get("Status")).and_then(|v| v.as_str()));
                    let val = f.get("Value").and_then(|v| v.as_f64()).unwrap_or(0.0).max(0.0);
                    out.push(NormalizedCrmRecord {
                        external_id: format!("at_rec:{ext_id}"),
                        record_type: "contact".into(),
                        full_name,
                        email,
                        phone,
                        company_name,
                        stage,
                        estimated_value_aed: val,
                        expected_close_date: None,
                        notes: "Migrated directly from Airtable".into(),
                    });
                }
                offset = non_empty_str(body.get("offset"));
                if offset.is_none() {
                    break;
                }
            }
            Ok((out, pages_fetched))
        }
        _ => Err(AppError::bad_request(
            "Unsupported CRM provider. Use hubspot, pipedrive, zoho, salesforce, or airtable.",
        )),
    }
}

pub async fn fetch_and_import(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<DirectCrmMigrateRequest>,
) -> Result<Json<DirectCrmMigrateResponse>, AppError> {
    let provider = req.provider.trim().to_lowercase();
    let token = req.api_token.trim().to_string();
    if token.is_empty() {
        return Err(AppError::bad_request("API token is required."));
    }
    let limit = req.max_records.clamp(1, 2000);
    let entity_mode = req.entity_mode.trim().to_lowercase();
    let duplicate_mode = req.duplicate_mode.trim().to_lowercase();

    let (records, pages_fetched) = fetch_paginated_records(
        &provider,
        &token,
        req.target_scope.as_deref(),
        &entity_mode,
        limit,
    )
    .await?;

    let fetched_count = records.len();
    let preview: Vec<NormalizedCrmRecord> = records.iter().take(15).cloned().collect();

    if req.dry_run || records.is_empty() {
        return Ok(Json(DirectCrmMigrateResponse {
            provider,
            dry_run: true,
            pages_fetched,
            fetched_count,
            created_count: 0,
            updated_count: 0,
            skipped_count: 0,
            preview,
        }));
    }

    let tid = user.tenant_id;
    let uid = user.user_id;
    let provider_for_tx = provider.clone();

    let (created_count, updated_count, skipped_count) = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let mut created = 0usize;
            let mut updated = 0usize;
            let mut skipped = 0usize;

            for rec in records {
                let digits = rec.phone.as_deref().map(phone_digits).filter(|d| d.len() >= 7);

                let existing_id: Option<Uuid> = sqlx::query_scalar(
                    "SELECT id FROM crm.leads WHERE custom_data->>'external_id' = $1 AND deleted_at IS NULL LIMIT 1",
                )
                .bind(&rec.external_id)
                .fetch_optional(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

                let existing_id = match existing_id {
                    Some(id) => Some(id),
                    None => {
                        if let Some(ref em) = rec.email {
                            sqlx::query_scalar(
                                "SELECT id FROM crm.leads WHERE email = $1::text::extensions.citext AND deleted_at IS NULL LIMIT 1",
                            )
                            .bind(em)
                            .fetch_optional(&mut **tx)
                            .await
                            .map_err(map_sqlx_error)?
                        } else if let Some(ref dg) = digits {
                            sqlx::query_scalar(
                                "SELECT id FROM crm.leads WHERE regexp_replace(COALESCE(phone, ''), '\\D', '', 'g') = $1 AND deleted_at IS NULL LIMIT 1",
                            )
                            .bind(dg)
                            .fetch_optional(&mut **tx)
                            .await
                            .map_err(map_sqlx_error)?
                        } else {
                            None
                        }
                    }
                };

                if let Some(id) = existing_id {
                    if duplicate_mode == "skip" {
                        skipped += 1;
                    } else {
                        sqlx::query(
                            "UPDATE crm.leads SET \
                                company_name = COALESCE($2, company_name), \
                                phone = COALESCE($3, phone), \
                                email = COALESCE($4::text::extensions.citext, email), \
                                estimated_value_aed = GREATEST(estimated_value_aed, $5::float8::numeric(19,2)), \
                                custom_data = custom_data || $6::jsonb \
                             WHERE id = $1",
                        )
                        .bind(id)
                        .bind(&rec.company_name)
                        .bind(&rec.phone)
                        .bind(&rec.email)
                        .bind(rec.estimated_value_aed)
                        .bind(json!({ "external_id": rec.external_id, "migrated_from": provider_for_tx }))
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                        updated += 1;
                    }
                } else {
                    let initial_event = json!([{
                        "id": Uuid::new_v4(),
                        "kind": "created",
                        "message": format!("Migrated directly from {provider_for_tx}"),
                        "actor_user_id": uid,
                        "at": Utc::now().to_rfc3339()
                    }]);
                    sqlx::query(
                        "INSERT INTO crm.leads \
                         (tenant_id, full_name, phone, email, company_name, source, stage, \
                          estimated_value_aed, notes, custom_data, activity_log, created_by) \
                         VALUES ($1, $2, $3, $4::text::extensions.citext, $5, 'manual', $6, \
                                 $7::float8::numeric(19,2), $8, $9, $10, $11)",
                    )
                    .bind(tid)
                    .bind(&rec.full_name)
                    .bind(&rec.phone)
                    .bind(&rec.email)
                    .bind(&rec.company_name)
                    .bind(&rec.stage)
                    .bind(rec.estimated_value_aed)
                    .bind(&rec.notes)
                    .bind(json!({ "external_id": rec.external_id, "migrated_from": provider_for_tx }))
                    .bind(&initial_event)
                    .bind(uid)
                    .execute(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
                    created += 1;
                }
            }

            sqlx::query("SELECT security.write_crm_audit('lead.create', 'crm_migration', $1, $2, NULL)")
                .bind(&provider_for_tx)
                .bind(json!({
                    "provider": provider_for_tx,
                    "pages": pages_fetched,
                    "created": created,
                    "updated": updated,
                    "skipped": skipped
                }))
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            Ok((created, updated, skipped))
        })
    })
    .await?;

    Ok(Json(DirectCrmMigrateResponse {
        provider,
        dry_run: false,
        pages_fetched,
        fetched_count,
        created_count,
        updated_count,
        skipped_count,
        preview,
    }))
}
