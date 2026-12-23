import { Search } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { FieldError } from "@/components/platform/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { schoolStatusVariant } from "@/lib/school";

export const NONE = "__none__";

// Dot colour follows the status itself, not the badge variant: only clearly
// positive/negative states are coloured, everything else stays neutral.
const STATUS_DOT: Record<string, string> = {
  active: "bg-success",
  enrolled: "bg-success",
  accepted: "bg-success",
  completed: "bg-success",
  graduated: "bg-success",
  rejected: "bg-current",
  suspended: "bg-current",
};

export function SchoolStatusBadge({ status, group }: { status: string; group: string }) {
  const { t } = useTranslation();
  return (
    <Badge variant={schoolStatusVariant(status)}>
      <span
        aria-hidden
        className={`size-1.5 rounded-full ${STATUS_DOT[status] ?? "bg-muted-foreground"}`}
      />
      {t(`school.${group}.${status}`, status)}
    </Badge>
  );
}

export function SearchBox({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  return (
    <div className="relative min-w-0 flex-1 basis-56">
      <Search
        className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={label}
        aria-label={label}
        className="h-11 rounded-2xl bg-card ps-9 shadow-sm"
      />
    </div>
  );
}

export type SelectOption = { value: string; label: string };

export function FilterSelect({
  value,
  onChange,
  label,
  options,
  className = "w-full sm:w-48",
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  options: SelectOption[];
  className?: string;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        className={`h-11 rounded-2xl bg-card shadow-sm ${className}`}
        aria-label={label}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function Pagination({
  page,
  pages,
  onPage,
}: {
  page: number;
  pages: number;
  onPage: (page: number) => void;
}) {
  const { t } = useTranslation();
  if (pages <= 1) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Button
        variant="outline"
        className="min-h-11 rounded-xl px-4"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
      >
        {t("school.prevPage")}
      </Button>
      <span className="text-sm tabular-nums text-muted-foreground" aria-live="polite">
        {t("school.pageOf", { page, pages })}
      </span>
      <Button
        variant="outline"
        className="min-h-11 rounded-xl px-4"
        disabled={page >= pages}
        onClick={() => onPage(page + 1)}
      >
        {t("school.nextPage")}
      </Button>
    </div>
  );
}

export function TextField({
  id,
  label,
  value,
  onChange,
  error,
  type = "text",
  dir,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | undefined;
  type?: string;
  dir?: "ltr" | "rtl";
  hint?: string;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className="font-medium">
        {label}
      </Label>
      <Input
        id={id}
        type={type}
        value={value}
        {...(dir ? { dir } : {})}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={Boolean(error)}
        className="h-11 rounded-xl"
      />
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      <FieldError message={error} />
    </div>
  );
}

export function SelectField({
  id,
  label,
  value,
  onChange,
  options,
  error,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  error?: string | undefined;
  hint?: string;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className="font-medium">
        {label}
      </Label>
      <Select value={value || NONE} onValueChange={(v) => onChange(v === NONE ? "" : v)}>
        <SelectTrigger id={id} className="h-11 w-full rounded-xl" aria-invalid={Boolean(error)}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value || NONE} value={option.value || NONE}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      <FieldError message={error} />
    </div>
  );
}

export function TableCard({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-[1.75rem] border bg-card shadow-[var(--shadow-card)] ring-1 ring-border/50">
      {children}
    </div>
  );
}
