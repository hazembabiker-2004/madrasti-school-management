import { Check, LoaderCircle, TriangleAlert } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button, type ButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * A live action button in the register's own grammar: while the work
 * runs, the pen is moving (spinner + working stage text); success
 * lands like the school stamp (stamp-in check + done text); failure
 * shakes its head once with the error stage text. No generic
 * toast-only feedback and no artificial delay — the phase changes
 * the moment the real action settles, and stays readable until the
 * person acts again.
 *
 * Duplicate execution is impossible from this button: a ref guard
 * closes the gap before React re-renders the disabled state, so a
 * double tap, Enter repeat or impatient retry runs the action once.
 * The caller may also drive `phase` itself (e.g. from a mutation);
 * a controlled phase still disables re-entry while working.
 */

export type ActionPhase = "idle" | "working" | "success" | "error";

export function ActionButton({
  children,
  onAction,
  phase: controlledPhase,
  workingLabel,
  successLabel,
  errorLabel,
  disabled,
  className,
  ...props
}: Omit<ButtonProps, "onClick"> & {
  children: ReactNode;
  onAction: () => Promise<unknown> | void;
  phase?: ActionPhase | undefined;
  workingLabel?: string | undefined;
  successLabel?: string | undefined;
  errorLabel?: string | undefined;
}) {
  const { t } = useTranslation();
  const [internalPhase, setInternalPhase] = useState<ActionPhase>("idle");
  const phase = controlledPhase ?? internalPhase;
  const inFlight = useRef(false);

  const run = () => {
    if (inFlight.current || phase === "working") return;
    inFlight.current = true;
    if (controlledPhase === undefined) setInternalPhase("working");
    void (async () => {
      try {
        await onAction();
        if (controlledPhase === undefined) setInternalPhase("success");
      } catch {
        if (controlledPhase === undefined) setInternalPhase("error");
      } finally {
        inFlight.current = false;
      }
    })();
  };

  const stageLabel =
    phase === "working"
      ? (workingLabel ?? t("common.actionWorking"))
      : phase === "success"
        ? (successLabel ?? t("common.actionSuccess"))
        : phase === "error"
          ? (errorLabel ?? t("common.actionError"))
          : null;

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Button
        {...props}
        type={props.type ?? "button"}
        className={cn(phase === "error" && "action-refused", className)}
        disabled={disabled || phase === "working"}
        aria-busy={phase === "working" || undefined}
        data-action-phase={phase}
        onClick={run}
      >
        {phase === "working" ? (
          <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
        ) : phase === "success" ? (
          <Check className="stamp-in size-4" aria-hidden />
        ) : phase === "error" ? (
          <TriangleAlert className="size-4" aria-hidden />
        ) : null}
        {stageLabel ?? children}
      </Button>
      {/* The stage is announced once, politely, and stays visible
          under the button so success/error is never only a colour. */}
      <span
        role="status"
        aria-live="polite"
        className={cn(
          "text-xs font-medium",
          phase === "success" && "text-success",
          phase === "error" && "text-destructive",
          phase === "working" && "text-muted-foreground",
          phase === "idle" && "sr-only",
        )}
      >
        {stageLabel ?? ""}
      </span>
    </span>
  );
}
