import { bindings, defineConfig } from "cf/config";

// TODO(setup): set these to your deployed origin and a sender address on a
// domain onboarded in Cloudflare Email Service. See README "Setup".
const PRODUCTION_ORIGIN = "https://meal-variety-tracker.alextsui05.workers.dev";
const EMAIL_FROM = "Meal tracker <no-reply@atsui.click>";
// Replace with the id from `npx cf d1 create --name meal-variety-tracker`, and
// update the same id in package.json's db:migrate:local script. Local dev
// works with any UUID, so this placeholder is fine until then.
const D1_DATABASE_ID = "33e1c3da-b727-439f-acc8-9ad926b9e57e";

export default defineConfig((ctx) => ({
	worker: {
		name: "meal-variety-tracker",
		compatibilityDate: "2026-12-27",
		compatibilityFlags: ["nodejs_compat"],
		entrypoint: "@tanstack/react-start/server-entry",
		env: {
			// D1 database for app and auth tables.
			DB: bindings.d1({
				name: "meal-variety-tracker",
				id: D1_DATABASE_ID,
			}),
			// Cloudflare Email Service binding that sends sign-in links.
			EMAIL: bindings.sendEmail(),
			// Public origin of the app; must match where it's served.
			BETTER_AUTH_URL: bindings.text(
				ctx.mode === "development"
					? "http://localhost:3000"
					: PRODUCTION_ORIGIN,
			),
			EMAIL_FROM: bindings.text(EMAIL_FROM),
			BETTER_AUTH_SECRET: bindings.secret(),
			GOOGLE_CLIENT_ID: bindings.secret(),
			GOOGLE_CLIENT_SECRET: bindings.secret(),
		},
	},
}));
