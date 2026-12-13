/**
 * Running a local helper program without a shell, with a time and size limit.
 *
 * The program and its arguments are handed to `execFile` as an array, so no
 * shell ever parses them: a quote, a `$(...)`, a backtick or a newline inside an
 * argument is just a character in that argument. `execFile` itself is passed in,
 * so this module imports nothing from Node and the plugin can still load where
 * Node is absent (mobile); the one place that fetches the real function is
 * macosBridge.ts, and only on a Mac desktop.
 */

/** The slice of `child_process.execFile` this module uses. */
export type ExecFile = (
  file: string,
  args: string[],
  options: { timeout: number; maxBuffer: number; encoding: "utf8"; windowsHide: boolean; shell: false },
  callback: (error: (Error & { code?: unknown; killed?: boolean; signal?: unknown }) | null, stdout: string, stderr: string) => void
) => unknown;

export type BridgeFailure =
  /** The system has not allowed (or revoked) access. */
  | "unauthorized"
  /** The program could not run, ran out of time or produced too much. */
  | "unavailable"
  /** It ran and answered with something that is not usable. */
  | "unreadable";

export class BridgeError extends Error {
  constructor(
    readonly failure: BridgeFailure,
    detail = ""
  ) {
    super(detail || failure);
  }
}

export interface RunLimits {
  /** Milliseconds before the process is killed. */
  timeoutMs: number;
  /** Bytes of output after which it is killed. */
  maxBytes: number;
}

/** What osascript prints when Calendar access is refused: error -1743, "Not authorized". */
export const looksUnauthorized = (stderr: string): boolean =>
  /-1743|-1744|not authori[sz]ed|not allowed/i.test(stderr);

/** Run a program with an argument array and return its standard output. */
export const runProcess = (
  exec: ExecFile,
  file: string,
  args: string[],
  limits: RunLimits
): Promise<string> =>
  new Promise((resolve, reject) => {
    exec(
      file,
      args,
      { timeout: limits.timeoutMs, maxBuffer: limits.maxBytes, encoding: "utf8", windowsHide: true, shell: false },
      (error, stdout, stderr) => {
        if (!error) {
          resolve(stdout);
          return;
        }
        if (looksUnauthorized(stderr) || looksUnauthorized(error.message)) {
          reject(new BridgeError("unauthorized"));
        } else {
          // Killed for time or size, not installed, or the app refused to answer
          reject(new BridgeError("unavailable"));
        }
      }
    );
  });
