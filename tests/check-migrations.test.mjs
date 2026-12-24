import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findDestructive, findRlsProblems, hasMarker, parseSql } from '../scripts/check-migrations.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/check-migrations.mjs', import.meta.url));
const MARCA = 'burguera:destructive-approved';
const reglas = (sql) => findDestructive(parseSql(sql)).map((h) => h.rule);
const rls = (...sqls) => findRlsProblems(sqls.map((sql, i) => ({ file: `${i}.sql`, parsed: parseSql(sql) })), ['public']).length;

test('detecta cada operación destructiva', () => {
  for (const [sql, regla] of [
    ['drop table if exists clientes;', 'DROP TABLE'],
    ['ALTER TABLE a ADD b int, DROP COLUMN IF EXISTS c;', 'DROP COLUMN'],
    ['alter table "a" drop "c";', 'DROP COLUMN'],
    ['truncate a;', 'TRUNCATE'],
    ['delete from a;', 'DELETE sin WHERE'],
    ['delete from a using b;', 'DELETE sin WHERE'],
    ['delete from a using (select * from b where x) c;', 'DELETE sin WHERE'],
    ['with x as (delete from a returning *) select * from x where id = 1;', 'DELETE sin WHERE'],
    ['drop schema x cascade;', 'DROP SCHEMA'],
    ['do $$ begin if true then drop table a; end if; end $$;', 'DROP TABLE'],
    ["do $x$ begin execute 'truncate a'; end $x$;", 'TRUNCATE'],
  ]) assert.deepEqual(reglas(sql), [regla], sql);
});

test('no confunde operaciones inofensivas', () => {
  for (const sql of [
    'delete from a where id = 1;',
    '-- drop table a;\nselect 1;',
    '/* truncate a; /* anidado */ drop table b; */ select 1;',
    "insert into a values ('drop table b; truncate c;', E'it\\'s; drop table d;');",
    'alter table a drop constraint c, alter column d drop not null, alter column e drop default;',
    'alter publication p drop table a;',
    'create table a (b int references c on delete cascade);',
    'grant truncate, delete on a to b;',
    'create function f() returns void language sql as $$ delete from a; $$;',
    'create trigger t before truncate on a execute function f();',
  ]) assert.deepEqual(reglas(sql), [], sql);
});

test('informa de la línea real', () => {
  assert.equal(findDestructive(parseSql('select 1;\n\n-- hola\ndrop table a;'))[0].line, 4);
  assert.equal(findDestructive(parseSql('do $$\nbegin\n  drop table a;\nend $$;'))[0].line, 2);
});

test('el marcador solo vale dentro de un comentario', () => {
  assert.equal(hasMarker(parseSql(`-- ${MARCA}: tabla vacía\ndrop table a;`), MARCA), true);
  assert.equal(hasMarker(parseSql(`select '${MARCA}'; drop table a;`), MARCA), false);
});

test('RLS: exige activar y tener política', () => {
  assert.equal(rls('create table a (id int);'), 2);
  assert.equal(rls('create table a (id int); alter table a enable row level security;'), 1);
  assert.equal(rls('create table public.a (id int);', 'alter table only "public"."a" enable row level security; create policy "p" on a for select using (true);'), 0);
  assert.equal(rls('alter table a disable row level security;'), 1);
});

test('RLS: ignora esquemas no expuestos, temporales y tablas ya retiradas', () => {
  assert.equal(rls('create table privado.a (id int);'), 0);
  assert.equal(rls('create temp table a (id int);'), 0);
  assert.equal(rls('create table a (id int); drop table a;'), 0);
});

const repo = (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'mig-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd, encoding: 'utf8' }).trim();
  const put = (f, s) => { mkdirSync(dirname(join(cwd, f)), { recursive: true }); writeFileSync(join(cwd, f), s); };
  const commit = () => { git('add', '-A'); git('commit', '-qm', 'x'); return git('rev-parse', 'HEAD'); };
  const run = (...a) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...a], { cwd, encoding: 'utf8', env: { PATH: process.env.PATH } });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  git('init', '-qb', 'main');
  return { put, commit, run };
};

test('CLI: solo mira las migraciones nuevas y falla si destruyen sin marcador', (t) => {
  const r = repo(t);
  r.put('supabase/migrations/1.sql', 'drop table vieja;');
  const base = r.commit();
  r.put('otra.sql', 'drop table x;');
  r.commit();
  assert.equal(r.run('--base', base).code, 0);
  r.put('supabase/migrations/2.sql', 'drop table nueva;');
  r.commit();
  const malo = r.run('--base', base);
  assert.equal(malo.code, 1);
  assert.match(malo.out, /2\.sql.*DROP TABLE/s);
  assert.doesNotMatch(malo.out, /1\.sql/);
  r.put('supabase/migrations/2.sql', `-- ${MARCA}\ndrop table nueva;`);
  r.commit();
  assert.equal(r.run('--base', base).code, 0);
});

test('CLI: RLS automática solo con Supabase; down.sql no cuenta', (t) => {
  const r = repo(t);
  r.put('a', '');
  const base = r.commit();
  r.put('prisma/migrations/1/migration.sql', 'create table a (id int);');
  r.put('prisma/migrations/1/down.sql', 'drop table a;');
  r.commit();
  assert.equal(r.run('--base', base).code, 0);
  assert.equal(r.run('--base', base, '--require-rls', 'true').code, 1);
  r.put('supabase/migrations/2.sql', 'create table b (id int);');
  r.commit();
  assert.equal(r.run('--base', base).code, 1);
  assert.equal(r.run('--base', base, '--require-rls', 'false').code, 0);
});

test('CLI: una base inexistente es un error, no un verde', (t) => {
  const r = repo(t);
  r.put('migrations/1.sql', '');
  r.commit();
  assert.equal(r.run('--base', 'no-existe').code, 2);
});

test('CLI: sin base (primer push) revisa todo el histórico', (t) => {
  const r = repo(t);
  r.put('migrations/1.sql', 'truncate a;');
  r.commit();
  assert.equal(r.run('--base', '0'.repeat(40)).code, 1);
});
