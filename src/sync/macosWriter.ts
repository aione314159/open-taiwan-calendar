import { BridgeError, runProcess } from "./bridgeProcess";
import type { ExecFile, RunLimits } from "./bridgeProcess";
import { NOTE_BODY, idFromNote } from "./macosPush";
import type { PushItem, PushPlan, PushedEntry } from "./macosPush";
import { OSASCRIPT, buildOsascriptArgs } from "./macosBridge";
import { WRITE_SCRIPT } from "./macosScripts";
import { signature } from "./macosPush";

/**
 * Running the push. Every call is one osascript process with an argument array
 * and no shell; the program is the fixed WRITE_SCRIPT, and the calendar name and
 * the plan travel as separate marked arguments (see macosBridge.ts).
 */

export const WRITE_LIMITS: RunLimits = { timeoutMs: 60_000, maxBytes: 2_000_000 };

/** Entries per process, so one argument stays far below the system's argument size limit. */
export const CHUNK = 50;

/** The argument array for a scan of one calendar. */
export const scanArgs = (calendar: string): string[] =>
  buildOsascriptArgs(WRITE_SCRIPT, ["scan", calendar]);

/** The payload of one push run: what to create or update, and what to remove. */
export interface PushPayload {
  items: Array<PushItem & { systemId?: string; body: string }>;
  remove: Array<{ id: string; systemId: string }>;
}

/** The argument array for one push run. */
export const pushArgs = (calendar: string, payload: PushPayload): string[] =>
  buildOsascriptArgs(WRITE_SCRIPT, ["push", calendar, JSON.stringify(payload)]);

const parse = (stdout: string): unknown => {
  try {
    return JSON.parse(stdout.trim());
  } catch {
    throw new BridgeError("unreadable");
  }
};

/** What a scan printed, as entry id to system id. A marker that is not well formed is ignored. */
export const parseScan = (stdout: string): Map<string, string> => {
  const value = parse(stdout);
  if (!Array.isArray(value)) throw new BridgeError("unreadable");
  const present = new Map<string, string>();
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.systemId !== "string" || typeof r.note !== "string") continue;
    const id = idFromNote(r.note);
    if (id !== null && !present.has(id)) present.set(id, r.systemId);
  }
  return present;
};

export type PushResult = "created" | "updated" | "removed" | "skipped";

/** What a push printed. Anything that is not a known result is dropped. */
export const parseResults = (stdout: string): Array<{ id: string; systemId: string; result: PushResult }> => {
  const value = parse(stdout);
  if (!Array.isArray(value)) throw new BridgeError("unreadable");
  const out: Array<{ id: string; systemId: string; result: PushResult }> = [];
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== "string" || typeof r.systemId !== "string") continue;
    if (r.result !== "created" && r.result !== "updated" && r.result !== "removed" && r.result !== "skipped") continue;
    out.push({ id: r.id, systemId: r.systemId, result: r.result });
  }
  return out;
};

/** Entry id to system id for every event in `calendar` that carries the plugin's marker. */
export const scanPushed = async (exec: ExecFile, calendar: string): Promise<Map<string, string>> =>
  parseScan(await runProcess(exec, OSASCRIPT, scanArgs(calendar), WRITE_LIMITS));

const chunks = <T>(list: readonly T[]): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK));
  return out;
};

/**
 * Carry a plan out. Returns the record of everything now in the Calendar app
 * (kept, created and updated entries), and how many were created, updated and
 * removed. A `skipped` result (an event whose marker was not found) is left out
 * of the record, so the next run pairs it again.
 */
export const applyPlan = async (
  exec: ExecFile,
  calendar: string,
  plan: PushPlan
): Promise<{ record: PushedEntry[]; created: number; updated: number; removed: number }> => {
  const record = [...plan.keep];
  const sent = new Map<string, PushItem>();
  const work: PushPayload["items"] = [
    ...plan.create.map((item) => ({ ...item, body: NOTE_BODY })),
    ...plan.update.map((item) => ({ ...item, body: NOTE_BODY })),
  ];
  for (const item of work) sent.set(item.id, item);
  let created = 0;
  let updated = 0;
  let removed = 0;
  const itemChunks = chunks(work);
  const removeChunks = chunks(plan.remove);
  const rounds = Math.max(itemChunks.length, removeChunks.length);
  for (let i = 0; i < rounds; i++) {
    const payload: PushPayload = { items: itemChunks[i] ?? [], remove: removeChunks[i] ?? [] };
    const results = parseResults(await runProcess(exec, OSASCRIPT, pushArgs(calendar, payload), WRITE_LIMITS));
    for (const r of results) {
      if (r.result === "removed") removed += 1;
      else if (r.result === "created" || r.result === "updated") {
        if (r.result === "created") created += 1;
        else updated += 1;
        const item = sent.get(r.id);
        if (item) record.push({ id: r.id, systemId: r.systemId, sig: signature(item) });
      }
    }
  }
  return { record, created, updated, removed };
};

/** Remove every pushed event (found by the marker) from the calendar. Returns how many were removed. */
export const removeAllPushed = async (exec: ExecFile, calendar: string): Promise<number> => {
  const present = await scanPushed(exec, calendar);
  const plan: PushPlan = { create: [], update: [], keep: [], remove: [...present].map(([id, systemId]) => ({ id, systemId })) };
  return (await applyPlan(exec, calendar, plan)).removed;
};
