/**
 * The text layer of iCalendar (RFC 5545): escaping, line folding, durations and
 * the `NAME;PARAM=value:value` content line.
 *
 * Pure functions with no Obsidian import, so they run under plain node and can
 * be asserted without a vault.
 */

/** The longest content line RFC 5545 allows, in octets, not counting the CRLF. */
export const MAX_LINE_OCTETS = 75;

const encoder = new TextEncoder();

/** Escape a TEXT value: backslash, semicolon, comma and line breaks. */
export const escapeText = (value: string): string =>
  value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");

/** The inverse of `escapeText`. An unknown escape keeps the escaped character. */
export const unescapeText = (value: string): string =>
  value.replace(/\\([\s\S])/g, (_all, ch: string) => (ch === "n" || ch === "N" ? "\n" : ch));

/**
 * Fold one content line at 75 octets, continuing with CRLF and a space.
 *
 * Counts octets of the UTF-8 encoding and never splits a code point, so a run of
 * CJK characters (3 octets each) folds on a character boundary. A continuation
 * line carries its leading space, which counts towards its 75.
 */
export const foldLine = (line: string): string => {
  if (encoder.encode(line).length <= MAX_LINE_OCTETS) return line;
  const parts: string[] = [];
  let current = "";
  let used = 0;
  let limit = MAX_LINE_OCTETS;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (used + size > limit) {
      parts.push(current);
      current = "";
      used = 1; // the space that starts every continuation line
      limit = MAX_LINE_OCTETS;
    }
    current += ch;
    used += size;
  }
  parts.push(current);
  return parts.join("\r\n ");
};

/** Undo folding: a line break followed by one space or tab is not a break. */
export const unfold = (text: string): string => text.replace(/\r\n[ \t]|\n[ \t]|\r[ \t]/g, "");

/** A content line split into its parts. Parameter values are unquoted. */
export interface ContentLine {
  name: string;
  params: Record<string, string>;
  value: string;
}

/**
 * Split `NAME;P1=a;P2="b;c":value`. Quoted parameter values may contain `;`, `:`
 * and `,`. Names and parameter names are upper-cased. Returns null for a line
 * with no colon.
 */
export const parseContentLine = (line: string): ContentLine | null => {
  let i = 0;
  let inQuote = false;
  let nameEnd = -1;
  const segments: string[] = [];
  let segStart = 0;
  for (; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') inQuote = !inQuote;
    else if (!inQuote && ch === ";") {
      segments.push(line.slice(segStart, i));
      segStart = i + 1;
    } else if (!inQuote && ch === ":") {
      nameEnd = i;
      break;
    }
  }
  if (nameEnd < 0) return null;
  segments.push(line.slice(segStart, nameEnd));
  const [rawName, ...rawParams] = segments;
  const params: Record<string, string> = {};
  for (const raw of rawParams) {
    const eq = raw.indexOf("=");
    if (eq < 0) continue;
    const key = raw.slice(0, eq).toUpperCase();
    let val = raw.slice(eq + 1);
    if (val.length >= 2 && val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    params[key] = val;
  }
  return { name: rawName.toUpperCase(), params, value: line.slice(nameEnd + 1) };
};

/** Content lines of a document: unfolded, blank lines dropped. */
export const contentLines = (text: string): string[] =>
  unfold(text)
    .split(/\r\n|\n|\r/)
    .filter((l) => l.length > 0);

/**
 * `-PT15H`, `P1DT9H30M`, `PT0S`: a signed number of minutes as an RFC 5545
 * DURATION. Seconds are never produced.
 */
export const formatDuration = (minutes: number): string => {
  const sign = minutes < 0 ? "-" : "";
  const total = Math.abs(Math.round(minutes));
  const days = Math.floor(total / 1440);
  const hours = Math.floor((total % 1440) / 60);
  const mins = total % 60;
  let out = `${sign}P`;
  if (days > 0) out += `${days}D`;
  if (hours > 0 || mins > 0 || days === 0) {
    out += "T";
    if (hours > 0) out += `${hours}H`;
    if (mins > 0) out += `${mins}M`;
    if (hours === 0 && mins === 0) out += "0S";
  }
  return out;
};

const DURATION_PATTERN = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/;

/** The minutes in a DURATION value (seconds rounded), or null when it is not one. */
export const parseDuration = (value: string): number | null => {
  const m = DURATION_PATTERN.exec(value.trim());
  if (!m || value.trim() === "P" || /^[+-]?PT?$/.test(value.trim())) return null;
  const [, sign, weeks, days, hours, mins, secs] = m;
  const total =
    Number(weeks ?? 0) * 10080 +
    Number(days ?? 0) * 1440 +
    Number(hours ?? 0) * 60 +
    Number(mins ?? 0) +
    Math.round(Number(secs ?? 0) / 60);
  return sign === "-" ? -total : total;
};
