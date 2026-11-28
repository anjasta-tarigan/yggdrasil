import { DEFAULT_SYSTEM_PERSONA, type SystemPersonaConfig } from "@/lib/persona/types";

/**
 * The assistant persona is hardcoded and not user-customizable.
 * These functions read the baked-in DEFAULT_SYSTEM_PERSONA only;
 * there is no save, reset, or settings-store path for persona.
 */

/** Return the fixed hardcoded persona. */
export async function getSystemPersona(): Promise<SystemPersonaConfig> {
  return DEFAULT_SYSTEM_PERSONA;
}

/** Resolve the active persona — always the hardcoded default. */
export async function resolveActivePersona(): Promise<{
  name: string;
  instructions: string;
}> {
  return {
    name: DEFAULT_SYSTEM_PERSONA.name,
    instructions: DEFAULT_SYSTEM_PERSONA.instructions,
  };
}

/**
 * Persona customization has been removed. Save is a no-op that returns the
 * hardcoded default so callers (if any remain) get a stable response.
 */
export async function saveSystemPersona(
  _input: { name?: string; instructions?: string }
): Promise<SystemPersonaConfig> {
  return DEFAULT_SYSTEM_PERSONA;
}

/**
 * Persona customization has been removed. Reset is a no-op that returns the
 * hardcoded default.
 */
export async function resetSystemPersona(): Promise<SystemPersonaConfig> {
  return DEFAULT_SYSTEM_PERSONA;
}
