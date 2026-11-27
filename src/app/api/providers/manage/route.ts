import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json();

    const { providers: providerList, separator } = body as {
      providers?: Record<string, unknown>[];
      separator?: string;
    };

    if (!providerList || !Array.isArray(providerList)) {
      return NextResponse.json(
        { error: "providers array is required" },
        { status: 400 }
      );
    }

    // Build provider registry configuration
    // In a full implementation, this would use createProviderRegistry from 'ai'
    // and register providers with gateway, customProvider, etc.
    // For now, we return a registry configuration that can be used by the client.

    const registryConfig = {
      providers: providerList.map((p: Record<string, unknown>) => ({
        id: String(p.id ?? ""),
        name: String(p.name ?? ""),
        baseUrl: String(p.baseUrl ?? ""),
        apiKey: p.apiKey ? "***" : undefined,
        models: Array.isArray(p.models) ? p.models : [],
        capabilities: Array.isArray(p.capabilities) ? p.capabilities : [],
      })),
      separator: separator ?? ":",
    };

    return NextResponse.json({
      success: true,
      registry: registryConfig,
      message: "Provider registry configured. Use registry.languageModel('providerId:modelId') to access models.",
    });
  } catch (err) {
    console.error("[api/providers/manage] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
