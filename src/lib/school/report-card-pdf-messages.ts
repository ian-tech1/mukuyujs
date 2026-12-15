export function reportCardPdfMessages(messages: { greeting?: string | null; requirements?: string | null }): string[] {
  const greeting = messages.greeting?.trim();
  return greeting ? [greeting] : [];
}
