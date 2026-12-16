export function getDatabaseUrl(): string {
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl) return databaseUrl;

  const urlTemplate = process.env.URL_DB;
  const password = process.env.passwordDB;
  if (!urlTemplate || !password) {
    throw new Error("Database configuration is missing. Set DATABASE_URL or URL_DB and passwordDB.");
  }

  const url = new URL(urlTemplate);
  url.password = password;
  return url.toString();
}
