export interface MembershipSummary {
  tenant_id: string;
  tenant_name: string;
  tenant_slug: string;
  role_id: string;
  role_name: string;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  userId: string;
  activeTenantId: string | null;
  memberships: MembershipSummary[];
}

const STORAGE_KEY = "moduiq.session.v1";
const SESSION_EVENT = "moduiq:session-change";

// NOTE: Local dev uses Bearer tokens stored in localStorage because apps/web (:3000)
// and apps/api (:8080) run on different origins during development. Move refresh tokens
// to HttpOnly SameSite cookies once both apps share a production origin.

function notifySessionChange(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(SESSION_EVENT));
  }
}

export function subscribeSession(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(SESSION_EVENT, onStoreChange);
  window.addEventListener("storage", onStoreChange);
  return () => {
    window.removeEventListener(SESSION_EVENT, onStoreChange);
    window.removeEventListener("storage", onStoreChange);
  };
}

export function getHasSessionSnapshot(): boolean {
  return Boolean(getSession());
}

export function getHasSessionServerSnapshot(): null {
  return null;
}

export function getSession(): AuthSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (!parsed.accessToken || !parsed.refreshToken || !parsed.userId) {
      return null;
    }
    return {
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken,
      userId: parsed.userId,
      activeTenantId: parsed.activeTenantId ?? null,
      memberships: Array.isArray(parsed.memberships) ? parsed.memberships : [],
    };
  } catch {
    return null;
  }
}

export function setSession(session: AuthSession): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    notifySessionChange();
  } catch {
    // Ignore storage quota / privacy mode errors gracefully.
  }
}

export function updateSessionAccessToken(
  accessToken: string,
  activeTenantId: string | null
): void {
  const existing = getSession();
  if (!existing) return;
  setSession({
    ...existing,
    accessToken,
    activeTenantId,
  });
}

export function clearSession(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    notifySessionChange();
  } catch {
    // Ignore storage errors.
  }
}

export function getSafeNextPath(raw: string | null): string | null {
  if (!raw) return null;
  if (raw.startsWith("/") && !raw.startsWith("//")) return raw;
  return null;
}
