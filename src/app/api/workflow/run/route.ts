import { WorkflowAgent } from "@ai-sdk/workflow";
import { NextResponse } from "next/server";
import { tool } from "ai";
import { z } from "zod";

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

    // Define workflow tools
    const tools = {
      search: tool({
        description: "Search for information",
        inputSchema: z.object({ query: z.string() }),
        execute: async ({ query }) => ({
          results: [`Result for: ${query}`],
        }),
      }),
      summarize: tool({
        description: "Summarize text",
        inputSchema: z.object({ text: z.string() }),
        execute: async ({ text }) => ({
          summary: text.substring(0, 100) + "...",
        }),
      }),
    };

    const agent = new WorkflowAgent({
      model,
      tools,
      instructions: prompt,
    });

    await agent.generate();

    return NextResponse.json({
      success: true,
      agentId: agent.id,
      message: "Workflow agent executed successfully",
    });
  } catch (err) {
    console.error("[api/workflow/run] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
