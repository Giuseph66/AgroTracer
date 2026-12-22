/**
 * Cria (ou recupera) o administrador da plataforma: quem cuida dos clientes.
 *
 *   npm run platform:admin -- voce@exemplo.com "Seu Nome"
 *
 * Pergunta a senha sem mostrar na tela. Rodar de novo com o mesmo e-mail troca a
 * senha e desliga a verificação em duas etapas — é a saída de quem perdeu os
 * dois. Só quem tem acesso ao servidor consegue usar; não há rota para isto.
 */
const { randomUUID } = require('node:crypto');
const readline = require('node:readline');
const { Client } = require('pg');

try { require('ts-node/register/transpile-only'); } catch { /* imagem de produção usa dist */ }
const load = (name) => {
  try { return require(`../dist/${name}`); } catch { return require(`../src/${name}`); }
};
const { hashPassword } = load('auth/password');

function ask(question) {
  if (!process.stdin.isTTY) {
    return new Promise((resolve) => {
      let text = '';
      process.stdin.on('data', (part) => { text += part; }).on('end', () => resolve(text.split('\n')[0]));
    });
  }
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.question(question, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
    rl._writeToOutput = () => {};
  });
}

async function main() {
  const [email, name] = process.argv.slice(2);
  if (!/^\S+@\S+\.\S+$/.test(email ?? '')) {
    throw new Error('use: npm run platform:admin -- voce@exemplo.com "Seu Nome"');
  }
  const password = await ask('Senha nova (12 letras ou números, no mínimo): ');
  if (password.length < 12) throw new Error('a senha precisa de pelo menos 12 caracteres');

  const client = new Client({
    host: process.env.PGHOST ?? 'localhost',
    port: Number(process.env.PGPORT ?? 5433),
    database: process.env.PGDATABASE ?? 'traceagro',
    user: process.env.PGUSER ?? 'traceagro_app',
    password: process.env.PGPASSWORD ?? 'traceagro_app_dev',
  });
  await client.connect();
  try {
    await client.query('BEGIN');
    const platform = (await client.query(
      `SELECT id FROM core.organization WHERE org_type = 'FOUNDATION' ORDER BY created_at LIMIT 1`)).rows[0];
    if (!platform) throw new Error('organização da plataforma não encontrada; rode as migrações');
    const found = (await client.query(
      `SELECT id, organization_id FROM core.app_user WHERE lower(email) = lower($1)`, [email])).rows[0];
    if (found && found.organization_id !== platform.id) {
      throw new Error('este e-mail já é de uma pessoa de um cliente; use outro para administrar a plataforma');
    }
    const id = found?.id ?? randomUUID();
    if (found) {
      await client.query(
        `UPDATE core.app_user
            SET password_hash = $2, name = COALESCE($3, name), status = 'ACTIVE', revoked_at = NULL,
                must_change_password = false, sessions_valid_from = date_trunc('second', now()),
                totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL
          WHERE id = $1`, [id, hashPassword(password), name ?? null]);
    } else {
      if (!name || name.trim().length < 2) throw new Error('informe também o nome, entre aspas');
      await client.query(
        `INSERT INTO core.app_user (id, oidc_subject, name, email, password_hash, organization_id)
         VALUES ($1::uuid, lower($2::text), $3, lower($2::text), $4, $5)`,
        [id, email, name.trim(), hashPassword(password), platform.id]);
    }
    await client.query(
      `INSERT INTO core.user_role_binding (user_id, organization_id, role_code, valid_from)
       SELECT $1, $2, 'ADMP', now()
        WHERE NOT EXISTS (SELECT 1 FROM core.user_role_binding
                           WHERE user_id = $1 AND organization_id = $2
                             AND role_code = 'ADMP' AND valid_to IS NULL)`, [id, platform.id]);
    await client.query(
      `INSERT INTO core.audit_log (id, actor_id, organization_id, action, target_type, target_id, detail)
       VALUES ($1, $2::uuid, $3, 'PLATFORM_ADMIN_SET', 'USER', $2::uuid::text, '{"via":"terminal"}')`,
      [randomUUID(), id, platform.id]);
    await client.query('COMMIT');
    console.log(`${found ? 'Senha trocada' : 'Administrador da plataforma criado'}: ${email.toLowerCase()}`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
