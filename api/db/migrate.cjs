/**
 * Aplica as migrações que faltam, em ordem, cada uma numa transação.
 *
 *   npm run migrate            aplica
 *   npm run migrate -- --list  só mostra o que falta
 *
 * Conecta como dono do schema (MIGRATE_USER / MIGRATE_PASSWORD): o papel da
 * aplicação não cria tabela, de propósito. Faça backup antes em banco de verdade.
 */
const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { Client } = require('pg');

const DIR = join(__dirname, 'migrations');
// Bancos anteriores ao controle de migração já têm tudo até aqui.
const LAST_UNTRACKED = '011_devices_pairing_web.sql';

async function applied(client) {
  const has = async (name) =>
    (await client.query('SELECT to_regclass($1) IS NOT NULL AS ok', [name])).rows[0].ok;
  if (await has('core.schema_migration')) {
    const { rows } = await client.query('SELECT name FROM core.schema_migration');
    return new Set(rows.map((row) => row.name));
  }
  const files = readdirSync(DIR).filter((name) => name.endsWith('.sql'));
  if (await has('core.pairing_code')) return new Set(files.filter((name) => name <= LAST_UNTRACKED));
  if (await has('core.event')) {
    throw new Error(`banco antigo sem controle de migração: aplique à mão até ${LAST_UNTRACKED} e rode de novo`);
  }
  return new Set();
}

async function main() {
  const client = new Client({
    host: process.env.PGHOST ?? 'localhost',
    port: Number(process.env.PGPORT ?? 5433),
    database: process.env.PGDATABASE ?? 'traceagro',
    user: process.env.MIGRATE_USER ?? 'traceagro',
    password: process.env.MIGRATE_PASSWORD ?? 'traceagro_dev',
  });
  await client.connect();
  try {
    // Duas subidas ao mesmo tempo não aplicam a mesma migração duas vezes.
    await client.query("SELECT pg_advisory_lock(hashtext('traceagro.migrate'))");
    const done = await applied(client);
    const pending = readdirSync(DIR).filter((name) => name.endsWith('.sql') && !done.has(name)).sort();
    if (process.argv.includes('--list')) {
      console.log(pending.length ? pending.join('\n') : 'nada a aplicar');
      return;
    }
    for (const name of pending) {
      let sql = readFileSync(join(DIR, name), 'utf8');
      // Papel é do servidor inteiro, não do banco: num segundo banco ele já existe.
      const role = await client.query("SELECT 1 FROM pg_roles WHERE rolname = 'traceagro_app'");
      if (role.rowCount) sql = sql.replace(/^CREATE ROLE traceagro_app\b.*;$/m, '');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        const tracked = await client.query("SELECT to_regclass('core.schema_migration') IS NOT NULL AS ok");
        if (tracked.rows[0].ok) {
          await client.query('INSERT INTO core.schema_migration (name) VALUES ($1) ON CONFLICT DO NOTHING', [name]);
        }
        await client.query('COMMIT');
        console.log(`aplicada ${name}`);
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`${name}: ${error.message}`);
      }
    }
    if (!pending.length) console.log('nada a aplicar');
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(`migração parou: ${error.message}`);
  process.exit(1);
});
