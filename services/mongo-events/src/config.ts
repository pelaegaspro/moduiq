import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load repo-root .env first, then optional service-local .env
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config();

export interface ServiceConfig {
  port: number;
  mongodbUri: string;
  mongodbDb: string;
  moduiqApiUrl: string;
  serviceKey: string;
  corsAllowOrigin: string;
  geminiApiKey: string;
}

export function loadConfig(): ServiceConfig {
  const port = Number.parseInt(process.env.MONGO_EVENTS_PORT ?? "8090", 10);
  return {
    port: Number.isFinite(port) && port > 0 ? port : 8090,
    mongodbUri: (process.env.MONGODB_URI ?? "").trim(),
    mongodbDb: (process.env.MONGODB_DB ?? "moduiq").trim() || "moduiq",
    moduiqApiUrl: (process.env.MODUIQ_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:8080")
      .trim()
      .replace(/\/+$/, ""),
    serviceKey: (process.env.MONGO_EVENTS_SERVICE_KEY ?? "").trim(),
    corsAllowOrigin: (process.env.CORS_ALLOW_ORIGIN ?? "http://localhost:3000").trim() || "http://localhost:3000",
    geminiApiKey: (process.env.GEMINI_API_KEY ?? "").trim(),
  };
}
