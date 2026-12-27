import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { authClient } from "#/lib/auth-client";
import { getSessionSummary } from "#/server/session";

type SignInSearch = { redirect?: string };

export const Route = createFileRoute("/sign-in")({
	validateSearch: (search: Record<string, unknown>): SignInSearch => ({
		redirect:
			typeof search.redirect === "string" && search.redirect.startsWith("/")
				? search.redirect
				: undefined,
	}),
	beforeLoad: async ({ search }) => {
		if (await getSessionSummary()) {
			throw redirect({ href: search.redirect ?? "/" });
		}
	},
	component: SignIn,
});

function SignIn() {
	const { redirect: callbackURL = "/" } = Route.useSearch();
	const [email, setEmail] = useState("");
	const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">(
		"idle",
	);

	return (
		<main className="mx-auto max-w-sm p-6">
			<h1 className="text-2xl font-semibold">Sign in</h1>
			{callbackURL.startsWith("/invite/") && (
				<p className="mt-2 text-gray-700">Sign in to join a household.</p>
			)}

			<button
				type="button"
				className="mt-6 w-full rounded border px-3 py-2"
				onClick={() =>
					authClient.signIn.social({ provider: "google", callbackURL })
				}
			>
				Continue with Google
			</button>

			<div className="my-6 text-center text-sm text-gray-500">or</div>

			{status === "sent" ? (
				<p>Check {email} for a sign-in link. It expires in 10 minutes.</p>
			) : (
				<form
					onSubmit={async (e) => {
						e.preventDefault();
						setStatus("sending");
						const { error } = await authClient.signIn.magicLink({
							email,
							callbackURL,
						});
						setStatus(error ? "error" : "sent");
					}}
				>
					<label className="block text-sm" htmlFor="email">
						Email
					</label>
					<input
						id="email"
						type="email"
						required
						autoComplete="email"
						className="mt-1 w-full rounded border px-3 py-2"
						value={email}
						onChange={(e) => setEmail(e.target.value)}
					/>
					<button
						type="submit"
						disabled={status === "sending"}
						className="mt-3 w-full rounded bg-black px-3 py-2 text-white disabled:opacity-50"
					>
						{status === "sending" ? "Sending…" : "Email me a sign-in link"}
					</button>
					{status === "error" && (
						<p className="mt-2 text-sm text-red-600">
							Couldn't send the link. Try again in a minute.
						</p>
					)}
				</form>
			)}
		</main>
	);
}
