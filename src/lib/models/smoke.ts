/**
 * Isolated child-process smoke test orchestrator.
 *
 * Spawns src/lib/models/smoke-worker.mjs in a separate OS process via
 * child_process.fork(). Native crashes (SIGSEGV, SIGABRT, SIGFPE) kill only
 * the child — the host Next.js server survives.
 *
 * Why fork() and not worker_threads: worker_threads share the process address
 * space and signal handlers. A native abort() in a worker thread terminates
 * the entire host process. Only an OS process boundary provides isolation.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, type ChildProcess } from "node:child_process";
import { syslog } from "@/lib/observability/log-store";

export class ModelUnusableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelUnusableError";
  }
}

export interface SmokeTestResult {
  ok: boolean;
  outputDims?: number[];
  error?: string;
  isCrash?: boolean;
}

function resolveWorkerPath(): string {
  // 1. If import.meta.dirname is defined (Node 20.11+ native ESM)
  const meta = import.meta as { dirname?: string; url?: string };
  if (typeof meta.dirname === "string") {
    const candidate = path.resolve(meta.dirname, "./smoke-worker.mjs");
    if (fs.existsSync(candidate)) return candidate;
  }
  // 2. If import.meta.url is defined
  if (typeof meta.url === "string") {
    try {
      const candidate = path.resolve(path.dirname(fileURLToPath(meta.url)), "./smoke-worker.mjs");
      if (fs.existsSync(candidate)) return candidate;
    } catch (err) {
      syslog("debug", "smoke", `Candidate worker resolution via import.meta.url failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  // 3. Bundled runtime (Next.js server): relative to process.cwd().
    // In Electron's standalone bundle, smoke-worker.mjs is copied to the
    // standalone root (see scripts/electron-build.mjs), so check both the
    // source-layout path and the bare cwd-relative path.
    const fromCwd = path.resolve(process.cwd(), "src/lib/models/smoke-worker.mjs");
    if (fs.existsSync(fromCwd)) return fromCwd;

    const fromCwdRoot = path.resolve(process.cwd(), "smoke-worker.mjs");
    if (fs.existsSync(fromCwdRoot)) return fromCwdRoot;

    return fromCwd;
}

/**
 * Run a smoke test on the ONNX model at `modelPath` in an isolated child
 * process. Returns a structured result that never throws into the caller.
 *
 * @param modelPath  Absolute path to the .onnx file to probe.
 * @param timeoutMs  Hard timeout (default 30 s). Kills the child with SIGKILL.
 * @param executionProviders  Optional execution providers to use (e.g. ["cpu"], ["dml", "cpu"]).
 *                            If not provided, uses resolveDefaultExecutionProviders() logic.
 */
export async function runSmokeTest(
  modelPath: string,
  timeoutMs: number = 30_000,
  executionProviders?: string[],
): Promise<SmokeTestResult> {
  return new Promise((resolve) => {
    const workerPath = resolveWorkerPath();
    // Strip inspect/debug flags to avoid EADDRINUSE on the child's debugger
    // port, but preserve other runtime flags (e.g. --max-old-space-size).
    const cleanExecArgv = process.execArgv.filter(
      (arg) => !arg.startsWith("--inspect") && !arg.startsWith("--debug"),
    );

    // Pass execution providers via env var to the child process.
    const childEnv = { ...process.env };
    if (executionProviders && executionProviders.length > 0) {
      childEnv.ONNX_EXECUTION_PROVIDERS = executionProviders.join(",");
    }

    const child: ChildProcess = spawn(
      process.execPath,
      [...cleanExecArgv, workerPath, modelPath],
      {
        stdio: ["ignore", "pipe", "pipe", "ipc"],
        env: childEnv,
      },
    );

    let settled = false;
    let workerResult: SmokeTestResult | null = null;
    let exitCode: number | null = null;
    let exitSignal: string | null = null;

    const resolveWith = (result: SmokeTestResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => {
      resolveWith({ ok: false, error: `Smoke test timed out after ${timeoutMs / 1000}s` });
    }, timeoutMs);

    child.on("message", (msg: { ok: boolean; outputDims?: number[]; error?: string }) => {
      workerResult = msg;
      // If we already observed an abnormal exit, the IPC message takes
      // priority — it carries the real error reason from the child.
      if (exitCode !== null || exitSignal !== null) {
        resolveWith(workerResult);
      }
    });

    child.on("exit", (code, signal) => {
      exitCode = code;
      exitSignal = signal;

      // If the child already sent an IPC result, use it (it contains the
      // actual error rather than a generic "native crash" label).
      if (workerResult) {
        resolveWith(workerResult);
        return;
      }

      // A clean exit with code 0 but no IPC message is unexpected but not a crash.
      if (code === 0 && signal === null) {
        resolveWith({ ok: false, error: `Process exited with code ${code}` });
        return;
      }

      // A signal or non-zero exit without a prior IPC message could be a
      // native crash (SIGSEGV, SIGABRT, SIGFPE) — but the IPC message may
      // still be in flight. Yield to the event loop once so a pending
      // "message" event can be processed before declaring a crash.
      setImmediate(() => {
        if (settled) return;
        if (workerResult) {
          resolveWith(workerResult);
          return;
        }
        resolveWith({
          ok: false,
          error: `Native crash or abnormal termination during model initialization: ${
            exitSignal ? `signal ${exitSignal}` : `exit code ${exitCode}`
          }`,
          isCrash: true,
        });
      });
    });

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, error: err.message });
    });
  });
}
