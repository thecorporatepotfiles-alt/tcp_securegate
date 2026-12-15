/**
 * Suggested unit code from its block and number, following the site's usual pattern:
 * "Tower A" + "1204" → "A-1204", "Building 2" + "305" → "B2-305", "Villas" + "12" → "V-12",
 * "Shops" + "04" → "S-04". The manager can always type another code.
 */
export function suggestUnitCode(block: string, number: string): string {
  const n = number.trim().toUpperCase().replace(/\s+/g, '');
  if (!n) return '';
  const words = block.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return n;
  const last = words[words.length - 1];
  let prefix: string;
  if (words.length > 1 && /^[A-Za-z]$/.test(last)) prefix = last.toUpperCase();
  else if (words.length > 1 && /^\d{1,3}$/.test(last)) prefix = `${words[0][0].toUpperCase()}${last}`;
  else prefix = words[0][0].toUpperCase();
  return `${prefix}-${n}`.slice(0, 20);
}

/** Server rule for unit codes: letters, digits, spaces, "-" and "/", starting with a letter or digit. */
export const UNIT_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 /-]*$/;
