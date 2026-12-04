#!/usr/bin/env node
/**
 * Isolated child-process smoke test for ONNX models.
 *
 * Pure ESM (.mjs) so it executes under plain Node.js without ts-node or
 * tsx loader hooks. Spawned by src/lib/models/smoke.ts via child_process.fork().
 *
 * Ruling: The original plan imported `loadOrt` from ../memory/onnx-session.js,
 * but that source file is .ts and this worker runs in a forked Node process
 * with no TS loader or @/-alias resolution. The worker imports
 * onnxruntime-node directly instead — the only difference vs loadOrt is the
 * test-only customOrtLoader hook, irrelevant for a real child process.
 *
 * Execution providers: mirrors `resolveDefaultExecutionProviders()` in
 * src/lib/memory/onnx-session.ts so the smoke test exercises the same
 * provider stack the real session uses (DML on Windows, CoreML on macOS,
 * CPU elsewhere), with CPU as the final fallback.
 *
 * Isolation rationale: ONNX graphs from untrusted sources can trigger native
 * crashes (SIGSEGV, SIGABRT, SIGFPE). Running in a separate OS process
 * guarantees the host server survives and the OS unmaps 100% of native memory
 * on exit.
 */
const modelPath = process.argv[2];
if (!modelPath) {
  process.stderr.write("usage: smoke-worker.mjs <modelPath>\n");
  process.exit(1);
}

function resolveDefaultExecutionProviders(): string[] {
  const envProv = process.env.ONNX_EXECUTION_PROVIDERS;
  if (envProv) {
    const list = envProv
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (list.length > 0) return list;
  }
  // Force CPU for smoke tests on Windows/macOS by default to avoid
  // native crashes in DML (Windows) and CoreML (macOS) that bypass JS error handling.
  // Can be overridden with ONNX_SMOKE_TEST_FORCE_CPU=0 to use GPU providers.
  const forceCpu = process.env.ONNX_SMOKE_TEST_FORCE_CPU !== "0" &&
    (process.platform === "win32" || process.platform === "darwin");
  if (forceCpu) return ["cpu"];
  if (process.platform === "win32") {
    return ["dml", "cpu"];
  }
  if (process.platform === "darwin") {
    return ["coreml", "cpu"];
  }
  return ["cpu"];
}

try {
  const mod = await import("onnxruntime-node");
  // onnxruntime-node is CJS; under ESM the default export is module.exports.
  const ort = mod.default ?? mod;

  const requestedProviders = resolveDefaultExecutionProviders();

  // Allow forcing CPU-only execution via env var (useful for debugging
  // or systems where GPU providers are known to be broken).
  const forceCpu = process.env.ONNX_SMOKE_TEST_FORCE_CPU === "1";
  let activeProviders = forceCpu ? ["cpu"] : requestedProviders;

  // Mirror the fallback logic from src/lib/memory/onnx-session.ts:
  // If the preferred provider (e.g. dml, coreml) fails, fall back to CPU.
  let session;
  try {
    session = await ort.InferenceSession.create(modelPath, {
      executionProviders: activeProviders,
      enableCpuMemArena: false,
      enableMemPattern: false,
      executionMode: "sequential",
    });
  } catch (err) {
    // If preferred provider fails and it's not already CPU, retry with CPU only.
    if (activeProviders.length > 0 && activeProviders[0] !== "cpu") {
      const failedProvider = activeProviders[0];
      process.stderr.write(
        `Execution provider ${failedProvider} failed on ${modelPath}, falling back to CPU: ${err instanceof Error ? err.message : String(err)}\n`
      );
      activeProviders = ["cpu"];
      session = await ort.InferenceSession.create(modelPath, {
        executionProviders: activeProviders,
        enableCpuMemArena: false,
        enableMemPattern: false,
        executionMode: "sequential",
      });
    } else {
      throw err;
    }
  }

  // Build dummy feeds for declared input names.
  // Dummy token ids [0, 1] and mask [1, 1], seq length 2 — only probing
  // that the graph loads and executes, not producing real embeddings.
  const feeds = {};
  const ids = new BigInt64Array([0n, 1n]);
  const mask = new BigInt64Array([1n, 1n]);
  const zeros = new BigInt64Array([0n, 0n]);

  for (const name of session.inputNames) {
    switch (name) {
      case "input_ids":
        feeds[name] = new ort.Tensor("int64", ids, [1, 2]);
        break;
      case "attention_mask":
        feeds[name] = new ort.Tensor("int64", mask, [1, 2]);
        break;
      case "token_type_ids":
        feeds[name] = new ort.Tensor("int64", zeros, [1, 2]);
        break;
    }
  }

  const out = await session.run(feeds);

  // Extract output rank for pooling tier-1 resolution (2-D = already pooled).
  const targetTensor =
    out.last_hidden_state ??
    out.sentence_embedding ??
    out.output ??
    Object.values(out)[0];
  const dims = targetTensor?.dims ?? [1, 0];

  await session.release();

  const result = { ok: true, outputDims: Array.from(dims) };
  if (process.send) {
    process.send(result, () => process.exit(0));
  } else {
    process.exit(0);
  }
} catch (err) {
  const error = err instanceof Error ? err.message : String(err);
  const result = { ok: false, error };
  if (process.send) {
    // Send without callback to avoid race where child exits before
    // parent receives the IPC message. Let the event loop flush the
    // channel, then exit cleanly.
    process.send(result);
    // Brief delay to ensure IPC message is delivered before exit.
    setTimeout(() => process.exit(1), 100);
  } else {
    process.exit(1);
  }
}
