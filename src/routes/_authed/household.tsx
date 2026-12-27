import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { AppNav, useSwitchHousehold } from "#/components/AppNav";
import { HOUSEHOLD_NAME_MAX, inviteUrl } from "#/lib/household-input";
import {
	createInvite,
	getHousehold,
	leaveHousehold,
	makeOwner,
	removeMember,
	renameHousehold,
	revokeInvite,
} from "#/server/households";
import type {
	HouseholdDetails,
	HouseholdMember,
} from "#/server/households.server";

export const Route = createFileRoute("/_authed/household")({
	component: HouseholdPage,
});

const shortDate = (ms: number) =>
	new Date(ms).toLocaleDateString(undefined, {
		month: "short",
		day: "numeric",
		year: "numeric",
	});

const message = (err: unknown) =>
	err instanceof Error ? err.message : "Something went wrong";

function HouseholdPage() {
	const { session } = Route.useRouteContext();
	const householdId = session.household?.id;
	const details = useQuery({
		queryKey: ["household", householdId],
		queryFn: () => getHousehold(),
		enabled: Boolean(householdId),
		retry: false,
	});

	return (
		<main className="mx-auto max-w-md p-4 pb-16">
			<AppNav />
			<h1 className="text-2xl font-semibold">Household</h1>
			{!householdId ? (
				<p className="mt-6">You aren't in a household yet.</p>
			) : details.isPending ? (
				<p className="mt-6 text-gray-600">Loading…</p>
			) : details.isError ? (
				<p className="mt-6 text-red-700">{message(details.error)}</p>
			) : (
				<HouseholdBody
					details={details.data}
					meId={session.user.id}
					householdCount={session.households.length}
				/>
			)}
		</main>
	);
}

/** Refreshes the page, the switcher's names and the member lists elsewhere. */
function useRefresh() {
	const queryClient = useQueryClient();
	const router = useRouter();
	return async () => {
		await Promise.all([
			queryClient.invalidateQueries({ queryKey: ["household"] }),
			queryClient.invalidateQueries({ queryKey: ["log-meal-context"] }),
			queryClient.invalidateQueries({ queryKey: ["history"] }),
			queryClient.invalidateQueries({ queryKey: ["suggestions"] }),
			router.invalidate(),
		]);
	};
}

function HouseholdBody({
	details,
	meId,
	householdCount,
}: {
	details: HouseholdDetails;
	meId: string;
	householdCount: number;
}) {
	const isOwner = details.role === "owner";
	return (
		<>
			<NameSection details={details} isOwner={isOwner} />
			<MembersSection details={details} meId={meId} isOwner={isOwner} />
			{isOwner && <InviteSection details={details} />}
			<LeaveSection details={details} householdCount={householdCount} />
		</>
	);
}

function NameSection({
	details,
	isOwner,
}: {
	details: HouseholdDetails;
	isOwner: boolean;
}) {
	const refresh = useRefresh();
	const [editing, setEditing] = useState(false);
	const [name, setName] = useState(details.name);
	const rename = useMutation({
		mutationFn: (next: string) => renameHousehold({ data: { name: next } }),
		onSuccess: async () => {
			setEditing(false);
			await refresh();
		},
	});

	if (!editing) {
		return (
			<section className="mt-4 flex items-baseline justify-between gap-2">
				<p className="text-lg">{details.name}</p>
				{isOwner && (
					<button
						type="button"
						className="text-sm text-gray-600 underline"
						onClick={() => {
							setName(details.name);
							setEditing(true);
						}}
					>
						Rename
					</button>
				)}
			</section>
		);
	}
	return (
		<form
			className="mt-4"
			onSubmit={(e) => {
				e.preventDefault();
				rename.mutate(name);
			}}
		>
			<label className="block text-sm" htmlFor="household-name">
				Household name
			</label>
			<input
				id="household-name"
				className="mt-1 w-full rounded border px-3 py-2"
				value={name}
				maxLength={HOUSEHOLD_NAME_MAX}
				required
				onChange={(e) => setName(e.target.value)}
			/>
			<div className="mt-2 flex gap-2">
				<button
					type="submit"
					disabled={rename.isPending}
					className="rounded bg-black px-3 py-1.5 text-sm text-white disabled:opacity-50"
				>
					Save
				</button>
				<button
					type="button"
					className="rounded border px-3 py-1.5 text-sm"
					onClick={() => setEditing(false)}
				>
					Cancel
				</button>
			</div>
			{rename.isError && (
				<p className="mt-2 text-sm text-red-700">{message(rename.error)}</p>
			)}
		</form>
	);
}

