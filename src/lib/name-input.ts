// Input schemas for the Dishes and Restaurants pages: listing, renaming and
// merging. The client runs the same schemas before sending.
import { z } from "zod";
import { MAX_NAME_LENGTH } from "./meal-constants";

/** Most rows the Dishes or Restaurants list returns at once. */
export const NAME_LIST_LIMIT = 500;

export const NAME_KINDS = ["dish", "restaurant"] as const;
export type NameKind = (typeof NAME_KINDS)[number];

export const NAME_SORTS = ["name", "count"] as const;
export type NameSort = (typeof NAME_SORTS)[number];

const id = z.string().min(1).max(64);

export const listNamesInput = z.object({
	kind: z.enum(NAME_KINDS),
	prefix: z.string().max(MAX_NAME_LENGTH).default(""),
	sort: z.enum(NAME_SORTS).default("name"),
});
export type ListNamesInput = z.input<typeof listNamesInput>;

export const renameInput = z.object({
	kind: z.enum(NAME_KINDS),
	id,
	name: z
		.string()
		.trim()
		.min(1, "Names can't be empty")
		.max(MAX_NAME_LENGTH, `Names can be up to ${MAX_NAME_LENGTH} characters`),
});
export type RenameInput = z.input<typeof renameInput>;

export const mergeInput = z
	.object({ kind: z.enum(NAME_KINDS), fromId: id, intoId: id })
	.refine((m) => m.fromId !== m.intoId, {
		message: "Pick a different one to merge into",
	});
export type MergeInput = z.input<typeof mergeInput>;

/** Search params on the Dishes page: which tab is showing. */
export const dishesSearch = z.object({
	tab: z.enum(["dishes", "restaurants"]).optional().catch(undefined),
});
