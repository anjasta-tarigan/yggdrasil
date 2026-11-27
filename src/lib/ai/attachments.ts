import type { UIMessage } from "ai";

/**
 * Node.js-only document extraction libraries are dynamically imported inside
 * their extraction functions. `attachments.ts` is imported by client
 * components (ChatArea), so these must not be statically imported — they
 * would break browser bundling (adm-zip uses Node fs, etc.).
 */

/**
 * Known text & code file extensions mapped to markdown syntax highlighting identifiers.
 */
const KNOWN_CODE_EXTENSIONS: Record<string, string> = {
  // TypeScript / JavaScript
  ts: "typescript",
  tsx: "tsx",
  js: "javascript",
  jsx: "jsx",
  mjs: "javascript",
  cjs: "javascript",
  mts: "typescript",
  cts: "typescript",

  // Python
  py: "python",
  pyw: "python",
  ipynb: "json",

  // Web / Config / Styles
  json: "json",
  jsonc: "json",
  json5: "json",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  xml: "xml",
  html: "html",
  htm: "html",
  css: "css",
  scss: "scss",
  sass: "sass",
  less: "less",
  svg: "xml",

  // Systems / Backend
  rs: "rust",
  go: "go",
  c: "c",
  h: "c",
  cpp: "cpp",
  hpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  cs: "csharp",
  java: "java",
  kt: "kotlin",
  kts: "kotlin",
  scala: "scala",
  swift: "swift",
  rb: "ruby",
  php: "php",
  lua: "lua",
  zig: "zig",
  dart: "dart",
  erl: "erlang",
  ex: "elixir",
  exs: "elixir",
  clj: "clojure",
  hs: "haskell",

  // Shell / Ops / Env
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  fish: "fish",
  ps1: "powershell",
  bat: "bat",
  cmd: "bat",
  env: "dotenv",
  dockerfile: "dockerfile",
  makefile: "makefile",

  // Database / Data
  sql: "sql",
  csv: "csv",
  tsv: "tsv",

  // Documentation / Plain Text
  md: "markdown",
  mdx: "mdx",
  txt: "text",
  log: "text",
  diff: "diff",
  patch: "diff",
  graphql: "graphql",
  gql: "graphql",
  proto: "protobuf",
};

/**
 * Exact filenames without extensions or with dot prefixes that represent code/config.
 */
const KNOWN_CODE_FILENAMES: Record<string, string> = {
  dockerfile: "dockerfile",
  makefile: "makefile",
  gemfile: "ruby",
  rakefile: "ruby",
  procfile: "yaml",
  vagrantfile: "ruby",
  ".env": "dotenv",
  ".env.local": "dotenv",
  ".env.development": "dotenv",
  ".env.production": "dotenv",
  ".env.test": "dotenv",
  ".gitignore": "gitignore",
  ".dockerignore": "dockerignore",
  ".prettierrc": "json",
  ".eslintrc": "json",
};

/**
 * Maximum bytes for an office/PDF document before extraction is skipped.
 * Keeps memory bounded on large uploads.
 */
export const MAX_DOCUMENT_EXTRACTION_BYTES = 25 * 1024 * 1024;

/** MIME types Yggdrasil can extract text from server-side. */
const OFFICE_DOCUMENT_MEDIA_TYPES = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

/** File extensions for office/PDF documents. */
const OFFICE_DOCUMENT_EXTENSIONS = new Set([
  "pdf",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
]);

/**
 * True when the attachment is an office document or PDF that Yggdrasil
 * can extract text from server-side.
 */
export function isOfficeOrPdfMediaType(
  mediaType?: string,
  filename?: string
): boolean {
  const cleanMediaType = mediaType?.toLowerCase().trim() || "";
  if (OFFICE_DOCUMENT_MEDIA_TYPES.has(cleanMediaType)) return true;
  if (filename) {
    const base = filename.toLowerCase().trim();
    const dotIndex = base.lastIndexOf(".");
    if (dotIndex !== -1 && dotIndex < base.length - 1) {
      const ext = base.slice(dotIndex + 1);
      if (OFFICE_DOCUMENT_EXTENSIONS.has(ext)) return true;
    }
  }
  return false;
}

/**
 * Decodes a data URL into a raw Buffer. Used for binary office/PDF files
 * where the model needs the actual bytes rather than a lossy UTF-8 decode.
 */
