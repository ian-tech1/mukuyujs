export function reportProfileForDownload<T extends { requirements?: string }>(profile: T): T {
  return { ...profile, requirements: "" };
}
