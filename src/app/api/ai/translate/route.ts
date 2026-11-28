import {
  experimental_streamTranslate as translate,
} from "ai";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    const body = await req.json();

    const { model, text, sourceLang, targetLang } = body;

    if (!model || !text) {
      return NextResponse.json(
        { error: "model and text are required" },
        { status: 400 }
      );
    }

    const result = await translate({
      model,
      text,
      sourceLang,
      targetLang,
    } as any); // eslint-disable-line @typescript-eslint/no-explicit-any

    const translatedText = await result.sourceText;

    return NextResponse.json({
      text: translatedText,
    });
  } catch (err) {
    console.error("[api/ai/translate] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
