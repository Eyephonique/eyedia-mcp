// Bound the SDK's public initialize icon arrays before Zod validation.
export const MAX_INITIALIZE_ICONS = 16;
export const MAX_ICON_SIZES = 8;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function initializeMetadataError(body: unknown): string | undefined {
  if (!isRecord(body) || body.method !== "initialize" || !isRecord(body.params) ||
      !isRecord(body.params.clientInfo)) return;
  const icons = body.params.clientInfo.icons;
  // Invalid non-array types are rejected by the SDK without array traversal.
  if (!Array.isArray(icons)) return;
  if (icons.length > MAX_INITIALIZE_ICONS) return "Too many initialize icons";
  if (icons.some(icon => isRecord(icon) && Array.isArray(icon.sizes) && icon.sizes.length > MAX_ICON_SIZES)) {
    return "Too many initialize icon sizes";
  }
}
