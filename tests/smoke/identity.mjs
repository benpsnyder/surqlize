import assert from "node:assert/strict";
import { EdgeSchema, TableSchema } from "surqlize";
import {
	EdgeSchema as AdapterEdge,
	TableSchema as AdapterTable,
} from "surqlize/surrealkit";

assert.equal(TableSchema, AdapterTable);
assert.equal(EdgeSchema, AdapterEdge);
