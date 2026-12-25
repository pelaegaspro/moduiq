use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct PipelineStageDto {
    pub id: Uuid,
    pub pipeline_id: Uuid,
    pub key: String,
    pub label: String,
    pub color: String,
    pub probability: i16,
    pub position: i32,
    pub is_won: bool,
    pub is_lost: bool,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
struct PipelineRow {
    id: Uuid,
    tenant_id: Uuid,
    name: String,
    description: String,
    is_default: bool,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct PipelineDto {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub name: String,
    pub description: String,
    pub is_default: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub stages: Vec<PipelineStageDto>,
}

#[derive(Debug, Deserialize)]
pub struct StageInput {
    pub key: String,
    pub label: String,
    pub color: Option<String>,
    pub probability: i16,
    #[serde(default)]
    pub is_won: bool,
    #[serde(default)]
    pub is_lost: bool,
}

#[derive(Debug, Deserialize)]
pub struct CreatePipelineRequest {
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub is_default: bool,
    pub stages: Option<Vec<StageInput>>,
}

#[derive(Debug, Deserialize)]
pub struct UpdatePipelineRequest {
    pub name: Option<String>,
    pub description: Option<String>,
    pub is_default: Option<bool>,
    pub stages: Option<Vec<StageInput>>,
}

fn default_stages() -> Vec<StageInput> {
    vec![
        StageInput { key: "new".into(), label: "New".into(), color: Some("#0ea5e9".into()), probability: 10, is_won: false, is_lost: false },
        StageInput { key: "qualified".into(), label: "Qualified".into(), color: Some("#6366f1".into()), probability: 25, is_won: false, is_lost: false },
        StageInput { key: "proposal".into(), label: "Proposal".into(), color: Some("#f59e0b".into()), probability: 50, is_won: false, is_lost: false },
        StageInput { key: "negotiation".into(), label: "Negotiation".into(), color: Some("#f97316".into()), probability: 75, is_won: false, is_lost: false },
        StageInput { key: "won".into(), label: "Closed Won".into(), color: Some("#10b981".into()), probability: 100, is_won: true, is_lost: false },
        StageInput { key: "lost".into(), label: "Closed Lost".into(), color: Some("#71717a".into()), probability: 0, is_won: false, is_lost: true },
    ]
}

fn sanitize_stage_key(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
        .collect();
    let trimmed = cleaned.trim_matches('_').to_string();
    if trimmed.is_empty() {
        "stage".to_string()
    } else {
        trimmed.chars().take(48).collect()
    }
}

pub async fn list_pipelines(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<PipelineDto>>, AppError> {
    let tid = user.tenant_id;
    let uid = user.user_id;

    let pipelines = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let mut rows = sqlx::query_as::<_, PipelineRow>(
                "SELECT id, tenant_id, name, description, is_default, created_at, updated_at \
                 FROM crm.pipelines WHERE deleted_at IS NULL \
                 ORDER BY is_default DESC, created_at ASC",
            )
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            if rows.is_empty() {
                let default_row = sqlx::query_as::<_, PipelineRow>(
                    "INSERT INTO crm.pipelines (tenant_id, name, description, is_default, created_by) \
                     VALUES ($1, 'Sales Pipeline', 'Default multi-stage deal pipeline with win probabilities', TRUE, $2) \
                     RETURNING id, tenant_id, name, description, is_default, created_at, updated_at",
                )
                .bind(tid)
                .bind(uid)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

                for (idx, st) in default_stages().into_iter().enumerate() {
                    sqlx::query(
                        "INSERT INTO crm.pipeline_stages \
                         (tenant_id, pipeline_id, key, label, color, probability, position, is_won, is_lost) \
                         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
                    )
                    .bind(tid)
                    .bind(default_row.id)
                    .bind(&st.key)
                    .bind(&st.label)
                    .bind(st.color.unwrap_or_else(|| "#6366f1".into()))
                    .bind(st.probability)
                    .bind(idx as i32)
                    .bind(st.is_won)
                    .bind(st.is_lost)
                    .execute(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
                }
                rows.push(default_row);
            }

            let stages = sqlx::query_as::<_, PipelineStageDto>(
                "SELECT id, pipeline_id, key, label, color, probability, position, is_won, is_lost \
                 FROM crm.pipeline_stages \
                 ORDER BY position ASC, created_at ASC",
            )
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let out = rows
                .into_iter()
                .map(|p| PipelineDto {
                    stages: stages.iter().filter(|s| s.pipeline_id == p.id).map(|s| PipelineStageDto {
                        id: s.id,
                        pipeline_id: s.pipeline_id,
                        key: s.key.clone(),
                        label: s.label.clone(),
                        color: s.color.clone(),
                        probability: s.probability,
                        position: s.position,
                        is_won: s.is_won,
                        is_lost: s.is_lost,
                    }).collect(),
                    id: p.id,
                    tenant_id: p.tenant_id,
                    name: p.name,
                    description: p.description,
                    is_default: p.is_default,
                    created_at: p.created_at,
                    updated_at: p.updated_at,
                })
                .collect::<Vec<_>>();

            Ok(out)
        })
    })
    .await?;

    Ok(Json(pipelines))
}

