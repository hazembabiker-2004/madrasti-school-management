import { queryOptions } from "@tanstack/react-query";

import { stripBidiControls } from "@/lib/notifications";
import { offlineRead, READ_TTL_MS } from "@/lib/offline";
import { db } from "@/lib/phase-db";
import { fetchAllRows } from "@/lib/pagination";
import type { SchoolPerson } from "@/lib/school";

// Person/identifier read queries, split out of school-api.ts (file-size
// standard); re-exported from there so existing "@/lib/school-api"
// imports keep working.

export function schoolPersonsOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "school", "persons"],
    // Roster names must survive a dropped connection; phone numbers
    // are stripped from the cached copy and never rest on the device.
    queryFn: () =>
      offlineRead(
        orgId,
        "school:persons",
        READ_TTL_MS.attendance,
        async () => {
          const rows = await fetchAllRows<SchoolPerson>((from, to) =>
            db
              .from("persons")
              .select("id,organization_id,full_name,full_name_en,phone,status")
              .eq("organization_id", orgId)
              .order("id", { ascending: true })
              .range(from, to),
          );
          // Read-boundary bidi stripping (pentest5): every list,
          // report and printed sheet downstream renders these names,
          // including rows stored before input-side stripping — and
          // the offline cache copy inherits the cleaned names.
          return rows.map((row) => ({
            ...row,
            full_name: stripBidiControls(row.full_name),
            full_name_en: row.full_name_en ? stripBidiControls(row.full_name_en) : null,
          }));
        },
        (rows) => rows.map((row) => ({ ...row, phone: null })),
      ),
    staleTime: 30_000,
  });
}

/** Latest issued registration number per person, for list display. */
export function personIdentifiersOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "school", "identifiers"],
    queryFn: async () => {
      const rows = await fetchAllRows<{ person_id: string; identifier: string }>((from, to) =>
        db
          .from("issued_identifiers")
          .select("id,person_id,identifier,issued_at")
          .eq("organization_id", orgId)
          .not("person_id", "is", null)
          .order("issued_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to),
      );
      const byPerson = new Map<string, string>();
      for (const row of rows)
        if (!byPerson.has(row.person_id)) byPerson.set(row.person_id, row.identifier);
      return byPerson;
    },
    staleTime: 30_000,
  });
}
