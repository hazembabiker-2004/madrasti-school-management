/**
 * Move focus to the first invalid field after a failed submit, in the
 * order the form declares its fields. Screen-reader and keyboard
 * users land on the problem instead of hunting for the red text;
 * fields without a known element id are skipped, and a form whose
 * errors are all unmapped keeps focus where it is.
 */
export function focusFirstError(
  errors: Partial<Record<string, string>>,
  idByField: Record<string, string>,
): boolean {
  for (const field of Object.keys(idByField)) {
    if (!errors[field]) continue;
    const element = document.getElementById(idByField[field] as string);
    if (element) {
      element.focus();
      return true;
    }
  }
  return false;
}
