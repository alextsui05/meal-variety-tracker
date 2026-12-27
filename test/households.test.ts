import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as schema from "#/db/schema";
import { INVITE_TTL_MS, MAX_PENDING_INVITES } from "#/lib/household-input";
import {
	acceptInviteIn,
	createInviteIn,
	getHouseholdIn,
	getInviteIn,
	HouseholdError,
	leaveHouseholdIn,
	listMyHouseholdsIn,
	type MemberCtx,
	makeOwnerIn,
	newInviteToken,
	removeMemberIn,
	renameHouseholdIn,
	resolveActiveHouseholdIn,
	revokeInviteIn,
	setActiveHouseholdIn,
} from "#/server/households.server";
import { listMealsIn, saveMeal } from "#/server/meals.server";
import { addHousehold, addSession, DAY, testDb } from "./helpers";

const db = testDb();
const NOW = Date.UTC(2026, 11, 27, 20, 0);

/** A household whose owner and members each have a session in it. */
async function setup(extraMembers = 1) {
	const h = await addHousehold(db, extraMembers);
	const people: MemberCtx[] = [];
	for (const [i, userId] of h.memberIds.entries()) {
		people.push({
			userId,
			householdId: h.householdId,
			sessionId: await addSession(db, userId, h.householdId),
			role: i === 0 ? "owner" : "member",
		});
	}
	return { ...h, owner: people[0], members: people.slice(1) };
}

/** Someone with their own household of one and a session in it. */
async function outsider() {
	const h = await addHousehold(db, 0);
	return {
		userId: h.userId,
		ownHouseholdId: h.householdId,
		sessionId: await addSession(db, h.userId, h.householdId),
	};
}

async function sessionHousehold(sessionId: string) {
	const [row] = await db
		.select({ id: schema.session.activeHouseholdId })
		.from(schema.session)
		.where(eq(schema.session.id, sessionId));
	return row?.id ?? null;
}

async function memberIds(householdId: string) {
	const rows = await db
		.select({ userId: schema.householdMembers.userId })
		.from(schema.householdMembers)
		.where(eq(schema.householdMembers.householdId, householdId));
	return rows.map((r) => r.userId).sort();
}

describe("newInviteToken", () => {
	it("is 43 url-safe characters and different each time", () => {
		const a = newInviteToken();
		expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(newInviteToken()).not.toBe(a);
	});
});

describe("active household", () => {
	it("keeps a household the person is in", async () => {
		const { owner } = await setup(0);
		const active = await resolveActiveHouseholdIn(db, {
			...owner,
			activeHouseholdId: owner.householdId,
		});
		expect(active).toEqual({ householdId: owner.householdId, role: "owner" });
	});

	it("falls back to the earliest household and repairs the session", async () => {
		const { owner } = await setup(0);
		const sessionId = await addSession(db, owner.userId, "gone");
		const active = await resolveActiveHouseholdIn(db, {
			userId: owner.userId,
			sessionId,
			activeHouseholdId: "gone",
		});
		expect(active?.householdId).toBe(owner.householdId);
		expect(await sessionHousehold(sessionId)).toBe(owner.householdId);
	});

	it("switches only to a household the person is in", async () => {
		const a = await setup(0);
		const b = await setup(0);
		await expect(
			setActiveHouseholdIn(db, a.owner, b.householdId),
		).rejects.toThrow(HouseholdError);
		expect(await sessionHousehold(a.owner.sessionId)).toBe(a.householdId);
	});

	it("switching changes which meals the person sees", async () => {
		const home = await setup(1);
		const guest = home.members[0];
		const other = await setup(0);
		await saveMeal(db, other.owner, {
			type: "dinner",
			eatenAt: NOW,
			dishes: [{ name: "Pho", source: "home" }],
			eaterIds: [other.owner.userId],
		});
		await db.insert(schema.householdMembers).values({
			householdId: other.householdId,
			userId: guest.userId,
			role: "member",
			joinedAt: new Date(),
		});

		await setActiveHouseholdIn(db, guest, other.householdId);
		const active = await resolveActiveHouseholdIn(db, {
			...guest,
			activeHouseholdId: await sessionHousehold(guest.sessionId),
		});
		expect(active?.householdId).toBe(other.householdId);
		const page = await listMealsIn(
			db,
			{
				householdId: other.householdId,
				userId: guest.userId,
			},
			{},
		);
		expect(page.meals.map((m) => m.dishes[0].name)).toEqual(["Pho"]);
		const mine = await listMyHouseholdsIn(db, guest.userId);
		expect(mine.map((h) => h.id)).toEqual([
			home.householdId,
			other.householdId,
		]);
	});
});