function decodeDataUrlToBuffer(dataUrl: string): Buffer | null {
  if (!dataUrl || typeof dataUrl !== "string" || !dataUrl.startsWith("data:")) {
    return null;
  }
  const commaIndex = dataUrl.indexOf(",");
  if (commaIndex === -1 || commaIndex === dataUrl.length - 1) {
    return null;
  }
  const rawData = dataUrl.slice(commaIndex + 1);
  const header = dataUrl.slice(5, commaIndex);
  const isBase64 = header.toLowerCase().includes(";base64");
  try {
    if (isBase64) {
      return Buffer.from(rawData, "base64");
    }
    return Buffer.from(decodeURIComponent(rawData), "utf-8");
  } catch {
    return null;
  }
}

async function extractPdfText(buffer: Buffer): Promise<string> {
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: buffer });
  const textResult = await parser.getText();
  return textResult.text ?? "";
}

async function extractDocxText(buffer: Buffer): Promise<string> {
  const { extractRawText } = await import("mammoth");
  const { value } = await extractRawText({ buffer });
  return value ?? "";
}

async function extractXlsxText(buffer: Buffer): Promise<string> {
  const XLSX = await import("xlsx");
  const workbook = XLSX.read(buffer, { type: "buffer" });
  const parts: string[] = [];
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    parts.push(`## Sheet: ${sheetName}`);
    parts.push(XLSX.utils.sheet_to_csv(sheet) ?? "");
  }
  return parts.join("\n\n");
}

async function extractPptxText(buffer: Buffer): Promise<string> {
  const AdmZip = (await import("adm-zip")).default;
  const zip = new AdmZip(buffer);
  const slideEntries = zip
    .getEntries()
    .filter(
      (e) =>
        e.entryName.startsWith("ppt/slides/slide") &&
        e.entryName.endsWith(".xml")
    )
    .sort((a, b) => a.entryName.localeCompare(b.entryName));
  const parts: string[] = [];
  for (const entry of slideEntries) {
    const content = entry.getData().toString("utf-8");
    const texts: string[] = [];
    for (const m of content.matchAll(/<a:t[^>]*>([^<]*)<\/a:t>/g)) {
      if (m[1]) texts.push(m[1]);
    }
    if (texts.length > 0) parts.push(texts.join(" "));
  }
  return parts.join("\n\n");
}

/**
 * Extracts text from an office/PDF document buffer based on media type
 * or filename extension. Returns empty string when the format cannot be
 * determined or extraction yields no text.
 */
async function extractOfficeDocumentText(
  buffer: Buffer,
  mediaType?: string,
  filename?: string
): Promise<string> {
  const cleanMediaType = mediaType?.toLowerCase().trim() || "";
  const ext = filename
    ? filename.toLowerCase().trim().split(".").pop()
    : undefined;

  if (cleanMediaType === "application/pdf" || ext === "pdf") {
    return extractPdfText(buffer);
  }
  if (
    cleanMediaType.includes("wordprocessingml") ||
    ext === "doc" ||
    ext === "docx"
  ) {
    return extractDocxText(buffer);
  }
  if (
    cleanMediaType.includes("spreadsheetml") ||
    ext === "xls" ||
    ext === "xlsx"
  ) {
    return extractXlsxText(buffer);
  }
  if (
    cleanMediaType.includes("presentationml") ||
    ext === "ppt" ||
    ext === "pptx"
  ) {
    return extractPptxText(buffer);
  }
  return "";
}

/**
 * Determines whether a file attachment represents readable text or source code
 * based on its MIME type and/or filename.
 */
