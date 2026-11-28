# ONNX Best-Practices & Capability Research — yggdrasil

**Date:** 2026-11-28
**Repo:** `/home/anjasta/Projects/yggdrasil`
**Constraint:** Research only — no source files were modified. This report does not change any code.
**Files in scope:** `src/lib/memory/onnx-session.ts`, `src/lib/memory/embeddings.ts` (ONNX embedding provider)
**Installed packages inspected:** `onnxruntime-node@1.29.0` (optional dependency), `onnxruntime-common@1.29.0` (its type declarations), `ai@7.0.97` (Vercel AI SDK)

---

## Capability check — verdict up front

| Question | Verdict |
|---|---|
| Q1: Does `ai` (Vercel AI SDK v7.0.97) have ONNX/onnxruntime capability? | **No.** Zero ONNX references in the installed package, no ONNX dependency, and no ONNX provider in the official docs provider list. |
| Q2: Does `src/lib/memory/onnx-session.ts` follow ONNX Runtime Node.js best practices? | **Mostly yes** — session reuse, release-to-free-native-memory, file-path loading, and mem-pattern/sequential settings are aligned. **One likely misconfiguration:** it passes `"directml"` as the execution-provider name, but `onnxruntime-node@1.29.0`/`onnxruntime-common@1.29.0` declare the DirectML provider as `'dml'` (win32) and resolve backends by exact name with no aliasing, so DirectML may silently fail and fall back to CPU on Windows. Verify or change to `'dml'`. |
| Q3/Q4 | Covered below with primary-source citations. |

---

## Q1 — Does the Vercel AI SDK (`ai`) have ONNX / onnxruntime capability?

**Verdict: No.** The `ai` package is an LLM provider abstraction (a language-model specification for chat/text/embeddings endpoints), not an ONNX inference runtime, and it has no ONNX/onnxruntime provider, integration, or execution-provider support.

**Evidence (installed source, primary):**
- `node_modules/ai/package.json` reports `"version": "7.0.97"`; its `dependencies` are only `@ai-sdk/gateway`, `@ai-sdk/provider`, `@ai-sdk/provider-utils` — **no `onnxruntime`, `onnxruntime-node`, or any ONNX package.** (`node_modules/ai/package.json`)
- A recursive case-insensitive grep for `"onnx"` across `node_modules/ai` returned **no matches** — the installed AI SDK 7.0.97 source contains no ONNX references.
- The official docs provider list (`https://ai-sdk.dev/docs/foundations/providers-and-models`) enumerates LLM providers only: xAI Grok, OpenAI, Azure OpenAI, Anthropic, Amazon Bedrock, Google, Google Vertex, Mistral, Together.ai, Cohere, Fireworks, DeepInfra, DeepSeek, Cerebras, Groq, Perplexity, ElevenLabs, Hume, Rev.ai, Deepgram, Gladia, AssemblyAI, Baseten, plus OpenAI-Compatible and community providers (Ollama, LM Studio, Browser AI, etc.). **No ONNX provider or local ONNX Runtime integration is listed.** (`https://ai-sdk.dev/docs/foundations/providers-and-models`)
- The docs introduction (`https://ai-sdk.dev/docs/introduction`) frames AI SDK Core as "a unified API for generating text, structured objects, tool calls, and building agents with LLMs" — it is scoped to language models served over HTTP, not ONNX model files.

**Conclusion for yggdrasil:** Using `onnxruntime-node` directly (rather than the Vercel `ai` package) for on-device embedding/reranking inference is the correct approach; the AI SDK simply does not cover this use case.

---

## Q2 — ONNX Runtime best practices for Node.js / server-side

Primary sources: ONNX Runtime docs (`https://onnxruntime.ai/docs/`), the Node.js binding guide (`https://onnxruntime.ai/docs/get-started/with-javascript/node.html`), the DirectML EP docs (`https://onnxruntime.ai/docs/execution-providers/DirectML-ExecutionProvider.html`), the CoreML EP docs (`https://onnxruntime.ai/docs/execution-providers/CoreML-ExecutionProvider.html`), the memory/threading docs (`https://onnxruntime.ai/docs/performance/tune-performance/memory.html`), and the installed `onnxruntime-node@1.29.0` / `onnxruntime-common@1.29.0` type declarations.

### 2.1 Session reuse — load once, reuse across calls