describe("household details", () => {
	it("lists members and, for owners, pending links", async () => {
		const { owner, members } = await setup(1);
		const invite = await createInviteIn(db, owner, NOW);
		const forOwner = await getHouseholdIn(db, owner, NOW);
		expect(forOwner.members.map((m) => m.role)).toEqual(["owner", "member"]);
		expect(forOwner.invites.map((i) => i.id)).toEqual([invite.id]);
		const forMember = await getHouseholdIn(db, members[0], NOW);
		expect(forMember.invites).toEqual([]);
	});

	it("lets only owners rename", async () => {
		const { owner, members } = await setup(1);
		await renameHouseholdIn(db, owner, "  The Tsuis  ");
		expect((await getHouseholdIn(db, owner)).name).toBe("The Tsuis");
		await expect(renameHouseholdIn(db, members[0], "Mine now")).rejects.toThrow(
			HouseholdError,
		);
	});
});

describe("invites", () => {
	it("lets owners create and revoke links, and not members", async () => {
		const { owner, members } = await setup(1);
		const invite = await createInviteIn(db, owner, NOW);
		expect(invite.expiresAt).toBe(NOW + INVITE_TTL_MS);
		await expect(createInviteIn(db, members[0], NOW)).rejects.toThrow(
			HouseholdError,
		);
		await expect(revokeInviteIn(db, members[0], invite.id)).rejects.toThrow(
			HouseholdError,
		);
		await revokeInviteIn(db, owner, invite.id);
		const someone = await outsider();
		expect(await getInviteIn(db, someone, invite.token, NOW)).toEqual({
			status: "dead",
		});
	});

	it("caps pending links and clears expired ones first", async () => {
		const { owner } = await setup(0);
		for (let i = 0; i < MAX_PENDING_INVITES; i++) {
			await createInviteIn(db, owner, NOW);
		}
		await expect(createInviteIn(db, owner, NOW)).rejects.toThrow(
			HouseholdError,
		);
		// A week later every one of them has expired, so there is room again.
		const later = NOW + INVITE_TTL_MS + 1;
		await createInviteIn(db, owner, later);
		const rows = await db
			.select({ id: schema.householdInvites.id })
			.from(schema.householdInvites)
			.where(eq(schema.householdInvites.householdId, owner.householdId));
		expect(rows).toHaveLength(1);
	});

	it("previews a link as ok, member, or dead once expired", async () => {
		const { owner, householdId } = await setup(1);
		const invite = await createInviteIn(db, owner, NOW);
		const someone = await outsider();
		expect(await getInviteIn(db, someone, invite.token, NOW)).toEqual({
			status: "ok",
			householdName: "Test household",
			memberCount: 2,
		});
		expect(await getInviteIn(db, owner, invite.token, NOW)).toEqual({
			status: "member",
			householdId,
			householdName: "Test household",
		});
		expect(
			await getInviteIn(db, someone, invite.token, NOW + INVITE_TTL_MS),
		).toEqual({ status: "dead" });
		expect(await getInviteIn(db, someone, "no-such-token-here", NOW)).toEqual({
			status: "dead",
		});
	});
});

describe("acceptInvite", () => {
	it("adds a member and switches their session", async () => {
		const { owner, householdId } = await setup(0);
		const invite = await createInviteIn(db, owner, NOW);
		const someone = await outsider();
		const joined = await acceptInviteIn(db, someone, invite.token, NOW + 1);
		expect(joined).toEqual({ householdId, householdName: "Test household" });
		expect(await memberIds(householdId)).toEqual(
			[owner.userId, someone.userId].sort(),
		);
		expect(await sessionHousehold(someone.sessionId)).toBe(householdId);
		// Their own household stays theirs.
		expect(await memberIds(someone.ownHouseholdId)).toEqual([someone.userId]);
		const [row] = await db
			.select()
			.from(schema.householdMembers)
			.where(
				and(
					eq(schema.householdMembers.householdId, householdId),
					eq(schema.householdMembers.userId, someone.userId),
				),
			);
		expect(row.role).toBe("member");
	});

	it("turns away a second person on a used link", async () => {
		const { owner, householdId } = await setup(0);
		const invite = await createInviteIn(db, owner, NOW);
		const first = await outsider();
		const second = await outsider();
		await acceptInviteIn(db, first, invite.token, NOW + 1);
		await expect(
			acceptInviteIn(db, second, invite.token, NOW + 2),
		).rejects.toThrow(HouseholdError);
		expect(await memberIds(householdId)).toEqual(
			[owner.userId, first.userId].sort(),
		);
		expect(await sessionHousehold(second.sessionId)).toBe(
			second.ownHouseholdId,
		);
	});

	it("adds only one person when two accept at the same moment", async () => {
		const { owner, householdId } = await setup(0);
		const invite = await createInviteIn(db, owner, NOW);
		const a = await outsider();
		const b = await outsider();
		const results = await Promise.allSettled([
			acceptInviteIn(db, a, invite.token, NOW + 1),
			acceptInviteIn(db, b, invite.token, NOW + 1),
		]);
		expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
		expect(await memberIds(householdId)).toHaveLength(2);
	});

	it("adds nobody on an expired or revoked link", async () => {
		const { owner, householdId } = await setup(0);
		const expired = await createInviteIn(db, owner, NOW);
		const revoked = await createInviteIn(db, owner, NOW);
		await revokeInviteIn(db, owner, revoked.id);
		const someone = await outsider();
		await expect(
			acceptInviteIn(db, someone, expired.token, NOW + INVITE_TTL_MS),
		).rejects.toThrow(HouseholdError);
		await expect(
			acceptInviteIn(db, someone, revoked.token, NOW + 1),
		).rejects.toThrow(HouseholdError);
		expect(await memberIds(householdId)).toEqual([owner.userId]);
	});

	it("doesn't use up the link when a member opens it", async () => {
		const { owner, householdId } = await setup(0);
		const invite = await createInviteIn(db, owner, NOW);
		await acceptInviteIn(db, owner, invite.token, NOW + 1);
		const someone = await outsider();
		await acceptInviteIn(db, someone, invite.token, NOW + 2);
		expect(await memberIds(householdId)).toHaveLength(2);
	});

	it("doesn't let someone who left rejoin on their old link", async () => {
		const { owner, householdId } = await setup(0);
		const invite = await createInviteIn(db, owner, NOW);
		const someone = await outsider();
		await acceptInviteIn(db, someone, invite.token, NOW + 1);
		await leaveHouseholdIn(db, {
			...someone,
			householdId,
			role: "member",
		});
		await expect(
			acceptInviteIn(db, someone, invite.token, NOW + 2),
		).rejects.toThrow(HouseholdError);
		expect(await memberIds(householdId)).toEqual([owner.userId]);
	});
});

