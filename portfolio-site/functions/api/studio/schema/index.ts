import type { StudioEnv } from '../_lib/session';
import { guardMutation, jsonResponse, unauthorizedMessage, verifyAnySession, writeAuditLog } from '../_lib/session';
import { SCHEMA_STATEMENTS } from './_statements';

/**
 * POST /api/studio/schema
 *
 * Creates the D1 tables from db/schema.sql, so the setup step can be done from
 * the Studio on a phone instead of a terminal. Every statement is
 * `IF NOT EXISTS`, so running it twice is harmless and no existing row is
 * touched.
 */

interface SchemaEnv extends StudioEnv {
  STUDIO_DB?: {
    prepare(query: string): {
      run(): Promise<{ success: boolean }>;
      all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
    };
  };
}

const TABLES = [
  'studio_messages',
  'studio_audit_logs',
  'visit_events',
  'content_revisions',
  'content_releases',
  'studio_state',
  'studio_mobile_tokens',
  'health_samples',
];

export const onRequestGet: PagesFunction<SchemaEnv> = async ({ request, env }) => {
  const session = await verifyAnySession(request, env);
  if (!session) {
    // A phone that was signed out or has an expired token must be told which, so
    // the app can send the user to sign-in with a reason instead of a dead screen.
    return jsonResponse({ ok: false, error: 'unauthorized', message: unauthorizedMessage(request, env) }, 401);
  }

  if (!env.STUDIO_DB) return jsonResponse({ ok: true, dbConnected: false, tables: [] });

  const present: string[] = [];
  for (const table of TABLES) {
    try {
      await env.STUDIO_DB.prepare(`SELECT 1 FROM ${table} LIMIT 1`).all();
      present.push(table);
    } catch {
      // Missing table: reported as absent rather than thrown.
    }
  }

  return jsonResponse({ ok: true, dbConnected: true, tables: present, expected: TABLES });
};

export const onRequestPost: PagesFunction<SchemaEnv> = async ({ request, env }) => {
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;
  const session = guard.session;

  if (!env.STUDIO_DB) {
    return jsonResponse(
      { ok: false, error: 'db_not_configured', message: 'Bind STUDIO_DB in Cloudflare Pages first.' },
      503
    );
  }

  /*
   * D1 has no `ADD COLUMN IF NOT EXISTS`, so a migration that adds a column fails
   * on the second run with "duplicate column name". That is the expected outcome
   * of re-running, not a problem: the column is there, which is what the statement
   * wanted. Every other error is still reported.
   */
  const isAlreadyApplied = (message: string) =>
    /duplicate column name|already exists/i.test(message);

  const failures: Array<{ statement: string; error: string }> = [];
  let alreadyApplied = 0;
  for (const statement of SCHEMA_STATEMENTS) {
    try {
      await env.STUDIO_DB.prepare(statement).run();
    } catch (error) {
      const message = (error as Error).message;
      if (isAlreadyApplied(message)) {
        alreadyApplied += 1;
        continue;
      }
      failures.push({ statement: statement.slice(0, 80), error: message.slice(0, 200) });
    }
  }

  await writeAuditLog(env, session.login, 'schema.apply', 'STUDIO_DB', `${SCHEMA_STATEMENTS.length} statements`);

  return jsonResponse({
    ok: failures.length === 0,
    applied: SCHEMA_STATEMENTS.length - failures.length - alreadyApplied,
    alreadyApplied,
    failures,
  });
};
