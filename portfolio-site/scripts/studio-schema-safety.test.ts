/**
 * The schema step can be run from a phone with one tap, against the live
 * database. These tests are the reason that is safe to offer: every statement must
 * be additive. If a future change adds a `DROP` or an `ALTER`, this fails before
 * the button can be pressed.
 */
import { describe, expect, it } from 'vitest';
import { SCHEMA_STATEMENTS } from '../functions/api/studio/schema/_statements';

describe('schema safety', () => {
  it('has 14 statements', () => expect(SCHEMA_STATEMENTS.length).toBe(14));

  it('never drops, deletes or alters anything', () => {
    for (const s of SCHEMA_STATEMENTS) {
      const upper = s.toUpperCase();
      expect(upper).not.toMatch(/\bDROP\b/);
      expect(upper).not.toMatch(/\bDELETE\b/);
      expect(upper).not.toMatch(/\bALTER\b/);
      expect(upper).not.toMatch(/\bTRUNCATE\b/);
      expect(upper).not.toMatch(/\bUPDATE\b/);
    }
  });

  it('every table statement is idempotent', () => {
    for (const s of SCHEMA_STATEMENTS) {
      expect(s.toUpperCase()).toContain('IF NOT EXISTS');
    }
  });
});