function MembersSection({
	details,
	meId,
	isOwner,
}: {
	details: HouseholdDetails;
	meId: string;
	isOwner: boolean;
}) {
	const refresh = useRefresh();
	const [error, setError] = useState<string | null>(null);
	const act = useMutation({
		mutationFn: ({
			kind,
			userId,
		}: {
			kind: "owner" | "remove";
			userId: string;
		}) =>
			kind === "owner"
				? makeOwner({ data: { userId } })
				: removeMember({ data: { userId } }),
		onMutate: () => setError(null),
		onError: (err) => setError(message(err)),
		onSettled: refresh,
	});
	const label = (m: HouseholdMember) => m.name.trim() || m.email;

	return (
		<section className="mt-8">
			<h2 className="text-lg font-semibold">Members</h2>
			<ul className="mt-2 divide-y">
				{details.members.map((m) => (
					<li
						key={m.userId}
						className="flex items-start justify-between gap-2 py-2"
					>
						<div className="min-w-0">
							<p className="text-sm font-medium">
								{label(m)}
								{m.userId === meId && (
									<span className="font-normal text-gray-500"> (you)</span>
								)}
								{m.role === "owner" && (
									<span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-xs">
										Owner
									</span>
								)}
							</p>
							<p className="truncate text-xs text-gray-600">
								{m.email} · joined {shortDate(m.joinedAt)}
							</p>
						</div>
						{isOwner && m.userId !== meId && m.role === "member" && (
							<div className="flex shrink-0 gap-3">
								<button
									type="button"
									className="text-sm text-gray-600 underline disabled:opacity-40"
									disabled={act.isPending}
									onClick={() => {
										if (
											window.confirm(
												`Make ${label(m)} an owner? Owners can invite and remove people.`,
											)
										) {
											act.mutate({ kind: "owner", userId: m.userId });
										}
									}}
								>
									Make owner
								</button>
								<button
									type="button"
									className="text-sm text-gray-600 underline disabled:opacity-40"
									disabled={act.isPending}
									onClick={() => {
										if (
											window.confirm(
												`Remove ${label(m)}? Meals they logged stay in the history.`,
											)
										) {
											act.mutate({ kind: "remove", userId: m.userId });
										}
									}}
								>
									Remove
								</button>
							</div>
						)}
					</li>
				))}
			</ul>
			{error && <p className="mt-2 text-sm text-red-700">{error}</p>}
		</section>
	);
}

function InviteSection({ details }: { details: HouseholdDetails }) {
	const refresh = useRefresh();
	const [copied, setCopied] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const create = useMutation({
		mutationFn: () => createInvite(),
		onMutate: () => setError(null),
		onError: (err) => setError(message(err)),
		onSuccess: refresh,
	});
	const revoke = useMutation({
		mutationFn: (inviteId: string) => revokeInvite({ data: { inviteId } }),
		onMutate: () => setError(null),
		onError: (err) => setError(message(err)),
		onSettled: refresh,
	});
	const urlFor = (token: string) => inviteUrl(window.location.origin, token);

	async function copy(id: string, token: string) {
		try {
			await navigator.clipboard.writeText(urlFor(token));
			setCopied(id);
		} catch {
			setError("Couldn't copy. Press and hold the link to copy it instead.");
		}
	}

	return (
		<section className="mt-8">
			<h2 className="text-lg font-semibold">Invite someone</h2>
			<p className="mt-1 text-sm text-gray-600">
				Each link lets one person join and works for 7 days.
			</p>
			<button
				type="button"
				className="mt-3 rounded bg-black px-3 py-2 text-sm text-white disabled:opacity-50"
				disabled={create.isPending}
				onClick={() => create.mutate()}
			>
				{create.isPending ? "Creating…" : "Create invite link"}
			</button>
			{details.invites.length > 0 && (
				<ul className="mt-4 divide-y">
					{details.invites.map((i) => (
						<li key={i.id} className="py-2">
							<p className="break-all text-sm">{urlFor(i.token)}</p>
							<div className="mt-1 flex items-center gap-3 text-sm">
								<span className="text-gray-600">
									Expires {shortDate(i.expiresAt)}
								</span>
								<button
									type="button"
									className="text-gray-600 underline"
									onClick={() => copy(i.id, i.token)}
								>
									{copied === i.id ? "Copied" : "Copy"}
								</button>
								{typeof navigator !== "undefined" && "share" in navigator && (
									<button
										type="button"
										className="text-gray-600 underline"
										onClick={() =>
											navigator
												.share({
													title: `Join ${details.name}`,
													url: urlFor(i.token),
												})
												.catch(() => {})
										}
									>
										Share
									</button>
								)}
								<button
									type="button"
									className="text-gray-600 underline disabled:opacity-40"
									disabled={revoke.isPending}
									onClick={() => {
										if (
											window.confirm(
												"Revoke this link? It stops working right away.",
											)
										) {
											revoke.mutate(i.id);
										}
									}}
								>
									Revoke
								</button>
							</div>
						</li>
					))}
				</ul>
			)}
			{error && <p className="mt-2 text-sm text-red-700">{error}</p>}
		</section>
	);
}

function LeaveSection({
	details,
	householdCount,
}: {
	details: HouseholdDetails;
	householdCount: number;
}) {
	const switchHousehold = useSwitchHousehold();
	const [error, setError] = useState<string | null>(null);
	const leave = useMutation({
		mutationFn: () => leaveHousehold(),
		onMutate: () => setError(null),
		onError: (err) => setError(message(err)),
		onSuccess: ({ householdId }) =>
			switchHousehold(householdId, `You left ${details.name}.`),
	});
	if (details.members.length < 2 && householdCount < 2) return null;

	return (
		<section className="mt-10 border-t pt-4">
			<button
				type="button"
				className="text-sm text-red-700 underline disabled:opacity-40"
				disabled={leave.isPending}
				onClick={() => {
					if (
						window.confirm(
							`Leave ${details.name}? You'll stop seeing its meals. Meals you logged stay in its history.`,
						)
					) {
						leave.mutate();
					}
				}}
			>
				Leave household
			</button>
			{error && <p className="mt-2 text-sm text-red-700">{error}</p>}
		</section>
	);
}
