import { useEffect, useState, type FormEvent } from "react";
import { createClient, type User } from "@supabase/supabase-js";
import { academicConfigSchema } from "@bunkbuddy/shared";
import initial from "../../../packages/shared/institution.initial.json";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
const client =
  url && key ? createClient(url, key, { auth: { flowType: "pkce" } }) : null;
const initialText = JSON.stringify(initial, null, 2);

export default function AcademicSettings() {
  const [text, setText] = useState(initialText);
  const [user, setUser] = useState<User | null>(null);
  const [email, setEmail] = useState("");
  const [revision, setRevision] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!client) return;
    let active = true;
    let previousUserId: string | null | undefined;
    let generation = 0;
    async function load(nextUser: User | null) {
      if (!active) return;
      const nextId = nextUser?.id ?? null;
      if (previousUserId === nextId) return;
      previousUserId = nextId;
      const request = ++generation;
      setUser(nextUser);
      setLoaded(false);
      setRevision(null);
      setText(initialText);
      if (!nextUser) return;
      const { data, error } = await client!
        .from("academic_settings")
        .select("config, revision")
        .eq("user_id", nextUser.id)
        .maybeSingle();
      if (!active || request !== generation) return;
      if (error) {
        setMessage(error.message);
        return;
      }
      const parsed = academicConfigSchema.safeParse(data?.config ?? initial);
      if (!parsed.success)
        setMessage(
          "Saved rules are invalid. Review them before saving a replacement.",
        );
      setText(
        JSON.stringify(parsed.success ? parsed.data : data?.config, null, 2),
      );
      setRevision(data?.revision ?? null);
      setLoaded(true);
    }
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      // Run database calls outside the auth callback lock.
      queueMicrotask(() => {
        void load(session?.user ?? null);
      });
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  async function signIn(event: FormEvent) {
    event.preventDefault();
    if (!client) return;
    setBusy(true);
    try {
      const { error } = await client.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: window.location.origin },
      });
      setMessage(
        error ? error.message : "Check your email for the sign-in link.",
      );
    } catch {
      setMessage("Sign-in is unavailable. Try again when connected.");
    } finally {
      setBusy(false);
    }
  }

  function validate() {
    return academicConfigSchema.parse(JSON.parse(text));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const config = validate();
      if (!client || !user || !loaded) {
        setMessage("Rules are valid. Sign in to save them to your account.");
        return;
      }
      const values = { user_id: user.id, config };
      const query =
        revision === null
          ? client.from("academic_settings").insert(values)
          : client
              .from("academic_settings")
              .update(values)
              .eq("user_id", user.id)
              .eq("revision", revision);
      const { data, error } = await query.select("revision").maybeSingle();
      if (error) {
        setMessage(
          error.code === "23505"
            ? "Another device saved first. Reload before saving again."
            : error.message,
        );
        return;
      }
      if (!data) {
        setMessage(
          "Another device changed these rules. Reload before saving again.",
        );
        return;
      }
      setRevision(data.revision);
      setMessage("Academic rules saved to your account.");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Unable to save rules.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="rules-heading" className="academic-editor">
      <h2 id="rules-heading">Academic rules</h2>
      <p>
        Edit your personal assessment weights, raw maxima, grade boundaries,
        rounding, credits, CGPA mode, MOOC policy, and provisional SEGC-V
        components below.
      </p>
      <p>
        These settings start from user-provided rules. Official regulations and
        additional pass requirements await verification.
      </p>
      {!client && (
        <p>Account saving becomes available when Supabase is configured.</p>
      )}
      {client && !user && (
        <form onSubmit={signIn}>
          <label>
            Email{" "}
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              autoComplete="email"
            />
          </label>
          <button disabled={busy}>Send sign-in link</button>
        </form>
      )}
      {user && (
        <p>
          Signed in as {user.email}{" "}
          <button
            onClick={() => {
              void client!.auth.signOut().then(({ error }) => {
                if (error) setMessage(error.message);
              });
            }}
          >
            Sign out
          </button>
        </p>
      )}
      <form onSubmit={save}>
        <label htmlFor="academic-json">Editable rules (JSON)</label>
        <textarea
          id="academic-json"
          value={text}
          disabled={busy || (!!user && !loaded)}
          onChange={(event) => setText(event.target.value)}
          rows={24}
          spellCheck={false}
          style={{
            display: "block",
            width: "100%",
            boxSizing: "border-box",
            fontFamily: "monospace",
          }}
        />
        <button disabled={busy || (!!user && !loaded)}>
          {user ? "Save academic rules" : "Validate rules"}
        </button>
      </form>
      <p role="status" style={{ whiteSpace: "pre-wrap" }}>
        {message}
      </p>
    </section>
  );
}
