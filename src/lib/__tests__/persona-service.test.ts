import { describe, it, expect } from "vitest";
import {
  getSystemPersona,
  resolveActivePersona,
} from "@/lib/persona-service";
import { DEFAULT_SYSTEM_PERSONA } from "@/lib/persona/types";

describe("persona-service (hardcoded persona)", () => {
  it("returns the hardcoded Alya persona", async () => {
    const persona = await getSystemPersona();
    expect(persona).toEqual(DEFAULT_SYSTEM_PERSONA);
    expect(persona.name).toBe("Alya");
    expect(persona.instructions).toContain("Alya");
    expect(persona.instructions).toContain("Accuracy first");
    expect(persona.instructions).toContain("Precision");
    expect(persona.instructions).toContain("Trustworthiness");
  });

  it("resolveActivePersona returns Alya identity and instructions", async () => {
    const resolved = await resolveActivePersona();
    expect(resolved.name).toBe("Alya");
    expect(resolved.instructions).toBe(DEFAULT_SYSTEM_PERSONA.instructions);
    expect(resolved.instructions.length).toBeGreaterThan(0);
  });
});
