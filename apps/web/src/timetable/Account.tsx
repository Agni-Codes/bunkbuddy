import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { type User } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";

import { AccountContext } from "./AccountContext";
export { useAccount } from "./AccountContext";

export function AccountProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ user: User | null; loading: boolean }>({
    user: null,
    loading: !!supabase,
  });
  const identity = useRef<string | null | undefined>(undefined),
    cache = useQueryClient();
  useEffect(() => {
    if (!supabase) return;
    let active = true;
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const user = session?.user ?? null;
      // Keep database calls/cache cancellation outside the auth callback lock.
      queueMicrotask(() => {
        if (!active) return;
        if (identity.current !== user?.id) {
          identity.current = user?.id;
          cache.clear();
        }
        setState({ user, loading: false });
      });
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, [cache]);
  return (
    <AccountContext.Provider
      value={{
        ...state,
        signOut: async () => {
          const result = await supabase?.auth.signOut();
          return result?.error?.message ?? null;
        },
      }}
    >
      {children}
    </AccountContext.Provider>
  );
}
export function AccountGate({
  destination = "/timetable",
}: {
  destination?: "/timetable" | "/calendar" | "/settings";
}) {
  const [email, setEmail] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  async function login(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    try {
      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: window.location.origin + destination },
      });
      setMessage(
        error
          ? error.message
          : "Check your email for the BunkBuddy sign-in link.",
      );
    } catch {
      setMessage("Sign-in is unavailable. Try again when connected.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel settings-panel account-panel tt-panel tt-empty">
      <span className="tt-kicker">YOUR ACCOUNT</span>
      <h2>
        {destination === "/settings"
          ? "Your BunkBuddy account."
          : "Build your weekly timetable."}
      </h2>
      <p>
        Timetables are private to your BunkBuddy account. Sign in to create
        semesters, manage sections and save changes.
      </p>
      {supabase ? (
        <form onSubmit={login}>
          <label>
            BunkBuddy email
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <button className="tt-primary" disabled={busy}>
            Send sign-in link
          </button>
        </form>
      ) : (
        <p className="tt-notice">
          Account storage is not configured in this environment. Set the public
          Supabase project URL and anon key to enable it. No demo timetable is
          substituted.
        </p>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
