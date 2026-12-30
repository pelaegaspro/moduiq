import {
  clearSession,
  getSession,
  setSession,
  type MembershipSummary,
} from "@/lib/auth-session";

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:8080"
).replace(/\/+$/, "");

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export interface PoolHealth {
  status: "ok" | "error";
  role?: string;
}

export interface ApiHealthResponse {
  status: "ok" | "degraded";
  pools: {
    auth: PoolHealth;
    runtime: PoolHealth;
  };
}

export interface RegisterResponse {
  user_id: string;
  email_verification_required: boolean;
  dev_verification_token?: string;
}

export interface VerifyEmailResponse {
  verified: boolean;
  user_id: string;
}

export interface PasswordResetRequestResponse {
  ok: boolean;
  dev_reset_token?: string;
}

export interface ResetPasswordResponse {
  reset: boolean;
}

export interface AuthTokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: "Bearer";
  expires_in: number;
  user_id: string;
  active_tenant_id: string | null;
  memberships: MembershipSummary[];
}

export interface OnboardTenantResponse {
  tenant_id: string;
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
}

export interface AcceptInvitationResponse {
  tenant_id: string;
  role_id: string;
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
}

export interface MeResponse {
  user: {
    id: string;
    email: string;
    full_name: string;
    email_verified_at: string | null;
  };
  tenant: {
    id: string;
    name: string;
    slug: string;
    default_currency: string;
    timezone: string;
  };
  role: {
    id: string;
    name: string;
    is_system_role: boolean;
  };
  permissions: string[];
  active_modules: {
    id: string;
    slug: string;
    module_type: string;
    display_name: string;
    is_primary_blueprint: boolean;
  }[];
  blueprint?: {
    slug: string;
    display_name: string;
    version: string;
    manifest: Record<string, unknown>;
  } | null;
}

// Single-flight refresh promise prevents parallel 401 responses from racing
// and triggering refresh-token family reuse revocation.
let inFlightRefresh: Promise<AuthTokenResponse | null> | null = null;

async function parseError(response: Response): Promise<ApiError> {
  let code = "request_failed";
  let message = `API request failed (${response.status})`;
  try {
    const payload = (await response.json()) as {
      error?: { code?: string; message?: string };
    };
    if (payload?.error?.code) code = payload.error.code;
    if (payload?.error?.message) message = payload.error.message;
  } catch {
    // Keep sanitized fallback message.
  }
  return new ApiError(response.status, code, message);
}

/**
 * Attempt a silent refresh using the stored refresh token.
 * Deduplicated via a single-flight promise to prevent rotation races.
 */
