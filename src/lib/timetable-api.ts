import { queryOptions } from "@tanstack/react-query";

import { offlineRead, READ_TTL_MS } from "@/lib/offline";
import { db } from "@/lib/phase-db";
import { unwrap } from "@/lib/session";
import { fetchAllRows } from "@/lib/pagination";
import { type SlotDraft, type TimetableEntry, type TimetableRoom } from "@/lib/timetable";

/** Every active entry of the term (note excluded: managers fetch it per entry). */
export function entriesOptions(orgId: string, termId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "timetable", "entries", termId],
    queryFn: () =>
      offlineRead(orgId, `timetable:entries:${termId}`, READ_TTL_MS.timetable, () =>
        fetchAllRows<TimetableEntry>((from, to) =>
          db
            .from("timetable_entries")
            .select(
              "id,organization_id,branch_id,class_section_id,subject_id,teacher_staff_id,room_id,academic_year_id,academic_term_id,day_of_week,period,starts_at,ends_at,status,created_at",
            )
            .eq("organization_id", orgId)
            .eq("academic_term_id", termId)
            .eq("status", "active")
            .order("day_of_week")
            .order("period")
            .order("id")
            .range(from, to),
        ),
      ),
    enabled: Boolean(termId),
    staleTime: 10_000,
  });
}

export function roomsOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "timetable", "rooms"],
    queryFn: () =>
      offlineRead(orgId, "timetable:rooms", READ_TTL_MS.timetable, () =>
        fetchAllRows<TimetableRoom>((from, to) =>
          db
            .from("timetable_rooms")
            .select("id,organization_id,branch_id,name,code,capacity,status,created_at")
            .eq("organization_id", orgId)
            .order("code")
            .order("id")
            .range(from, to),
        ),
      ),
    staleTime: 30_000,
  });
}

export async function saveEntry(
  orgId: string,
  id: string | null,
  termId: string,
  draft: SlotDraft,
): Promise<string> {
  return unwrap(
    await db.rpc("save_timetable_entry", {
      _org: orgId,
      _id: id,
      _section: draft.sectionId,
      _subject: draft.subjectId,
      _teacher: draft.teacherId || null,
      _room: draft.roomId || null,
      _term: termId,
      _day: draft.day,
      _period: draft.period,
      _starts: draft.startsAt || null,
      _ends: draft.endsAt || null,
      _note: draft.note.trim() || null,
    }),
  ) as string;
}

export async function moveEntry(id: string, day: number, period: number): Promise<void> {
  unwrap(await db.rpc("move_timetable_entry", { _entry: id, _day: day, _period: period }));
}

export async function removeEntry(id: string): Promise<void> {
  unwrap(await db.rpc("remove_timetable_entry", { _entry: id }));
}

export async function saveRoom(
  orgId: string,
  id: string | null,
  input: { branchId: string; name: string; code: string; capacity: string },
): Promise<string> {
  return unwrap(
    await db.rpc("save_timetable_room", {
      _org: orgId,
      _id: id,
      _branch: input.branchId,
      _name: input.name.trim(),
      _code: input.code.trim(),
      _capacity: input.capacity.trim() ? Number(input.capacity) : null,
    }),
  ) as string;
}

export async function setRoomStatus(id: string, status: string): Promise<void> {
  unwrap(await db.rpc("set_timetable_room_status", { _room: id, _status: status }));
}

/** Active-lesson room references across all terms, for deactivation warnings. */
export function roomUsageOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "timetable", "room-usage"],
    queryFn: async () =>
      fetchAllRows<{ room_id: string | null }>((from, to) =>
        db
          .from("timetable_entries")
          .select("id,room_id")
          .eq("organization_id", orgId)
          .eq("status", "active")
          .not("room_id", "is", null)
          .order("id")
          .range(from, to),
      ),
    staleTime: 10_000,
  });
}

/** The entry note, readable only by its branch manager or its teacher. */
export async function entryNote(entryId: string): Promise<string> {
  const note = unwrap(await db.rpc("timetable_entry_note", { _entry: entryId })) as string | null;
  return note ?? "";
}