- `onnxruntime-node` exposes `InferenceSession.create(uri, options?)` which loads a model and returns an `InferenceSession`; `session.run(feeds)` executes inference; `session.release(): Promise<void>` frees the session and underlying native resources. (`https://www.npmjs.com/package/onnxruntime-node`; `onnxruntime-common/lib/inference-session.ts`, `InferenceSession` interface)
- `InferenceSession.create()` defers native initialization/model loading to the next event-loop turn, so session creation is async and non-blocking. (`https://www.npmjs.com/package/onnxruntime-node`, "Session creation")
- **Best practice:** create one `InferenceSession` per model and reuse it across calls rather than reloading per inference; call `release()` when the session is no longer needed to free native (non-V8) memory, which the GC cannot reclaim. (`https://onnxruntime.ai/docs/` "How to use ONNX Runtime": load and run the model with ONNX Runtime)

**yggdrasil alignment:** `onnx-session.ts` implements exactly this — a named-slot registry loads each model once (`acquireOnnxSession`), reuses it across calls with an idle timer, calls `session.release()` plus `trimMemory()`/`mallocTrim()` on idle/eviction, deduplicates concurrent initializations, and keeps reranker and embedder slots independent. This is aligned with best practice.

### 2.2 Execution provider selection and CPU fallback

The `onnxruntime-node` binding supports these execution providers (EPs) per platform (`https://www.npmjs.com/package/onnxruntime-node`, supported-EPs table; `onnxruntime-common/lib/inference-session.ts` comment: "Backend Node.js binding: supports 'cpu', 'dml' (win32), 'coreml' (macOS) and 'cuda' (linux)."):

| Platform | CPU | DirectML | CoreML | CUDA |
|---|---|---|---|---|
| Windows x64/arm64 | ✅ | ✅ (`'dml'`) | ❌ | ❌ |
| Linux x64 | ✅ | ❌ | ❌ | ✅ (`'cuda'`, CUDA v12) |
| macOS x64/arm64 | ✅ | ❌ | ✅ (`'coreml'`) | ❌ |

- `executionProviders` is an array of provider name strings or option objects (`{ name: 'cpu' }`, `{ name: 'dml', deviceId? }`, `{ name: 'coreml', coreMlFlags? }`, …); `InferenceSession` creation tries them in order and warns/removes any that are unavailable. (`onnxruntime-common/lib/backend-impl.ts`, `resolveBackendAndExecutionProviders`; `onnxruntime-common/lib/inference-session.ts`, `SessionOptions.executionProviders`)
- **CPU fallback:** ORT does not automatically substitute CPU when a preferred GPU EP fails at session creation — unavailable providers are dropped with a console warning, and if *no* backend remains, session creation throws "no available backend found." An app must explicitly retry with `["cpu"]` to achieve CPU fallback. (`onnxruntime-common/lib/backend-impl.ts`)
- **DirectML constraints:** DirectML is in sustained engineering (new feature work moved to WinML); it **does not support memory-pattern optimizations or parallel execution** — `enable_mem_pattern` must be `false` and `execution_mode` must be `ORT_SEQUENTIAL`, otherwise session creation errors. DirectML also does not allow concurrent `Run` on the same session (one thread at a time; different sessions are fine). It supports up to ONNX opset 20. (`https://onnxruntime.ai/docs/execution-providers/DirectML-ExecutionProvider.html`)
- **CoreML constraints:** CoreML EP must be explicitly registered; it supports provider options such as `ModelFormat` (`NeuralNetwork` default / `MLProgram`, macOS 12+/iOS 15+), `MLComputeUnits` (`ALL` default), `RequireStaticInputShapes` (dynamic shapes may hurt performance), `EnableOnSubgraphs`, and a `ModelCacheDirectory` to avoid recompiling the CoreML graph on every load. (`https://onnxruntime.ai/docs/execution-providers/CoreML-ExecutionProvider.html`)

**yggdrasil alignment:** `resolveDefaultExecutionProviders()` returns `["directml", "cpu"]` on Windows, `["coreml", "cpu"]` on macOS, `["cpu"]` on Linux, honors `ONNX_EXECUTION_PROVIDERS` override, and catches provider-creation failure to retry with `["cpu"]`. This matches the supported-EP matrix and implements explicit CPU fallback. ✅

