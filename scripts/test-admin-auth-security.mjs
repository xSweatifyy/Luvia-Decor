import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const api = read('../api/[...all].ts');
const service = read('../src/services/firestoreService.ts');
const adminPage = read('../src/pages/AdminPageLegacy.tsx');
const appContext = read('../src/context/AppContext.tsx');

assert.match(api, /scryptSync/);
assert.match(api, /timingSafeEqual/);
assert.match(api, /passwordHash\(String\(row\.data\.password\)\)/);
assert.match(api, /HttpOnly; Secure; SameSite=Lax/);
assert.match(api, /auth_login_attempts/);
assert.match(api, /INTERVAL '15 minutes'/);
assert.match(api, /pathParts\[1\] === 'session'/);
assert.match(api, /currentPassword/);
assert.match(api, /Nové heslo musí mít alespoň 12 znaků/);
assert.match(api, /Správa účtů musí probíhat přes zabezpečené rozhraní/);
assert.match(api, /isAdminProtectedRequest\(pathParts, method, req\.query, req\.body\)/);
assert.doesNotMatch(api, /Luvia2025!|admin123|Admin123!|luvia123/);
assert.doesNotMatch(service, /validGlobalPass|verifyAdminCredentials|password:user\.password\|\|'Luvia2025!'/);
assert.match(service, /API\+'\/auth\/users'/);
assert.doesNotMatch(adminPage, /verifyAdminCredentials/);
assert.match(adminPage, /currentPassword: currentPasswordInput/);
assert.match(adminPage, /currentNewPassword !== confirmNewPassword/);
assert.match(appContext, /fetch\('\/api\/auth\/session'/);
assert.doesNotMatch(appContext, /localStorage\.getItem\('luvia_admin_token'\)/);

console.log('Admin authentication security regression checks passed.');
