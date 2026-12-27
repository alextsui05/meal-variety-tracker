// Input schemas and limits for the household server functions.
import { z } from "zod";

export const HOUSEHOLD_NAME_MAX = 60;
/** How long an invite link works. */
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Unused, unexpired links a household can have at once. */
export const MAX_PENDING_INVITES = 10;

const id = z.string().min(1).max(64);

export const householdNameInput = z.object({
	name: z
		.string()
		.trim()
		.min(1, "The household needs a name")
		.max(
			HOUSEHOLD_NAME_MAX,
			`Names can be up to ${HOUSEHOLD_NAME_MAX} characters`,
		),
});

export const inviteIdInput = z.object({ inviteId: id });
// Tokens are 43 base64url characters; allow some slack but nothing odd.
export const tokenInput = z.object({
	token: z
		.string()
		.min(16)
		.max(128)
		.regex(/^[A-Za-z0-9_-]+$/, "That invite link isn't valid"),
});
export const memberInput = z.object({ userId: id });
export const householdIdInput = z.object({ householdId: id });

/** The link someone opens to join, built from the page's own origin. */
export function inviteUrl(origin: string, token: string): string {
	return `${origin}/invite/${token}`;
}
