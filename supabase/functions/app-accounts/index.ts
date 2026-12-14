import { createClient } from "npm:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
const fail = (message: string, status = 400) => reply({ error: message }, status);
const enc = new TextEncoder();
const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
const fromHex = (s: string) => new Uint8Array((s.match(/../g) || []).map(x => parseInt(x, 16)));
const digest = async (s: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s))));
const randomHex = (size = 32) => hex(crypto.getRandomValues(new Uint8Array(size)));
const iterations = 210000;
const tokenPattern = /^[0-9a-f]{64}$/;
const uuidPattern = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const clean = (v: unknown, max = 120) => typeof v === "string" ? v.normalize("NFC").trim().slice(0, max) : "";
const normalizeUsername = (v: string) => v.normalize("NFC").trim().toLocaleLowerCase("el-GR");
const validUsername = (v: string) => /^[\p{L}\p{N}_-]{3,32}$/u.test(v);
const validPassword = (v: unknown): v is string => typeof v === "string" && v.length >= 10 && v.length <= 128 && !/\s/.test(v);

async function passwordHash(password: string, salt: string, rounds = iterations) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: fromHex(salt), iterations: rounds }, key, 256);
  return hex(new Uint8Array(bits));
}
function constantEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function providerIdentity(provider: string, rawToken: unknown): Promise<string | null> {
  if (!tokenPattern.test(String(rawToken || ""))) return null;
  const tokenHash = await digest(String(rawToken));
  if (provider === "zelda") {
    const { data, error } = await db.from("zelda_player_sessions").select("player_id,expires_at")
      .eq("token_hash", tokenHash).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const player = await db.from("zelda_players").select("id,active").eq("id", data.player_id).maybeSingle();
    if (player.error) throw player.error;
    return player.data?.active ? player.data.id : null;
  }
  if (provider === "voltes") {
    const { data, error } = await db.from("voltes_member_sessions").select("member_id,expires_at")
      .eq("token_hash", tokenHash).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const member = await db.from("voltes_riders").select("id,member").eq("id", data.member_id).maybeSingle();
    if (member.error) throw member.error;
    return member.data?.member ? member.data.id : null;
  }
  return null;
}
async function profileForToken(rawToken: unknown) {
  if (!tokenPattern.test(String(rawToken || ""))) return null;
  const tokenHash = await digest(String(rawToken));
  const { data, error } = await db.from("app_account_sessions").select("profile_id")
    .eq("token_hash", tokenHash).gt("expires_at", new Date().toISOString()).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  await db.from("app_account_sessions").update({ last_used_at: new Date().toISOString() }).eq("token_hash", tokenHash);
  return data.profile_id as string;
}
async function createSession(profileId: string) {
  const token = randomHex();
  const { error } = await db.from("app_account_sessions").insert({
    token_hash: await digest(token), profile_id: profileId,
    expires_at: new Date(Date.now() + 60 * 86400000).toISOString(),
  });
  if (error) throw error;
  return token;
}
async function publicProfile(profileId: string) {
  const [profile, links] = await Promise.all([
    db.from("app_account_profiles").select("id,username,first_name,last_name,display_name_mode,custom_display_name,created_at")
      .eq("id", profileId).maybeSingle(),
    db.from("app_account_links").select("provider").eq("profile_id", profileId),
  ]);
  if (profile.error) throw profile.error;
  if (links.error) throw links.error;
  if (!profile.data) return null;
  const p = profile.data;
  const displayName = p.display_name_mode === "custom" ? p.custom_display_name
    : p.display_name_mode === "full_name" ? [p.first_name, p.last_name].filter(Boolean).join(" ")
    : p.display_name_mode === "first_name" ? p.first_name
    : p.username;
  return { ...p, display_name: displayName || p.username, linked_apps: (links.data || []).map((x: any) => x.provider) };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return fail("Method not allowed.", 405);
  let p: any;
  try { p = await req.json(); } catch { return fail("Μη έγκυρο αίτημα."); }
  if (!p || typeof p !== "object" || Array.isArray(p)) return fail("Μη έγκυρο αίτημα.");
  const action = clean(p.action, 40);
  try {
    if (action === "registerProfile") {
      const username = clean(p.username, 32);
      const normalized = normalizeUsername(username);
      const password = p.password;
      const firstName = clean(p.firstName, 70);
      const lastName = clean(p.lastName, 70);
      if (!validUsername(username) || !validPassword(password)) return fail("Το ψευδώνυμο πρέπει να έχει 3–32 χαρακτήρες και ο κωδικός τουλάχιστον 10 χαρακτήρες χωρίς κενά.");
      if (firstName.length > 70 || lastName.length > 70) return fail("Το όνομα ή το επώνυμο είναι πολύ μεγάλο.");
      const salt = randomHex(16), hash = await passwordHash(password, salt);
      const inserted = await db.from("app_account_profiles").insert({
        username, normalized_username: normalized,
        first_name: firstName || null, last_name: lastName || null,
      }).select("id").single();
      if (inserted.error) {
        if (inserted.error.code === "23505") return fail("Το ψευδώνυμο χρησιμοποιείται ήδη.", 409);
        throw inserted.error;
      }
      const saved = await db.from("app_account_credentials").insert({
        profile_id: inserted.data.id, password_hash: hash, salt, iterations,
      });
      if (saved.error) {
        await db.from("app_account_profiles").delete().eq("id", inserted.data.id);
        throw saved.error;
      }
      const token = await createSession(inserted.data.id);
      return reply({ ok: true, profileToken: token, profile: await publicProfile(inserted.data.id) });
    }

    if (action === "login") {
      const username = clean(p.username, 32);
      const password = p.password;
      if (!validUsername(username) || typeof password !== "string" || password.length > 128) return fail("Λάθος ψευδώνυμο ή κωδικός.", 403);
      const normalized = normalizeUsername(username);
      const { data: profile, error: profileError } = await db.from("app_account_profiles")
        .select("id").eq("normalized_username", normalized).maybeSingle();
      if (profileError) throw profileError;
      const stored = profile ? await db.from("app_account_credentials")
        .select("password_hash,salt,iterations").eq("profile_id", profile.id).maybeSingle() : { data: null, error: null };
      if (stored.error) throw stored.error;
      const candidate = await passwordHash(password, stored.data?.salt || "00000000000000000000000000000000", stored.data?.iterations || iterations);
      const correct = !!profile && !!stored.data && constantEqual(candidate, stored.data.password_hash);
      const gate = await db.rpc("app_account_login_gate", { p_key: await digest("app-account-login:" + normalized), p_correct: correct });
      if (gate.error) throw gate.error;
      if (gate.data !== true) return fail("Λάθος ψευδώνυμο ή κωδικός, ή πολλές αποτυχημένες προσπάθειες. Δοκίμασε αργότερα.", 403);
      const token = await createSession(profile.id);
      return reply({ ok: true, profileToken: token, profile: await publicProfile(profile.id) });
    }

    const profileId = await profileForToken(p.profileToken);
    if (!profileId) return fail("Η σύνδεση έληξε. Συνδέσου ξανά.", 401);

    if (action === "session" || action === "getProfile") {
      return reply({ ok: true, profile: await publicProfile(profileId) });
    }

    if (action === "updateProfile") {
      const firstName = clean(p.firstName, 70), lastName = clean(p.lastName, 70);
      const mode = clean(p.displayNameMode, 20);
      const custom = clean(p.customDisplayName, 70);
      if (!["nickname", "first_name", "full_name", "custom"].includes(mode)) return fail("Μη έγκυρη επιλογή ονόματος εμφάνισης.");
      if (mode === "first_name" && !firstName) return fail("Συμπλήρωσε πρώτα το όνομα.");
      if (mode === "full_name" && (!firstName || !lastName)) return fail("Συμπλήρωσε όνομα και επώνυμο.");
      if (mode === "custom" && !custom) return fail("Συμπλήρωσε το όνομα εμφάνισης.");
      const { error } = await db.from("app_account_profiles").update({
        first_name: firstName || null, last_name: lastName || null,
        display_name_mode: mode, custom_display_name: mode === "custom" ? custom : null,
        updated_at: new Date().toISOString(),
      }).eq("id", profileId);
      if (error) throw error;
      return reply({ ok: true, profile: await publicProfile(profileId) });
    }

    if (action === "linkProvider") {
      const provider = clean(p.provider, 12);
      if (provider !== "zelda" && provider !== "voltes") return fail("Μη έγκυρη εφαρμογή.");
      const externalId = await providerIdentity(provider, p.providerToken);
      if (!externalId) return fail("Η σύνδεση της εφαρμογής έληξε. Συνδέσου ξανά στην αντίστοιχη εφαρμογή.", 401);
      const existing = await db.from("app_account_links").select("profile_id")
        .eq("provider", provider).eq("external_user_id", externalId).maybeSingle();
      if (existing.error) throw existing.error;
      if (existing.data && existing.data.profile_id !== profileId) return fail("Αυτός ο λογαριασμός εφαρμογής είναι ήδη συνδεδεμένος σε άλλο προφίλ.", 409);
      const other = await db.from("app_account_links").select("provider")
        .eq("profile_id", profileId).eq("provider", provider).maybeSingle();
      if (other.error) throw other.error;
      if (other.data) return fail("Υπάρχει ήδη συνδεδεμένος λογαριασμός αυτής της εφαρμογής στο προφίλ.", 409);
      const { error } = await db.from("app_account_links").insert({ profile_id: profileId, provider, external_user_id: externalId });
      if (error) {
        if (error.code === "23505") return fail("Ο λογαριασμός έχει ήδη συνδεθεί αλλού.", 409);
        throw error;
      }
      return reply({ ok: true, profile: await publicProfile(profileId) });
    }

    if (action === "unlinkProvider") {
      const provider = clean(p.provider, 12);
      if (provider !== "zelda" && provider !== "voltes") return fail("Μη έγκυρη εφαρμογή.");
      const { error } = await db.from("app_account_links").delete().eq("profile_id", profileId).eq("provider", provider);
      if (error) throw error;
      return reply({ ok: true, profile: await publicProfile(profileId) });
    }

    if (action === "openProviderSession") {
      const provider = clean(p.provider, 12);
      if (provider !== "zelda" && provider !== "voltes") return fail("Μη έγκυρη εφαρμογή.");
      const { data: link, error } = await db.from("app_account_links").select("external_user_id")
        .eq("profile_id", profileId).eq("provider", provider).maybeSingle();
      if (error) throw error;
      if (!link) return fail("Δεν υπάρχει συνδεδεμένος λογαριασμός σε αυτή την εφαρμογή.", 404);
      const providerToken = randomHex();
      const tokenHash = await digest(providerToken);
      const expiresAt = new Date(Date.now() + 60 * 86400000).toISOString();
      const table = provider === "zelda" ? "zelda_player_sessions" : "voltes_member_sessions";
      const idColumn = provider === "zelda" ? "player_id" : "member_id";
      const { error: inserted } = await db.from(table).insert({ token_hash: tokenHash, [idColumn]: link.external_user_id, expires_at: expiresAt });
      if (inserted) throw inserted;
      return reply({ ok: true, provider, providerToken, expiresAt });
    }

    if (action === "logout") {
      const { error } = await db.from("app_account_sessions").delete().eq("token_hash", await digest(String(p.profileToken || "")));
      if (error) throw error;
      return reply({ ok: true });
    }

    return fail("Άγνωστη ενέργεια.", 404);
  } catch (error) {
    console.error("app-accounts:", error instanceof Error ? error.message : "unknown");
    return fail("Η υπηρεσία λογαριασμών δεν είναι προσωρινά διαθέσιμη.", 500);
  }
});
