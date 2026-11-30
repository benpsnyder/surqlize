/**
 * A client for unit tests, which compile queries and never send one.
 *
 * In 2.x a test could construct `new Surreal()` without connecting it. A 3.0
 * client exists only once `SurrealClient.connect` has resolved, so this one is
 * connected to the SDK's scripted test transport instead of a server: it is a
 * real `SurrealClient`, and needs no network.
 */
import { Layer } from "effect";
import { Surreal } from "surrealdb";
import { SurrealClient } from "surrealdb/promise";
import { layer as testTransport } from "surrealdb/testing";

/** Connect a client over the scripted test transport. */
export function testClient() {
	return SurrealClient.connect(
		Layer.provideMerge(Surreal.layer(), testTransport()),
	);
}
