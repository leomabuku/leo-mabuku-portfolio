/**
 * Turns db/schema.sql into a TypeScript module so the Studio can create the D1
 * tables from a phone. Run `npm run schema` after editing db/schema.sql.
 */
import { readFile, writeFile } from 'node:fs/promises';

const SQL_PATH = new URL('../db/schema.sql', import.meta.url);
const OUT_PATH = new URL('../functions/api/studio/schema/_statements.ts', import.meta.url);

const sql = await readFile(SQL_PATH, 'utf8');

const statements = [];
let buffer = [];
for (const line of sql.split('\n')) {
  if (line.trim().startsWith('--')) continue;
  buffer.push(line);
  if (!line.includes(';')) continue;
  for (const part of buffer.join('\n').split(';')) {
    const trimmed = part.trim();
    if (trimmed) statements.push(`${trimmed};`);
  }
  buffer = [];
}
const tail = buffer.join('\n').trim();
if (tail) statements.push(tail);

const body = statements.map((s) => `  ${JSON.stringify(s.replace(/\s+/g, ' ').trim())},`).join('\n');
const out = `// Generated from db/schema.sql by scripts/generate-schema.mjs. Do not edit by hand.\nexport const SCHEMA_STATEMENTS: string[] = [\n${body}\n];\n`;

await writeFile(OUT_PATH, out, 'utf8');
console.log(`schema: wrote ${statements.length} statements`);