> **Likely misconfiguration (flag for verification):** `resolveDefaultExecutionProviders()` returns the string `"directml"`, but the installed `onnxruntime-common@1.29.0` types declare the DirectML provider name as **`'dml'`** (`DmlExecutionProviderOption.name = 'dml'`; comment lists `'dml' (win32)`), and backend lookup in `resolveBackendAndExecutionProviders` is an **exact `Map.get` by name with no aliasing** (`onnxruntime-common/lib/backend-impl.ts`). The npm README's platform table says "DirectML" but that is a display label, not the provider name string. Because `"directml"` will not match a registered `'dml'` backend, session creation on Windows is likely to warn "removing requested execution provider 'directml' … because it is not available" and silently fall back to CPU — meaning DirectML is never actually used despite being configured. **Recommend verifying the correct name (likely `'dml'`) against the native binding; do not change code yet (research only).**

### 2.3 Memory options

`SessionOptions` (Node.js binding / react-native / WebAssembly) exposes:
- `enableCpuMemArena?: boolean` — CPU memory arena (`onnxruntime-common/lib/inference-session.ts`)
- `enableMemPattern?: boolean` — memory pattern pre-allocation (`onnxruntime-common/lib/inference-session.ts`)
- `executionMode?: 'sequential' \| 'parallel'` (`onnxruntime-common/lib/inference-session.ts`)
- `graphOptimizationLevel?: 'disabled' \| 'basic' \| 'extended' \| 'layout' \| 'all'` (`onnxruntime-common/lib/inference-session.ts`)
- `intraOpNumThreads?: number`, `interOpNumThreads?: number` — Node.js binding and react-native only (`onnxruntime-common/lib/inference-session.ts`)
- Memory can also be reduced across sessions via a shared arena-based allocator, or the `mimalloc` allocator (Windows `--use_mimalloc`; Linux via `LD_PRELOAD`). (`https://onnxruntime.ai/docs/performance/tune-performance/memory.html`)

**yggdrasil alignment:** `onnx-session.ts` sets `enableCpuMemArena: false`, `enableMemPattern: false`, `executionMode: "sequential"`, `graphOptimizationLevel: "all"`, `intraOpNumThreads: min(cpus, 4)`, `interOpNumThreads: 1`. Disabling mem pattern and forcing sequential execution is **required** for DirectML (otherwise creation errors), so these settings are well-aligned with the Windows/DirectML target. `intraOpNumThreads` capped at 4 and `interOpNumThreads: 1` bound thread usage — sensible for a server/desktop app sharing the machine. Disabling `enableCpuMemArena` aims to return memory to the OS (comment cites ort#25325). ✅ Reasonable and aligned; thread counts could be revisited per workload but no change is required now.

### 2.4 Model loading: file path vs buffer

- `InferenceSession.create` accepts a model **file path/URI** (`create(uri: string, …)`) or a **buffer** (`create(buffer: ArrayBufferLike | Uint8Array, …)`, optionally with `byteOffset`/`byteLength`). (`onnxruntime-common/lib/inference-session.ts`, `InferenceSessionFactory.create` overloads; `onnxruntime-node/lib/backend.ts`, `OnnxruntimeSessionHandler` constructor handles `string | Uint8Array`)
- Loading from a **file path** is preferred for production: the npm/README and yggdrasil's own comment note that file-path streaming parse peaks at ~2× model size vs ~3× for a `Uint8Array` load. (File-path preference is yggdrasil's documented rationale in `onnx-session.ts`; buffer support is in the ORT types above.)

**yggdrasil alignment:** `acquireOnnxSession` loads from `modelPath` (file path), which is the recommended production form. ✅

### 2.5 External data files (`.onnx_data`)

Large ONNX models export weights into a sibling external-data file (`<name>.onnx` + `<name>_data`, ONNX external-data format), leaving the graph small. When loading from a **file path**, ORT resolves external-data tensors relative to the model file; a `Uint8Array`/buffer load does not have a directory to resolve from, so external data is not available unless bundled/handled separately. This is standard ONNX external-data behavior used by ORT.

**yggdrasil alignment:** `embeddings.ts` `onnxModelSizeBytes()` counts both `<file>.onnx` and `<file>_data`, and `MIN_ONNX_MODEL_SIZE_BYTES` (10 MB) guards against stubs — correctly recognizing that BGE-m3-style models are ~607 KB graph + multi-GB `model.onnx_data`. Loading from file path means ORT will resolve the `.onnx_data` sibling automatically. ✅ Aligned.

