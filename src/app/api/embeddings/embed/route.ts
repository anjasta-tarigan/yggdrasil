import { embed, embedMany } from "ai";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json();

    const { model, values, input, maxRetries, timeout, headers } = body;

    // Support both single value (embed) and multiple values (embedMany)
    if (values || input) {
      const valueArray = values ?? input;
      if (!Array.isArray(valueArray) || valueArray.length === 0) {
        return NextResponse.json(
          { error: "values/input must be a non-empty array for embedMany" },
          { status: 400 }
        );
      }

      const result = await embedMany({
        model,
        values: valueArray as string[],
        maxRetries: maxRetries ?? 2,
        ...(timeout ? { timeout } : {}),
        ...(headers ? { headers } : {}),
      });

      return NextResponse.json({
        embeddings: result.embeddings,
        usage: result.usage,
      });
    }

    // Single value embedding
    if (!input) {
      return NextResponse.json(
        { error: "input is required for embed" },
        { status: 400 }
      );
    }

    const result = await embed({
      model,
      value: input as string,
      maxRetries: maxRetries ?? 2,
      ...(timeout ? { timeout } : {}),
      ...(headers ? { headers } : {}),
    });

    return NextResponse.json({
      embedding: result.embedding,
      usage: result.usage,
    });
  } catch (err) {
    console.error("[api/embeddings/embed] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
