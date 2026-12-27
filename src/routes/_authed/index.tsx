import { createFileRoute, useRouter } from "@tanstack/react-router";
import { authClient } from "#/lib/auth-client";

export const Route = createFileRoute("/_authed/")({ component: Home });

function Home() {
	const { session } = Route.useRouteContext();
	const router = useRouter();

	return (
		<main className="mx-auto max-w-md p-6">
			<h1 className="text-2xl font-semibold">Meal tracker</h1>
			<p className="mt-2 text-sm text-gray-600">
				Signed in as {session.user.name || session.user.email}
				{session.household ? ` · ${session.household.name}` : ""}
			</p>
			<p className="mt-6">Logging meals comes next.</p>
			<button
				type="button"
				className="mt-6 rounded border px-3 py-1.5 text-sm"
				onClick={async () => {
					await authClient.signOut();
					await router.invalidate();
				}}
			>
				Sign out
			</button>
		</main>
	);
}
