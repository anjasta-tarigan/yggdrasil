import {
  experimental_runCodeMode as runCodeMode,
} from "@ai-sdk/code-mode";
import { tool } from "ai";
import { z } from "zod";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    const body = await req.json();

    const { prompt, model } = body;

    if (!prompt || !model) {
      return NextResponse.json(
        { error: "prompt and model are required" },
        { status: 400 }
      );
    }

    // Define example tools that code mode can call
    const tools = {
      getInventory: tool({
        description: "Get available inventory for a product.",
        inputSchema: z.object({
          productId: z.string(),
        }),
        execute: async ({ productId }) => ({
          productId,
          availableUnits: Math.floor(Math.random() * 100),
        }),
      }),
      getDemand: tool({
        description: "Get requested units for a product.",
        inputSchema: z.object({
          productId: z.string(),
        }),
        execute: async ({ productId }) => ({
          productId,
          requestedUnits: Math.floor(Math.random() * 50),
        }),
      }),
    };

    const result = await runCodeMode({
      js: prompt,
      tools,
    } as any); // eslint-disable-line @typescript-eslint/no-explicit-any

    return NextResponse.json({
      result: (result as any)?.result ?? result, // eslint-disable-line @typescript-eslint/no-explicit-any
    });
  } catch (err) {
    console.error("[api/ai/code-mode] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
