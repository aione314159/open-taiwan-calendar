import { addDays, diffDays } from "./dateMath";
import { parseNaturalLanguage } from "./parseNaturalLanguage";
import type { ParsedInput } from "./parseNaturalLanguage";

/**
 * Where a typed sentence lands: its own date when it names one, otherwise the
 * day the caller has selected, keeping any length the sentence gave
 * ("trip 3 days" from the 21st covers the 21st to the 23rd).
 *
 * `today` is the reference for relative words; `day` is only the fallback.
 * Pure, and imports nothing from Obsidian.
 */
export const placeSentence = (
  sentence: string,
  today: string,
  day: string
): { parsed: ParsedInput; start: string; end: string } => {
  const parsed = parseNaturalLanguage(sentence, today);
  return parsed.matchedDate
    ? { parsed, start: parsed.start, end: parsed.end }
    : { parsed, start: day, end: addDays(day, diffDays(parsed.start, parsed.end)) };
};
