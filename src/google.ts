const CALLBACK = "/login/google/callback";
const COOKIE = "__Host-tack-google";
const COOKIE_ATTRS = "; Path=/; HttpOnly; Secure; SameSite=Lax";
const RANDOM = /^[A-Za-z0-9_-]{43}$/;

type GoogleConfig = { clientId: string; clientSecret: string; emails: string[] };
type GoogleResult = { next: string } | { error: "state" | "provider" | "account" };

export function googleConfig(raw?: string): GoogleConfig | null {
  if (!raw) return null;
  try {
    const { clientId, clientSecret, emails } = JSON.parse(raw);
    if (typeof clientId !== "string" || !/^[a-z0-9-]+\.apps\.googleusercontent\.com$/.test(clientId) ||
        typeof clientSecret !== "string" || !clientSecret || !Array.isArray(emails) || !emails.length ||
        !emails.every((email) => typeof email === "string" && /^[^\s@]+@[^\s@]+$/.test(email))) return null;
    return { clientId, clientSecret, emails: emails.map((email) => email.toLowerCase()) };
  } catch {
    return null;
  }
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function destination(value: string | null, origin: string): string {
  if (!value?.startsWith("/") || value.length > 1000) return "/";
  const target = URL.parse(value, origin);
  if (!target || target.origin !== origin || target.pathname.startsWith("//") || /^\/login(?:\/|$)/.test(target.pathname)) return "/";
  return target.pathname + target.search;
}

export async function startGoogle(config: GoogleConfig, url: URL): Promise<Response> {
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const target = destination(url.searchParams.get("next"), url.origin);
  const authorize = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorize.search = new URLSearchParams({
    client_id: config.clientId, redirect_uri: url.origin + CALLBACK, response_type: "code",
    scope: "openid email", state, code_challenge: base64url(new Uint8Array(digest)),
    code_challenge_method: "S256", prompt: "select_account",
  }).toString();
  return new Response(null, {
    status: 303,
    headers: {
      location: authorize.href, "cache-control": "no-store, no-transform",
      "set-cookie": `${COOKIE}=${state}.${verifier}.${encodeURIComponent(target)}; Max-Age=600${COOKIE_ATTRS}`,
    },
  });
}

export function clearGoogleCookie(): string {
  return `${COOKIE}=; Max-Age=0${COOKIE_ATTRS}`;
}

export async function finishGoogle(req: Request, config: GoogleConfig, url: URL): Promise<GoogleResult> {
  const cookie = (req.headers.get("cookie") ?? "").match(/(?:^|;\s*)__Host-tack-google=([^;]*)/)?.[1] ?? "";
  const [state, verifier] = cookie.split(".", 2);
  const code = url.searchParams.get("code");
  if (!RANDOM.test(state) || !RANDOM.test(verifier) || url.searchParams.get("state") !== state) return { error: "state" };
  if (!code || url.searchParams.has("error")) return { error: "provider" };
  try {
    const next = decodeURIComponent(cookie.slice(state.length + verifier.length + 2));
    const tokens = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(6000),
      body: new URLSearchParams({
        client_id: config.clientId, client_secret: config.clientSecret, code, code_verifier: verifier,
        redirect_uri: url.origin + CALLBACK, grant_type: "authorization_code",
      }),
    });
    if (!tokens.ok) {
      const failure = await tokens.json<{ error?: string }>().catch(() => null);
      const code = failure?.error;
      console.warn("Google token exchange failed", tokens.status, code === "invalid_client" || code === "invalid_grant" ? code : "other");
      return { error: "provider" };
    }
    const { access_token } = await tokens.json<{ access_token?: string }>();
    if (!access_token) return { error: "provider" };
    const profile = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { authorization: `Bearer ${access_token}` }, redirect: "manual", signal: AbortSignal.timeout(6000),
    });
    if (!profile.ok) {
      console.warn("Google user info failed", profile.status);
      return { error: "provider" };
    }
    const user = await profile.json<{ sub?: string; email?: string; email_verified?: boolean; hd?: string }>();
    if (!user.sub || user.email_verified !== true || typeof user.email !== "string") return { error: "account" };
    const email = user.email.toLowerCase();
    if ((!email.endsWith("@gmail.com") && !user.hd) || !config.emails.includes(email)) return { error: "account" };
    return { next: destination(next, url.origin) };
  } catch {
    return { error: "provider" };
  }
}
