/* User-authored fields must remain text when opened by spreadsheet software. */
export function cell(value: unknown): string {
  const text = String(value ?? "");
  const safe = /^[\s\u0000-\u001f]*[=+\-@]|^[\t\r\n]/u.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function encode(rows: unknown[][]): string { return rows.map(row => row.map(cell).join(",")).join("\r\n"); }
