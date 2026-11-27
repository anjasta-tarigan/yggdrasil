import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    const formData = await req.formData();

    const files = formData.getAll("files") as File[];
    const displayName = formData.get("displayName") as string;

    if (!files || files.length === 0) {
      return NextResponse.json(
        { error: "No skill files provided" },
        { status: 400 }
      );
    }

    // Read all skill files
    const skillFiles = await Promise.all(
      files.map(async (file) => {
        const arrayBuffer = await file.arrayBuffer();
        return {
          path: file.name,
          content: new Uint8Array(arrayBuffer),
        };
      })
    );

    // Store skill metadata for later use
    // In a full implementation, this would call uploadSkill with a provider's
    // skills interface. For now, we store the skill metadata.
    const skillId = `skill-${Date.now()}`;

    return NextResponse.json({
      success: true,
      skill: {
        id: skillId,
        displayName: displayName || "Untitled Skill",
        files: skillFiles.map((f) => ({ path: f.path })),
        providerReference: skillId, // Placeholder - actual provider reference
      },
    });
  } catch (err) {
    console.error("[api/skills/upload] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
