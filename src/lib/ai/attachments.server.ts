/**
 * Server-only attachment processing.
 *
 * Contains office document extraction (pdf-parse, mammoth, xlsx, adm-zip)
 * that requires Node.js built-ins and must never be imported from client
 * components.
 */

import type { UIMessage } from "ai";

import {
  decodeDataUrlContent,
  formatDecodedFileBlock,
  isOfficeOrPdfMediaType,
  isTextOrCodeMediaType,
  MAX_DOCUMENT_EXTRACTION_BYTES,
} from "./attachments";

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
 * Full server-side version of processIncomingMessageAttachments.
 *
 * Handles both text/code attachments (decoded data URL content) AND office
 * document/PDF extraction using Node.js modules. Must only be used in
 * server-side route handlers, never in client components.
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
                `[attachments.server] Error: ${err instanceof Error ? err.message : String(err)}`
              );
            }
          }
          // Extraction failed, file too large, or empty result: fall
          // through and preserve the raw file part for the model.
        }

        // Text/code files: decode data URL content into markdown text.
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