pub async fn create_pipeline(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<CreatePipelineRequest>,
) -> Result<(StatusCode, Json<PipelineDto>), AppError> {
    let name = req.name.trim().to_string();
    if name.is_empty() || name.len() > 80 {
        return Err(AppError::bad_request("Pipeline name must be 1–80 characters."));
    }
    let stages_input = req.stages.filter(|v| !v.is_empty()).unwrap_or_else(default_stages);
    for st in &stages_input {
        if !(0..=100).contains(&st.probability) {
            return Err(AppError::bad_request("Stage probability must be 0–100."));
        }
    }

    let tid = user.tenant_id;
    let uid = user.user_id;

    let created = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            if req.is_default {
                sqlx::query("UPDATE crm.pipelines SET is_default = FALSE WHERE deleted_at IS NULL")
                    .execute(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
            }

            let p = sqlx::query_as::<_, PipelineRow>(
                "INSERT INTO crm.pipelines (tenant_id, name, description, is_default, created_by) \
                 VALUES ($1, $2, $3, $4, $5) \
                 RETURNING id, tenant_id, name, description, is_default, created_at, updated_at",
            )
            .bind(tid)
            .bind(&name)
            .bind(req.description.trim())
            .bind(req.is_default)
            .bind(uid)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let mut inserted_stages = Vec::with_capacity(stages_input.len());
            for (idx, st) in stages_input.into_iter().enumerate() {
                let key = sanitize_stage_key(&st.key);
                let label = st.label.trim().to_string();
                let color = st
                    .color
                    .filter(|c| c.len() == 7 && c.starts_with('#'))
                    .unwrap_or_else(|| "#6366f1".to_string());
                let stage_row = sqlx::query_as::<_, PipelineStageDto>(
                    "INSERT INTO crm.pipeline_stages \
                     (tenant_id, pipeline_id, key, label, color, probability, position, is_won, is_lost) \
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) \
                     RETURNING id, pipeline_id, key, label, color, probability, position, is_won, is_lost",
                )
                .bind(tid)
                .bind(p.id)
                .bind(&key)
                .bind(if label.is_empty() { key.clone() } else { label })
                .bind(&color)
                .bind(st.probability)
                .bind(idx as i32)
                .bind(st.is_won)
                .bind(st.is_lost)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
                inserted_stages.push(stage_row);
            }

            sqlx::query("SELECT security.write_crm_audit('pipeline.create', 'pipeline', $1, $2, NULL)")
                .bind(p.id.to_string())
                .bind(json!({ "name": p.name, "stages": inserted_stages.len() }))
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            Ok(PipelineDto {
                id: p.id,
                tenant_id: p.tenant_id,
                name: p.name,
                description: p.description,
                is_default: p.is_default,
                created_at: p.created_at,
                updated_at: p.updated_at,
                stages: inserted_stages,
            })
        })
    })
    .await?;

    Ok((StatusCode::CREATED, Json(created)))
}

pub async fn update_pipeline(
    State(state): State<AppState>,
    user: TenantUser,
    Path(pipeline_id): Path<Uuid>,
    Json(req): Json<UpdatePipelineRequest>,
) -> Result<Json<PipelineDto>, AppError> {
    if let Some(ref stages) = req.stages {
        if stages.is_empty() {
            return Err(AppError::bad_request("Pipeline must have at least one stage."));
        }
        for st in stages {
            if !(0..=100).contains(&st.probability) {
                return Err(AppError::bad_request("Stage probability must be 0–100."));
            }
        }
    }

    let tid = user.tenant_id;
    let uid = user.user_id;

    let updated = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            if req.is_default == Some(true) {
                sqlx::query("UPDATE crm.pipelines SET is_default = FALSE WHERE deleted_at IS NULL")
                    .execute(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
            }

            let p = sqlx::query_as::<_, PipelineRow>(
                "UPDATE crm.pipelines SET \
                    name = COALESCE($2, name), \
                    description = COALESCE($3, description), \
                    is_default = COALESCE($4, is_default) \
                 WHERE id = $1 AND deleted_at IS NULL \
                 RETURNING id, tenant_id, name, description, is_default, created_at, updated_at",
            )
            .bind(pipeline_id)
            .bind(req.name.map(|n| n.trim().to_string()).filter(|n| !n.is_empty()))
            .bind(req.description.map(|d| d.trim().to_string()))
            .bind(req.is_default)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?
            .ok_or_else(AppError::not_found)?;

            if let Some(stages_input) = req.stages {
                sqlx::query("DELETE FROM crm.pipeline_stages WHERE pipeline_id = $1")
                    .bind(pipeline_id)
                    .execute(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;

                for (idx, st) in stages_input.into_iter().enumerate() {
                    let key = sanitize_stage_key(&st.key);
                    let label = st.label.trim().to_string();
                    let color = st
                        .color
                        .filter(|c| c.len() == 7 && c.starts_with('#'))
                        .unwrap_or_else(|| "#6366f1".to_string());
                    sqlx::query(
                        "INSERT INTO crm.pipeline_stages \
                         (tenant_id, pipeline_id, key, label, color, probability, position, is_won, is_lost) \
                         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
                    )
                    .bind(tid)
                    .bind(pipeline_id)
                    .bind(&key)
                    .bind(if label.is_empty() { key.clone() } else { label })
                    .bind(&color)
                    .bind(st.probability)
                    .bind(idx as i32)
                    .bind(st.is_won)
                    .bind(st.is_lost)
                    .execute(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
                }
            }

            let stages = sqlx::query_as::<_, PipelineStageDto>(
                "SELECT id, pipeline_id, key, label, color, probability, position, is_won, is_lost \
                 FROM crm.pipeline_stages WHERE pipeline_id = $1 ORDER BY position ASC",
            )
            .bind(pipeline_id)
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            sqlx::query("SELECT security.write_crm_audit('pipeline.update', 'pipeline', $1, $2, NULL)")
                .bind(p.id.to_string())
                .bind(json!({ "name": p.name }))
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            Ok(PipelineDto {
                id: p.id,
                tenant_id: p.tenant_id,
                name: p.name,
                description: p.description,
                is_default: p.is_default,
                created_at: p.created_at,
                updated_at: p.updated_at,
                stages,
            })
        })
    })
    .await?;

    Ok(Json(updated))
}
