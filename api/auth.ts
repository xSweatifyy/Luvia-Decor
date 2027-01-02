import type { VercelRequest, VercelResponse } from '@vercel/node';
import { neon } from '@neondatabase/serverless';
import { Resend } from 'resend';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const sql = neon(process.env.DATABASE_URL || '');
const COOKIE = 'luvia_admin_session';
const SESSION_SECONDS = 8 * 60 * 60;
let schemaReady: Promise<void> | null = null;

function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return 'scrypt$' + salt + '$' + scryptSync(password, salt, 64).toString('hex');
}
function verifyPassword(password: string, stored: string) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt' || !/^[a-f0-9]{32}$/i.test(parts[1]) || !/^[a-f0-9]{128}$/i.test(parts[2])) return false;
  const expected = Buffer.from(parts[2], 'hex');
  const actual = scryptSync(password, parts[1], 64);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
function safeUser(data: any, id: string) {
  const { password, passwordHash, ...safe } = data || {};
  return { ...safe, id, email: String(data?.email || id).toLowerCase(), name: String(data?.name || data?.email || id), role: String(data?.role || 'read_only') };
}
async function ensureTables() {
  if (!schemaReady) schemaReady = (async () => {
    await sql\`DO $auth_schema$
    BEGIN
      PERFORM pg_advisory_xact_lock(724190261);
      CREATE TABLE IF NOT EXISTS admin_data (collection TEXT NOT NULL, id TEXT NOT NULL, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(collection,id));
      CREATE TABLE IF NOT EXISTS admin_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, email TEXT NOT NULL, role TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), expires_at TIMESTAMPTZ NOT NULL);
      CREATE TABLE IF NOT EXISTS auth_login_attempts (id TEXT PRIMARY KEY, failed_count INT NOT NULL DEFAULT 0, window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), locked_until TIMESTAMPTZ NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
      CREATE TABLE IF NOT EXISTS admin_magic_links (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, email TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), expires_at TIMESTAMPTZ NOT NULL, used_at TIMESTAMPTZ NULL, request_ip TEXT NOT NULL DEFAULT '');
      CREATE INDEX IF NOT EXISTS admin_sessions_user_id_idx ON admin_sessions(user_id);
      CREATE INDEX IF NOT EXISTS admin_magic_links_expiry_idx ON admin_magic_links(expires_at);
    END
    $auth_schema$\`;
    const legacy = await sql\`SELECT id, data FROM admin_data WHERE collection='admin_users' AND COALESCE(data->>'password','')<>'' AND COALESCE(data->>'passwordHash','')=''\`;
    for (const row of legacy as any[]) {
      const updated = { ...row.data, passwordHash: hashPassword(String(row.data.password)) };
      delete updated.password;
      await sql\`UPDATE admin_data SET data=\${JSON.stringify(updated)}::jsonb, updated_at=NOW() WHERE collection='admin_users' AND id=\${String(row.id)}\`;
    }
  })().catch(error => { schemaReady = null; throw error; });
  await schemaReady;
}
function ip(req: VercelRequest) {
  const value = req.headers['x-forwarded-for'];
  return (Array.isArray(value) ? value[0] : String(value || '')).split(',')[0].trim().slice(0,100) || 'unknown';
}
function readCookie(req: VercelRequest) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=');
    if (index >= 0 && part.slice(0,index).trim() === COOKIE) {
      try { return decodeURIComponent(part.slice(index+1).trim()); } catch { return ''; }
    }
  }
  return '';
}
function setCookie(res: VercelResponse, token: string, maxAge = SESSION_SECONDS) {
  res.setHeader('Set-Cookie', COOKIE + '=' + encodeURIComponent(token) + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + maxAge);
}
function clearCookie(res: VercelResponse) {
  res.setHeader('Set-Cookie', COOKIE + '=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
}
async function createSession(user: any, res: VercelResponse) {
  const token = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  await sql\`DELETE FROM admin_sessions WHERE expires_at <= NOW()\`;
  await sql\`INSERT INTO admin_sessions(token_hash,user_id,email,role,expires_at) VALUES(\${tokenHash},\${String(user.id)},\${String(user.email)},\${String(user.role)},NOW()+INTERVAL '8 hours')\`;
  setCookie(res, token);
}
async function getSession(req: VercelRequest) {
  const token = readCookie(req);
  if (!token || token.length < 32) return null;
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const rows = await sql\`SELECT s.user_id,d.data FROM admin_sessions s JOIN admin_data d ON d.collection='admin_users' AND d.id=s.user_id WHERE s.token_hash=\${tokenHash} AND s.expires_at>NOW() LIMIT 1\`;
  if (!rows.length) return null;
  const user = safeUser(rows[0].data, String(rows[0].user_id));
  return ['admin','editor','read_only'].includes(user.role) ? user : null;
}
async function audit(user: any, action: string, details: string, req: VercelRequest) {
  try {
    await sql\`CREATE TABLE IF NOT EXISTS admin_audit_log (id BIGSERIAL PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), actor_email TEXT NOT NULL DEFAULT '', actor_name TEXT NOT NULL DEFAULT '', action TEXT NOT NULL, details TEXT NOT NULL DEFAULT '', ip_address TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '')\`;
    await sql\`INSERT INTO admin_audit_log(actor_email,actor_name,action,details,ip_address,user_agent) VALUES(\${String(user?.email||'').slice(0,254)},\${String(user?.name||'').slice(0,150)},\${action.slice(0,100)},\${details.slice(0,1000)},\${ip(req)},\${String(req.headers['user-agent']||'').slice(0,500)})\`;
  } catch (error) { console.error('[Auth] Audit logging failed:', error); }
}
function emailValid(value: string) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value); }
function cors(res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Allow-Methods','GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization');
}
export default async function handler(req: VercelRequest, res: VercelResponse) {
  cors(res);
  res.setHeader('Cache-Control','no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  const action = String(req.query.action || req.body?.action || '');
  try {
    await ensureTables();

    if (action === 'session' && req.method === 'GET') {
      const user = await getSession(req);
      return res.status(user ? 200 : 401).json(user ? { authenticated:true, user } : { authenticated:false });
    }

    if (action === 'login' && req.method === 'POST') {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      if (!emailValid(email) || !password || password.length > 1024) return res.status(400).json({ error:'Zadejte platný e-mail a heslo.' });
      const attemptId = createHash('sha256').update(email + '|' + ip(req)).digest('hex');
      const attempts = await sql\`SELECT failed_count,window_started_at,locked_until FROM auth_login_attempts WHERE id=\${attemptId} LIMIT 1\`;
      if (attempts.length && attempts[0].locked_until && new Date(attempts[0].locked_until).getTime() > Date.now()) return res.status(429).json({ error:'Příliš mnoho neúspěšných pokusů. Zkuste to prosím za 15 minut.' });
      const rows = await sql\`SELECT id,data FROM admin_data WHERE collection='admin_users' AND LOWER(COALESCE(data->>'email',id))=\${email} ORDER BY CASE WHEN LOWER(id)=\${email} THEN 0 ELSE 1 END,created_at ASC\`;
      const account = rows.find((row:any) => ['admin','editor','read_only'].includes(String(row.data?.role || 'read_only')) && Boolean(row.data?.passwordHash || row.data?.password));
      const data = account?.data as any;
      const valid = Boolean(account && (data.passwordHash ? verifyPassword(password,String(data.passwordHash)) : String(data.password||'') === password));
      if (!valid || !account) {
        const previous = attempts.length && new Date(attempts[0].window_started_at).getTime() > Date.now()-15*60*1000 ? Number(attempts[0].failed_count) : 0;
        const count = previous + 1;
        const locked = count >= 5 ? new Date(Date.now()+15*60*1000).toISOString() : null;
        await sql\`INSERT INTO auth_login_attempts(id,failed_count,window_started_at,locked_until,updated_at) VALUES(\${attemptId},\${count},NOW(),\${locked},NOW()) ON CONFLICT(id) DO UPDATE SET failed_count=EXCLUDED.failed_count,window_started_at=CASE WHEN auth_login_attempts.window_started_at<NOW()-INTERVAL '15 minutes' THEN NOW() ELSE auth_login_attempts.window_started_at END,locked_until=EXCLUDED.locked_until,updated_at=NOW()\`;
        await audit({email,name:email.split('@')[0]},'Neúspěšné přihlášení','Neúspěšný pokus o přihlášení.',req);
        return res.status(count >= 5 ? 429 : 401).json({ error:count >= 5 ? 'Příliš mnoho neúspěšných pokusů. Účet je dočasně uzamčen.' : 'Neplatný e-mail nebo heslo.' });
      }
      const userId = String(account.id);
      const updated = { ...data, lastLogin:new Date().toISOString() };
      if (!updated.passwordHash && updated.password) { updated.passwordHash = hashPassword(String(updated.password)); delete updated.password; }
      await sql\`UPDATE admin_data SET data=\${JSON.stringify(updated)}::jsonb,updated_at=NOW() WHERE collection='admin_users' AND id=\${userId}\`;
      await sql\`DELETE FROM auth_login_attempts WHERE id=\${attemptId}\`;
      const user = safeUser(updated,userId);
      await createSession(user,res);
      await audit(user,'Přihlášení','Úspěšné přihlášení do administrace.',req);
      return res.status(200).json({success:true,user});
    }

    if (action === 'request-link' && req.method === 'POST') {
      const email = String(req.body?.email || '').trim().toLowerCase();
      if (!emailValid(email)) return res.status(400).json({error:'Zadejte platný e-mail administrátora.'});
      const generic = {success:true,message:'Pokud e-mail patří aktivnímu administrátorskému účtu, odešleme na něj přihlašovací odkaz.'};
      const rows = await sql\`SELECT id,data FROM admin_data WHERE collection='admin_users' AND LOWER(COALESCE(data->>'email',id))=\${email} ORDER BY CASE WHEN LOWER(id)=\${email} THEN 0 ELSE 1 END,created_at ASC\`;
      const account = rows.find((row:any)=>['admin','editor','read_only'].includes(String(row.data?.role||'read_only')));
      if (!account) return res.status(200).json(generic);
      if (!process.env.RESEND_API_KEY) return res.status(503).json({error:'Odesílání e-mailů není nakonfigurováno.'});
      const recent = await sql\`SELECT created_at FROM admin_magic_links WHERE user_id=\${String(account.id)} AND created_at>NOW()-INTERVAL '2 minutes' ORDER BY created_at DESC LIMIT 1\`;
      if (recent.length) return res.status(200).json(generic);
      const token = randomBytes(32).toString('base64url');
      const tokenHash = createHash('sha256').update(token).digest('hex');
      await sql\`UPDATE admin_magic_links SET used_at=NOW() WHERE user_id=\${String(account.id)} AND used_at IS NULL\`;
      await sql\`INSERT INTO admin_magic_links(token_hash,user_id,email,expires_at,request_ip) VALUES(\${tokenHash},\${String(account.id)},\${email},NOW()+INTERVAL '10 minutes',\${ip(req)})\`;
      const base = String(process.env.APP_URL || 'https://www.luvia-decor.cz').replace(/\/$/,'');
      const loginUrl = base + '/admin?admin_magic=' + encodeURIComponent(token);
      const resend = new Resend(process.env.RESEND_API_KEY);
      const sent = await resend.emails.send({from:process.env.RESEND_FROM_EMAIL || 'Luvia Decor <objednavky@luvia-decor.cz>',to:[email],subject:'Přihlašovací odkaz do administrace Luvia Decor',html:'<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#302923;line-height:1.6"><h2>Přihlášení do administrace Luvia Decor</h2><p>Byl vyžádán jednorázový přihlašovací odkaz pro tento administrátorský účet.</p><p><a href="'+loginUrl+'" style="display:inline-block;background:#2D2723;color:#fff;padding:13px 22px;border-radius:10px;text-decoration:none">Bezpečně se přihlásit</a></p><p>Odkaz platí 10 minut a lze ho použít pouze jednou.</p></div>',text:'Přihlášení do administrace Luvia Decor: '+loginUrl+'\nOdkaz platí 10 minut a lze ho použít pouze jednou.'});
      if (sent.error) {
        await sql\`UPDATE admin_magic_links SET used_at=NOW() WHERE token_hash=\${tokenHash}\`;
        console.error('[Auth] Resend failed:',{name:(sent.error as any)?.name,statusCode:(sent.error as any)?.statusCode,message:(sent.error as any)?.message});
        return res.status(502).json({error:'Resend odmítl odeslání e-mailu: '+String((sent.error as any)?.message || 'Neznámá chyba')});
      }
      await audit({email,name:String(account.data?.name||email)},'Odeslání přihlašovacího odkazu','Byl vyžádán jednorázový přihlašovací odkaz.',req);
      return res.status(200).json(generic);
    }

    if (action === 'magic-login' && req.method === 'POST') {
      const token = String(req.body?.token || '');
      if (!/^[A-Za-z0-9_-]{40,100}$/.test(token)) return res.status(400).json({error:'Přihlašovací odkaz je neplatný nebo již vypršel.'});
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const claimed = await sql\`UPDATE admin_magic_links SET used_at=NOW() WHERE token_hash=\${tokenHash} AND used_at IS NULL AND expires_at>NOW() RETURNING user_id,email\`;
      if (!claimed.length) return res.status(401).json({error:'Přihlašovací odkaz je neplatný, již použitý nebo vypršel. Vyžádejte si nový.'});
      const rows = await sql\`SELECT id,data FROM admin_data WHERE collection='admin_users' AND id=\${String(claimed[0].user_id)} LIMIT 1\`;
      if (!rows.length) return res.status(401).json({error:'Administrátorský účet již není dostupný.'});
      const data = rows[0].data as any;
      const email = String(data?.email || claimed[0].email || '').toLowerCase();
      if (email !== String(claimed[0].email).toLowerCase() || !['admin','editor','read_only'].includes(String(data?.role||'read_only'))) return res.status(401).json({error:'Přihlašovací odkaz již nelze použít.'});
      const updated = {...data,lastLogin:new Date().toISOString()};
      await sql\`UPDATE admin_data SET data=\${JSON.stringify(updated)}::jsonb,updated_at=NOW() WHERE collection='admin_users' AND id=\${String(claimed[0].user_id)}\`;
      const user = safeUser(updated,String(claimed[0].user_id));
      await createSession(user,res);
      await audit(user,'Přihlášení odkazem','Úspěšné přihlášení jednorázovým e-mailovým odkazem.',req);
      return res.status(200).json({success:true,user});
    }

    if (action === 'logout' && req.method === 'POST') {
      const user = await getSession(req);
      if (user) {
        const token = readCookie(req);
        const tokenHash = createHash('sha256').update(token).digest('hex');
        await sql\`DELETE FROM admin_sessions WHERE token_hash=\${tokenHash}\`;
        await audit(user,'Odhlášení','Administrátor se odhlásil z administrace.',req);
      }
      clearCookie(res);
      return res.status(200).json({success:true});
    }

    if (action === 'visit' && req.method === 'POST') {
      const user = await getSession(req);
      if (!user) return res.status(401).json({error:'Administrátor není přihlášen.'});
      await audit(user,'Návštěva administrace','Administrátor otevřel administraci.',req);
      return res.status(201).json({success:true});
    }

    if (action === 'change-password' && req.method === 'POST') {
      const user = await getSession(req);
      if (!user) return res.status(401).json({error:'Přihlášení vypršelo. Přihlaste se znovu.'});
      const current = String(req.body?.currentPassword || '');
      const next = String(req.body?.newPassword || '');
      if (!current || next.length < 12 || next.length > 1024) return res.status(400).json({error:'Nové heslo musí mít alespoň 12 znaků a je nutné zadat současné heslo.'});
      const rows = await sql\`SELECT data FROM admin_data WHERE collection='admin_users' AND id=\${user.id} LIMIT 1\`;
      if (!rows.length) return res.status(404).json({error:'Účet nebyl nalezen.'});
      const data = rows[0].data as any;
      const valid = data.passwordHash ? verifyPassword(current,String(data.passwordHash)) : String(data.password||'')===current;
      if (!valid) return res.status(401).json({error:'Současné heslo není správné.'});
      if (current === next) return res.status(400).json({error:'Nové heslo musí být jiné než současné.'});
      const updated = {...data,passwordHash:hashPassword(next),lastPasswordChange:new Date().toISOString()};
      delete updated.password;
      await sql\`UPDATE admin_data SET data=\${JSON.stringify(updated)}::jsonb,updated_at=NOW() WHERE collection='admin_users' AND id=\${user.id}\`;
      await sql\`DELETE FROM admin_sessions WHERE user_id=\${user.id}\`;
      const fresh = safeUser(updated,user.id);
      await createSession(fresh,res);
      await audit(fresh,'Změna hesla','Administrátor změnil své přihlašovací heslo.',req);
      return res.status(200).json({success:true,user:fresh,message:'Heslo bylo bezpečně změněno.'});
    }

    if (action === 'users' && req.method === 'GET') {
      const user = await getSession(req);
      if (!user || user.role !== 'admin') return res.status(user ? 403 : 401).json({error:'Správa účtů je dostupná pouze hlavnímu administrátorovi.'});
      const rows = await sql\`SELECT id,data FROM admin_data WHERE collection='admin_users' ORDER BY created_at ASC\`;
      return res.status(200).json(rows.map((row:any)=>safeUser(row.data,String(row.id))));
    }

    if (action === 'users' && req.method === 'POST') {
      const actor = await getSession(req);
      if (!actor || actor.role !== 'admin') return res.status(actor ? 403 : 401).json({error:'Tuto akci může provést pouze hlavní administrátor.'});
      const email = String(req.body?.email || '').trim().toLowerCase();
      const id = String(req.body?.id || ('usr-'+randomBytes(8).toString('hex')));
      const name = String(req.body?.name || email.split('@')[0]).trim().slice(0,150);
      const role = String(req.body?.role || 'editor');
      const password = String(req.body?.password || '');
      const owner = 'ondrej.andel@email.cz';
      if ((id.toLowerCase()===owner || email===owner) && (id.toLowerCase()!==owner || email!==owner || role!=='admin')) return res.status(403).json({error:'Chráněný hlavní administrátorský účet nelze přejmenovat ani mu snížit oprávnění.'});
      if (!emailValid(email)) return res.status(400).json({error:'Zadejte platný e-mail.'});
      if (!['admin','editor','read_only'].includes(role)) return res.status(400).json({error:'Neplatná role účtu.'});
      const existing = await sql\`SELECT id,data FROM admin_data WHERE collection='admin_users' AND id=\${id} LIMIT 1\`;
      const duplicate = await sql\`SELECT id FROM admin_data WHERE collection='admin_users' AND LOWER(COALESCE(data->>'email',id))=\${email} AND id<>\${id} LIMIT 1\`;
      if (duplicate.length) return res.status(409).json({error:'Účet s tímto e-mailem již existuje.'});
      if (!existing.length && password.length<12) return res.status(400).json({error:'Heslo nového účtu musí mít alespoň 12 znaků.'});
      if (password && password.length<12) return res.status(400).json({error:'Heslo musí mít alespoň 12 znaků.'});
      const previous = existing[0]?.data || {};
      const updated:any = {...previous,id,email,name,role,profileRole:String(req.body?.profileRole||previous.profileRole||'Ostatní personál'),profileNotes:String(req.body?.profileNotes||previous.profileNotes||''),profilePhone:String(req.body?.profilePhone||previous.profilePhone||''),profileTitle:String(req.body?.profileTitle||previous.profileTitle||''),createdAt:previous.createdAt||new Date().toISOString()};
      if (password) updated.passwordHash = hashPassword(password);
      else if (!updated.passwordHash && previous.password) updated.passwordHash = hashPassword(String(previous.password));
      delete updated.password;
      if (!existing.length) await sql\`INSERT INTO admin_data(collection,id,data) VALUES('admin_users',\${id},\${JSON.stringify(updated)}::jsonb)\`;
      else await sql\`UPDATE admin_data SET data=\${JSON.stringify(updated)}::jsonb,updated_at=NOW() WHERE collection='admin_users' AND id=\${id}\`;
      await audit(actor,existing.length?'Úprava administrátorského účtu':'Vytvoření administrátorského účtu',email,req);
      return res.status(existing.length?200:201).json(safeUser(updated,id));
    }

    if (action === 'users' && req.method === 'DELETE') {
      const actor = await getSession(req);
      if (!actor || actor.role !== 'admin') return res.status(actor ? 403 : 401).json({error:'Tuto akci může provést pouze hlavní administrátor.'});
      const id = String(req.query.id || '');
      if (!id) return res.status(400).json({error:'Chybí ID účtu.'});
      if (id.toLowerCase()==='ondrej.andel@email.cz') return res.status(403).json({error:'Tento účet je chráněný hlavní administrátorský účet a nelze jej smazat.'});
      if (id===actor.id) return res.status(400).json({error:'Nelze odstranit účet, pod kterým jste právě přihlášeni.'});
      const target = await sql\`SELECT data FROM admin_data WHERE collection='admin_users' AND id=\${id} LIMIT 1\`;
      if (!target.length) return res.status(404).json({error:'Účet nebyl nalezen.'});
      if (target[0].data?.role==='admin') {
        const admins = await sql\`SELECT COUNT(*)::int AS count FROM admin_data WHERE collection='admin_users' AND data->>'role'='admin'\`;
        if (Number(admins[0]?.count||0)<=1) return res.status(400).json({error:'Nelze odstranit poslední hlavní administrátorský účet.'});
      }
      await sql\`DELETE FROM admin_data WHERE collection='admin_users' AND id=\${id}\`;
      await sql\`DELETE FROM admin_sessions WHERE user_id=\${id}\`;
      await audit(actor,'Smazání administrátorského účtu','Účet '+id+' byl odstraněn.',req);
      return res.status(200).json({success:true});
    }

    return res.status(405).json({error:'Nepodporovaná metoda nebo akce přihlášení.'});
  } catch (error:any) {
    console.error('[Auth API] Request failed:',{action,method:req.method,message:String(error?.message||error),name:String(error?.name||'Error')});
    return res.status(500).json({error:'Serverová chyba přihlášení. Zkuste to znovu; podrobnosti byly zaznamenány.'});
  }
}
