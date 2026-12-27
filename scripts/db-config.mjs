// @ts-check
/**
 * Database environment policy (BRITECH Neon-options audit, 2026-12-27).
 *
 * Pure helpers, no credentials: they only inspect the *shape* of a
 * connection string (host suffix) and deployment env names, and never log
 * or return secret material. Shared by src/lib/db.ts (runtime) and
 * scripts/migrate.mjs (build-time migrations) so both enforce one policy:
 *
 *  1. Production runtime uses the Neon **pooled** endpoint (`-pooler` host).
 *     A direct host in production still works but is warned about, because
 *     serverless instances each opening direct connections exhaust Neon
 *     connection limits.
 *  2. Migrations prefer a **direct/unpooled** URL
 *     (`DATABASE_URL_UNPOOLED` / `DIRECT_URL`) — DDL and advisory locks are
 *     not safe through a transaction-mode pooler.
 *  3. Preview deployments never migrate: a preview build must not apply
 *     schema changes to whatever database its env points at (which may be
 *     production). Only production, local runs, or an explicit
 *     `MUKUYU_ALLOW_MIGRATIONS=1` run migrations.
 *  4. No silent fallback in production: if the production deployment has
 *     no DATABASE_URL, fail closed instead of quietly serving the embedded
 *     PGlite preview database as if it were the school database.
 */

/** @param {unknown} v @returns {string|undefined} */
const clean = (v) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** @param {string|undefined} url @returns {string|undefined} Hostname of a postgres URL, or undefined when unparseable. Never throws. */
export function databaseHost(url) {
  const value = clean(url);
  if (!value) return undefined;
  try {
    return new URL(value).hostname.toLowerCase() || undefined;
  } catch {
    return undefined;
  }
}

/** @param {string|undefined} url @returns {boolean} Neon pooled endpoints put `-pooler` in the first host label. */
export function isPooledDatabaseUrl(url) {
  const host = databaseHost(url);
  return Boolean(host && host.split(".")[0].endsWith("-pooler"));
}

/** @param {string|undefined} url @returns {boolean} */
export function isNeonDatabaseUrl(url) {
  const host = databaseHost(url);
  return Boolean(host && (host.endsWith(".neon.tech") || host.includes("neon.")));
}

/** @param {Record<string,string|undefined>} env @returns {"production"|"preview"|"development"|"local"} */
export function deploymentKind(env) {
  const vercel = clean(env.VERCEL_ENV)?.toLowerCase();
  if (vercel === "production") return "production";
  if (vercel === "preview") return "preview";
  if (vercel === "development") return "development";
  return "local";
}

/**
 * Decide the runtime backend. Production without DATABASE_URL is fatal
 * (unless this is the desktop build with its own on-disk PGlite directory,
 * which is a deliberate local database, not a silent fallback).
 *
 * @param {Record<string,string|undefined>} env
 * @returns {{backend:"neon"|"pglite", fatal?:string, warnings:string[]}}
 */
export function runtimeDbDecision(env) {
  const url = clean(env.DATABASE_URL);
  const kind = deploymentKind(env);
  /** @type {string[]} */ const warnings = [];
  if (url) {
    if (kind === "production" && isNeonDatabaseUrl(url) && !isPooledDatabaseUrl(url)) {
      warnings.push(
        "[db] DATABASE_URL is a direct (unpooled) Neon endpoint in production. " +
          "Use the pooled (-pooler) connection string for the runtime DATABASE_URL " +
          "and keep the direct string in DATABASE_URL_UNPOOLED for migrations.",
      );
    }
    if (kind === "preview") {
      warnings.push(
        "[db] Preview deployment has DATABASE_URL set. It must point at a Neon " +
          "preview/branch database, never the production database.",
      );
    }
    return { backend: "neon", warnings };
  }
  const desktopLocal = Boolean(clean(env.MUKUYU_PGLITE_DATA_DIR));
  if (kind === "production" && !desktopLocal) {
    return {
      backend: "pglite",
      fatal:
        "DATABASE_URL is not set on the production deployment. Refusing to " +
        "serve the embedded preview database as the school database. Set the " +
        "Neon pooled DATABASE_URL in the production environment.",
      warnings,
    };
  }
  return { backend: "pglite", warnings };
}

/**
 * Decide whether build-time migrations may run, and against which URL.
 * Preview/development Vercel builds never migrate unless explicitly allowed;
 * local runs (no VERCEL_ENV) keep the previous behaviour so a developer can
 * migrate a database they configured themselves.
 *
 * @param {Record<string,string|undefined>} env
 * @returns {{run:boolean, reason:string, source?:string, warnings:string[]}}
 */
export function migrationDecision(env) {
  const kind = deploymentKind(env);
  const explicit = clean(env.MUKUYU_ALLOW_MIGRATIONS) === "1";
  /** @type {string[]} */ const warnings = [];

  const unpooled = clean(env.DATABASE_URL_UNPOOLED);
  const direct = clean(env.DIRECT_URL);
  const pooled = clean(env.DATABASE_URL);
  const source = unpooled
    ? "DATABASE_URL_UNPOOLED"
    : direct
      ? "DIRECT_URL"
      : pooled
        ? "DATABASE_URL"
        : undefined;
  const url = unpooled ?? direct ?? pooled;

  if (!url || !source) {
    return {
      run: false,
      reason: "DATABASE_URL not set — skipping (the PGLite fallback migrates itself).",
      warnings,
    };
  }
  if ((kind === "preview" || kind === "development") && !explicit) {
    return {
      run: false,
      reason:
        `${kind} deployment — migrations skipped so a preview build can never ` +
        "change the production database. Set MUKUYU_ALLOW_MIGRATIONS=1 only " +
        "when this deployment points at its own branch database.",
      source,
      warnings,
    };
  }
  if (isPooledDatabaseUrl(url)) {
    warnings.push(
      "[migrate] Migration connection is a pooled (-pooler) endpoint. DDL and " +
        "advisory locks are safer on a direct connection: set " +
        "DATABASE_URL_UNPOOLED (Neon direct string) for migrations.",
    );
  }
  return { run: true, reason: `${kind} deployment`, source, warnings };
}

/** @param {Record<string,string|undefined>} env @returns {string|undefined} The connection string migrations should use, per migrationDecision. */
export function migrationDatabaseUrl(env) {
  return clean(env.DATABASE_URL_UNPOOLED) ?? clean(env.DIRECT_URL) ?? clean(env.DATABASE_URL);
}
