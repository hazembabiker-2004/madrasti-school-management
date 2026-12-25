export type Lookups = {
  subjectName: Map<string, string>;
  teacherName: Map<string, string>;
  roomName: Map<string, string>;
  sectionName: Map<string, string>;
};

/** Margin-rule ink per subject index (see subjectInkIndex). */
export const SUBJECT_INK_CLASSES = [
  "border-s-[3px] border-s-chart-1",
  "border-s-[3px] border-s-chart-2",
  "border-s-[3px] border-s-chart-3",
  "border-s-[3px] border-s-chart-4",
  "border-s-[3px] border-s-chart-5",
] as const;

export const SUBJECT_INK_DOT_CLASSES = [
  "bg-chart-1",
  "bg-chart-2",
  "bg-chart-3",
  "bg-chart-4",
  "bg-chart-5",
] as const;
