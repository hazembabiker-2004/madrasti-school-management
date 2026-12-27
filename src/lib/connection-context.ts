import { createContext, useContext } from "react";

import type { ConnectionStatus } from "@/lib/public-config";

/**
 * The connection, as a person meets it. One shared state from the
 * root: checking / ready / unavailable, with a retry that really
 * re-checks. When unavailable, sign-in is disabled everywhere (never
 * a button that only fails after typing a password), public pages
 * stay open, and gated routes show the full دفتر connection page.
 */
export type ConnectionReason = "offline" | "server";

export interface ConnectionState {
  status: ConnectionStatus;
  reason: ConnectionReason;
  retrying: boolean;
  retry: () => void;
}

const READY: ConnectionState = {
  status: "ready",
  reason: "server",
  retrying: false,
  retry: () => undefined,
};

export const ConnectionContext = createContext<ConnectionState>(READY);

/** Standalone renders (tests, previews) assume a working connection. */
export function useConnection(): ConnectionState {
  return useContext(ConnectionContext);
}
