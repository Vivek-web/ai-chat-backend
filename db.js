import dotenv from "dotenv";
import { Pool } from "pg";

dotenv.config();

const databaseConfig = {
  DB_HOST: process.env.DB_HOST,
  DB_PORT: process.env.DB_PORT,
  DB_NAME: process.env.DB_NAME,
  DB_USER: process.env.DB_USER,
  DB_PASSWORD: process.env.DB_PASSWORD
};

const missingConfig = Object.entries(databaseConfig)
  .filter(([, value]) => value === undefined || value === "")
  .map(([name]) => name);

if (missingConfig.length > 0) {
  throw new Error(`Missing required database environment variables: ${missingConfig.join(", ")}`);
}

const port = Number(databaseConfig.DB_PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("DB_PORT must be an integer between 1 and 65535.");
}

export const pool = new Pool({
  host: databaseConfig.DB_HOST,
  port,
  database: databaseConfig.DB_NAME,
  user: databaseConfig.DB_USER,
  password: databaseConfig.DB_PASSWORD,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000
});

pool.on("error", () => {
  console.error("PostgreSQL pool encountered an idle client error.");
});
