import type { VercelRequest, VercelResponse } from '@vercel/node';
import { neon } from '@neondatabase/serverless';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const sql = neon(process.env.DATABASE_URL || '');
let authTablesReady: Promise<void> | null = null;

function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return 'scrypt$' + salt + '$' + scryptSync(password, salt, 64).toString('hex');
}

async function ensureAuthTables() {
  if (!authTablesReady) authTablesReady = (async () => {
    await sql`CREATE TABLE IF NOT EXISTS admin_sessions (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, email TEXT NOT NULL, role TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), expires_at TIMESTAMPTZ NOT NULL
    )`;
    await sql`CREATE INDEX IF NOT EXISTS admin_sessions_user_id_idx ON admin_sessions(user_id)`;
    await sql`CREATE TABLE IF NOT EXISTS admin_data (
      collection TEXT NOT NULL, id TEXT NOT NULL, data JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY(collection,id)
    )`;
    await sql`CREATE TABLE IF NOT EXISTS auth_login_attempts (
      id TEXT PRIMARY KEY, failed_count INT NOT NULL DEFAULT 0,
      window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), locked_until TIMESTAMPTZ NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
    const legacyUsers = await sql`SELECT id, data FROM admin_data WHERE collection='admin_users' AND COALESCE(data->>'password','')<>'' AND COALESCE(data->>'passwordHash','')=''`;
    for (const row of legacyUsers as any[]) {
      const updated = { ...row.data, passwordHash: hashPassword(String(row.data.password)) };
      delete updated.password;
      await sql`UPDATE admin_data SET data=\${JSON.stringify(updated)}::jsonb, updated_at=NOW() WHERE collection='admin_users' AND id=\${String(row.id)}`;
    }
  })().catch((error) => { authTablesReady = null; throw error; });
  await authTablesReady;
}

function readCookie(req: VercelRequest, name: string) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=');
    if (index < 0 || part.slice(0, index).trim() !== name) continue;
    try { return decodeURIComponent(part.slice(index + 1).trim()); } catch { return ''; }
  }
  return '';
}

export async function getAdminSession(req: VercelRequest) {
  await ensureAuthTables();
  const token = readCookie(req, 'luvia_admin_session');
  if (!token || token.length < 32) return null;
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const rows = await sql`SELECT s.user_id, d.data FROM admin_sessions s
    JOIN admin_data d ON d.collection='admin_users' AND d.id=s.user_id
    WHERE s.token_hash=\${tokenHash} AND s.expires_at>NOW() LIMIT 1`;
  if (!rows.length) return null;
  const data = rows[0].data as any;
  const { password, passwordHash, ...safe } = data || {};
  const user = { ...safe, id: String(rows[0].user_id), email: String(data?.email || rows[0].user_id).toLowerCase(), name: String(data?.name || data?.email || rows[0].user_id), role: String(data?.role || 'read_only') };
  if (!['admin', 'editor', 'read_only'].includes(user.role)) return null;
  return user;
}

export async function requireAdminSession(
  req: VercelRequest,
  res: VercelResponse,
  options: { write?: boolean; adminOnly?: boolean } = {}
) {
  const user = await getAdminSession(req);
  if (!user) {
    res.status(401).json({ error: 'Přihlášení vypršelo. Přihlaste se prosím znovu.' });
    return null;
  }
  if (options.adminOnly && user.role !== 'admin') {
    res.status(403).json({ error: 'Tuto akci může provést pouze hlavní administrátor.' });
    return null;
  }
  if (options.write && !['admin', 'editor'].includes(user.role)) {
    res.status(403).json({ error: 'Tento účet má pouze oprávnění ke čtení.' });
    return null;
  }
  return user;
}
