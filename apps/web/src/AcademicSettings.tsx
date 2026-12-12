import { useEffect, useRef, useState, type FormEvent } from "react";
import { academicConfigSchema } from "@bunkbuddy/shared";
import initial from "../../../packages/shared/institution.initial.json";
import { supabase as client } from "./lib/supabase";
import { useAccount } from "./timetable/Account";
const initialText = JSON.stringify(initial, null, 2);

/** Existing M2 personal JSON overrides, presented inside M3's advanced settings. */
export default function AcademicSettings() {
  const { user } = useAccount();
  const [text, setText] = useState(initialText),
    [revision, setRevision] = useState<number | null>(null),
    [loaded, setLoaded] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [attempt, setAttempt] = useState(0);
  const generation = useRef(0),
    identity = useRef(user?.id);
  identity.current = user?.id;
  useEffect(() => {
    const request = ++generation.current,
      controller = new AbortController();
    setLoaded(false);
    setRevision(null);
    setText(initialText);
    setMessage("");
    setBusy(false);
    if (client && user) {
      void client
        .from("academic_settings")
        .select("config, revision")
        .eq("user_id", user.id)
        .abortSignal(controller.signal)
        .maybeSingle()
        .then(({ data, error }) => {
          if (controller.signal.aborted || request !== generation.current)
            return;
          if (error) {
            setMessage("Unable to load saved rules. Retry before saving.");
            return;
          }
          const parsed = academicConfigSchema.safeParse(
            data?.config ?? initial,
          );
          if (!parsed.success)
            setMessage(
              "Saved rules are invalid. Review them before saving a replacement.",
            );
          setText(
            JSON.stringify(
              parsed.success ? parsed.data : data?.config,
              null,
              2,
            ),
          );
          setRevision(data?.revision ?? null);
          setLoaded(true);
        });
    }
    return () => {
      controller.abort();
      generation.current++;
    };
  }, [user?.id, attempt]);
  async function save(event: FormEvent) {
    event.preventDefault();
    const request = generation.current,
      owner = user?.id;
    const current = () =>
      request === generation.current && owner === identity.current;
    setBusy(true);
    try {
      const config = academicConfigSchema.parse(JSON.parse(text));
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
      if (!current()) return;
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
      if (current())
        setMessage(
          error instanceof Error ? error.message : "Unable to save rules.",
        );
    } finally {
      if (current()) setBusy(false);
    }
  }
  return (
    <section aria-labelledby="rules-heading" className="academic-editor">
      <h2 id="rules-heading">Academic rules</h2>
      <p>
        Edit your personal assessment weights, raw maxima, grade boundaries,
        rounding, credits, CGPA mode, MOOC policy and provisional SEGC-V
        components.
      </p>
      <p>
        These settings start from user-provided rules. Official regulations and
        additional pass requirements await verification.
      </p>
      {!client && (
        <p>Account saving becomes available when Supabase is configured.</p>
      )}
      {user && !loaded && (
        <button onClick={() => setAttempt((n) => n + 1)}>
          Retry loading rules
        </button>
      )}
      <form onSubmit={save}>
        <label htmlFor="academic-json">Editable rules (JSON)</label>
        <textarea
          id="academic-json"
          value={text}
          disabled={busy || (!!user && !loaded)}
          onChange={(e) => setText(e.target.value)}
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