export async function silentRefresh(): Promise<AuthTokenResponse | null> {
  if (inFlightRefresh) return inFlightRefresh;

  const session = getSession();
  if (!session?.refreshToken) return null;

  inFlightRefresh = (async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          refresh_token: session.refreshToken,
          tenant_id: session.activeTenantId ?? undefined,
        }),
        cache: "no-store",
      });

      if (!response.ok) {
        clearSession();
        return null;
      }

      const data = (await response.json()) as AuthTokenResponse;
      setSession({
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        userId: data.user_id,
        activeTenantId: data.active_tenant_id,
        memberships: data.memberships,
      });
      return data;
    } catch {
      return null;
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

interface ApiFetchOptions extends RequestInit {
  /** Attach Bearer token from session and auto-refresh once on 401. */
  auth?: boolean;
}

/**
 * Thin HTTP/JSON client for apps/api.
 * apps/web must NEVER connect to PostgreSQL directly (see root AGENTS.md Rule 1).
 */
export async function apiFetch<T>(
  path: string,
  options: ApiFetchOptions = {}
): Promise<T> {
  const { auth = false, headers, ...init } = options;
  const url = `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;

  const doRequest = (accessToken?: string) =>
    fetch(url, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...headers,
      },
      cache: "no-store",
    });

  let accessToken = auth ? getSession()?.accessToken : undefined;
  if (auth && !accessToken) {
    throw new ApiError(401, "unauthorized", "Authentication required.");
  }

  let response = await doRequest(accessToken);

  if (auth && response.status === 401) {
    const refreshed = await silentRefresh();
    if (refreshed) {
      accessToken = refreshed.access_token;
      response = await doRequest(accessToken);
    } else {
      throw new ApiError(401, "unauthorized", "Session expired. Please sign in again.");
    }
  }

  if (!response.ok) {
    throw await parseError(response);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export async function fetchApiHealth(): Promise<ApiHealthResponse> {
  return apiFetch<ApiHealthResponse>("/health");
}

export async function registerAccount(input: {
  email: string;
  password: string;
  full_name: string;
}): Promise<RegisterResponse> {
  return apiFetch<RegisterResponse>("/auth/register", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function verifyEmailToken(
  token: string
): Promise<VerifyEmailResponse> {
  return apiFetch<VerifyEmailResponse>("/auth/verify-email", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
}

export async function requestPasswordReset(
  email: string
): Promise<PasswordResetRequestResponse> {
  return apiFetch<PasswordResetRequestResponse>("/auth/password-reset/request", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export async function resetPassword(input: {
  token: string;
  new_password: string;
}): Promise<ResetPasswordResponse> {
  return apiFetch<ResetPasswordResponse>("/auth/password-reset/confirm", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function loginAccount(input: {
  email: string;
  password: string;
  tenant_id?: string;
}): Promise<AuthTokenResponse> {
  const data = await apiFetch<AuthTokenResponse>("/auth/login", {
    method: "POST",
    body: JSON.stringify(input),
  });
  setSession({
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    userId: data.user_id,
    activeTenantId: data.active_tenant_id,
    memberships: data.memberships,
  });
  return data;
}

export async function loginWithGoogleOAuth(input: {
  code: string;
  redirect_uri: string;
}): Promise<AuthTokenResponse> {
  const data = await apiFetch<AuthTokenResponse>("/auth/oauth/google", {
    method: "POST",
    body: JSON.stringify(input),
  });
  setSession({
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    userId: data.user_id,
    activeTenantId: data.active_tenant_id,
    memberships: data.memberships,
  });
  return data;
}

export async function onboardWorkspace(input: {
  name: string;
  slug: string;
  blueprint_slug: string;
}): Promise<OnboardTenantResponse> {
  return apiFetch<OnboardTenantResponse>("/tenants/onboard", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function acceptTeamInvite(
  token: string
): Promise<AcceptInvitationResponse> {
  return apiFetch<AcceptInvitationResponse>("/invitations/accept", {
    method: "POST",
    auth: true,
    body: JSON.stringify({ token }),
  });
}

export async function fetchMe(): Promise<MeResponse> {
  return apiFetch<MeResponse>("/me", { auth: true });
}

export interface LeadActivityEvent {
  id: string;
  kind: string;
  direction?: "inbound" | "outbound" | string;
  message: string;
  actor_user_id?: string;
  at: string;
}

export interface LeadDto {
  id: string;
  tenant_id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  company_name: string | null;
  source: string;
  stage: string;
  position: number;
  estimated_value_aed: number;
  ai_score: number | null;
  assigned_to: string | null;
  notes: string;
  custom_data: Record<string, string>;
  activity_log: LeadActivityEvent[];
  created_by: string | null;
  pipeline_id?: string | null;
  stage_id?: string | null;
  expected_close_date?: string | null;
  lost_reason?: string | null;
  score_breakdown?: Record<string, unknown>;
  last_contacted_at?: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  deleted_by: string | null;
  deleted_by_actor_type: string | null;
  delete_reason: string | null;
}

export interface CreateLeadInput {
  full_name: string;
  phone?: string;
  email?: string;
  company_name?: string;
  source?: string;
  stage?: string;
  estimated_value_aed?: number;
  ai_score?: number | null;
  notes?: string;
  custom_data?: Record<string, string>;
}

export interface UpdateLeadInput {
  full_name?: string;
  phone?: string;
  email?: string;
  company_name?: string;
  source?: string;
  stage?: string;
  position?: number;
  estimated_value_aed?: number;
  ai_score?: number | null;
  notes?: string;
  custom_data?: Record<string, string>;
  append_note?: string;
  append_kind?: "note" | "whatsapp" | "n8n" | "call";
  pipeline_id?: string | null;
  stage_id?: string | null;
  expected_close_date?: string | null;
  lost_reason?: string | null;
}

export interface TaskDto {
  id: string;
  tenant_id: string;
  lead_id: string | null;
  lead_name: string | null;
  title: string;
  description: string;
  status: "open" | "in_progress" | "done";
  priority: "low" | "medium" | "high" | "urgent";
  due_date: string | null;
  assigned_to: string | null;
  created_by: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  deleted_by: string | null;
  deleted_by_actor_type: string | null;
  delete_reason: string | null;
}

export interface CreateTaskInput {
  lead_id?: string | null;
  title: string;
  description?: string;
  status?: "open" | "in_progress" | "done";
  priority?: "low" | "medium" | "high" | "urgent";
  due_date?: string | null;
  assigned_to?: string | null;
}

export interface UpdateTaskInput {
  title?: string;
  description?: string;
  status?: "open" | "in_progress" | "done";
  priority?: "low" | "medium" | "high" | "urgent";
  due_date?: string | null;
  assigned_to?: string | null;
}

export interface UserViewResponse {
  view_key: string;
  layout_json: Record<string, unknown>;
  updated_at: string | null;
}

export async function listLeads(
  search?: string,
  options?: { include_deleted?: boolean }
): Promise<LeadDto[]> {
  const params = new URLSearchParams();
  if (search?.trim()) params.set("q", search.trim());
  if (options?.include_deleted) params.set("include_deleted", "true");
  const qs = params.toString();
  return apiFetch<LeadDto[]>(`/leads${qs ? `?${qs}` : ""}`, { auth: true });
}

export async function createLead(input: CreateLeadInput): Promise<LeadDto> {
  return apiFetch<LeadDto>("/leads", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export interface ImportLeadsResponse {
  created: number;
  updated: number;
  skipped: number;
  errors: Array<{ row: number; reason: string }>;
}

export async function importLeads(input: {
  rows: CreateLeadInput[];
  duplicate_mode: "skip" | "update" | "create";
}): Promise<ImportLeadsResponse> {
  return apiFetch<ImportLeadsResponse>("/leads/import", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function updateLead(
  id: string,
  input: UpdateLeadInput
): Promise<LeadDto> {
  return apiFetch<LeadDto>(`/leads/${id}`, {
    method: "PATCH",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function deleteLead(id: string, reason?: string): Promise<void> {
  const qs = reason?.trim() ? `?reason=${encodeURIComponent(reason.trim())}` : "";
  return apiFetch<void>(`/leads/${id}${qs}`, {
    method: "DELETE",
    auth: true,
  });
}

export async function restoreLead(id: string): Promise<LeadDto> {
  return apiFetch<LeadDto>(`/leads/${id}/restore`, {
    method: "POST",
    auth: true,
  });
}

export async function listTasks(params?: {
  lead_id?: string;
  status?: string;
  assigned_to?: string;
  include_deleted?: boolean;
}): Promise<TaskDto[]> {
  const search = new URLSearchParams();
  if (params?.lead_id) search.set("lead_id", params.lead_id);
  if (params?.status) search.set("status", params.status);
  if (params?.assigned_to) search.set("assigned_to", params.assigned_to);
  if (params?.include_deleted) search.set("include_deleted", "true");
  const qs = search.toString();
  return apiFetch<TaskDto[]>(`/tasks${qs ? `?${qs}` : ""}`, { auth: true });
}

export async function createTask(input: CreateTaskInput): Promise<TaskDto> {
  return apiFetch<TaskDto>("/tasks", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function updateTask(
  id: string,
  input: UpdateTaskInput
): Promise<TaskDto> {
  return apiFetch<TaskDto>(`/tasks/${id}`, {
    method: "PATCH",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function deleteTask(id: string, reason?: string): Promise<void> {
  const qs = reason?.trim() ? `?reason=${encodeURIComponent(reason.trim())}` : "";
  return apiFetch<void>(`/tasks/${id}${qs}`, {
    method: "DELETE",
    auth: true,
  });
}

export async function restoreTask(id: string): Promise<TaskDto> {
  return apiFetch<TaskDto>(`/tasks/${id}/restore`, {
    method: "POST",
    auth: true,
  });
}

export async function getUserView(viewKey: string): Promise<UserViewResponse> {
  return apiFetch<UserViewResponse>(`/user-views/${encodeURIComponent(viewKey)}`, {
    auth: true,
  });
}

export async function putUserView(
  viewKey: string,
  layoutJson: Record<string, unknown>
): Promise<UserViewResponse> {
  return apiFetch<UserViewResponse>(`/user-views/${encodeURIComponent(viewKey)}`, {
    method: "PUT",
    auth: true,
    body: JSON.stringify({ layout_json: layoutJson }),
  });
}

// --- Marketplace ---
export interface MarketplaceModuleDto {
  id: string;
  slug: string;
  module_type: "blueprint" | "addon" | string;
  display_name: string;
  description: string;
  is_paid: boolean;
  monthly_price_amount: number;
  currency: string;
  latest_version: string | null;
  install_status: "active" | "disabled" | "uninstalled" | null;
  is_primary_blueprint: boolean;
  can_enable_on_plan: boolean;
}

export interface MarketplaceResponse {
  plan_code: string;
  modules: MarketplaceModuleDto[];
}

export async function listMarketplace(): Promise<MarketplaceResponse> {
  return apiFetch<MarketplaceResponse>("/marketplace", { auth: true });
}

export async function toggleMarketplaceModule(
  slug: string,
  enable: boolean
): Promise<{ slug: string; status: string }> {
  return apiFetch<{ slug: string; status: string }>(
    `/marketplace/${encodeURIComponent(slug)}/toggle`,
    {
      method: "POST",
      auth: true,
      body: JSON.stringify({ enable }),
    }
  );
}

// --- Team & Roles ---
export interface TeamMemberDto {
  user_id: string;
  full_name: string;
  email: string;
  role_name: string;
  status: string;
}

export interface RoleDto {
  id: string;
  name: string;
  is_system_role: boolean;
  permission_codes: string[];
}

export interface PendingInviteDto {
  id: string;
  email: string;
  role_id: string;
  role_name: string;
  expires_at: string;
  created_at: string;
}

export interface TeamResponse {
  seat_limit: number;
  active_members: number;
  pending_invitations: number;
  seats_used: number;
  members: TeamMemberDto[];
  roles: RoleDto[];
  invitations: PendingInviteDto[];
  assignable_permissions: string[];
}

export interface CreateInvitationResponse {
  invitation_id: string;
  expires_at: string;
  dev_invite_token?: string;
}

export async function fetchTeam(): Promise<TeamResponse> {
  return apiFetch<TeamResponse>("/team", { auth: true });
}

export async function createInvitation(input: {
  email: string;
  role_id: string;
}): Promise<CreateInvitationResponse> {
  return apiFetch<CreateInvitationResponse>("/invitations", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function revokeInvitation(id: string): Promise<void> {
  return apiFetch<void>(`/invitations/${id}`, {
    method: "DELETE",
    auth: true,
  });
}

export interface CreateRoleResponse extends RoleDto {
  created_screen_slug?: string;
  created_screen_title?: string;
}

export async function createCustomRole(input: {
  name: string;
  permission_codes: string[];
  auto_create_screen?: boolean;
}): Promise<CreateRoleResponse> {
  return apiFetch<CreateRoleResponse>("/team/roles", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function updateRolePermissions(
  roleId: string,
  permissionCodes: string[]
): Promise<void> {
  return apiFetch<void>(`/team/roles/${roleId}/permissions`, {
    method: "PATCH",
    auth: true,
    body: JSON.stringify({ permission_codes: permissionCodes }),
  });
}

export async function setMemberRole(
  userId: string,
  roleId: string
): Promise<void> {
  return apiFetch<void>(`/team/members/${userId}/role`, {
    method: "POST",
    auth: true,
    body: JSON.stringify({ role_id: roleId }),
  });
}

export async function revokeMember(userId: string): Promise<void> {
  return apiFetch<void>(`/team/members/${userId}`, {
    method: "DELETE",
    auth: true,
  });
}

// --- Billing & Audit Logs ---
export interface QuotaItem {
  used: number;
  limit: number;
}

export interface BillingResponse {
  plan_code: string;
  status: string;
  currency: string;
  monthly_price_amount: number;
  current_period_end: string | null;
  seats: QuotaItem;
  ai_tokens: QuotaItem;
  workflow_executions: QuotaItem;
  storage: QuotaItem;
  storage_bytes_used: number;
}

export interface AuditLogDto {
  id: number;
  actor_user_id: string | null;
  actor_type: string;
  mcp_client_id: string | null;
  request_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  reason: string | null;
  diff_json: Record<string, unknown>;
  created_at: string;
}

export interface PendingActionDto {
  id: string;
  tenant_id: string;
  requested_by: string | null;
  actor_type: string;
  mcp_client_id: string | null;
  action_type: string;
  resource_type: string;
  resource_id: string | null;
  payload_json: Record<string, unknown>;
  payload_hash: string;
  reason: string | null;
  status: "pending" | "approved" | "rejected" | "expired" | "executed";
  approved_by: string | null;
  resolved_at: string | null;
  expires_at: string;
  created_at: string;
}

export async function fetchBilling(): Promise<BillingResponse> {
  return apiFetch<BillingResponse>("/billing", { auth: true });
}

export async function fetchAuditLogs(limit = 50): Promise<AuditLogDto[]> {
  return apiFetch<AuditLogDto[]>(`/audit-logs?limit=${limit}`, { auth: true });
}

export async function listPendingActions(): Promise<PendingActionDto[]> {
  return apiFetch<PendingActionDto[]>("/safety/pending-actions", { auth: true });
}

export async function resolvePendingAction(
  id: string,
  decision: "approved" | "rejected"
): Promise<PendingActionDto> {
  return apiFetch<PendingActionDto>(
    `/safety/pending-actions/${encodeURIComponent(id)}/resolve`,
    {
      method: "POST",
      auth: true,
      body: JSON.stringify({ decision }),
    }
  );
}

// --- Declarative v2.0 Dynamic Modules ---
import type { DynamicManifestV2 } from "@/lib/dynamic-manifest";

export interface ActiveManifestDto {
  module_id: string;
  slug: string;
  visibility: "public" | "private" | string;
  display_name: string;
  description: string;
  version: string;
  manifest: DynamicManifestV2;
}

export interface ModuleRecordDto {
  id: string;
  tenant_id: string;
  module_slug: string;
  title: string;
  status: string;
  data_json: Record<string, unknown>;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  deleted_by: string | null;
  deleted_by_actor_type: string | null;
  delete_reason: string | null;
}

export async function fetchActiveManifests(): Promise<ActiveManifestDto[]> {
  return apiFetch<ActiveManifestDto[]>("/modules/active/manifests", {
    auth: true,
  });
}

export interface AiGenerateScreenResponse {
  engine: "gemini" | "local_planner" | string;
  explanation: string;
  manifest: DynamicManifestV2;
}

export async function generateScreenWithAi(
  prompt: string
): Promise<AiGenerateScreenResponse> {
  return apiFetch<AiGenerateScreenResponse>("/modules/ai-generate", {
    method: "POST",
    auth: true,
    body: JSON.stringify({ prompt }),
  });
}

export async function publishManifest(input: {
  module_slug: string;
  display_name: string;
  description: string;
  version: string;
  manifest: DynamicManifestV2;
}): Promise<{ version_id: string; slug: string; version: string; visibility: string }> {
  return apiFetch("/modules/manifests", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export interface ScreenBuilderVersionDto {
  version: string;
  version_id: string;
  is_current: boolean;
  deprecated: boolean;
  published_at: string;
}

export interface ScreenBuilderDto {
  module_slug: string;
  title: string;
  visibility: string;
  version: string | null;
  manifest: DynamicManifestV2 | null;
  draft: {
    display_name: string;
    description: string;
    manifest: DynamicManifestV2;
    updated_at: string;
  } | null;
  versions: ScreenBuilderVersionDto[];
  updated_at: string | null;
}

export async function fetchScreenBuilder(slug: string): Promise<ScreenBuilderDto> {
  return apiFetch<ScreenBuilderDto>(
    `/modules/${encodeURIComponent(slug)}/builder`,
    { auth: true }
  );
}

export async function saveScreenDraft(
  slug: string,
  input: {
    display_name: string;
    description: string;
    manifest: DynamicManifestV2;
    expected_updated_at?: string | null;
  }
): Promise<{ module_slug: string; module_id: string; updated_at: string; display_name: string }> {
  return apiFetch(`/modules/${encodeURIComponent(slug)}/draft`, {
    method: "POST",
    auth: true,
    body: JSON.stringify({
      display_name: input.display_name,
      description: input.description,
      manifest: input.manifest,
      expected_updated_at: input.expected_updated_at ?? null,
    }),
  });
}

export async function publishScreenDraft(
  slug: string,
  expectedUpdatedAt: string
): Promise<{ slug: string; version: string; visibility: string }> {
  return apiFetch(`/modules/${encodeURIComponent(slug)}/publish`, {
    method: "POST",
    auth: true,
    body: JSON.stringify({ expected_updated_at: expectedUpdatedAt }),
  });
}

export async function rollbackScreen(
  slug: string,
  version: string
): Promise<{ slug: string; version: string }> {
  return apiFetch(`/modules/${encodeURIComponent(slug)}/rollback`, {
    method: "POST",
    auth: true,
    body: JSON.stringify({ version }),
  });
}

export async function listModuleRecords(
  slug: string,
  options?: { include_deleted?: boolean }
): Promise<ModuleRecordDto[]> {
  const qs = options?.include_deleted ? "?include_deleted=true" : "";
  return apiFetch<ModuleRecordDto[]>(
    `/modules/${encodeURIComponent(slug)}/records${qs}`,
    { auth: true }
  );
}

export async function createModuleRecord(
  slug: string,
  input: { title: string; status?: string; data_json: Record<string, unknown> }
): Promise<ModuleRecordDto> {
  return apiFetch<ModuleRecordDto>(
    `/modules/${encodeURIComponent(slug)}/records`,
    {
      method: "POST",
      auth: true,
      body: JSON.stringify(input),
    }
  );
}

export async function updateModuleRecord(
  slug: string,
  id: string,
  input: { title?: string; status?: string; data_json?: Record<string, unknown> }
): Promise<ModuleRecordDto> {
  return apiFetch<ModuleRecordDto>(
    `/modules/${encodeURIComponent(slug)}/records/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      auth: true,
      body: JSON.stringify(input),
    }
  );
}

