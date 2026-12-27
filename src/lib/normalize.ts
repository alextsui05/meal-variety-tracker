/**
 * Normalizes a dish or restaurant name for matching: trimmed, lowercased,
 * inner whitespace collapsed. Display keeps the first-entered spelling.
 */
export function normalizeName(name: string): string {
	return name.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Exclusive upper bound for a prefix range query on a normalized name:
 * `name >= prefix AND name < prefixUpperBound(prefix)`. U+10FFFF is the
 * highest code point, so names with emoji or other astral characters after
 * the prefix still match. SQLite compares TEXT byte by byte in UTF-8, where
 * U+10FFFF (F4 8F BF BF) sorts after every other character.
 */
export function prefixUpperBound(prefix: string): string {
	return `${prefix}\u{10FFFF}`;
}
