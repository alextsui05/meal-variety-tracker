// Household queries: the active household, members, roles and invite links.
// Each function takes the database and the caller explicitly, so tests can
// call them without a request. Server functions in households.ts resolve the
// caller from the session first.
import { and, asc, count, eq, gt, isNull, lte, ne, sql } from "drizzle-orm";
import type { Db } from "#/db";
import * as schema from "#/db/schema";
import { INVITE_TTL_MS, MAX_PENDING_INVITES } from "#/lib/household-input";
import { newId } from "#/lib/ids";

const { householdInvites, householdMembers, households, session, user } =
	schema;

/** A request that can't be done as asked, with a message for the person. */
export class HouseholdError extends Error {
	override name = "HouseholdError";
}

/** The signed-in person and their current session. */
export type SessionCtx = { userId: string; sessionId: string };
/** A member acting in their active household. */
export type MemberCtx = SessionCtx & {
	householdId: string;
	role: schema.HouseholdRole;
};

export type MyHousehold = {
	id: string;
	name: string;
	role: schema.HouseholdRole;
};

/** 32 random bytes, base64url encoded (43 characters). */
export function newInviteToken(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	let binary = "";
	for (const b of bytes) binary += String.fromCharCode(b);
	return btoa(binary)
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replace(/=+$/, "");
}

// ---------------------------------------------------------------------------
// Active household

/** Every household the person is in, earliest joined first. */
export async function listMyHouseholdsIn(
	db: Db,
	userId: string,
): Promise<MyHousehold[]> {
	return db
		.select({
			id: households.id,
			name: households.name,
			role: householdMembers.role,
		})
		.from(householdMembers)
		.innerJoin(households, eq(households.id, householdMembers.householdId))
		.where(eq(householdMembers.userId, userId))
		.orderBy(asc(householdMembers.joinedAt), asc(households.id));
}

async function setSessionHousehold(
	db: Db,
	ctx: SessionCtx,
	householdId: string | null,
) {
	await db
		.update(session)
		.set({ activeHouseholdId: householdId })
		.where(and(eq(session.id, ctx.sessionId), eq(session.userId, ctx.userId)));
}

/**
 * The session's household if the person is still a member of it. Otherwise
 * their earliest household, written back to the session so later requests
 * agree. Null only for someone in no household at all.
 */
export async function resolveActiveHouseholdIn(
	db: Db,
	ctx: SessionCtx & { activeHouseholdId: string | null | undefined },
): Promise<{ householdId: string; role: schema.HouseholdRole } | null> {
	const mine = await db
		.select({
			householdId: householdMembers.householdId,
			role: householdMembers.role,
		})
		.from(householdMembers)
		.where(eq(householdMembers.userId, ctx.userId))
		.orderBy(asc(householdMembers.joinedAt), asc(householdMembers.householdId));
	const current = mine.find((m) => m.householdId === ctx.activeHouseholdId);
	if (current) return current;
	const fallback = mine[0] ?? null;
	if ((fallback?.householdId ?? null) !== (ctx.activeHouseholdId ?? null)) {
		await setSessionHousehold(db, ctx, fallback?.householdId ?? null);
	}
	return fallback;
}

export async function setActiveHouseholdIn(
	db: Db,
	ctx: SessionCtx,
	householdId: string,
) {
	await requireMembership(db, householdId, ctx.userId);
	await setSessionHousehold(db, ctx, householdId);
}

async function requireMembership(db: Db, householdId: string, userId: string) {
	const [row] = await db
		.select({ role: householdMembers.role })
		.from(householdMembers)
		.where(
			and(
				eq(householdMembers.householdId, householdId),
				eq(householdMembers.userId, userId),
			),
		)
		.limit(1);
	if (!row) throw new HouseholdError("You aren't in that household");
	return row;
}

export function requireOwner(ctx: { role: schema.HouseholdRole }) {
	if (ctx.role !== "owner") {
		throw new HouseholdError("Only an owner of the household can do that");
	}
}

// ---------------------------------------------------------------------------
// Household page

export type HouseholdMember = {
	userId: string;
	name: string;
	email: string;
	image: string | null;
	role: schema.HouseholdRole;
	joinedAt: number;
};

export type PendingInvite = { id: string; token: string; expiresAt: number };

export type HouseholdDetails = {
	id: string;
	name: string;
	role: schema.HouseholdRole;
	members: HouseholdMember[];
	/** Unused, unexpired links; owners only, empty for members. */
	invites: PendingInvite[];
};

