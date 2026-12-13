export function readProgramTitleComment(content: string): string {
  const lines = content.split(/\r\n|\n|\r/);
  const titleAt = lines.findIndex(line => /^[\uFEFF \t]*O\d{1,8}(?=[ \t(%]|$)/i.test(line));
  if (titleAt < 0) return '';
  const inline = lines[titleAt].match(/^[\uFEFF \t]*O\d{1,8}[ \t]*\(([^)]*)\)/i)?.[1]?.trim();
  return inline || lines[titleAt + 1]?.match(/^[ \t]*\(([^)]*)\)[ \t]*$/)?.[1]?.trim() || '';
}
