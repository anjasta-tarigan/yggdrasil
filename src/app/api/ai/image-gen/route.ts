import { generateImage } from "ai";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    const body = await req.json();

    const { model, prompt, width, height } = body;

    if (!model || !prompt) {
      return NextResponse.json(
        { error: "model and prompt are required" },
        { status: 400 }
      );
    }

    const result = await generateImage({
      model,
      prompt,
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
    } as any); // eslint-disable-line @typescript-eslint/no-explicit-any

    return NextResponse.json({
      image: (result as any).image.base64, // eslint-disable-line @typescript-eslint/no-explicit-any
      size: (result as any).image.uint8Array.byteLength, // eslint-disable-line @typescript-eslint/no-explicit-any
    } as any); // eslint-disable-line @typescript-eslint/no-explicit-any
  } catch (err) {
    console.error("[api/ai/image-gen] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
