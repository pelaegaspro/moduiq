use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::error::AppError;
use crate::extractors::TenantUser;

#[derive(Debug, Deserialize)]
pub struct AiGenerateScreenRequest {
    pub prompt: String,
}

#[derive(Debug, Serialize)]
pub struct AiGenerateScreenResponse {
    pub engine: &'static str,
    pub explanation: String,
    pub manifest: Value,
}

fn to_snake_key(raw: &str, fallback: &str) -> String {
    let mut out = String::new();
    let mut prev_underscore = false;
    for ch in raw.trim().to_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            prev_underscore = false;
        } else if !prev_underscore && !out.is_empty() {
            out.push('_');
            prev_underscore = true;
        }
    }
    let trimmed = out.trim_matches('_').to_string();
    if trimmed.is_empty() {
        return fallback.to_string();
    }
    let prefixed = if trimmed.chars().next().is_some_and(|c| c.is_ascii_alphabetic()) {
        trimmed
    } else {
        format!("f_{trimmed}")
    };
    prefixed.chars().take(40).collect()
}

fn title_case(raw: &str) -> String {
    raw.split_whitespace()
        .map(|w| {
            let mut chars = w.chars();
            match chars.next() {
                None => String::new(),
                Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn infer_field_from_phrase(phrase: &str) -> Value {
    let lower = phrase.trim().to_lowercase();
    let label = title_case(phrase.trim());
    let key = to_snake_key(&lower, "field");

    if lower.contains("aed")
        || lower.contains("fee")
        || lower.contains("price")
        || lower.contains("cost")
        || lower.contains("budget")
        || lower.contains("amount")
        || lower.contains("revenue")
        || lower.contains("salary")
        || lower.contains("deposit")
    {
        json!({ "key": key, "label": label, "type": "currency_aed", "required": false })
    } else if lower.contains("date") || lower.contains("deadline") || lower.contains("due") {
        json!({ "key": key, "label": label, "type": "date", "required": false })
    } else if lower.contains("count")
        || lower.contains("qty")
        || lower.contains("quantity")
        || lower.contains("odometer")
        || lower.contains("age")
        || lower.contains("score")
        || lower.contains("hours")
        || lower.contains("km")
    {
        json!({ "key": key, "label": label, "type": "number", "required": false })
    } else if lower.starts_with("is ")
        || lower.contains("paid")
        || lower.contains("verified")
        || lower.contains("approved")
        || lower.contains("active")
        || lower.contains("completed")
    {
        json!({ "key": key, "label": label, "type": "boolean", "required": false })
    } else if lower.contains("status")
        || lower.contains("tier")
        || lower.contains("priority")
        || lower.contains("type")
        || lower.contains("category")
        || lower.contains("department")
        || lower.contains("insurance")
    {
        let opts = if lower.contains("priority") {
            vec!["Low", "Medium", "High", "Urgent"]
        } else if lower.contains("tier") {
            vec!["Standard", "Premium", "VIP"]
        } else if lower.contains("insurance") {
            vec!["Verified", "Pending", "Self-Pay"]
        } else {
            vec!["Option A", "Option B", "Option C"]
        };
        json!({ "key": key, "label": label, "type": "select", "required": false, "options": opts })
    } else {
        json!({ "key": key, "label": label, "type": "text", "required": lower.contains("name") || lower.contains("phone") || lower.contains("plate") })
    }
}

fn build_local_manifest(prompt: &str) -> (Value, String) {
    let lower = prompt.to_lowercase();

    let (title, slug, desc, icon, statuses, default_fields): (
        &str,
        &str,
        &str,
        &str,
        Vec<(&str, &str)>,
        Vec<Value>,
    ) = if lower.contains("clinic")
        || lower.contains("patient")
        || lower.contains("dental")
        || lower.contains("medical")
        || lower.contains("hospital")
    {
        (
            "Patient Intake & Appointments",
            "patient_intake",
            "Track patient bookings, assigned doctor, insurance verification, and consultation fees.",
            "activity",
            vec![
                ("booked", "Booked"),
                ("checked_in", "Checked In"),
                ("in_consult", "In Consultation"),
                ("completed", "Completed"),
            ],
            vec![
                json!({ "key": "patient_phone", "label": "Patient Phone", "type": "text", "required": true }),
                json!({ "key": "doctor_name", "label": "Assigned Doctor", "type": "text", "required": true }),
                json!({ "key": "appointment_date", "label": "Appointment Date", "type": "date", "required": true }),
                json!({ "key": "consultation_fee", "label": "Consultation Fee (AED)", "type": "currency_aed", "required": false }),
                json!({ "key": "insurance_status", "label": "Insurance Status", "type": "select", "required": false, "options": ["Verified", "Pending Approval", "Self-Pay"] }),
            ],
        )
    } else if lower.contains("real estate")
        || lower.contains("property")
        || lower.contains("viewing")
        || lower.contains("tower")
        || lower.contains("unit")
        || lower.contains("tenant")
    {
        (
            "Property Viewings & Units",
            "property_viewings",
            "Manage property unit listings, scheduled viewings, buyer budgets, and assigned agents.",
            "building",
            vec![
                ("scheduled", "Scheduled"),
                ("viewed", "Viewed"),
                ("offer_made", "Offer Made"),
                ("closed", "Closed Won"),
            ],
            vec![
                json!({ "key": "unit_number", "label": "Unit Number", "type": "text", "required": true }),
                json!({ "key": "tower_name", "label": "Tower / Community", "type": "text", "required": true }),
                json!({ "key": "budget_aed", "label": "Buyer Budget (AED)", "type": "currency_aed", "required": false }),
                json!({ "key": "viewing_date", "label": "Viewing Date", "type": "date", "required": true }),
                json!({ "key": "agent_name", "label": "Assigned Agent", "type": "text", "required": false }),
            ],
        )
    } else if lower.contains("fleet")
        || lower.contains("fuel")
        || lower.contains("maintenance")
        || lower.contains("garage")
        || lower.contains("odometer")
    {
        (
            "Fleet Maintenance & Fuel Log",
            "fleet_maintenance",
            "Track vehicle servicing, odometer readings, fuel expenses, and garage approvals.",
            "package",
            vec![
                ("requested", "Requested"),
                ("in_service", "In Garage"),
                ("qa_check", "QA Check"),
                ("ready", "Ready for Road"),
            ],
            vec![
                json!({ "key": "vehicle_plate", "label": "Vehicle Plate", "type": "text", "required": true }),
                json!({ "key": "odometer_km", "label": "Odometer (km)", "type": "number", "required": true }),
                json!({ "key": "service_type", "label": "Service Type", "type": "select", "required": true, "options": ["Oil & Filter", "Tires", "Brakes", "Fuel Refill", "Accident Repair"] }),
                json!({ "key": "cost_aed", "label": "Total Cost (AED)", "type": "currency_aed", "required": false }),
                json!({ "key": "service_date", "label": "Service Date", "type": "date", "required": false }),
            ],
        )
    } else if lower.contains("catering")
        || lower.contains("restaurant")
        || lower.contains("event")
        || lower.contains("menu")
    {
        (
            "Catering & Event Orders",
            "catering_orders",
            "Coordinate event catering orders, guest counts, menu tiers, deposits, and delivery dates.",
            "sparkles",
            vec![
                ("inquiry", "Inquiry"),
                ("tasting", "Menu Confirmed"),
                ("preparing", "In Kitchen"),
                ("delivered", "Delivered"),
            ],
            vec![
                json!({ "key": "event_date", "label": "Event Date", "type": "date", "required": true }),
                json!({ "key": "guest_count", "label": "Guest Count", "type": "number", "required": true }),
                json!({ "key": "menu_tier", "label": "Menu Tier", "type": "select", "required": true, "options": ["Standard", "Premium", "Royal Buffet"] }),
                json!({ "key": "total_price_aed", "label": "Total Price (AED)", "type": "currency_aed", "required": false }),
                json!({ "key": "deposit_paid", "label": "Deposit Paid", "type": "boolean", "required": false }),
            ],
        )
    } else if lower.contains("hr")
        || lower.contains("employee")
        || lower.contains("leave")
        || lower.contains("payroll")
        || lower.contains("staff")
    {
        (
            "Staff & Leave Requests",
            "staff_leave_requests",
            "Track employee onboarding, leave approvals, departments, and monthly allowances.",
            "clipboard_check",
            vec![
                ("submitted", "Submitted"),
                ("manager_review", "Manager Review"),
                ("approved", "Approved"),
                ("rejected", "Rejected"),
            ],
            vec![
                json!({ "key": "employee_name", "label": "Employee Name", "type": "text", "required": true }),
                json!({ "key": "department", "label": "Department", "type": "select", "required": true, "options": ["Sales", "Operations", "Finance", "Engineering", "Support"] }),
                json!({ "key": "start_date", "label": "Start Date", "type": "date", "required": true }),
                json!({ "key": "days_count", "label": "Days Requested", "type": "number", "required": true }),
                json!({ "key": "allowance_aed", "label": "Allowance (AED)", "type": "currency_aed", "required": false }),
            ],
        )
    } else {
        (
            "Custom Operations Tracker",
            "custom_operations",
            "AI-generated workspace tracker with KPI summary, status chart, records table, and board view.",
            "layers",
            vec![
                ("open", "Open"),
                ("in_progress", "In Progress"),
                ("review", "Review"),
                ("done", "Completed"),
            ],
            vec![
                json!({ "key": "owner_name", "label": "Owner", "type": "text", "required": true }),
                json!({ "key": "category", "label": "Category", "type": "select", "required": false, "options": ["Operations", "Finance", "Sales", "Support"] }),
                json!({ "key": "due_date", "label": "Due Date", "type": "date", "required": false }),
                json!({ "key": "amount_aed", "label": "Amount (AED)", "type": "currency_aed", "required": false }),
            ],
        )
    };

    // If user explicitly listed fields after "with ...", parse and merge them!
    let mut fields = default_fields;
    if let Some(idx) = lower.find(" with ") {
        let after = &prompt[idx + 6..];
        let parsed: Vec<Value> = after
            .split([',', ';'])
            .flat_map(|chunk| chunk.split(" and "))
            .map(|s| s.trim().trim_end_matches('.'))
            .filter(|s| s.len() >= 3 && s.len() <= 40)
            .take(8)
            .map(infer_field_from_phrase)
            .collect();
        if parsed.len() >= 2 {
            fields = parsed;
        }
    }

    let final_slug = to_snake_key(slug, "custom_module");
    let mut widgets = vec![json!({
        "id": "kpi_total",
        "type": "kpi_card",
        "title": format!("Total {title}"),
        "metric": "count"
    })];

    if let Some(curr) = fields
        .iter()
        .find(|f| f.get("type").and_then(|t| t.as_str()) == Some("currency_aed"))
    {
        if let (Some(key), Some(lbl)) = (
            curr.get("key").and_then(|v| v.as_str()),
            curr.get("label").and_then(|v| v.as_str()),
        ) {
            widgets.push(json!({
                "id": "kpi_amount",
                "type": "kpi_card",
                "title": format!("Total {lbl}"),
                "metric": "sum_currency",
                "field": key
            }));
        }
    }

    widgets.push(json!({
        "id": "chart_status",
        "type": "chart_bar",
        "title": "Entries by Status",
        "group_by": "status"
    }));
    widgets.push(json!({
        "id": "table_main",
        "type": "data_table",
        "title": "Records"
    }));
    widgets.push(json!({
        "id": "board_main",
        "type": "kanban_board",
        "title": "Status Board"
    }));

    let manifest = json!({
        "schema_version": "2.0",
        "module_slug": final_slug,
        "title": title,
        "description": desc,
        "icon": icon,
        "statuses": statuses
            .into_iter()
            .map(|(k, l)| json!({ "key": k, "label": l }))
            .collect::<Vec<_>>(),
        "fields": fields,
        "widgets": widgets
    });

    let explanation = format!(
        "Generated '{title}' with {} typed fields, {} workflow stages, KPI cards, bar chart, data table, and Kanban board.",
        manifest["fields"].as_array().map_or(0, Vec::len),
        manifest["statuses"].as_array().map_or(0, Vec::len),
    );
    (manifest, explanation)
}

fn normalize_gemini_manifest(mut parsed: Value) -> Option<Value> {
    let obj = parsed.as_object_mut()?;
    obj.insert("schema_version".to_string(), json!("2.0"));

    // Collect valid declared field keys so widgets never reference unknown keys like "status".
    let valid_field_keys: std::collections::HashSet<String> = obj
        .get("fields")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|f| f.get("key").and_then(|k| k.as_str()).map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();

    // Always ensure widgets is an array of strict objects matching dynamic_modules validation.
    let mut normalized_widgets: Vec<Value> = Vec::new();
    let default_widgets = json!([
        { "id": "kpi_total", "type": "kpi_card", "title": "Total Records", "metric": "count" },
        { "id": "chart_status", "type": "chart_bar", "title": "By Stage", "group_by": "status" },
        { "id": "table_main", "type": "data_table", "title": "Records" },
        { "id": "board_main", "type": "kanban_board", "title": "Pipeline Board" }
    ]);
    if let Some(arr) = obj.get("widgets").and_then(|v| v.as_array()) {
        for (idx, w) in arr.iter().enumerate() {
            if let Some(wo) = w.as_object() {
                let wtype = wo.get("type").and_then(|v| v.as_str()).unwrap_or("data_table");
                let allowed_type = matches!(wtype, "kpi_card" | "chart_bar" | "data_table" | "kanban_board");
                if !allowed_type {
                    continue;
                }
                let mut clean = serde_json::Map::new();
                let id = wo
                    .get("id")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| format!("{wtype}_{idx}"));
                let title = wo
                    .get("title")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                    .unwrap_or("View");
                clean.insert("id".to_string(), json!(id));
                clean.insert("type".to_string(), json!(wtype));
                clean.insert("title".to_string(), json!(title));
                if let Some(metric) = wo.get("metric").and_then(|v| v.as_str()) {
                    clean.insert("metric".to_string(), json!(metric));
                }
                if let Some(field) = wo.get("field").and_then(|v| v.as_str()) {
                    if valid_field_keys.contains(field) {
                        clean.insert("field".to_string(), json!(field));
                    } else if clean.get("metric").and_then(|v| v.as_str()) != Some("count") {
                        clean.insert("metric".to_string(), json!("count"));
                    }
                }
                if let Some(value) = wo.get("value").and_then(|v| v.as_str()) {
                    if valid_field_keys.contains(value) {
                        clean.insert("value".to_string(), json!(value));
                    }
                }
                if let Some(group_by) = wo.get("group_by").and_then(|v| v.as_str()) {
                    if group_by == "status" || valid_field_keys.contains(group_by) {
                        clean.insert("group_by".to_string(), json!(group_by));
                    } else {
                        clean.insert("group_by".to_string(), json!("status"));
                    }
                }
                normalized_widgets.push(Value::Object(clean));
            } else if let Some(wtype) = w.as_str() {
                match wtype {
                    "kpi_card" => normalized_widgets.push(json!({
                        "id": format!("kpi_{idx}"), "type": "kpi_card", "title": "Total Records", "metric": "count"
                    })),
                    "chart_bar" => normalized_widgets.push(json!({
                        "id": format!("chart_{idx}"), "type": "chart_bar", "title": "By Stage", "group_by": "status"
                    })),
                    "data_table" => normalized_widgets.push(json!({
                        "id": format!("table_{idx}"), "type": "data_table", "title": "Records"
                    })),
                    "kanban_board" => normalized_widgets.push(json!({
                        "id": format!("board_{idx}"), "type": "kanban_board", "title": "Pipeline Board"
                    })),
                    _ => {}
                }
            }
        }
    }
    if normalized_widgets.is_empty() {
        obj.insert("widgets".to_string(), default_widgets);
    } else {
        obj.insert("widgets".to_string(), Value::Array(normalized_widgets));
    }
    Some(parsed)
}

async fn try_gemini_manifest(prompt: &str, api_key: &str) -> Option<Value> {
    let system = "You are a CRM screen schema generator. Return ONLY valid JSON (no markdown fences) matching schema_version='2.0' with keys: schema_version, module_slug (lowercase snake_case), title, description, icon (one of: shield_alert, layers, clipboard_check, file_text, activity, briefcase, package, building, sparkles), statuses (array of 3-6 {key, label}), fields (array of 4-8 {key, label, type, required, options?}) where type is one of text|number|date|select|currency_aed|boolean, and widgets (array of objects ONLY, never strings; each object has {id, type, title, metric?, field?, value?, group_by?} where type is kpi_card|chart_bar|data_table|kanban_board).";
    let body = json!({
        "contents": [{ "parts": [{ "text": format!("{system}\n\nUser request: {prompt}") }] }],
        "generationConfig": { "responseMimeType": "application/json", "temperature": 0.2 }
    });

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(22))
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
        let Ok(json_res) = res.json::<Value>().await else {
            continue;
        };
        let Some(text) = json_res
            .pointer("/candidates/0/content/parts/0/text")
            .and_then(|v| v.as_str())
        else {
            continue;
        };
        let Ok(parsed) = serde_json::from_str::<Value>(text) else {
            continue;
        };
        if parsed.get("module_slug").is_some() && parsed.get("fields").is_some() {
            if let Some(clean) = normalize_gemini_manifest(parsed) {
                return Some(clean);
            }
        }
    }
    None
}

pub async fn generate_screen_with_ai(
    _user: TenantUser,
    Json(req): Json<AiGenerateScreenRequest>,
) -> Result<Json<AiGenerateScreenResponse>, AppError> {
    let prompt = req.prompt.trim();
    if prompt.len() < 4 || prompt.len() > 1000 {
        return Err(AppError::bad_request(
            "Please describe the screen in 4 to 1,000 characters.",
        ));
    }

    if let Ok(key) = std::env::var("GEMINI_API_KEY") {
        let trimmed = key.trim();
        if !trimmed.is_empty() {
            if let Some(manifest) = try_gemini_manifest(prompt, trimmed).await {
                let title = manifest
                    .get("title")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Custom Screen");
                return Ok(Json(AiGenerateScreenResponse {
                    engine: "gemini",
                    explanation: format!("Generated '{title}' using Gemini AI."),
                    manifest,
                }));
            }
        }
    }

    let (manifest, explanation) = build_local_manifest(prompt);
    Ok(Json(AiGenerateScreenResponse {
        engine: "local_planner",
        explanation,
        manifest,
    }))
}
