import { isVersionSupported } from "surrealdb";

/** A query-only port or an unrecognized build cannot establish a server capability. */
export function verifiedServer(
	version: string | undefined,
	floor: string,
): boolean {
	return (
		typeof version === "string" &&
		/^(?:surrealdb-)?\d+\.\d+\.\d+(?:\+[a-z0-9.-]+)?$/i.test(version) &&
		isVersionSupported(version, floor)
	);
}