export async function getHouseholdIn(
	db: Db,
	ctx: MemberCtx,
	now = Date.now(),
): Promise<HouseholdDetails> {
	const [[household], members, invites] = await db.batch([
		db
			.select({ id: households.id, name: households.name })
			.from(households)
			.where(eq(households.id, ctx.householdId))
			.limit(1),
		db
			.select({
				userId: householdMembers.userId,
				name: user.name,
				email: user.email,
				image: user.image,
				role: householdMembers.role,
				joinedAt: householdMembers.joinedAt,
			})
			.from(householdMembers)
			.innerJoin(user, eq(user.id, householdMembers.userId))
			.where(eq(householdMembers.householdId, ctx.householdId))
			.orderBy(asc(householdMembers.joinedAt), asc(user.id)),
		db
			.select({
				id: householdInvites.id,
				token: householdInvites.token,
				expiresAt: householdInvites.expiresAt,
			})
			.from(householdInvites)
			.where(
				and(
					eq(householdInvites.householdId, ctx.householdId),
					isNull(householdInvites.acceptedBy),
					gt(householdInvites.expiresAt, new Date(now)),
				),
			)
			.orderBy(asc(householdInvites.expiresAt), asc(householdInvites.id)),
	]);
	if (!household) throw new HouseholdError("That household no longer exists");
	return {
		id: household.id,
		name: household.name,
		role: ctx.role,
		members: members.map((m) => ({
			...m,
			image: m.image ?? null,
			joinedAt: m.joinedAt.getTime(),
		})),
		invites:
			ctx.role === "owner"
				? invites.map((i) => ({ ...i, expiresAt: i.expiresAt.getTime() }))
				: [],
	};
}

export async function renameHouseholdIn(db: Db, ctx: MemberCtx, name: string) {
	requireOwner(ctx);
	const trimmed = name.trim();
	if (!trimmed) throw new HouseholdError("The household needs a name");
	await db
		.update(households)
		.set({ name: trimmed })
		.where(eq(households.id, ctx.householdId));
}

export async function makeOwnerIn(db: Db, ctx: MemberCtx, userId: string) {
	requireOwner(ctx);
	const target = await requireMembership(db, ctx.householdId, userId).catch(
		() => {
			throw new HouseholdError("That person isn't in this household");
		},
	);
	if (target.role === "owner") return;
	await db
		.update(householdMembers)
		.set({ role: "owner" })
		.where(
			and(
				eq(householdMembers.householdId, ctx.householdId),
				eq(householdMembers.userId, userId),
			),
		);
}

export async function removeMemberIn(db: Db, ctx: MemberCtx, userId: string) {
	requireOwner(ctx);
	if (userId === ctx.userId) {
		throw new HouseholdError("Use Leave household to leave it yourself");
	}
	const target = await requireMembership(db, ctx.householdId, userId).catch(
		() => {
			throw new HouseholdError("That person isn't in this household");
		},
	);
	if (target.role === "owner") {
		throw new HouseholdError(
			"Owners can't be removed. They can leave the household themselves.",
		);
	}
	// Only the membership goes. Meals they logged or ate stay in the history.
	await db
		.delete(householdMembers)
		.where(
			and(
				eq(householdMembers.householdId, ctx.householdId),
				eq(householdMembers.userId, userId),
				eq(householdMembers.role, "member"),
			),
		);
}

/** Leaves the active household and returns the household you land in. */
export async function leaveHouseholdIn(
	db: Db,
	ctx: MemberCtx,
): Promise<{ householdId: string }> {
	const others = await db
		.select({ userId: householdMembers.userId, role: householdMembers.role })
		.from(householdMembers)
		.where(
			and(
				eq(householdMembers.householdId, ctx.householdId),
				ne(householdMembers.userId, ctx.userId),
			),
		);
	if (others.length === 0) {
		throw new HouseholdError(
			"You're the only member, so this household can't be left",
		);
	}
	if (ctx.role === "owner" && !others.some((o) => o.role === "owner")) {
		throw new HouseholdError(
			"Make someone else an owner before you leave, so the household keeps one",
		);
	}
	await db
		.delete(householdMembers)
		.where(
			and(
				eq(householdMembers.householdId, ctx.householdId),
				eq(householdMembers.userId, ctx.userId),
			),
		);
	const next = await resolveActiveHouseholdIn(db, {
		...ctx,
		activeHouseholdId: null,
	});
	// Leaving needs another member, and the leaver always keeps the household
	// they started with or joined before, so there is somewhere to land.
	if (!next) throw new HouseholdError("You aren't in any household now");
	return { householdId: next.householdId };
}

// ---------------------------------------------------------------------------
// Invites

export async function createInviteIn(
	db: Db,
	ctx: MemberCtx,
	now = Date.now(),
): Promise<{ id: string; token: string; expiresAt: number }> {
	requireOwner(ctx);
	const nowDate = new Date(now);
	const [, [{ pending }]] = await db.batch([
		// Expired, unused links are no use to anyone; tidy them first.
		db
			.delete(householdInvites)
			.where(
				and(
					eq(householdInvites.householdId, ctx.householdId),
					isNull(householdInvites.acceptedBy),
					lte(householdInvites.expiresAt, nowDate),
				),
			),
		db
			.select({ pending: count() })
			.from(householdInvites)
			.where(
				and(
					eq(householdInvites.householdId, ctx.householdId),
					isNull(householdInvites.acceptedBy),
				),
			),
	]);
	if (pending >= MAX_PENDING_INVITES) {
		throw new HouseholdError(
			`A household can have ${MAX_PENDING_INVITES} unused invite links at once. Revoke one first.`,
		);
	}
	const invite = {
		id: newId(),
		token: newInviteToken(),
		expiresAt: now + INVITE_TTL_MS,
	};
	await db.insert(householdInvites).values({
		id: invite.id,
		householdId: ctx.householdId,
		token: invite.token,
		createdBy: ctx.userId,
		expiresAt: new Date(invite.expiresAt),
	});
	return invite;
}

