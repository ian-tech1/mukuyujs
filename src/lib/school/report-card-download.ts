export function reportProfileForDownload<T extends { requirements?: string; greeting?: string }>(profile: T): T {
  return { ...profile, requirements: "", greeting: "" };
}
