import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useSwitchHousehold } from "#/components/AppNav";
import { acceptInvite, getInvite } from "#/server/households";

// Under the signed-in layout, so someone signed out goes to Sign in first and
// comes back here afterwards.
export const Route = createFileRoute("/_authed/invite/$token")({
	component: InvitePage,
});

function InvitePage() {
	const { token } = Route.useParams();
	const switchHousehold = useSwitchHousehold();
	const preview = useQuery({
		queryKey: ["invite", token],
		queryFn: () => getInvite({ data: { token } }),
		retry: false,
	});
	const accept = useMutation({
		mutationFn: () => acceptInvite({ data: { token } }),
		onSuccess: ({ householdId, householdName }) =>
			switchHousehold(householdId, `You joined ${householdName}.`),
	});

	const dead = (
		<p className="mt-4">
			This invite link doesn't work anymore. Ask whoever sent it for a new one.
		</p>
	);

	return (
		<main className="mx-auto max-w-sm p-6">
			<h1 className="text-2xl font-semibold">Join a household</h1>
			{preview.isPending ? (
				<p className="mt-4 text-gray-600">Loading…</p>
			) : preview.isError || preview.data.status === "dead" ? (
				dead
			) : preview.data.status === "member" ? (
				<>
					<p className="mt-4">
						You're already in {preview.data.householdName}.
					</p>
					<button
						type="button"
						className="mt-4 w-full rounded bg-black px-3 py-2 text-white"
						onClick={() =>
							preview.data.status === "member" &&
							switchHousehold(preview.data.householdId)
						}
					>
						Switch to it
					</button>
				</>
			) : (
				<>
					<p className="mt-4">
						Join {preview.data.householdName}? You'll share dishes, restaurants
						and meals with{" "}
						{preview.data.memberCount === 1
							? "1 person"
							: `${preview.data.memberCount} people`}
						.
					</p>
					<button
						type="button"
						className="mt-4 w-full rounded bg-black px-3 py-2 text-white disabled:opacity-50"
						disabled={accept.isPending || accept.isSuccess}
						onClick={() => accept.mutate()}
					>
						{accept.isPending ? "Joining…" : "Join"}
					</button>
					<Link
						to="/"
						search={{}}
						className="mt-3 block text-center text-sm text-gray-600 underline"
					>
						Not now
					</Link>
					{accept.isError && (
						<p className="mt-3 text-sm text-red-700">
							{accept.error instanceof Error
								? accept.error.message
								: "Couldn't join"}
						</p>
					)}
				</>
			)}
		</main>
	);
}
