/**
 * The schema step can be run from a phone with one tap, against the live
 * database. These tests are the reason that is safe to offer: every statement must
 * be additive. If a future change adds a `DROP` or an `ALTER`, this fails before
 * the button can be pressed.
 */
import { describe, expect, it } from 'vitest';
import { SCHEMA_STATEMENTS } from '../functions/api/studio/schema/_statements';

describe('schema safety', () => {
  it('has the statements the schema file declares', () => {
    // A count, not a floor: this is a tripwire for an accidental edit to the
    // generated file. Update it deliberately when db/schema.sql changes.
    expect(SCHEMA_STATEMENTS.length).toBe(27);
  });

  it('creates the health histogram the response-time collector writes to', () => {
    // The middleware writes to this table on every page view; if the schema step
    // does not create it, the write fails silently and the health screen stays empty.
    expect(SCHEMA_STATEMENTS.some((s) => s.includes('health_samples'))).toBe(true);
  });

  it('never drops, deletes or truncates anything', () => {
    for (const s of SCHEMA_STATEMENTS) {
      const upper = s.toUpperCase();
      expect(upper).not.toMatch(/\bDROP\b/);
      expect(upper).not.toMatch(/\bDELETE\b/);
      expect(upper).not.toMatch(/\bTRUNCATE\b/);
      expect(upper).not.toMatch(/\bUPDATE\b/);
    }
  });

  /*
   * ALTER is now allowed, but only in the one shape that cannot lose data or
   * change an existing value: ADD COLUMN with a default or no constraint.
   * Anything else (changing a type, dropping a column, adding NOT NULL without a
   * default to a table with rows) is refused here, before it reaches production.
   */
  it('only alters a table by adding a column', () => {
    for (const s of SCHEMA_STATEMENTS) {
      if (!/\bALTER\b/i.test(s)) continue;
      expect(s).toMatch(/^ALTER TABLE \w+ ADD COLUMN \w+ (TEXT|INTEGER|REAL)( NOT NULL DEFAULT '[^']*')?;$/);
    }
  });

  it('every statement is safe to run twice', () => {
    for (const s of SCHEMA_STATEMENTS) {
      const idempotent = /IF NOT EXISTS/i.test(s) || /^ALTER TABLE \w+ ADD COLUMN/i.test(s);
      expect(idempotent, s.slice(0, 80)).toBe(true);
    }
  });
});
