import { expect, test } from "bun:test";
import { DateTime, RecordId } from "surrealdb";
import { decode, encode } from "../../../src/store/codec";
import { recordKeyOf, sameId } from "../../../src/store/identity";
import { applyOverlayWithMaterializer } from "../../../src/store/overlay";

test("numeric aliases compare exactly without rounding bigint values", () => {
	for (const value of [1, -1, 2 ** 53, 2 ** 60]) {
		expect(sameId(value, BigInt(value))).toBe(true);
		expect(sameId(BigInt(value), value)).toBe(true);
		expect(sameId(value, BigInt(value) + 1n)).toBe(false);
	}
	expect(sameId("1", 1)).toBe(false);
	expect(sameId(1.5, 1n)).toBe(false);
	expect(sameId([1n, 2], [2, 1])).toBe(false);
	const epoch = new Date(0);
	expect(sameId([epoch], [new DateTime(epoch)])).toBe(true);
	expect(sameId([epoch], [DateTime.fromEpochNanoseconds(1n)])).toBe(false);
});

test("a nested record key keeps its actual table name and original payload", () => {
	const original = new RecordId("line item", { b: [1n], a: 2 });
	const copy = decode(encode(original));
	expect(copy).toEqual(original);
	expect(sameId([copy], [new RecordId("line item", { a: 2n, b: [1] })])).toBe(
		true,
	);
	expect(sameId([copy], [new RecordId("other", original.id)])).toBe(false);
	expect(original.id.b[0]).toBe(1n);
});

test("the pending edit overlays the same row when the engine sorted a compound id", () => {
	const id = new RecordId("line item", { a: 1, z: 2 });
	const rows = [{ id, title: "first" }];
	const overlay = applyOverlayWithMaterializer(
		rows,
		[
			{
				table: "line item",
				kind: "update",
				id: { z: 2n, a: 1n },
				data: { title: "second" },
			},
		],
		(row) => recordKeyOf(row.id),
		true,
	);
	expect(overlay).toEqual([{ id, title: "second" }]);
	expect(rows[0]?.title).toBe("first");
});
