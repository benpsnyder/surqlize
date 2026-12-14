// Compile only. Do not execute the intentionally invalid query.
import { orm } from "surqlize/effect";
import { fromTable } from "surqlize/surrealkit";
import { PersonTable } from "./build/generated/index.ts";

const db = orm(fromTable(PersonTable));
// @ts-expect-error no such field in the authored document
db.select("person").where((p) => p.agee.gte(18));
