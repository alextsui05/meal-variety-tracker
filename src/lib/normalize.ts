/**
 * Normalizes a dish or restaurant name for matching: trimmed, lowercased,
 * inner whitespace collapsed. Display keeps the first-entered spelling.
 */
export function normalizeName(name: string): string {
	return name.trim().toLowerCase().replace(/\s+/g, " ");
}
