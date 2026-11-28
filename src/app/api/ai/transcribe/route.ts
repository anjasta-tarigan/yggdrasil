import { transcribe } from "ai";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    const body = await req.json();

    const { model, audioData } = body;

    if (!model || !audioData) {
      return NextResponse.json(
        { error: "model and audioData are required" },
        { status: 400 }
      );
    }

    const result = await transcribe({
      model: model as any, // eslint-disable-line @typescript-eslint/no-explicit-any
      audio: audioData as any, // eslint-disable-line @typescript-eslint/no-explicit-any
    } as any); // eslint-disable-line @typescript-eslint/no-explicit-any

    return NextResponse.json({
      text: result.text,
    });
  } catch (err) {
    console.error("[api/ai/transcribe] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
