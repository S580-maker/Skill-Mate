// An itemised quote is a price offer whose note lists the items. The offer's
// amount stays the price that counts; a list that does not add up to it is
// shown as an ordinary note, so the items can never disagree with the price.
export type QuoteItem = { label: string; amount: number };
export const MAX_QUOTE_ITEMS = 8;
export const MAX_ITEM_LABEL = 40;

const minor = (amount: number) => Math.round(amount * 100);
export const quoteTotal = (items: QuoteItem[]) => items.reduce((total, item) => total + minor(item.amount), 0) / 100;

// One decimal rule for every price field.
export function parseAmount(text: string): number | null {
  const value = text.trim();
  if (!/^(?:\d{1,8}(?:\.\d{1,2})?|\.\d{1,2})$/.test(value)) return null;
  return Number(value) > 0 ? Number(value) : null;
}

export function quoteMessage(items: QuoteItem[]): string {
  return ["Quote", ...items.map(item => `${item.label.replace(/\s+/g, " ").trim()}: ${item.amount.toFixed(2)}`)].join("\n");
}

export function parseQuote(message: string, total: number): QuoteItem[] | null {
  const [title, ...lines] = message.split("\n");
  if (title !== "Quote" || !lines.length || lines.length > MAX_QUOTE_ITEMS) return null;
  const items = lines.map(line => { const match = /^(.+): (\d+\.\d{2})$/.exec(line); return match ? { label: match[1], amount: Number(match[2]) } : null; });
  if (items.some(item => !item)) return null;
  return minor(quoteTotal(items as QuoteItem[])) === minor(total) ? items as QuoteItem[] : null;
}