export async function revokeInviteIn(db: Db, ctx: MemberCtx, inviteId: string) {
	requireOwner(ctx);
	await db
		.delete(householdInvites)
		.where(
			and(
				eq(householdInvites.id, inviteId),
				eq(householdInvites.householdId, ctx.householdId),
				isNull(householdInvites.acceptedBy),
			),
		);
}

export type InvitePreview =
	| {
			status: "ok";
			householdName: string;
			memberCount: number;
	  }
	| { status: "member"; householdId: string; householdName: string }
	| { status: "dead" };

/** What the invite page shows. Reveals nothing about a dead link. */
export async function getInviteIn(
	db: Db,
	ctx: SessionCtx,
	token: string,
	now = Date.now(),
): Promise<InvitePreview> {
	const [invite] = await db
		.select({
			householdId: householdInvites.householdId,
			householdName: households.name,
			acceptedBy: householdInvites.acceptedBy,
			expiresAt: householdInvites.expiresAt,
		})
		.from(householdInvites)
		.innerJoin(households, eq(households.id, householdInvites.householdId))
		.where(eq(householdInvites.token, token))
		.limit(1);
	if (!invite) return { status: "dead" };

	const members = await db
		.select({ userId: householdMembers.userId })
		.from(householdMembers)
		.where(eq(householdMembers.householdId, invite.householdId));
	if (members.some((m) => m.userId === ctx.userId)) {
		return {
			status: "member",
			householdId: invite.householdId,
			householdName: invite.householdName,
		};
	}
	if (invite.acceptedBy || invite.expiresAt.getTime() <= now) {
		return { status: "dead" };
	}
	return {
		status: "ok",
		householdName: invite.householdName,
		memberCount: members.length,
	};
}

/**
 * Joins the household behind a link and switches the session to it. One D1
 * batch claims the link, adds the membership and moves the session, and the
 * last two only act if this request's claim won, so two people on one link
 * can't both join.
 */
export async function acceptInviteIn(
	db: Db,
	ctx: SessionCtx,
	token: string,
	now = Date.now(),
): Promise<{ householdId: string; householdName: string }> {
	const preview = await getInviteIn(db, ctx, token, now);
	if (preview.status === "dead") {
		throw new HouseholdError(
			"This invite link doesn't work anymore. Ask whoever sent it for a new one.",
		);
	}
	if (preview.status === "member") {
		await setSessionHousehold(db, ctx, preview.householdId);
		return {
			householdId: preview.householdId,
			householdName: preview.householdName,
		};
	}

	const nowDate = new Date(now);
	// Matches only the claim this request made: same person, same moment.
	const claimedByMe = sql`${householdInvites.token} = ${token} and ${householdInvites.acceptedBy} = ${ctx.userId} and ${householdInvites.acceptedAt} = ${now}`;
	await db.batch([
		db
			.update(householdInvites)
			.set({ acceptedBy: ctx.userId, acceptedAt: nowDate })
			.where(
				and(
					eq(householdInvites.token, token),
					isNull(householdInvites.acceptedBy),
					gt(householdInvites.expiresAt, nowDate),
				),
			),
		db
			.insert(householdMembers)
			.select(
				db
					.select({
						householdId: householdInvites.householdId,
						userId: sql<string>`${ctx.userId}`.as("user_id"),
						role: sql<schema.HouseholdRole>`'member'`.as("role"),
						joinedAt: sql<Date>`${now}`.as("joined_at"),
					})
					.from(householdInvites)
					.where(claimedByMe),
			)
			.onConflictDoNothing(),
		db
			.update(session)
			.set({
				activeHouseholdId: sql`(select ${householdInvites.householdId} from ${householdInvites} where ${claimedByMe})`,
			})
			.where(
				and(
					eq(session.id, ctx.sessionId),
					eq(session.userId, ctx.userId),
					sql`exists (select 1 from ${householdInvites} where ${claimedByMe})`,
				),
			),
	]);

	const [claimed] = await db
		.select({ householdId: householdInvites.householdId })
		.from(householdInvites)
		.where(claimedByMe)
		.limit(1);
	if (!claimed) {
		throw new HouseholdError(
			"This invite link doesn't work anymore. Ask whoever sent it for a new one.",
		);
	}
	return {
		householdId: claimed.householdId,
		householdName: preview.householdName,
	};
}