describe("members", () => {
	it("lets only owners make owners and remove members", async () => {
		const { owner, members } = await setup(2);
		const [a, b] = members;
		await expect(makeOwnerIn(db, a, b.userId)).rejects.toThrow(HouseholdError);
		await expect(removeMemberIn(db, a, b.userId)).rejects.toThrow(
			HouseholdError,
		);
		await makeOwnerIn(db, owner, a.userId);
		const details = await getHouseholdIn(db, owner);
		expect(details.members.find((m) => m.userId === a.userId)?.role).toBe(
			"owner",
		);
		await removeMemberIn(db, owner, b.userId);
		expect(await memberIds(owner.householdId)).toEqual(
			[owner.userId, a.userId].sort(),
		);
	});

	it("doesn't remove an owner, or yourself", async () => {
		const { owner, members } = await setup(1);
		await makeOwnerIn(db, owner, members[0].userId);
		await expect(removeMemberIn(db, owner, members[0].userId)).rejects.toThrow(
			HouseholdError,
		);
		await expect(removeMemberIn(db, owner, owner.userId)).rejects.toThrow(
			HouseholdError,
		);
	});

	it("keeps a removed member's meals and name in History", async () => {
		const { owner, members, householdId } = await setup(1);
		const gone = members[0];
		await saveMeal(db, gone, {
			type: "lunch",
			eatenAt: NOW - DAY,
			dishes: [{ name: "Curry", source: "home" }],
			eaterIds: [gone.userId, owner.userId],
		});
		await removeMemberIn(db, owner, gone.userId);
		const page = await listMealsIn(db, owner, {});
		expect(page.meals).toHaveLength(1);
		expect(page.meals[0].loggedBy).toBe(gone.userId);
		expect(page.meals[0].eaters.map((e) => e.name).sort()).toEqual([
			"Member 0",
			"Member 1",
		]);
		expect(page.memberIds).toEqual([owner.userId]);
		// Their session moves to their earliest remaining household, or none.
		const next = await resolveActiveHouseholdIn(db, {
			...gone,
			activeHouseholdId: householdId,
		});
		expect(next).toBeNull();
	});
});

describe("leaveHousehold", () => {
	it("moves a member to their earliest other household", async () => {
		const { owner } = await setup(0);
		const invite = await createInviteIn(db, owner, NOW);
		const someone = await outsider();
		await acceptInviteIn(db, someone, invite.token, NOW + 1);
		const landed = await leaveHouseholdIn(db, {
			...someone,
			householdId: owner.householdId,
			role: "member",
		});
		expect(landed.householdId).toBe(someone.ownHouseholdId);
		expect(await sessionHousehold(someone.sessionId)).toBe(
			someone.ownHouseholdId,
		);
	});

	it("doesn't let the only member leave", async () => {
		const { owner } = await setup(0);
		await expect(leaveHouseholdIn(db, owner)).rejects.toThrow(HouseholdError);
	});

	it("doesn't let the last owner leave while others remain", async () => {
		const { owner, members } = await setup(1);
		await expect(leaveHouseholdIn(db, owner)).rejects.toThrow(HouseholdError);
		await makeOwnerIn(db, owner, members[0].userId);
		// With a second owner, and the first owner in a household of their own.
		const own = await addHousehold(db, 0);
		await db.insert(schema.householdMembers).values({
			householdId: own.householdId,
			userId: owner.userId,
			role: "owner",
			joinedAt: new Date(Date.now() + 1000),
		});
		const landed = await leaveHouseholdIn(db, owner);
		expect(landed.householdId).toBe(own.householdId);
	});
});
