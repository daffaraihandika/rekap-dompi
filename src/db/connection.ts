export function databaseConnection() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Isi DATABASE_URL pada environment server.");
  const certificate = process.env.DATABASE_CA_CERT?.replace(/\\n/g, "\n").trim();
  if (!certificate) return { connectionString };
  const url = new URL(connectionString);
  url.searchParams.delete("sslrootcert");
  url.searchParams.delete("sslmode");
  return { connectionString: url.toString(), ssl: { ca: certificate, rejectUnauthorized: true } };
}
