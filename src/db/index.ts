import { neon } from "@neondatabase/serverless";
import { drizzle, type NeonHttpDatabase } from "drizzle-orm/neon-http";
import * as schema from "./schema";

let database: NeonHttpDatabase<typeof schema> | undefined;
let transactionClient: ReturnType<typeof neon> | undefined;

export function getDb(): NeonHttpDatabase<typeof schema> {
  if (database) return database;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL must be set before accessing the database.");
  }

  database = drizzle(neon(connectionString), { schema });
  return database;
}

export function getNeonTransactionClient() {
  if (transactionClient) return transactionClient;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL must be set before accessing the database.");
  }

  transactionClient = neon(connectionString, { fullResults: true });
  return transactionClient;
}