### 2.6 Releasing sessions to free native memory

- `InferenceSession.release(): Promise<void>` releases the inference session and underlying native resources. (`onnxruntime-common/lib/inference-session.ts`)
- V8 GC cannot reclaim native ORT memory, so `release()` (plus an explicit memory trim) is the correct way to free RSS.

**yggdrasil alignment:** `releaseOnnxSession()` calls `entry.session.release()`, then `trimMemory()` and `mallocTrim()`, and `releaseAllOnnxSessions()` releases every slot on config change/shutdown. ✅ Aligned.

---

## Q3 — ONNX model best practices (generally)

Primary sources: ONNX Runtime quantization docs (`https://onnxruntime.ai/docs/performance/model-optimizations/quantization.html`), float16 docs (`https://onnxruntime.ai/docs/performance/model-optimizations/float16.html`), graph-optimizations docs (`https://onnxruntime.ai/docs/performance/model-optimizations/graph-optimizations.html`), ORT model format docs (`https://onnxruntime.ai/docs/performance/model-optimizations/ort-format-models.html`), and the ONNX spec ecosystem (`https://onnx.ai/`).

### 3.1 Quantization (int8/uint8 / QInt8/QUInt8 vs fp32/fp16)

- ONNX Runtime quantization = **8-bit linear quantization**: `val_fp32 = scale * (val_quantized - zero_point)`. Two representations: QOperator (QLinearConv, MatMulInteger, …) and QDQ (`DequantizeLinear(QuantizeLinear(tensor))`). (`https://onnxruntime.ai/docs/performance/model-optimizations/quantization.html`)
- Two methods: **dynamic** (scale/zero-point per forward pass; recommended for RNNs and transformer-based models) and **static** (offline calibration with MinMax/Entropy/Percentile; recommended for CNNs). (`https://onnxruntime.ai/docs/performance/model-optimizations/quantization.html`, "Dynamic Quantization", "Static Quantization", "Method selection")
- **Data type selection:** activations/weights can be int8 or uint8 independently (U8U8, U8S8, S8U8, S8S8). **S8S8 with QDQ is the default and first choice** on CPU (balances performance and accuracy); only try U8U8 if accuracy drops a lot (e.g. AVX2/AVX512 VPMADDUBSW saturation). CPU supports U8U8/U8S8/S8S8; **GPU (TensorRT) supports only S8S8.** QInt8/QUInt8 are the ONNX integer tensor types underlying quantized weights/activations. (`https://onnxruntime.ai/docs/performance/model-optimizations/quantization.html`, "Data type selection")
- Models must be **opset ≥ 10** to be quantized; older models must be reconverted. (`https://onnxruntime.ai/docs/performance/model-optimizations/quantization.html`, "Quantization and model opset versions")
- Quantization is **not lossless** — it can reduce accuracy; use quantization debugging (weight/activation matching) to locate tensors to exclude. Quantization performance gains depend on hardware (VNNI on x86-64, Tensor Core int8 on GPU, dot-product on Arm); old hardware may get no benefit or worse performance. (`https://onnxruntime.ai/docs/performance/model-optimizations/quantization.html`)
- **4-bit:** ONNX Runtime supports block-wise weight-only quantization to int4/uint4 for MatMul/Gather (requires onnx opset ≥ 21; ORT ≥ 1.20 for GatherBlockQuantized), via `matmul_4bits_quantizer` (HQQ/GPTQ/RTN algorithms). (`https://onnxruntime.ai/docs/performance/model-optimizations/quantization.html`, "Quantize to Int4/UInt4")

### 3.2 FP16 and FP16 exclusion on CPU

- Converting fp32 → fp16 halves model size and can improve GPU performance, with possible (usually acceptable) accuracy loss; no tuning data needed (`convert_float_to_float16`, `keep_io_types` to leave inputs/outputs as fp32). (`https://onnxruntime.ai/docs/performance/model-optimizations/float16.html`)
- **The CPU version of ONNX Runtime does not support float16 ops** — FP16 models run on CPU only via casts around blocked ops, and the auto mixed-precision tool **must be run on a GPU device**. (`https://onnxruntime.ai/docs/performance/model-optimizations/float16.html`, "Mixed Precision")
- **Implication:** do not ship an fp16-only model to a CPU-only Linux target; use int8 quantization (S8S8 QDQ) for CPU instead of fp16.

