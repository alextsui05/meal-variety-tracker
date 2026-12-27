import { env } from "cloudflare:workers";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { magicLink } from "better-auth/plugins/magic-link";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import { asc, eq } from "drizzle-orm";
import { getDb } from "#/db";
import * as schema from "#/db/schema";
import { newId } from "#/lib/ids";
import { sendSignInLink } from "#/server/email.server";

function createAuth() {
	const db = getDb();

	return betterAuth({
		baseURL: env.BETTER_AUTH_URL,
		secret: env.BETTER_AUTH_SECRET,
		// D1 has no interactive transactions, so the adapter's transaction option stays off.
		database: drizzleAdapter(db, { provider: "sqlite", schema }),
		emailAndPassword: { enabled: false },
		socialProviders: {
			google: {
				clientId: env.GOOGLE_CLIENT_ID,
				clientSecret: env.GOOGLE_CLIENT_SECRET,
			},
		},
		session: {
			additionalFields: {
				activeHouseholdId: { type: "string", required: false, input: false },
			},
		},
		databaseHooks: {
			user: {
				create: {
					// Every new person gets a household of one, with them as owner.
					after: async (user) => {
						const householdId = newId();
						const now = new Date();
						const firstName = user.name?.trim().split(/\s+/)[0];
						await db.batch([
							db.insert(schema.households).values({
								id: householdId,
								name: firstName ? `${firstName}'s household` : "My household",
								createdAt: now,
							}),
							db.insert(schema.householdMembers).values({
								householdId,
								userId: user.id,
								role: "owner",
								joinedAt: now,
							}),
						]);
					},
				},
			},
			session: {
				create: {
					// Start each session in the person's first household.
					before: async (session) => {
						const [first] = await db
							.select({ householdId: schema.householdMembers.householdId })
							.from(schema.householdMembers)
							.where(eq(schema.householdMembers.userId, session.userId))
							.orderBy(asc(schema.householdMembers.joinedAt))
							.limit(1);
						return {
							data: {
								...session,
								activeHouseholdId: first?.householdId ?? null,
							},
						};
					},
				},
			},
		},
		plugins: [
			magicLink({
				expiresIn: 60 * 10,
				sendMagicLink: async ({ email, url }) => {
					await sendSignInLink({ to: email, url });
				},
			}),
			// Must stay last so cookies set by other plugins reach the response.
			tanstackStartCookies(),
		],
	});
}

let auth: ReturnType<typeof createAuth> | undefined;

export function getAuth() {
	auth ??= createAuth();
	return auth;
}

export type Session = ReturnType<typeof getAuth>["$Infer"]["Session"];
