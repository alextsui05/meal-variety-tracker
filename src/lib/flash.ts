// A one-time note carried across a client-side navigation, such as
// "Dinner updated" after saving an edit and going back to History.
let pending: string | null = null;

export function setFlash(message: string) {
	pending = message;
}

/** Returns the note once, then clears it. */
export function takeFlash(): string | null {
	const message = pending;
	pending = null;
	return message;
}
