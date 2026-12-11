import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AccountProvider } from "./Account";
export default function AccountWorkspace({
  children,
}: {
  children: ReactNode;
}) {
  const [cache] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: false,
            staleTime: 10_000,
            refetchOnWindowFocus: true,
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={cache}>
      <AccountProvider>{children}</AccountProvider>
    </QueryClientProvider>
  );
}
