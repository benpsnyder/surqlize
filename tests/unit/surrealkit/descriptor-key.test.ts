import { describe, expect, test } from "bun:test";
import { Schema, type Types } from "effect";
import * as Kit from "effect-surrealkit";
import { DateTime, RecordId, type RecordIdValue, Uuid } from "surrealdb";
import { edge, OrmError, t, table } from "../../../src";
import {
	type DescriptorEncoded,
	type DescriptorInput,
	descriptorOf,
	type EndpointOf,
	hasDescriptor,
	type IdOf,
	type KeyOf,
	keyFor,
	keyNames,
	recordFor,
	validateEndpoint,
} from "../../../src/schema/descriptor-key";
import { fromStore, fromTable } from "../../../src/surrealkit";
import {
	IdObjectTable,
	type MemberOf,
	MemberOfEdge,
	MemberOfTable,
	store,
} from "../../fixtures/surrealkit/example";
import {
	type Member,
	type MemberContent,
	type MemberCreate,
	type MemberCreateEncoded,
	type MemberMerge,
	MemberTable,
	type MemberVisible,
	store as members,
} from "../../fixtures/surrealkit/members";

const readingId = Kit.RecordIdFor("reading", {
	key: Schema.Tuple([Kit.String, Kit.DateTime]),
	parts: ["city", "at"],
}).pipe(Schema.brand("sample/reading"));
const reading = Kit.table({
	...IdObjectTable,
	name: "reading",
	id: readingId,
	idParts: ["city", "at"],
	select: Schema.Struct({ id: readingId, city: Kit.String, at: Kit.DateTime }),
});
const routeId = Kit.RecordIdFor("route", {
	key: Schema.Tuple([Kit.Uuid, Kit.Uuid]),
}).pipe(Schema.brand("sample/route"));
const route = Kit.table({
	...MemberOfTable,
	name: "route",
	id: routeId,
	select: Schema.Struct({ id: routeId, in: readingId, out: Kit.RecordIdAny }),
	edge: Kit.edge({
		...MemberOfEdge,
		table: "route",
		in: [readingId],
		out: [Kit.RecordIdAny],
	}),
});
const places = fromTable(reading);
const links = fromTable(route);
const example = fromStore(store);
const member = fromTable(MemberTable);
const restricted = fromTable(MemberTable, {
	visibility: "visible",
	serverVersion: "surrealdb-4.0.2",
});
const restrictedStore = fromStore(members, {
	visibility: "visible",
	serverVersion: "surrealdb-4.0.2",
});
const plain = table("note", { title: t.string() });
const at = new DateTime("2026-01-01T00:00:00.123456789Z");
const uuid = new Uuid("01923599-93d8-74df-a268-3308edbdff89");
const point = Schema.decodeUnknownSync(readingId)(
	new RecordId("reading", ["here", at]),
);

type Assert<T extends true> = T;
export type DescriptorContracts = [
	Assert<Types.Equals<typeof places.type, typeof reading.select.Type>>,
	Assert<Types.Equals<typeof links.type, typeof route.select.Type>>,
	Assert<Types.Equals<typeof example.member_of.type, MemberOf>>,
	Assert<Types.Equals<typeof member.type, Member>>,
	Assert<Types.Equals<typeof restricted.type, MemberVisible>>,
	Assert<Types.Equals<typeof restrictedStore.member.type, MemberVisible>>,
	Assert<
		Types.Equals<DescriptorInput<typeof restricted, "create">, MemberCreate>
	>,
	Assert<
		Types.Equals<DescriptorInput<typeof restricted, "merge">, MemberMerge>
	>,
	Assert<
		Types.Equals<DescriptorInput<typeof restricted, "content">, MemberContent>
	>,
	Assert<
		Types.Equals<
			DescriptorEncoded<typeof restricted, "create">,
			MemberCreateEncoded
		>
	>,
	Assert<Types.Equals<KeyOf<typeof plain>, RecordIdValue>>,
];

