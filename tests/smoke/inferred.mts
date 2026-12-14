import { fromStore, fromTable } from "surqlize/surrealkit";
import { store } from "./corpus/_store.js";
import { DrawnFromTable } from "./corpus/drawn-from.js";
import { ReadingTable } from "./corpus/reading.js";
import { MemberTable } from "./members/member.js";

// A downstream project must be able to export each inferred type.
export const tables = fromStore(store);
export const reading = fromTable(ReadingTable);
export const edge = fromTable(DrawnFromTable);
export const restricted = fromTable(MemberTable, {
	visibility: "visible",
	serverVersion: "surrealdb-4.0.2",
});
