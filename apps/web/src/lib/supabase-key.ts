const unsafeKeyMessage =
  "BunkBuddy cannot start because VITE_SUPABASE_ANON_KEY contains a server-only key. Use a Supabase publishable or legacy anon key and restart.";

// A configuration check only. Decoding the payload does not verify a JWT.
export function supabaseKeyError(value?: string): string | null {
  const key = value?.trim();
  if (!key) return null;
  if (key.startsWith("sb_secret_")) return unsafeKeyMessage;

  const parts = key.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const payload = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(payload), (char) => char.charCodeAt(0));
    const claims = JSON.parse(new TextDecoder().decode(bytes));
    return claims?.role === "service_role" ? unsafeKeyMessage : null;
  } catch {
    // Other key formats are outside this guard. Never log parser errors.
    return null;
  }
}
