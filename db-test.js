let pool;

const redactSecrets = (value) => {
  let message = String(value ?? "unavailable");
  const password = process.env.DB_PASSWORD;
  if (password) {
    message = message.split(password).join("[REDACTED]");
  }
  const user = process.env.DB_USER;
  if (user) {
    message = message.split(user).join("[REDACTED]");
  }
  return message
    .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, "[REDACTED CONNECTION STRING]")
    .replace(/(password\s*[:=]\s*)("[^"]*"|'[^']*'|[^,\s;]+)/gi, "$1[REDACTED]");
};

try {
  ({ pool } = await import("./db.js"));
  const { rows } = await pool.query(
    "SELECT current_database() AS database_name, current_user AS database_user, version() AS postgres_version"
  );
  const row = rows[0];
  if (!row) {
    throw new Error("Database query returned no row.");
  }

  console.log(`Database: ${row.database_name}`);
  console.log(`User: ${row.database_user}`);
  console.log(`PostgreSQL version: ${row.postgres_version}`);
} catch (error) {
  console.error("PostgreSQL connection test failed.");
  console.error(`Error code: ${redactSecrets(error?.code)}`);
  console.error(`Error message: ${redactSecrets(error?.message)}`);
  console.error(`Error severity: ${redactSecrets(error?.severity)}`);
  process.exitCode = 1;
} finally {
  if (pool) {
    try {
      await pool.end();
    } catch {
      console.error("Could not close the PostgreSQL pool cleanly.");
      process.exitCode = 1;
    }
  }
}
