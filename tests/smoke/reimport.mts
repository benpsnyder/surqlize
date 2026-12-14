import type { DrawnFrom } from "./corpus/drawn-from.js";
import type { Likes } from "./corpus/likes.js";
import type { Reading } from "./corpus/reading.js";
import type { edge, reading, restricted, tables } from "./decl/inferred.mjs";
import type { MemberVisible } from "./members/member.js";
import type { Equal, Expect } from "./type-check.mjs";
export type PublishedRows = [
	Expect<Equal<typeof tables.likes.type, Likes>>,
	Expect<Equal<typeof reading.type, Reading>>,
	Expect<Equal<typeof edge.type, DrawnFrom>>,
	Expect<Equal<typeof restricted.type, MemberVisible>>,
];
