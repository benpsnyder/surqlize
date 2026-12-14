import { OrmError } from "../../error";
import { hasDescriptor } from "../descriptor-key";
import type { HasTableDdl } from "./table-ddl";

/** Descriptor tables are for queries. Only the schema owner may emit DDL. */
export type ExternalSchema = { readonly ddl: { readonly owner: "surrealkit" } };
export type LocalSchema = {
	readonly ddl: HasTableDdl["ddl"] & { readonly owner?: never };
};
export type CarryOwner<S> = S extends ExternalSchema ? ExternalSchema : unknown;

/** The adapter creates a fresh table. Its immutable derivations retain ddl. */
export function external<S extends HasTableDdl>(schema: S): S & ExternalSchema {
	return Object.assign(schema, {
		ddl: { ...schema.ddl, owner: "surrealkit" as const },
	});
}

export function requireLocal(
	schema: HasTableDdl & { readonly tb: string },
): void {
	if (hasDescriptor(schema) || "owner" in schema.ddl)
		throw new OrmError(
			`Table "${schema.tb}" is owned by SurrealKit. Apply its schema with SurrealKit or convert the complete document before using ORM migrations.`,
		);
}

export function requireLocalDefinitions(
	definitions: readonly (
		| (HasTableDdl & { readonly tb: string })
		| { readonly kind: string }
	)[],
): void {
	for (const definition of definitions)
		if ("tb" in definition) requireLocal(definition);
}