### 3.3 Variant selection (int8 → quantized → uint8 → fp32)

A common model-variant selection heuristic (used on model hubs such as Hugging Face Optimum) is to prefer the smallest quantized variant that meets accuracy, falling back to fp32 only when needed: e.g. int8 quantized → uint8 quantized → fp32, checking accuracy at each step. ONNX Runtime's guidance is to start with S8S8 QDQ dynamic/static quantization, verify accuracy, and only widen to U8U8 or fall back to fp32 if accuracy loss is unacceptable. (`https://onnxruntime.ai/docs/performance/model-optimizations/quantization.html`)

### 3.4 Model optimization with onnxruntime/tools

- Pre-processing for quantization includes symbolic shape inference (best for transformers), **model optimization** (graph rewrites: operator fusion, redundancy elimination — e.g. Conv+BatchNorm fused), and ONNX shape inference. ORT recommends doing model optimization **during pre-processing**, not during quantization (optimization during quantization hurts debuggability and cannot output models > 2 GB). (`https://onnxruntime.ai/docs/performance/model-optimizations/quantization.html`, "Pre-processing")
- Graph optimization levels `disabled/basic/extended/layout/all` control ORT's native graph rewrites at session creation; `all` (yggdrasil's setting) enables full optimization. (`onnxruntime-common/lib/inference-session.ts`)
- Transformer-based models benefit from the **Transformer Model Optimization Tool** (`onnxruntime/python/tools/transformers`) before quantization, enabling QAttention-style attention-layer optimizations. (`https://onnxruntime.ai/docs/performance/model-optimizations/quantization.html`, "Transformer-based models")
- End-to-end optimization can be driven with **ONNX Runtime Olive**. (`https://onnxruntime.ai/docs/performance/olive.html`)
- **ORT model format:** serializing a model to the ORT format can speed up subsequent loads (pre-optimized graph cached on disk). (`https://onnxruntime.ai/docs/performance/model-optimizations/ort-format-models.html`)

### 3.5 Input/output naming and dynamic axes

