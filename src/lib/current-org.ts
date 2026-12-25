import { create } from "zustand";

import { CURRENT_ORG_CLEARED_EVENT, CURRENT_ORG_KEY } from "@/lib/device-security";
import { pickCurrentOrg } from "@/lib/org";
import { useCtx, type Membership } from "@/lib/session";

const STORAGE_KEY = CURRENT_ORG_KEY;

type CurrentOrgStore = {
  storedId: string | null;
  setOrg: (organizationId: string) => void;
};

/** The organization the person last chose to work in, kept on this device. */
export const useCurrentOrgStore = create<CurrentOrgStore>((set) => ({
  storedId: typeof localStorage === "undefined" ? null : localStorage.getItem(STORAGE_KEY),
  setOrg: (organizationId) => {
    localStorage.setItem(STORAGE_KEY, organizationId);
    set({ storedId: organizationId });
  },
}));

// Sign-out (this tab) and sign-out in another tab both forget the
// remembered organization: the in-memory choice must follow storage,
// or the next sign-in in this page load would silently reopen the
// previous person's organization when they share a membership.
if (typeof window !== "undefined") {
  window.addEventListener(CURRENT_ORG_CLEARED_EVENT, () => {
    useCurrentOrgStore.setState({ storedId: null });
  });
  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY && event.newValue === null) {
      useCurrentOrgStore.setState({ storedId: null });
    }
  });
}

/**
 * Current organization context: the membership being worked in, every
 * membership (for the switcher) and whether the choice is still loading.
 */
export function useCurrentOrg(): {
  loading: boolean;
  error: boolean;
  membership: Membership | null;
  memberships: Membership[];
  setOrg: (organizationId: string) => void;
  refetch: () => void;
} {
  const ctx = useCtx();
  const { storedId, setOrg } = useCurrentOrgStore();
  const memberships = ctx.data?.memberships ?? [];
  return {
    loading: ctx.isLoading,
    error: ctx.isError,
    membership: pickCurrentOrg(memberships, storedId),
    memberships,
    setOrg,
    refetch: () => void ctx.refetch(),
  };
}
