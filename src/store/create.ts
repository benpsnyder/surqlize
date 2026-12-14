/** Only the store submits an admitted CREATE as UPSERT. */
export const storeCreate = Symbol("storeCreate");

/** A durable write must retain the distinction between a server refusal and
 * a successful request whose result could not be decoded. */
export const storeWrites = new WeakSet<object>();
