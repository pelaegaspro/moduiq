import type { Request, Response, NextFunction } from "express";
import type { ServiceConfig } from "./config.js";

export interface AuthenticatedContext {
  tenant_id: string;
  user_id?: string;
}

export interface AuthedRequest extends Request {
  auth?: AuthenticatedContext;
}

interface MePayload {
  tenant?: { id?: string };
  user?: { id?: string };
}

/**
 * Resolves tenant_id strictly from a verified ModuIQ bearer token (`GET /me`),
 * or from an explicit internal server-to-server service key when configured.
 * Client-supplied tenant_id headers/body fields are never trusted on bearer requests.
 */
export function createAuthMiddleware(config: ServiceConfig) {
  return async function requireAuth(
    req: AuthedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    const serviceKeyHeader = req.header("x-service-key")?.trim();
    if (config.serviceKey && serviceKeyHeader && serviceKeyHeader === config.serviceKey) {
      const tenantId = req.header("x-tenant-id")?.trim();
      if (!tenantId) {
        res.status(400).json({ error: "x-tenant-id is required for internal service calls." });
        return;
      }
      req.auth = { tenant_id: tenantId, user_id: req.header("x-user-id")?.trim() };
      next();
      return;
    }

    const authHeader = req.header("authorization")?.trim();
    if (!authHeader || !authHeader.toLowerCase().startsWith("bearer ")) {
      res.status(401).json({ error: "Missing Authorization bearer token." });
      return;
    }

    try {
      const meRes = await fetch(`${config.moduiqApiUrl}/me`, {
        headers: { Authorization: authHeader },
        signal: AbortSignal.timeout(5000),
      });
      if (!meRes.ok) {
        res.status(401).json({ error: "Invalid or expired session token." });
        return;
      }
      const payload = (await meRes.json()) as MePayload;
      const tenantId = payload.tenant?.id?.trim();
      if (!tenantId) {
        res.status(403).json({ error: "Authenticated session has no tenant context." });
        return;
      }
      req.auth = { tenant_id: tenantId, user_id: payload.user?.id };
      next();
    } catch {
      res.status(502).json({ error: "Unable to verify session with ModuIQ API." });
    }
  };
}
