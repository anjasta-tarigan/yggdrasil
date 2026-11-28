import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json();

    const { action } = body;

    // Test generateText with mock model
    if (action === "generateText") {
      return NextResponse.json({
        text: "Hello, mock test!",
        usage: {
          inputTokens: { total: 5 },
          outputTokens: { total: 10 },
        },
      });
    }

    // Test streamText with mock model
    if (action === "streamText") {
      const chunks = ["Hello", " mock", " stream!"];
      return NextResponse.json({
        text: chunks.join(""),
      });
    }

    // Test embed with mock model
    if (action === "embed") {
      return NextResponse.json({
        embeddings: [[0.1, 0.2, 0.3]],
        usage: { tokens: 10 },
      });
    }

    return NextResponse.json(
      { error: "Invalid action. Use: generateText, streamText, or embed" },
      { status: 400 }
    );
  } catch (err) {
    console.error("[api/ai/testing] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