describe("generated record keys", () => {
	test("keeps the selected read schema separate from all three write schemas", () => {
		const codecs = descriptorOf(restricted);
		expect(codecs?.read).toBe(MemberTable.visible);
		expect(codecs?.select).toBe(MemberTable.select);
		expect(codecs?.create).toBe(MemberTable.create);
		expect(codecs?.content).toBe(MemberTable.content);
		expect(codecs?.merge).toBe(MemberTable.merge);
		expect(descriptorOf(member)?.read).toBe(MemberTable.select);
		expect(descriptorOf(restrictedStore.member)?.visibility).toBe("visible");
		const row = {
			id: new RecordId("member", "a"),
			handle: "a",
			number: 1,
			region: "west",
			profile: { bio: "ok" },
		};
		expect(restricted.schema.validate(row)).toBe(true);
		expect(member.schema.validate(row)).toBe(false);
		const { visible, ...withoutVisible } = MemberTable;
		expect(visible).toBeDefined();
		expect(() =>
			fromTable(withoutVisible, {
				visibility: "visible",
				serverVersion: "surrealdb-4.0.2",
			}),
		).toThrow(OrmError);
	});

	test("accepts readonly tuples and orders only named tuple parts", () => {
		const tuple: readonly [string, DateTime] = ["here", at];
		const positional: KeyOf<typeof places> = tuple;
		const named: KeyOf<typeof places> = { at, city: "here" };
		expect(keyNames(places)).toEqual(["city", "at"]);
		expect(keyFor(places, positional)).toEqual([...tuple]);
		expect(keyFor(places, positional)).not.toBe(tuple);
		const record = recordFor(places, named);
		expect(record.equals(point)).toBe(true);
		expect(record.id).toEqual(["here", at]);
		expect(Array.isArray(record.id) && record.id[1]).toBe(at);
		expect(recordFor(places, point).equals(point)).toBe(true);
		const view = places
			.withFetch("city")
			.computed("label", t.string(), (row) => row.city);
		expect(keyNames(view)).toEqual(["city", "at"]);
		expect(keyFor(view, named)).toEqual(["here", at]);
	});

	test("refuses malformed dynamic input before a query can be sent", () => {
		const invalid: unknown[] = [
			["here"],
			[at, "here"],
			["here", at, 3],
			["here", String(at)],
			{ city: "here" },
			{ city: "here", at, other: 1 },
			{ city: "here", at, [Symbol("extra")]: 1 },
			{ city: "here", at: "yesterday" },
			new Uint8Array([1]),
			uuid,
			at,
			new RecordId("other", ["here", at]),
			new RecordId("reading", ["here"]),
		];
		for (const key of invalid)
			expect(() => recordFor(places, key)).toThrow(OrmError);
		const weak = fromTable(
			Kit.table({
				...reading,
				id: Kit.RecordIdAny,
				select: Schema.Struct({ id: Kit.RecordIdAny }),
			}),
		);
		expect(() => keyFor(weak, new RecordId("other", "x"))).toThrow(OrmError);
	});

	test("keeps a genuine object key intact and applies its exact codec", () => {
		const key = { region: "north", n: 7 };
		expect(keyFor(example.id_object, key)).toEqual(key);
		expect(keyFor(example.id_object, key)).not.toBe(key);
		expect(() => keyFor(example.id_object, { ...key, other: 1 })).toThrow(
			OrmError,
		);
		expect(() => keyFor(example.id_object, { ...key, n: 2 ** 60 })).toThrow(
			OrmError,
		);
	});

	test("keeps generated edge keys, branded endpoints and unrestricted record targets", () => {
		const source: EndpointOf<typeof links, "in"> = point;
		const target: EndpointOf<typeof links, "out"> = new RecordId("other", "x");
		validateEndpoint(links, "in", source);
		validateEndpoint(links, "out", target);
		expect(links.to).toEqual([]);
		expect(links.fields.out.validate(target)).toBe(true);
		expect(links.fields.in.validate(new RecordId("reading", ["here"]))).toBe(
			false,
		);
		expect(links.fields.id.validate(new RecordId("route", [uuid]))).toBe(false);
		expect(() => validateEndpoint(links, "in", target)).toThrow(OrmError);
		expect(() => validateEndpoint(links, "out", "other:x")).toThrow(OrmError);
		expect(() => recordFor(links, [uuid, "wrong"])).toThrow(OrmError);
		expect(keyFor(links, [uuid, uuid])).toEqual([uuid, uuid]);
		for (const tb of ["team", "org"])
			validateEndpoint(example.member_of, "out", new RecordId(tb, "x"));
		expect(() => validateEndpoint(example.member_of, "out", point)).toThrow(
			OrmError,
		);
	});

	test("keeps standalone keys and ordinary edge fields", () => {
		expect(hasDescriptor(plain)).toBe(false);
		expect(keyNames(plain)).toEqual([]);
		for (const key of [
			"text",
			1,
			2n ** 60n,
			uuid,
			[1, "x"],
			{ custom: true },
		]) {
			expect(keyFor(plain, key)).toBe(key);
		}
		const link = edge("note", "references", "note", {});
		expect(link.fields.in.validate(new RecordId("note", "a"))).toBe(true);
		expect(link.fields.in.validate(point)).toBe(false);
	});

	test("the structural key contracts reject wrong endpoint and key shapes", () => {
		const id: IdOf<typeof places> = point;
		expect(id).toBe(point);
		// @ts-expect-error A timestamp is required.
		const short: KeyOf<typeof places> = ["here"];
		// @ts-expect-error The ordered key starts with the city.
		const reversed: KeyOf<typeof places> = [at, "here"];
		// @ts-expect-error The named key has no extra part.
		const extra: KeyOf<typeof places> = { city: "here", at, other: 1 };
		// @ts-expect-error The incoming endpoint must be a reading.
		const wrong: EndpointOf<typeof links, "in"> = new RecordId("place", "x");
		// @ts-expect-error The direct ID has the wrong arity.
		const malformed: IdOf<typeof places> = new RecordId("reading", ["here"]);
		void [short, reversed, extra, wrong, malformed];
	});
});

test("restricted nested reads require the connected server version", () => {
	for (const version of [
		"",
		"not-a-version",
		"3.0.5",
		"surrealdb-3.0.5",
		"3.1.6-alpha.1",
	]) {
		const options = { visibility: "visible", serverVersion: version } as const;
		expect(() => fromTable(MemberTable, options)).toThrow(OrmError);
		expect(() => fromStore(members, options)).toThrow(OrmError);
	}
	expect(() =>
		fromTable(MemberTable, { visibility: "visible", serverVersion: "3.1.6" }),
	).not.toThrow();
});
