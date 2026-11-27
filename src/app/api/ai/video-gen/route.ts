import {
  experimental_generateVideo as generateVideo,
} from "ai";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    const body = await req.json();

    const { model, prompt } = body;

    if (!model || !prompt) {
      return NextResponse.json(
        { error: "model and prompt are required" },
        { status: 400 }
      );
    }

    const result = await generateVideo({
      model: model as any, // eslint-disable-line @typescript-eslint/no-explicit-any
      prompt,
    } as any); // eslint-disable-line @typescript-eslint/no-explicit-any

    return NextResponse.json({
      video: (result as any).video.base64, // eslint-disable-line @typescript-eslint/no-explicit-any
      size: (result as any).video.uint8Array.byteLength, // eslint-disable-line @typescript-eslint/no-explicit-any
    });
  } catch (err) {
    console.error("[api/ai/video-gen] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
