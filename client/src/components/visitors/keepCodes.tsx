import type { ReactNode } from 'react';

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Keeps unit codes such as "A-1204" on one line inside running text: browsers may otherwise break
 * the line at the hyphen ("A-" / "1204") on narrow phones. Text without the codes is returned as is.
 */
export function keepCodes(text: string | null | undefined, ...codes: (string | null | undefined)[]): ReactNode {
  if (!text) return text ?? null;
  const found = [...new Set(codes.filter((c): c is string => !!c && text.includes(c)))];
  if (!found.length) return text;
  const parts = text.split(new RegExp(`(${found.map(escapeRe).join('|')})`, 'g'));
  return parts.map((part, i) =>
    found.includes(part) ? (
      <span key={i} className="whitespace-nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  );
}
