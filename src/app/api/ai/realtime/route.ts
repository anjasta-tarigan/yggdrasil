import {
  experimental_decodeRealtimeAudio as decodeRealtimeAudio,
  experimental_encodeRealtimeAudio as encodeRealtimeAudio,
} from "ai";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    const body = await req.json();

    const { audioData, action } = body;

    if (!audioData || !action) {
      return NextResponse.json(
        { error: "audioData and action are required" },
        { status: 400 }
      );
    }

    if (action === "encode") {
      const result = await encodeRealtimeAudio(audioData);
      return NextResponse.json({ encoded: result });
    }

    if (action === "decode") {
      const result = await decodeRealtimeAudio(audioData);
      return NextResponse.json({ decoded: result });
    }

    return NextResponse.json(
      { error: "Unknown action. Use 'encode' or 'decode'" },
      { status: 400 }
    );
  } catch (err) {
    console.error("[api/ai/realtime] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