- `session.inputNames` / `session.outputNames` are the graph-declared input/output names; feeds must be keyed by these exact names — passing an undeclared input or omitting a declared one fails at `session.run()`. (`onnxruntime-common/lib/inference-session.ts`; confirmed by yggdrasil's `embeddings.ts` which builds feeds from `session.inputNames` and skips undeclared inputs)
- **Dynamic axes / free dimensions:** models with free dimensions (e.g. batch, sequence length) can lose constant-folding and shape-inference benefits. Remedies: replace `dim_param` with fixed `dim_value`, or override free dimensions by name/denotation at session creation (`freeDimensionOverrides` in `SessionOptions`, Node.js binding only). Known input shapes at session creation let ORT fold constants, pre-process weights, and optimize layouts. (`https://onnxruntime.ai/docs/execution-providers/DirectML-ExecutionProvider.html`, "Performance Tuning"; `onnxruntime-common/lib/inference-session.ts`, `freeDimensionOverrides`)
- yggdrasil's `embeddings.ts` resolves pooling from output shape (`[1, seqLen, hidden]` vs `[1, hidden]`) and selects already-pooled outputs (`sentence_embedding`/`embeddings`/`output`/`logits`) vs token-level outputs (`last_hidden_state`/`token_embeddings`) needing pooling (CLS/mean). This matches the "already-pooled vs token-level" export shapes described in the code.

---

## Q4 — Trusted sources to cite

| # | Source | URL | What it covers |
|---|---|---|---|
| 1 | ONNX Runtime docs (Microsoft) | https://onnxruntime.ai/docs/ | Home; what ORT is; how to use it (get a model, load/run, tune) |
| 2 | ONNX Runtime — Node.js binding | https://onnxruntime.ai/docs/get-started/with-javascript/node.html | Install (`npm install onnxruntime-node`), import, supported EPs per platform, quick-start example link |
| 3 | ONNX Runtime — DirectML EP | https://onnxruntime.ai/docs/execution-providers/DirectML-ExecutionProvider.html | DirectML sustained-engineering note, opset 20 limit, mem-pattern/sequential requirements, single-threaded Run, free-dimension tuning |
| 4 | ONNX Runtime — CoreML EP | https://onnxruntime.ai/docs/execution-providers/CoreML-ExecutionProvider.html | CoreML requirements, `get_available_providers()`, provider options (ModelFormat, MLComputeUnits, static shapes, subgraphs, cache dir) |
| 5 | ONNX Runtime — Quantization | https://onnxruntime.ai/docs/performance/model-optimizations/quantization.html | 8-bit linear quantization, QOperator/QDQ, dynamic vs static, data-type selection (S8S8 default), opset ≥ 10, transformer opt, int4/uint4 |
| 6 | ONNX Runtime — Float16 | https://onnxruntime.ai/docs/performance/model-optimizations/float16.html | `convert_float_to_float16`, mixed precision, **CPU does not support float16 ops** |
| 7 | ONNX Runtime — Memory/threading | https://onnxruntime.ai/docs/performance/tune-performance/memory.html | Shared arena allocator, mimalloc |
| 8 | onnxruntime-node (npm) | https://www.npmjs.com/package/onnxruntime-node | Usage, supported-EPs table, `InferenceSession.create()` defers loading, GPU/EP support notes, CUDA install |
| 9 | Vercel AI SDK docs | https://ai-sdk.dev/docs/introduction | AI SDK scope (LLM generation/agents), no ONNX |
| 10 | Vercel AI SDK — Providers and Models | https://ai-sdk.dev/docs/foundations/providers-and-models | Full provider list — **no ONNX provider** |
| 11 | Installed source (local) | `node_modules/ai@7.0.97`, `node_modules/onnxruntime-node@1.29.0`, `node_modules/onnxruntime-common@1.29.0` | No ONNX in `ai`; `SessionOptions` type (executionProviders, enableCpuMemArena, enableMemPattern, executionMode, graphOptimizationLevel, intraOp/interOp threads, freeDimensionOverrides); `InferenceSession.release()`, `inputNames`/`outputNames`; DirectML provider name = `'dml'` |

ONNX specification and model zoo: https://onnx.ai/ (ONNX home/spec) and https://github.com/onnx/onnx (ONNX repo); ONNX Runtime repo: https://github.com/microsoft/onnxruntime; inference examples (incl. JS quick start): https://github.com/microsoft/onnxruntime-inference-examples.

---

## Recommendations (research only — no code changes yet)

1. **Keep `onnxruntime-node` direct usage; do not switch to the Vercel `ai` package** for ONNX inference — the AI SDK has no ONNX capability (Q1).
2. **Verify the DirectML provider name.** `resolveDefaultExecutionProviders()` returns `"directml"`; installed types declare `'dml'` with exact-match lookup and no aliasing. Confirm the correct string (likely `'dml'`) so Windows actually uses DirectML instead of silently falling back to CPU.
3. **Keep the session-lifecycle design** (load once per slot, reuse, `release()` on idle/eviction, per-slot independent timers, explicit CPU fallback) — it matches ONNX Runtime Node.js best practices.
4. **Keep memory settings** (`enableCpuMemArena: false`, `enableMemPattern: false`, `executionMode: sequential`, `graphOptimizationLevel: all`, bounded intra/inter-op threads) — they satisfy DirectML's mandatory constraints and bound server-side thread/memory use.
5. **Keep loading from file path** (not buffer) — required for ORT to resolve `.onnx_data` external-data siblings, and lower peak memory.
6. **For CPU-only targets (Linux):** prefer int8 (S8S8 QDQ) quantized models over fp16, since the CPU EP does not support float16 ops. Consider the int8 → uint8 → fp32 variant fallback ordered by accuracy verification.
7. **Consider the ORT model format** for large embedding/reranker models to speed up cold starts, and the CoreML `ModelCacheDirectory` option on macOS to avoid recompiling graphs on every load.

---

## Methodology / evidence note

Claims about `ai` and `onnxruntime-node` were verified against the **installed packages in this repo** (`ai@7.0.97`, `onnxruntime-node@1.29.0`, `onnxruntime-common@1.29.0`) plus a recursive grep of `node_modules/ai` for "onnx" (no matches). Claims about ONNX Runtime behavior, execution providers, quantization, and float16 were verified against the **official Microsoft ONNX Runtime documentation** (`onnxruntime.ai`) and the installed package type declarations. All URLs above are primary sources (official docs/specs or installed package source); no secondary summaries were relied upon.
