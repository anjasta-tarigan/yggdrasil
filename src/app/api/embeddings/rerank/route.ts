import { rerank } from "ai";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json();

    const { model, documents, query, topN, maxRetries, timeout, headers } = body;

    if (!model || !documents || !query) {
      return NextResponse.json(
        { error: "model, documents, and query are required" },
        { status: 400 }
      );
    }

    if (!Array.isArray(documents) || documents.length === 0) {
      return NextResponse.json(
        { error: "documents must be a non-empty array" },
        { status: 400 }
      );
    }

    const result = await rerank({
      model,
      documents,
      query,
      topN,
      maxRetries: maxRetries ?? 2,
      ...(timeout ? { timeout } : {}),
      ...(headers ? { headers } : {}),
    });

    return NextResponse.json({
      ranking: result.ranking,
      rerankedDocuments: result.rerankedDocuments,
      originalDocuments: result.originalDocuments,
    });
  } catch (err) {
    console.error("[api/embeddings/rerank] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
