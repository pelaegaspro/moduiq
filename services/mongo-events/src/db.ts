import mongoose from "mongoose";
import type { ServiceConfig } from "./config.js";

export type MongoStatus = "connected" | "disabled" | "disconnected";

let configured = false;

export async function connectMongo(config: ServiceConfig): Promise<MongoStatus> {
  if (!config.mongodbUri) {
    configured = false;
    console.warn(
      "[mongo-events] MONGODB_URI is unset — running in disabled mode (PostgreSQL unaffected)."
    );
    return "disabled";
  }

  configured = true;
  try {
    await mongoose.connect(config.mongodbUri, {
      dbName: config.mongodbDb,
      serverSelectionTimeoutMS: 5000,
    });
    console.log(`[mongo-events] Connected to MongoDB db="${config.mongodbDb}"`);
    return "connected";
  } catch (err) {
    console.warn(
      `[mongo-events] Could not connect to MongoDB (${err instanceof Error ? err.message : String(err)}). Starting anyway without MongoDB.`
    );
    return "disconnected";
  }
}

export function getMongoStatus(): MongoStatus {
  if (!configured) return "disabled";
  return mongoose.connection.readyState === 1 ? "connected" : "disconnected";
}

export function isMongoConnected(): boolean {
  return mongoose.connection.readyState === 1;
}

export async function disconnectMongo(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    console.log("[mongo-events] Disconnected from MongoDB.");
  }
}
