// Server functions for the Dishes and Restaurants pages. Each resolves the
// signed-in person and their active household from the session, then calls
// the query functions in names.server.ts.
import { createServerFn } from "@tanstack/react-start";
import type { z } from "zod";
import { getDb } from "#/db";
import { firstIssue } from "#/lib/meal-input";
import { listNamesInput, mergeInput, renameInput } from "#/lib/name-input";
import {
	listNamesIn,
	mergeIn,
	type NamesCtx,
	previewMergeIn,
	renameIn,
} from "#/server/names.server";
import { requireHousehold } from "#/server/session.server";

/** Validates with a schema, throwing a plain message instead of zod's JSON. */
function parseWith<S extends z.ZodType>(schema: S) {
	return (data: unknown): z.output<S> => {
		const result = schema.safeParse(data);
		if (!result.success) throw new Error(firstIssue(result.error));
		return result.data;
	};
}

async function namesCtx(): Promise<NamesCtx> {
	const { userId, householdId, role } = await requireHousehold();
	return { userId, householdId, role };
}

export const listNames = createServerFn({ method: "GET" })
	.validator(parseWith(listNamesInput))
	.handler(async ({ data }) => listNamesIn(getDb(), await namesCtx(), data));

export const renameName = createServerFn({ method: "POST" })
	.validator(parseWith(renameInput))
	.handler(async ({ data }) => renameIn(getDb(), await namesCtx(), data));

export const previewMerge = createServerFn({ method: "GET" })
	.validator(parseWith(mergeInput))
	.handler(async ({ data }) => previewMergeIn(getDb(), await namesCtx(), data));

export const mergeNames = createServerFn({ method: "POST" })
	.validator(parseWith(mergeInput))
	.handler(async ({ data }) => mergeIn(getDb(), await namesCtx(), data));
