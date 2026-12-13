'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
let checks = 0;
const check = (name, fn) => { fn(); checks++; console.log('PASS ' + name); };

const migration = read('supabase/migrations/20261213000100_supabase_hardening.sql');
for (const table of ['zelda_activity_sessions', 'zelda_activity_pair_codes']) {
  check(table + ' defined idempotently with RLS and revoked public access', () => {
    assert.match(migration, new RegExp('create table if not exists public\\.' + table));
    assert.match(migration, new RegExp('alter table public\\.' + table + ' enable row level security'));
    assert.match(migration, new RegExp('revoke all on table public\\.' + table + ' from public, anon, authenticated'));
    assert.match(migration, new RegExp('grant select, insert, update, delete on table public\\.' + table + ' to service_role'));
  });
}
check('admin sessions get ~30 day expiry with backfill', () => {
  assert.match(migration, /voltes_admin_sessions[\s\S]*add column if not exists expires_at/);
  assert.match(migration, /interval '30 days'/);
  assert.match(migration, /alter column expires_at set not null/);
});
check('rate limit RPC is service-role only', () => {
  assert.match(migration, /create or replace function public\.voltes_activity_rate_limit/);
  assert.match(migration, /revoke all on function public\.voltes_activity_rate_limit\(uuid, text, integer, integer\)\s+from public, anon, authenticated/);
  assert.match(migration, /grant execute on function public\.voltes_activity_rate_limit\(uuid, text, integer, integer\)\s+to service_role/);
});

const activity = read('supabase/functions/activity-sync/index.ts');
check('sync and pair-code creation are rate limited per member', () => {
  assert.match(activity, /withinRateLimit\(memberId, "sync", 60\)/);
  assert.match(activity, /withinRateLimit\(memberId, "createZeldaPairCode", 10\)/);
  assert.match(activity, /429/);
});

for (const fn of ['member-accounts', 'rapid-responder', 'voltes-fcm', 'voltes-game', 'voltes-keepalive', 'voltes-push']) {
  check(fn + ' rejects expired admin sessions', () => {
    const src = read('supabase/functions/' + fn + '/index.ts');
    assert.match(src, /voltes_admin_sessions[\s\S]{0,200}\.gt\(['"]expires_at['"]/);
  });
}
check('admin login stores 30 day expiry', () => {
  assert.match(read('supabase/functions/rapid-responder/index.ts'), /expires_at:new Date\(Date\.now\(\)\+30\*86400000\)/);
});
console.log(checks + ' supabase hardening checks passed');
