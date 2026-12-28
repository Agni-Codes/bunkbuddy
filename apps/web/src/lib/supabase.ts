import { createClient } from "@supabase/supabase-js";
import { supabaseKeyError } from "./supabase-key";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const supabase =
  url && key && !supabaseKeyError(key)
    ? createClient(url, key, { auth: { flowType: "pkce" } })
    : null;
