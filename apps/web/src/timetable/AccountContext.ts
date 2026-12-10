import { createContext, useContext } from "react";
import type { User } from "@supabase/supabase-js";
export const AccountContext = createContext<{
  user: User | null;
  loading: boolean;
  signOut: () => Promise<string | null>;
}>({ user: null, loading: false, signOut: async () => null });
export const useAccount = () => useContext(AccountContext);
