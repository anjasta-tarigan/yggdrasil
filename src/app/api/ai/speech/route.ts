import {
  experimental_generateSpeech as generateSpeech,
} from "ai";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    const body = await req.json();

    const { model, text, voice } = body;

    if (!model || !text) {
      return NextResponse.json(
        { error: "model and text are required" },
        { status: 400 }
      );
    }

    const result = await generateSpeech({
      model,
      text,
      voice,
    } as any); // eslint-disable-line @typescript-eslint/no-explicit-any

    return NextResponse.json({
      audio: (result as any).audio.base64, // eslint-disable-line @typescript-eslint/no-explicit-any
      duration: (result as any).duration, // eslint-disable-line @typescript-eslint/no-explicit-any
    });
  } catch (err) {
    console.error("[api/ai/speech] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
