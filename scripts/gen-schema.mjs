// Compiles the record schemas to standalone validators: the app's CSP has no 'unsafe-eval', and ajv
// otherwise compiles with `new Function` at run time. Output is git-ignored and rebuilt by check, build and vitest.
import { mkdirSync, writeFileSync } from 'node:fs';
import Ajv from 'ajv';
import standaloneCode from 'ajv/dist/standalone/index.js';
import { noteSchema, projectSchema, questionSchema, sourceSchema } from '../packages/core/src/model/schema.ts';

const ajv = new Ajv({ code: { source: true, esm: true } });
ajv
  .addSchema(projectSchema, 'project')
  .addSchema(sourceSchema, 'source')
  .addSchema(noteSchema, 'note')
  .addSchema(questionSchema, 'question');
const out = new URL('../packages/core/src/model/gen/', import.meta.url);
mkdirSync(out, { recursive: true });
const code = standaloneCode(ajv, {
  validateProject: 'project',
  validateSource: 'source',
  validateNote: 'note',
  validateQuestion: 'question',
});
// Even in ESM mode ajv `require`s its string-length helper (code points, per JSON Schema), so it's inlined.
const HELPER = 'require("ajv/dist/runtime/ucs2length").default';
const js = code.replace(HELPER, '((s) => [...s].length)');
if (js.includes('require(')) throw new Error('ajv output needs another runtime helper');
writeFileSync(new URL('validate.js', out), js);
const fn = `{ (data: unknown): boolean; errors?: { instancePath: string; message?: string }[] | null }`;
writeFileSync(
  new URL('validate.d.ts', out),
  ['Project', 'Source', 'Note', 'Question'].map((n) => `export declare const validate${n}: ${fn};\n`).join(''),
);
