// Firebase Cloud Messaging HTTP v1 helper; keep service-account credentials server-side only.
const TOKEN_URL = "https://oauth2.googleapis.com/token";
function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function pemBytes(pem: string): ArrayBuffer {
  const clean = pem.replace(/-----BEGIN PRIVATE KEY-----/g, "").replace(/-----END PRIVATE KEY-----/g, "").replace(/\s/g, "");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}
type ServiceAccount = { project_id: string; client_email: string; private_key: string; token_uri?: string };
let cached: { token: string; expiresAt: number } | null = null;
async function accessToken(): Promise<{ token: string; projectId: string }> {
  const raw = Deno.env.get("FIREBASE_SERVICE_ACCOUNT") || "";
  if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT is not configured");
  const account = JSON.parse(raw) as ServiceAccount;
  if (!account.project_id || !account.client_email || !account.private_key) throw new Error("Firebase service account is incomplete");
  if (cached && cached.expiresAt > Date.now() + 60_000) return { token: cached.token, projectId: account.project_id };
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claims = base64Url(new TextEncoder().encode(JSON.stringify({
    iss: account.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: account.token_uri || TOKEN_URL, iat: now, exp: now + 3600
  })));
  const unsigned = header + "." + claims;
  const key = await crypto.subtle.importKey("pkcs8", pemBytes(account.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)));
  const assertion = unsigned + "." + base64Url(signature);
  const response = await fetch(account.token_uri || TOKEN_URL, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion })
  });
  const result = await response.json();
  if (!response.ok || typeof result.access_token !== "string") throw new Error("Firebase OAuth failed (" + response.status + ")");
  cached = { token: result.access_token, expiresAt: Date.now() + Number(result.expires_in || 3600) * 1000 };
  return { token: cached.token, projectId: account.project_id };
}
export async function sendFcm(fcmToken: string, data: Record<string, string>): Promise<{ ok: boolean; status: number; body: string }> {
  const auth = await accessToken();
  const url = "https://fcm.googleapis.com/v1/projects/" + encodeURIComponent(auth.projectId) + "/messages:send";
  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: "Bearer " + auth.token, "Content-Type": "application/json" },
    body: JSON.stringify({ message: { token: fcmToken, data, android: { priority: "HIGH", ttl: "3600s" } } })
  });
  const body = await response.text();
  return { ok: response.ok, status: response.status, body: body.slice(0, 1000) };
}