export async function deleteModuleRecord(
  slug: string,
  id: string,
  reason?: string
): Promise<void> {
  const qs = reason?.trim() ? `?reason=${encodeURIComponent(reason.trim())}` : "";
  return apiFetch<void>(
    `/modules/${encodeURIComponent(slug)}/records/${encodeURIComponent(id)}${qs}`,
    { method: "DELETE", auth: true }
  );
}

export async function restoreModuleRecord(
  slug: string,
  id: string
): Promise<ModuleRecordDto> {
  return apiFetch<ModuleRecordDto>(
    `/modules/${encodeURIComponent(slug)}/records/${encodeURIComponent(id)}/restore`,
    { method: "POST", auth: true }
  );
}

// --- ModuIQ MCP Server Tokens ---
export interface McpTokenDto {
  id: string;
  user_id: string;
  name: string;
  token_prefix: string;
  scopes: string[];
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface CreateMcpTokenResponse {
  id: string;
  name: string;
  token_prefix: string;
  token: string;
  scopes: string[];
  expires_at: string | null;
}

export async function listMcpTokens(): Promise<McpTokenDto[]> {
  return apiFetch<McpTokenDto[]>("/mcp/tokens", { auth: true });
}

export async function createMcpToken(input: {
  name: string;
  scopes: string[];
  expires_in_days?: number;
}): Promise<CreateMcpTokenResponse> {
  return apiFetch<CreateMcpTokenResponse>("/mcp/tokens", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function revokeMcpToken(id: string): Promise<void> {
  return apiFetch<void>(`/mcp/tokens/${encodeURIComponent(id)}`, {
    method: "DELETE",
    auth: true,
  });
}

// --- MCP OAuth 2.1 Sign-In ---
export interface OAuthClientInfo {
  client_id: string;
  client_name: string;
}

export async function getOAuthClient(
  clientId: string
): Promise<OAuthClientInfo> {
  return apiFetch<OAuthClientInfo>(
    `/oauth/client/${encodeURIComponent(clientId)}`
  );
}

export interface OAuthAuthorizeInput {
  decision: "approve" | "deny";
  client_id: string;
  redirect_uri: string;
  scopes?: string[];
  state?: string;
  code_challenge?: string;
  code_challenge_method?: string;
}

export interface OAuthAuthorizeResponse {
  redirect_to: string;
  client_name?: string;
  scopes?: string[];
}

export async function authorizeOAuthMcp(
  input: OAuthAuthorizeInput
): Promise<OAuthAuthorizeResponse> {
  return apiFetch<OAuthAuthorizeResponse>("/oauth/authorize/approve", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

// --- Outbound MCP Client & Connectors ---
export interface ConnectorDto {
  id: string;
  tenant_id: string;
  provider:
    | "slack"
    | "notion"
    | "linear"
    | "n8n"
    | "custom_mcp"
    | "gmail"
    | "google_calendar"
    | "google_drive"
    | "github"
    | "hubspot"
    | "salesforce"
    | "jira"
    | "asana"
    | "trello"
    | "stripe"
    | "shopify"
    | "zapier"
    | "airtable"
    | string;
  display_name: string;
  endpoint_url: string;
  status: "active" | "paused" | "error" | string;
  enabled_tools: string[];
  has_secret: boolean;
  last_tested_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface WeeklyBriefingMetrics {
  new_leads_7d: number;
  won_leads_7d: number;
  lost_leads_7d: number;
  total_active_leads: number;
  open_pipeline_aed: number;
  won_value_aed: number;
  calls_logged_7d: number;
  open_tasks: number;
  overdue_tasks: number;
  completed_tasks_7d: number;
}

export interface WeeklyBriefingResponse {
  tenant_name: string;
  period_start: string;
  period_end: string;
  language: string;
  metrics: WeeklyBriefingMetrics;
  spoken_script: string;
}

export async function getWeeklyBriefing(
  lang: "en" | "ta" | "ar" = "en"
): Promise<WeeklyBriefingResponse> {
  return apiFetch<WeeklyBriefingResponse>(
    `/briefing/weekly?lang=${encodeURIComponent(lang)}`,
    { auth: true }
  );
}

export async function triggerWeeklyBriefingCall(input: {
  phone_number: string;
  webhook_url: string;
  language: "en" | "ta" | "ar";
  recipient_name?: string;
}): Promise<{
  dispatched: boolean;
  webhook_status: number;
  spoken_script: string;
  dispatched_at: string;
}> {
  return apiFetch("/briefing/weekly/call-now", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export interface QuoteLineItem {
  description: string;
  quantity: number;
  unit_price: number;
  line_total?: number;
}

export interface QuotationDto {
  id: string;
  tenant_id: string;
  lead_id: string | null;
  quote_number: string;
  customer_name: string;
  currency: "AED" | "INR" | "USD" | "SAR";
  tax_label: string;
  tax_rate_pct: number;
  subtotal: number;
  tax_amount: number;
  total_amount: number;
  line_items: QuoteLineItem[];
  status: "draft" | "sent" | "paid" | "cancelled";
  valid_until: string | null;
  payment_reference: string | null;
  paid_at: string | null;
  notes: string;
  created_at: string;
  updated_at: string;
}

export async function listQuotations(params?: {
  lead_id?: string;
  status?: string;
}): Promise<QuotationDto[]> {
  const sp = new URLSearchParams();
  if (params?.lead_id) sp.set("lead_id", params.lead_id);
  if (params?.status) sp.set("status", params.status);
  const qs = sp.toString();
  return apiFetch<QuotationDto[]>(`/quotations${qs ? `?${qs}` : ""}`, {
    auth: true,
  });
}

export async function createQuotation(input: {
  lead_id?: string | null;
  customer_name: string;
  currency: "AED" | "INR" | "USD" | "SAR";
  tax_label: string;
  tax_rate_pct: number;
  line_items: Array<{ description: string; quantity: number; unit_price: number }>;
  valid_until?: string | null;
  notes?: string;
}): Promise<QuotationDto> {
  return apiFetch<QuotationDto>("/quotations", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function updateQuotation(
  id: string,
  input: {
    status?: "draft" | "sent" | "paid" | "cancelled";
    payment_reference?: string;
    notes?: string;
  }
): Promise<QuotationDto> {
  return apiFetch<QuotationDto>(`/quotations/${id}`, {
    method: "PATCH",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function deleteQuotation(id: string): Promise<void> {
  return apiFetch<void>(`/quotations/${id}`, {
    method: "DELETE",
    auth: true,
  });
}

export async function listConnectors(): Promise<ConnectorDto[]> {
  return apiFetch<ConnectorDto[]>("/connectors", { auth: true });
}

export async function createConnector(input: {
  provider: string;
  display_name: string;
  endpoint_url: string;
  enabled_tools: string[];
  secret_token?: string;
}): Promise<ConnectorDto> {
  return apiFetch<ConnectorDto>("/connectors", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function updateConnector(
  id: string,
  input: {
    status?: "active" | "paused";
    enabled_tools?: string[];
    secret_token?: string;
  }
): Promise<ConnectorDto> {
  return apiFetch<ConnectorDto>(`/connectors/${encodeURIComponent(id)}`, {
    method: "PATCH",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function deleteConnector(id: string): Promise<void> {
  return apiFetch<void>(`/connectors/${encodeURIComponent(id)}`, {
    method: "DELETE",
    auth: true,
  });
}

// --- CRM Documents (Neon Object Storage) ---
export interface DocumentDto {
  id: string;
  tenant_id: string;
  lead_id: string | null;
  file_name: string;
  content_type: string;
  size_bytes: number;
  doc_type: string;
  is_verified: boolean;
  expiry_date: string | null;
  extracted_json: Record<string, string>;
  uploaded_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface UploadUrlResponse {
  document: DocumentDto;
  upload_url: string;
  expires_in: number;
}

export interface DownloadUrlResponse {
  id: string;
  file_name: string;
  download_url: string;
  expires_in: number;
}

export async function listDocuments(leadId?: string): Promise<DocumentDto[]> {
  const qs = leadId ? `?lead_id=${encodeURIComponent(leadId)}` : "";
  return apiFetch<DocumentDto[]>(`/documents${qs}`, { auth: true });
}

export async function createDocumentUploadUrl(input: {
  lead_id?: string | null;
  file_name: string;
  content_type: string;
  size_bytes: number;
  doc_type: string;
  is_verified?: boolean;
  expiry_date?: string | null;
  extracted_json?: Record<string, string>;
}): Promise<UploadUrlResponse> {
  return apiFetch<UploadUrlResponse>("/documents/upload-url", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function getDocumentDownloadUrl(
  id: string
): Promise<DownloadUrlResponse> {
  return apiFetch<DownloadUrlResponse>(
    `/documents/${encodeURIComponent(id)}/download-url`,
    { auth: true }
  );
}

export async function deleteDocument(id: string): Promise<void> {
  return apiFetch<void>(`/documents/${encodeURIComponent(id)}`, {
    method: "DELETE",
    auth: true,
  });
}

// --- Contact 360° Record, Pipelines, Sequences & Lead Scoring ---

export interface LeadActivityDto {
  id: string;
  lead_id: string;
  kind: "note" | "call" | "email" | "meeting" | "whatsapp" | "stage_change" | "sequence" | "system" | string;
  subject: string;
  body: string;
  outcome: string | null;
  duration_minutes: number | null;
  metadata: Record<string, unknown>;
  created_by: string | null;
  created_at: string;
}

export interface PipelineStageDto {
  id: string;
  pipeline_id: string;
  key: string;
  label: string;
  color: string;
  probability: number;
  position: number;
  is_won: boolean;
  is_lost: boolean;
}

export interface PipelineDto {
  id: string;
  tenant_id: string;
  name: string;
  description: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
  stages: PipelineStageDto[];
}

export interface SequenceStepDto {
  id: string;
  sequence_id: string;
  step_order: number;
  delay_days: number;
  channel: "email" | "whatsapp" | "task" | string;
  subject: string;
  body_template: string;
}

export interface SequenceDto {
  id: string;
  tenant_id: string;
  name: string;
  description: string;
  channel: "email" | "whatsapp" | "mixed" | string;
  is_active: boolean;
  enrolled_count: number;
  created_at: string;
  updated_at: string;
  steps: SequenceStepDto[];
}

export interface EnrollmentDto {
  id: string;
  sequence_id: string;
  sequence_name: string;
  lead_id: string;
  status: "active" | "paused" | "completed" | "unenrolled" | string;
  current_step: number;
  total_steps: number;
  next_run_at: string | null;
  enrolled_at: string;
  completed_at: string | null;
}

export interface Lead360Response {
  lead: LeadDto;
  activities: LeadActivityDto[];
  tasks: {
    id: string;
    title: string;
    status: string;
    priority: string;
    due_date: string | null;
    created_at: string;
  }[];
  quotations: {
    id: string;
    quote_number: string;
    currency: string;
    total_amount: number;
    status: string;
    valid_until: string | null;
    created_at: string;
  }[];
  documents: {
    id: string;
    file_name: string;
    doc_type: string;
    is_verified: boolean;
    expiry_date: string | null;
    created_at: string;
  }[];
  enrollments: EnrollmentDto[];
}

export interface LeadScoreResponse {
  lead_id: string;
  ai_score: number;
  score_breakdown: Record<string, unknown>;
}

export async function getLead360(leadId: string): Promise<Lead360Response> {
  return apiFetch<Lead360Response>(`/leads/${encodeURIComponent(leadId)}/360`, {
    auth: true,
  });
}

export async function createLeadActivity(
  leadId: string,
  input: {
    kind: string;
    subject?: string;
    body: string;
    outcome?: string;
    duration_minutes?: number;
  }
): Promise<LeadActivityDto> {
  return apiFetch<LeadActivityDto>(
    `/leads/${encodeURIComponent(leadId)}/activities`,
    {
      method: "POST",
      auth: true,
      body: JSON.stringify(input),
    }
  );
}

export async function recalculateLeadScore(
  leadId: string
): Promise<LeadScoreResponse> {
  return apiFetch<LeadScoreResponse>(
    `/leads/${encodeURIComponent(leadId)}/score`,
    {
      method: "POST",
      auth: true,
    }
  );
}

export async function listPipelines(): Promise<PipelineDto[]> {
  return apiFetch<PipelineDto[]>("/pipelines", { auth: true });
}

export async function createPipeline(input: {
  name: string;
  description?: string;
  is_default?: boolean;
  stages?: {
    key: string;
    label: string;
    color?: string;
    probability: number;
    is_won?: boolean;
    is_lost?: boolean;
  }[];
}): Promise<PipelineDto> {
  return apiFetch<PipelineDto>("/pipelines", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function listSequences(): Promise<SequenceDto[]> {
  return apiFetch<SequenceDto[]>("/sequences", { auth: true });
}

export async function createSequence(input: {
  name: string;
  description?: string;
  channel: string;
  is_active?: boolean;
  steps: {
    delay_days: number;
    channel: string;
    subject?: string;
    body_template: string;
  }[];
}): Promise<SequenceDto> {
  return apiFetch<SequenceDto>("/sequences", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function updateSequence(
  id: string,
  input: {
    name?: string;
    description?: string;
    channel?: string;
    is_active?: boolean;
    steps?: {
      delay_days: number;
      channel: string;
      subject?: string;
      body_template: string;
    }[];
  }
): Promise<SequenceDto> {
  return apiFetch<SequenceDto>(`/sequences/${encodeURIComponent(id)}`, {
    method: "PATCH",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function deleteSequence(id: string): Promise<void> {
  return apiFetch<void>(`/sequences/${encodeURIComponent(id)}`, {
    method: "DELETE",
    auth: true,
  });
}

export async function enrollLeadInSequence(
  sequenceId: string,
  leadId: string
): Promise<EnrollmentDto> {
  return apiFetch<EnrollmentDto>(
    `/sequences/${encodeURIComponent(sequenceId)}/enroll`,
    {
      method: "POST",
      auth: true,
      body: JSON.stringify({ lead_id: leadId }),
    }
  );
}

export async function updateEnrollmentStatus(
  enrollmentId: string,
  status: "active" | "paused" | "completed" | "unenrolled"
): Promise<EnrollmentDto> {
  return apiFetch<EnrollmentDto>(
    `/enrollments/${encodeURIComponent(enrollmentId)}`,
    {
      method: "PATCH",
      auth: true,
      body: JSON.stringify({ status }),
    }
  );
}

export async function advanceEnrollment(
  enrollmentId: string
): Promise<EnrollmentDto> {
  return apiFetch<EnrollmentDto>(
    `/enrollments/${encodeURIComponent(enrollmentId)}/advance`,
    {
      method: "POST",
      auth: true,
    }
  );
}

export interface DirectCrmMigrateResponse {
  provider: string;
  dry_run: boolean;
  pages_fetched: number;
  fetched_count: number;
  created_count: number;
  updated_count: number;
  skipped_count: number;
  preview: {
    external_id: string;
    record_type: string;
    full_name: string;
    email: string | null;
    phone: string | null;
    company_name: string | null;
    stage: string;
    estimated_value_aed: number;
  }[];
}

export async function fetchAndMigrateFromCrm(input: {
  provider: "hubspot" | "pipedrive" | "zoho" | "salesforce" | "airtable";
  api_token: string;
  target_scope?: string;
  entity_mode?: "contacts" | "deals" | "both";
  duplicate_mode?: "update" | "skip";
  max_records?: number;
  dry_run?: boolean;
}): Promise<DirectCrmMigrateResponse> {
  return apiFetch<DirectCrmMigrateResponse>("/crm/migrate/fetch", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

// --- Stockroom Fulfillment & Fleet Dispatch ---

export interface FulfillmentOrderDto {
  id: string;
  tenant_id: string;
  lead_id: string | null;
  order_number: string;
  customer_name: string;
  warehouse_zone: string;
  shelf_bin: string;
  items_count: number;
  order_value_aed: number;
  status: "queued" | "picking" | "packed" | "dispatched" | "delivered" | string;
  tracking_code: string;
  vehicle_code: string | null;
  vehicle_type: "car" | "van" | "truck" | "bike" | "arrow" | string;
  driver_name: string | null;
  route_name: string | null;
  eta_minutes: number | null;
  speed_kmh: number | null;
  lat: number | null;
  lng: number | null;
  heading: number | null;
  stops_away: number | null;
  public_tracking_token: string | null;
  last_ping_at: string | null;
  proof_of_delivery_note: string | null;
  delivered_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface FleetPingDto {
  id?: string;
  order_id?: string;
  vehicle_code?: string | null;
  lat: number;
  lng: number;
  speed_kmh: number;
  heading: number | null;
  source?: string;
  recorded_at: string;
}

export interface PublicTrackingDto {
  order_number: string;
  status: "queued" | "picking" | "packed" | "dispatched" | "delivered" | string;
  vehicle_code: string | null;
  vehicle_type: "car" | "van" | "truck" | "bike" | "arrow" | string;
  driver_name: string | null;
  route_name: string | null;
  eta_minutes: number | null;
  speed_kmh: number | null;
  lat: number | null;
  lng: number | null;
  heading: number | null;
  stops_away: number | null;
  last_ping_at: string | null;
  delivered_at: string | null;
  proof_of_delivery_note: string | null;
  created_at: string;
  updated_at: string;
  pings: FleetPingDto[];
}

export async function listFulfillmentOrders(): Promise<FulfillmentOrderDto[]> {
  return apiFetch<FulfillmentOrderDto[]>("/operations/orders", { auth: true });
}

export async function listOrderPings(orderId: string): Promise<FleetPingDto[]> {
  return apiFetch<FleetPingDto[]>(
    `/operations/orders/${encodeURIComponent(orderId)}/pings`,
    { auth: true }
  );
}

export async function simulateOrderStep(orderId: string): Promise<FulfillmentOrderDto> {
  return apiFetch<FulfillmentOrderDto>(
    `/operations/orders/${encodeURIComponent(orderId)}/simulate-step`,
    {
      method: "POST",
      auth: true,
    }
  );
}

export async function ingestOrderTelemetry(
  orderId: string,
  input: {
    lat: number;
    lng: number;
    speed_kmh: number;
    heading?: number;
    eta_minutes?: number;
    stops_away?: number;
    source?: "gps_webhook" | "simulator" | "driver_pwa" | "manual";
  }
): Promise<FulfillmentOrderDto> {
  return apiFetch<FulfillmentOrderDto>(
    `/operations/orders/${encodeURIComponent(orderId)}/telemetry`,
    {
      method: "POST",
      auth: true,
      body: JSON.stringify(input),
    }
  );
}

export async function getPublicTracking(token: string): Promise<PublicTrackingDto> {
  return apiFetch<PublicTrackingDto>(`/track/${encodeURIComponent(token)}`, {
    auth: false,
  });
}

export async function createFulfillmentOrder(input: {
  lead_id?: string | null;
  customer_name: string;
  warehouse_zone?: string;
  shelf_bin?: string;
  items_count?: number;
  order_value_aed?: number;
  vehicle_type?: "car" | "van" | "truck" | "bike" | "arrow";
}): Promise<FulfillmentOrderDto> {
  return apiFetch<FulfillmentOrderDto>("/operations/orders", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function updateFulfillmentOrder(
  id: string,
  input: {
    status?: string;
    warehouse_zone?: string;
    shelf_bin?: string;
    vehicle_code?: string;
    vehicle_type?: "car" | "van" | "truck" | "bike" | "arrow";
    driver_name?: string;
    route_name?: string;
    eta_minutes?: number;
    speed_kmh?: number;
    lat?: number;
    lng?: number;
    heading?: number;
    stops_away?: number;
    proof_of_delivery_note?: string;
  }
): Promise<FulfillmentOrderDto> {
  return apiFetch<FulfillmentOrderDto>(
    `/operations/orders/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      auth: true,
      body: JSON.stringify(input),
    }
  );
}

export async function seedSampleOperations(): Promise<FulfillmentOrderDto[]> {
  return apiFetch<FulfillmentOrderDto[]>("/operations/seed", {
    method: "POST",
    auth: true,
  });
}

// --- Hybrid Shared / Dedicated Tenant Database & Read-Only SQL Explorer ---

export interface TenantDatabaseDto {
  db_mode: "shared" | "dedicated" | string;
  dedicated_db_status: "none" | "connected" | "error" | string;
  dedicated_db_updated_at: string | null;
  copied?: {
    leads: number;
    tasks: number;
    quotations: number;
    fulfillment_orders: number;
  };
}

export interface ReadOnlySqlResponse {
  columns: string[];
  rows: Record<string, unknown>[];
  row_count: number;
}

export async function getTenantDatabaseSettings(): Promise<TenantDatabaseDto> {
  return apiFetch<TenantDatabaseDto>("/settings/database", { auth: true });
}

export async function updateTenantDatabaseSettings(input: {
  db_mode: "shared" | "dedicated";
  database_url?: string;
  copy_existing_data?: boolean;
}): Promise<TenantDatabaseDto> {
  return apiFetch<TenantDatabaseDto>("/settings/database", {
    method: "PUT",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function runReadOnlySql(sql: string): Promise<ReadOnlySqlResponse> {
  return apiFetch<ReadOnlySqlResponse>("/settings/database/query", {
    method: "POST",
    auth: true,
    body: JSON.stringify({ sql }),
  });
}

// --- B2B Companies & Developer Platform Monitoring ---

export interface CompanyDto {
  id: string;
  tenant_id: string;
  name: string;
  domain: string | null;
  industry: string | null;
  country: string;
  phone: string | null;
  annual_revenue_aed: number;
  owner_id: string | null;
  lead_count: number;
  created_at: string;
  updated_at: string;
}

export interface DomainEventDto {
  id: string;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  payload: Record<string, unknown>;
  status: "pending" | "processed" | "failed" | string;
  attempts: number;
  last_error: string | null;
  created_at: string;
  processed_at: string | null;
}

export interface DeveloperUsageSummary {
  leads_count: number;
  companies_count: number;
  orders_count: number;
  sequences_count: number;
  events_pending: number;
  events_processed: number;
  events_failed: number;
  events_total: number;
}

export async function listCompanies(q?: string): Promise<CompanyDto[]> {
  const qs = q?.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
  return apiFetch<CompanyDto[]>(`/companies${qs}`, { auth: true });
}

export async function createCompany(input: {
  name: string;
  domain?: string;
  industry?: string;
  country?: string;
  phone?: string;
  annual_revenue_aed?: number;
}): Promise<CompanyDto> {
  return apiFetch<CompanyDto>("/companies", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function listDomainEvents(): Promise<DomainEventDto[]> {
  return apiFetch<DomainEventDto[]>("/developer/events", { auth: true });
}

export async function getDeveloperUsage(): Promise<DeveloperUsageSummary> {
  return apiFetch<DeveloperUsageSummary>("/developer/usage", { auth: true });
}

// --- Customer Support Tickets & Dynamic CRM Segments ---

export interface TicketDto {
  id: string;
  tenant_id: string;
  lead_id: string | null;
  company_id: string | null;
  ticket_number: string;
  subject: string;
  description: string;
  channel: "whatsapp" | "email" | "phone" | "web_chat" | "manual" | string;
  priority: "low" | "medium" | "high" | "urgent" | string;
  status: "open" | "in_progress" | "waiting" | "resolved" | "closed" | string;
  assigned_to: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SegmentDto {
  id: string;
  tenant_id: string;
  name: string;
  description: string;
  filter_json: {
    stage?: string;
    source?: string;
    min_score?: number;
    min_value_aed?: number;
  };
  match_count: number;
  created_at: string;
  updated_at: string;
}

export async function listTickets(status?: string): Promise<TicketDto[]> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  return apiFetch<TicketDto[]>(`/tickets${qs}`, { auth: true });
}

export async function createTicket(input: {
  subject: string;
  description?: string;
  channel?: string;
  priority?: string;
  lead_id?: string;
  company_id?: string;
}): Promise<TicketDto> {
  return apiFetch<TicketDto>("/tickets", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function updateTicket(
  id: string,
  input: { status?: string; priority?: string }
): Promise<TicketDto> {
  return apiFetch<TicketDto>(`/tickets/${encodeURIComponent(id)}`, {
    method: "PATCH",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function listSegments(): Promise<SegmentDto[]> {
  return apiFetch<SegmentDto[]>("/segments", { auth: true });
}

export async function createSegment(input: {
  name: string;
  description?: string;
  filter_json: {
    stage?: string;
    source?: string;
    min_score?: number;
    min_value_aed?: number;
  };
}): Promise<SegmentDto> {
  return apiFetch<SegmentDto>("/segments", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function deleteSegment(id: string): Promise<void> {
  return apiFetch<void>(`/segments/${encodeURIComponent(id)}`, {
    method: "DELETE",
    auth: true,
  });
}

// --- Paid Ads Attribution & SEO Suite ---

export interface AdCampaignDto {
  id: string;
  tenant_id: string;
  name: string;
  platform: "meta_ads" | "google_ads" | "tiktok_ads" | "linkedin_ads" | "seo_organic" | string;
  utm_campaign: string;
  status: "draft" | "active" | "paused" | "ended" | string;
  currency: string;
  budget_amount: number;
  spend_amount: number;
  impressions: number;
  clicks: number;
  ctr_pct: number;
  cpc: number;
  attributed_leads: number;
  attributed_pipeline: number;
  won_revenue: number;
  cpl: number;
  roas: number;
  landing_url: string | null;
  start_date: string | null;
  end_date: string | null;
  created_at: string;
  updated_at: string;
}

export interface SeoPageDto {
  id: string;
  tenant_id: string;
  url: string;
  title: string;
  meta_description: string;
  primary_keyword: string;
  current_rank: number | null;
  target_rank: number | null;
  monthly_traffic: number;
  seo_score: number;
  indexed: boolean;
  status: "optimized" | "needs_work" | "draft" | string;
  audit_issues: string[];
  created_at: string;
  updated_at: string;
}

// --- 1-Click Authorized Ad Account Connections ---

export interface AdAccountDto {
  provider: "meta_ads" | "google_ads" | "tiktok_ads" | "linkedin_ads" | "snapchat_ads" | string;
  label: string;
  status: "connected" | "disconnected" | string;
  connection_mode: "oauth_live" | "sandbox" | string;
  oauth_configured: boolean;
  account_label: string;
  external_account_id: string | null;
  connected_at: string | null;
}

export interface ConnectAdAccountResponse {
  provider: string;
  status: string;
  connection_mode: string;
  oauth_configured: boolean;
  redirect_url: string | null;
  message: string;
}

// --- Website Analyzer & Business-Scoped AI Onboarding / Assistant ---

export interface AnalyzeWebsiteResponse {
  url: string;
  business_name: string;
  sector_slug: string;
  sector_label: string;
  summary: string;
  recommended_screens: string[];
  recommended_kpis: string[];
  omitted_areas: string[];
  scraped_title: string;
  scraped_description: string;
}

export interface AiOnboardingChatResponse {
  reply: string;
  refused: boolean;
  language: "ta" | "en" | string;
  sector_slug: string;
  sector_label: string;
  suggested_screens: string[];
  suggested_kpis: string[];
  engine: string;
}

export interface AnalyzeGithubResponse {
  repo: string;
  detected_stack: string[];
  scanned_files: string[];
  entities: string[];
  sector_slug: string;
  sector_label: string;
  summary: string;
  recommended_screens: string[];
  recommended_kpis: string[];
  omitted_areas: string[];
}

export interface AnalyzeAppApiResponse {
  api_url: string;
  api_type: string;
  entities: string[];
  sector_slug: string;
  sector_label: string;
  summary: string;
  recommended_screens: string[];
  recommended_kpis: string[];
  omitted_areas: string[];
}

export async function analyzeBusinessWebsite(
  url: string
): Promise<AnalyzeWebsiteResponse> {
  return apiFetch<AnalyzeWebsiteResponse>("/onboarding/analyze-website", {
    method: "POST",
    auth: true,
    body: JSON.stringify({ url }),
  });
}

export interface GithubAuthorizeResponse {
  oauth_configured: boolean;
  redirect_url: string | null;
  message: string;
}

export interface GithubRepoItem {
  full_name: string;
  name: string;
  private: boolean;
  language: string | null;
  description: string | null;
  updated_at: string | null;
}

export interface GithubReposResponse {
  login: string;
  repos: GithubRepoItem[];
  access_token: string | null;
}

export async function startGithubOAuth(): Promise<GithubAuthorizeResponse> {
  const redirect =
    typeof window !== "undefined"
      ? `${window.location.origin}/onboarding/github`
      : undefined;
  const qs = redirect ? `?redirect_uri=${encodeURIComponent(redirect)}` : "";
  return apiFetch<GithubAuthorizeResponse>(`/onboarding/github/authorize${qs}`, {
    auth: true,
  });
}

export async function exchangeGithubOAuthCode(
  code: string
): Promise<GithubReposResponse> {
  return apiFetch<GithubReposResponse>("/onboarding/github/exchange", {
    method: "POST",
    auth: true,
    body: JSON.stringify({ code }),
  });
}

export async function listGithubRepos(input: {
  username?: string;
  access_token?: string;
}): Promise<GithubReposResponse> {
  return apiFetch<GithubReposResponse>("/onboarding/github/repos", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function analyzeGithubRepo(input: {
  repo_url: string;
  github_token?: string;
}): Promise<AnalyzeGithubResponse> {
  return apiFetch<AnalyzeGithubResponse>("/onboarding/analyze-github", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function analyzeExistingAppApi(input: {
  api_url: string;
  anon_key?: string;
}): Promise<AnalyzeAppApiResponse> {
  return apiFetch<AnalyzeAppApiResponse>("/onboarding/analyze-app-api", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function sendAiOnboardingChat(input: {
  message: string;
  sector_slug?: string;
  business_summary?: string;
  website_url?: string;
}): Promise<AiOnboardingChatResponse> {
  return apiFetch<AiOnboardingChatResponse>("/onboarding/ai-chat", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function listAdAccounts(): Promise<AdAccountDto[]> {
  return apiFetch<AdAccountDto[]>("/ads/accounts", { auth: true });
}

export async function connectAdAccount(
  provider: string
): Promise<ConnectAdAccountResponse> {
  return apiFetch<ConnectAdAccountResponse>(
    `/ads/accounts/${encodeURIComponent(provider)}/connect`,
    { method: "POST", auth: true }
  );
}

export async function disconnectAdAccount(
  provider: string
): Promise<ConnectAdAccountResponse> {
  return apiFetch<ConnectAdAccountResponse>(
    `/ads/accounts/${encodeURIComponent(provider)}/disconnect`,
    { method: "POST", auth: true }
  );
}

export async function listAdCampaigns(): Promise<AdCampaignDto[]> {
  return apiFetch<AdCampaignDto[]>("/ads/campaigns", { auth: true });
}

export async function createAdCampaign(input: {
  name: string;
  platform: string;
  utm_campaign?: string;
  currency?: string;
  budget_amount?: number;
  spend_amount?: number;
  impressions?: number;
  clicks?: number;
  landing_url?: string;
}): Promise<AdCampaignDto> {
  return apiFetch<AdCampaignDto>("/ads/campaigns", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function updateAdCampaign(
  id: string,
  input: { status?: string; spend_amount?: number; impressions?: number; clicks?: number; budget_amount?: number }
): Promise<void> {
  return apiFetch<void>(`/ads/campaigns/${encodeURIComponent(id)}`, {
    method: "PATCH",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function deleteAdCampaign(id: string): Promise<void> {
  return apiFetch<void>(`/ads/campaigns/${encodeURIComponent(id)}`, {
    method: "DELETE",
    auth: true,
  });
}

export async function listSeoPages(): Promise<SeoPageDto[]> {
  return apiFetch<SeoPageDto[]>("/seo/pages", { auth: true });
}

export async function createSeoPage(input: {
  url: string;
  title: string;
  meta_description: string;
  primary_keyword: string;
  current_rank?: number | null;
  target_rank?: number | null;
  monthly_traffic?: number;
  indexed?: boolean;
}): Promise<SeoPageDto> {
  return apiFetch<SeoPageDto>("/seo/pages", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function deleteSeoPage(id: string): Promise<void> {
  return apiFetch<void>(`/seo/pages/${encodeURIComponent(id)}`, {
    method: "DELETE",
    auth: true,
  });
}

// --- Marketing Email Campaigns (Segment-Targeted) ---

export interface EmailCampaignDto {
  id: string;
  tenant_id: string;
  segment_id: string | null;
  segment_name: string | null;
  name: string;
  subject: string;
  preview_text: string;
  body_text: string;
  status: "draft" | "scheduled" | "sent" | string;
  recipient_count: number;
  sent_count: number;
  open_count: number;
  click_count: number;
  scheduled_at: string | null;
  sent_at: string | null;
  created_at: string;
  updated_at: string;
}

export async function listEmailCampaigns(): Promise<EmailCampaignDto[]> {
  return apiFetch<EmailCampaignDto[]>("/marketing/emails", { auth: true });
}

export async function createEmailCampaign(input: {
  segment_id?: string | null;
  name: string;
  subject: string;
  preview_text?: string;
  body_text: string;
}): Promise<EmailCampaignDto> {
  return apiFetch<EmailCampaignDto>("/marketing/emails", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function sendEmailCampaign(id: string): Promise<{
  id: string;
  status: string;
  recipient_count: number;
  sent_count: number;
}> {
  return apiFetch(`/marketing/emails/${encodeURIComponent(id)}/send`, {
    method: "POST",
    auth: true,
  });
}

export async function deleteEmailCampaign(id: string): Promise<void> {
  return apiFetch<void>(`/marketing/emails/${encodeURIComponent(id)}`, {
    method: "DELETE",
    auth: true,
  });
}

// --- Templates/Snippets, Meeting Scheduler & Workflows ---

export interface TemplateDto {
  id: string;
  title: string;
  shortcut: string;
  channel: string;
  subject: string;
  body: string;
  usage_count: number;
  created_at: string;
}

export interface MeetingLinkDto {
  id: string;
  slug: string;
  title: string;
  duration_minutes: number;
  location_type: string;
  is_active: boolean;
  bookings_count: number;
  created_at: string;
}

export interface WorkflowDto {
  id: string;
  name: string;
  description: string;
  trigger_event: string;
  action_type: string;
  action_config: Record<string, unknown>;
  is_active: boolean;
  run_count: number;
  last_run_at: string | null;
  created_at: string;
}

export async function listTemplates(): Promise<TemplateDto[]> {
  return apiFetch<TemplateDto[]>("/templates", { auth: true });
}
export async function createTemplate(input: {
  title: string;
  shortcut?: string;
  channel: string;
  subject?: string;
  body: string;
}): Promise<TemplateDto> {
  return apiFetch<TemplateDto>("/templates", { method: "POST", auth: true, body: JSON.stringify(input) });
}
export async function deleteTemplate(id: string): Promise<void> {
  return apiFetch<void>(`/templates/${encodeURIComponent(id)}`, { method: "DELETE", auth: true });
}

export async function listMeetingLinks(): Promise<MeetingLinkDto[]> {
  return apiFetch<MeetingLinkDto[]>("/meetings", { auth: true });
}
export async function createMeetingLink(input: {
  slug: string;
  title: string;
  duration_minutes: number;
  location_type: string;
}): Promise<MeetingLinkDto> {
  return apiFetch<MeetingLinkDto>("/meetings", { method: "POST", auth: true, body: JSON.stringify(input) });
}
export async function deleteMeetingLink(id: string): Promise<void> {
  return apiFetch<void>(`/meetings/${encodeURIComponent(id)}`, { method: "DELETE", auth: true });
}

export async function listWorkflows(): Promise<WorkflowDto[]> {
  return apiFetch<WorkflowDto[]>("/workflows", { auth: true });
}
export async function createWorkflow(input: {
  name: string;
  description?: string;
  trigger_event: string;
  action_type: string;
  action_config?: Record<string, unknown>;
}): Promise<WorkflowDto> {
  return apiFetch<WorkflowDto>("/workflows", { method: "POST", auth: true, body: JSON.stringify(input) });
}
export async function toggleWorkflow(id: string, is_active: boolean): Promise<void> {
  return apiFetch<void>(`/workflows/${encodeURIComponent(id)}`, { method: "PATCH", auth: true, body: JSON.stringify({ is_active }) });
}
export async function deleteWorkflow(id: string): Promise<void> {
  return apiFetch<void>(`/workflows/${encodeURIComponent(id)}`, { method: "DELETE", auth: true });
}
export async function runPendingOutbox(): Promise<{ events_processed: number; actions_executed: number }> {
  return apiFetch("/workflows/run-pending", { method: "POST", auth: true });
}

// --- Payments Revenue Hub (1-Click Redirect Connect & Payment Links) ---

export interface PaymentGatewayDto {
  id: string;
  provider: "stripe" | "tabby" | "cashfree" | "razorpay" | "paytabs" | "telr" | string;
  display_name: string;
  status: "connected" | "pending" | "disconnected" | string;
  account_id: string | null;
  mode: string;
  balance_available: number;
  balance_pending: number;
  balance_currency: string;
  last_synced_at: string | null;
  connected_at: string | null;
}

export interface PaymentTransactionDto {
  id: string;
  provider: string;
  external_id: string;
  customer_name: string;
  customer_email: string;
  currency: string;
  amount: number;
  status: string;
  method: string;
  created_at_provider: string | null;
  synced_at: string;
}

export interface SyncGatewayResponse {
  provider: string;
  synced_count: number;
  balance_available: number;
  balance_pending: number;
  balance_currency: string;
  message: string;
}

export async function syncPaymentGateway(provider: string): Promise<SyncGatewayResponse> {
  return apiFetch<SyncGatewayResponse>(
    `/payments/gateways/${encodeURIComponent(provider)}/sync`,
    { method: "POST", auth: true }
  );
}

export async function paymentGatewayCallback(
  provider: string,
  code: string
): Promise<SyncGatewayResponse> {
  return apiFetch<SyncGatewayResponse>(
    `/payments/gateways/${encodeURIComponent(provider)}/callback`,
    { method: "POST", auth: true, body: JSON.stringify({ code }) }
  );
}

export async function listPaymentTransactions(): Promise<PaymentTransactionDto[]> {
  return apiFetch<PaymentTransactionDto[]>("/payments/transactions", { auth: true });
}

export interface ConnectGatewayResponse {
  provider: string;
  status: string;
  redirect_url: string | null;
  message: string;
}

export interface PaymentLinkDto {
  id: string;
  provider: string;
  title: string;
  customer_name: string;
  currency: string;
  amount: number;
  status: "pending" | "paid" | "expired" | "cancelled" | string;
  checkout_url: string;
  paid_at: string | null;
  created_at: string;
}

export async function listPaymentGateways(): Promise<PaymentGatewayDto[]> {
  return apiFetch<PaymentGatewayDto[]>("/payments/gateways", { auth: true });
}

export async function connectPaymentGateway(provider: string): Promise<ConnectGatewayResponse> {
  return apiFetch<ConnectGatewayResponse>(`/payments/gateways/${encodeURIComponent(provider)}/connect`, {
    method: "POST",
    auth: true,
  });
}

export async function disconnectPaymentGateway(provider: string): Promise<void> {
  return apiFetch<void>(`/payments/gateways/${encodeURIComponent(provider)}/disconnect`, {
    method: "POST",
    auth: true,
  });
}

export async function listPaymentLinks(): Promise<PaymentLinkDto[]> {
  return apiFetch<PaymentLinkDto[]>("/payments/links", { auth: true });
}

export async function createPaymentLink(input: {
  provider: string;
  title: string;
  customer_name?: string;
  currency: string;
  amount: number;
}): Promise<PaymentLinkDto> {
  return apiFetch<PaymentLinkDto>("/payments/links", {
    method: "POST",
    auth: true,
    body: JSON.stringify(input),
  });
}

export async function markPaymentLinkPaid(id: string): Promise<void> {
  return apiFetch<void>(`/payments/links/${encodeURIComponent(id)}/mark-paid`, {
    method: "POST",
    auth: true,
  });
}
