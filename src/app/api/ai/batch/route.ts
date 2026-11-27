import {
  experimental_startBatch as startBatch,
  experimental_getBatchStatus as getBatchStatus,
  experimental_getBatchResults as getBatchResults,
  experimental_cancelBatch as cancelBatch,
  experimental_listBatches as listBatches,
} from "ai";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    const body = await req.json();

    const { action, model, prompt, batchId } = body;

    // Start a new batch
    if (action === "start") {
      if (!model || !prompt) {
        return NextResponse.json(
          { error: "model and prompt are required for start" },
          { status: 400 }
        );
      }

      const batch = await startBatch({
        model: model as any, // eslint-disable-line @typescript-eslint/no-explicit-any
        requests: [{ prompt: prompt as string }],
      } as any); // eslint-disable-line @typescript-eslint/no-explicit-any

      return NextResponse.json({
        batchId: (batch as any).id, // eslint-disable-line @typescript-eslint/no-explicit-any
        status: (batch as any).status, // eslint-disable-line @typescript-eslint/no-explicit-any
        requestCounts: (batch as any).requestCounts, // eslint-disable-line @typescript-eslint/no-explicit-any
      });
    }

    // Check batch status
    if (action === "status" && batchId) {
      const status = await getBatchStatus({
        batch: batchId as any, // eslint-disable-line @typescript-eslint/no-explicit-any
      } as any); // eslint-disable-line @typescript-eslint/no-explicit-any
      return NextResponse.json({
        batchId,
        status: (status as any).status, // eslint-disable-line @typescript-eslint/no-explicit-any
        requestCounts: (status as any).requestCounts, // eslint-disable-line @typescript-eslint/no-explicit-any
      });
    }

    // Get batch results
    if (action === "results" && batchId) {
      const results = await getBatchResults({
        batch: batchId as any, // eslint-disable-line @typescript-eslint/no-explicit-any
      } as any); // eslint-disable-line @typescript-eslint/no-explicit-any
      return NextResponse.json({
        batchId,
        results: (results as any).results, // eslint-disable-line @typescript-eslint/no-explicit-any
      });
    }

    // Cancel batch
    if (action === "cancel" && batchId) {
      const result = await cancelBatch({
        batch: batchId as any, // eslint-disable-line @typescript-eslint/no-explicit-any
      } as any); // eslint-disable-line @typescript-eslint/no-explicit-any
      return NextResponse.json({
        batchId,
        cancelled: (result as any).cancelled, // eslint-disable-line @typescript-eslint/no-explicit-any
      });
    }

    // List all batches
    if (action === "list") {
      const batches = await listBatches({} as any); // eslint-disable-line @typescript-eslint/no-explicit-any
      return NextResponse.json({
        batches: (batches as any).batches, // eslint-disable-line @typescript-eslint/no-explicit-any
      });
    }

    return NextResponse.json(
      { error: "Invalid action or missing batchId" },
      { status: 400 }
    );
  } catch (err) {
    console.error("[api/ai/batch] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