export function isTextOrCodeMediaType(
  mediaType?: string,
  filename?: string
): boolean {
  const cleanMediaType = mediaType?.toLowerCase().trim() || "";
  const cleanFilename = filename?.toLowerCase().trim() || "";

  // 1. Explicitly check if MIME type is text/* or a known code MIME type
  if (
    cleanMediaType.startsWith("text/") ||
    cleanMediaType === "application/json" ||
    cleanMediaType === "application/javascript" ||
    cleanMediaType === "application/x-javascript" ||
    cleanMediaType === "application/typescript" ||
    cleanMediaType === "application/x-typescript" ||
    cleanMediaType === "application/xml" ||
    cleanMediaType === "application/yaml" ||
    cleanMediaType === "application/x-yaml" ||
    cleanMediaType === "application/sql" ||
    cleanMediaType === "application/x-sql" ||
    cleanMediaType === "application/graphql" ||
    cleanMediaType === "application/x-sh" ||
    cleanMediaType === "application/x-csh"
  ) {
    return true;
  }

  // 2. Reject binary media types early
  if (
    cleanMediaType.startsWith("image/") ||
    cleanMediaType.startsWith("audio/") ||
    cleanMediaType.startsWith("video/") ||
    cleanMediaType === "application/pdf" ||
    cleanMediaType === "application/zip" ||
    cleanMediaType === "application/x-zip-compressed" ||
    cleanMediaType === "application/x-tar" ||
    cleanMediaType === "application/gzip" ||
    cleanMediaType === "application/x-bzip2" ||
    cleanMediaType === "application/x-7z-compressed" ||
    cleanMediaType === "application/x-rar-compressed" ||
    cleanMediaType === "application/wasm"
  ) {
    return false;
  }

  // 3. Check filename against known code filenames
  if (cleanFilename) {
    const base = cleanFilename.split(/[/\\]/).pop() || cleanFilename;
    if (KNOWN_CODE_FILENAMES[base]) {
      return true;
    }

    const dotIndex = base.lastIndexOf(".");
    if (dotIndex !== -1 && dotIndex < base.length - 1) {
      const ext = base.slice(dotIndex + 1);
      if (KNOWN_CODE_EXTENSIONS[ext]) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Infers markdown code block language from filename or mediaType.
 */
function inferLanguage(filename?: string, mediaType?: string): string {
  const cleanFilename = filename?.toLowerCase().trim() || "";
  const cleanMediaType = mediaType?.toLowerCase().trim() || "";

  if (cleanFilename) {
    const base = cleanFilename.split(/[/\\]/).pop() || cleanFilename;
    if (KNOWN_CODE_FILENAMES[base]) {
      return KNOWN_CODE_FILENAMES[base];
    }
    const dotIndex = base.lastIndexOf(".");
    if (dotIndex !== -1 && dotIndex < base.length - 1) {
      const ext = base.slice(dotIndex + 1);
      if (KNOWN_CODE_EXTENSIONS[ext]) {
        return KNOWN_CODE_EXTENSIONS[ext];
      }
    }
  }

  if (cleanMediaType) {
    if (cleanMediaType.includes("typescript")) return "typescript";
    if (cleanMediaType.includes("javascript")) return "javascript";
    if (cleanMediaType.includes("json")) return "json";
    if (cleanMediaType.includes("python")) return "python";
    if (cleanMediaType.includes("markdown")) return "markdown";
    if (cleanMediaType.includes("html")) return "html";
    if (cleanMediaType.includes("css")) return "css";
    if (cleanMediaType.includes("xml") || cleanMediaType.includes("svg")) return "xml";
    if (cleanMediaType.includes("yaml")) return "yaml";
    if (cleanMediaType.includes("sql")) return "sql";
    if (cleanMediaType.includes("csv")) return "csv";
  }

  return "text";
}

/**
 * Decodes a base64 string to UTF-8 text in both Node (Buffer) and browser
 * (atob + TextDecoder) runtimes. The client pre-compacts the model-visible
 * history before every send, so it must produce the exact same decoded
 * payload the server would — a single implementation keeps both sides'
 * token estimates identical and the server guard converged.
 */
function decodeBase64ToUtf8(value: string): string | null {
  try {
    if (typeof Buffer !== "undefined" && typeof Buffer.from === "function") {
      return Buffer.from(value, "base64").toString("utf-8");
    }
    // Browser fallback: atob yields latin-1 bytes; transpose to UTF-8.
    const binary = atob(value);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder("utf-8").decode(bytes);
  } catch (err) {
    console.debug(`[attachments] Error: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/**
 * Decodes UTF-8 text content from a data URL (`data:[<mediatype>][;base64],<data>`).
 * Returns null if the URL is invalid or cannot be decoded.
 */
export function decodeDataUrlContent(dataUrl: string): string | null {
  if (!dataUrl || typeof dataUrl !== "string" || !dataUrl.startsWith("data:")) {
    return null;
  }

  const commaIndex = dataUrl.indexOf(",");
  if (commaIndex === -1 || commaIndex === dataUrl.length - 1) {
    return null;
  }

  const header = dataUrl.slice(5, commaIndex);
  const rawData = dataUrl.slice(commaIndex + 1);

  const isBase64 = header.toLowerCase().includes(";base64");

  try {
    if (isBase64) {
      return decodeBase64ToUtf8(rawData);
    } else {
      return decodeURIComponent(rawData);
    }
  } catch (err) {
    console.debug(`[attachments] Error: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/**
 * Formats decoded file content into a structured markdown block for model ingestion.
 */
export function formatDecodedFileBlock(
  filename: string | undefined,
  mediaType: string | undefined,
  content: string
): string {
  const displayLabel = filename || "attachment";
  const typeLabel = mediaType ? ` (${mediaType})` : "";
  const lang = inferLanguage(filename, mediaType);

  return `[Attached File: ${displayLabel}${typeLabel}]\n\`\`\`${lang}\n${content}\n\`\`\``;
}

/**
 * Scans incoming messages (specifically user messages) for `type: "file"` parts.
 *
 * Text/code files are decoded from their data URL and merged into the message
 * text as a structured markdown block (`[Attached File: ...]`). Office documents
 * (DOCX, XLSX, PPTX) and PDFs are extracted server-side into text using the
 * same block format. Image files and non-extractable binary files are preserved
 * as native file parts so multimodal vision models can process them.
 */
export async function processIncomingMessageAttachments(
  messages: UIMessage[]
): Promise<UIMessage[]> {
  if (!Array.isArray(messages) || messages.length === 0) {
    return messages;
  }

  const processedMessages: UIMessage[] = [];

  for (const message of messages) {
    if (message.role !== "user" || !Array.isArray(message.parts)) {
      processedMessages.push(message);
      continue;
    }

    const newParts: UIMessage["parts"] = [];
    const decodedFileBlocks: string[] = [];

    for (const part of message.parts) {
      if (part.type === "file") {
        const filePart = part as {
          type: "file";
          filename?: string;
          mediaType?: string;
          url: string;
        };

        // Office documents & PDFs: extract text server-side so the model
        // can read the content. Extraction happens before the text/code
        // path because office docs are binary, not UTF-8 text.
        if (isOfficeOrPdfMediaType(filePart.mediaType, filePart.filename)) {
          const buffer = decodeDataUrlToBuffer(filePart.url);
          if (buffer !== null && buffer.byteLength <= MAX_DOCUMENT_EXTRACTION_BYTES) {
            try {
              const extracted = await extractOfficeDocumentText(
                buffer,
                filePart.mediaType,
                filePart.filename
              );
              if (extracted && extracted.trim().length > 0) {
                decodedFileBlocks.push(
                  formatDecodedFileBlock(
                    filePart.filename,
                    filePart.mediaType,
                    extracted
                  )
                );
                // Extracted content merged into text; do not retain raw file part
                continue;
              }
            } catch (err) {
              console.debug(
                `[attachments] Error: ${err instanceof Error ? err.message : String(err)}`
              );
            }
          }
          // Extraction failed, file too large, or empty result: fall
          // through and preserve the raw file part for the model.
        }

        if (isTextOrCodeMediaType(filePart.mediaType, filePart.filename)) {
          const decoded = decodeDataUrlContent(filePart.url);
          if (decoded !== null) {
            decodedFileBlocks.push(
              formatDecodedFileBlock(
                filePart.filename,
                filePart.mediaType,
                decoded
              )
            );
            // Decoded file content has been extracted into markdown text, do not retain as raw file part
            continue;
          }
        }
      }

      // Preserve non-text file parts (e.g. images) and other UIPart types
      newParts.push(part);
    }

    if (decodedFileBlocks.length > 0) {
      const mergedBlock = decodedFileBlocks.join("\n\n");
      const existingTextIndex = newParts.findIndex((p) => p.type === "text");

      if (existingTextIndex !== -1) {
        const existing = newParts[existingTextIndex] as {
          type: "text";
          text: string;
        };
        newParts[existingTextIndex] = {
          ...existing,
          text: `${existing.text}\n\n${mergedBlock}`,
        };
      } else {
        newParts.unshift({
          type: "text",
          text: mergedBlock,
        });
      }
    }

    processedMessages.push({
      ...message,
      parts: newParts,
    });
  }

  return processedMessages;
}
