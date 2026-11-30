import {
  Orm
} from "./chunk-JBACTQCO.js";
import {
  OrmError
} from "./chunk-XDI77L6N.js";

// src/query/transaction.ts
var Transaction = class _Transaction extends Orm {
  _handle;
  _control;
  constructor(handle, control, tables, lookup, options = {}) {
    super(handle, tables, lookup, options);
    this._handle = handle;
    this._control = control;
  }
  /**
   * A handle on this same transaction in which every query is also bound to
   * `signal`. It commits and cancels the transaction just as this one does.
   *
   * Only queries are bound to the signal: `commit()` and `cancel()` are not, so
   * a request that is being abandoned cannot leave the outcome of a commit in
   * doubt.
   */
  withSignal(signal) {
    const bound = super.withSignal(signal);
    return new _Transaction(
      this._handle,
      this._control,
      this.tables,
      this.lookup,
      { validate: this.validation, request: bound.request }
    );
  }
  /** A handle on this same transaction with input validation switched on or off. */
  validated(enabled = true) {
    return new _Transaction(
      this._handle,
      this._control,
      this.tables,
      this.lookup,
      { validate: enabled, request: this.request }
    );
  }
  /**
   * Not available inside a transaction: a batch is itself an atomic
   * transaction, and transactions cannot be nested. Run the queries on the
   * transaction directly instead.
   */
  // biome-ignore lint/suspicious/noExplicitAny: mirrors the signature of Orm.batch
  batch(..._queries) {
    throw new OrmError(
      "batch() cannot be used inside a transaction: a batch is already atomic, and transactions cannot be nested. Run the queries on the transaction instead."
    );
  }
  /** Not available inside a transaction: transactions cannot be nested. */
  transaction() {
    throw new OrmError(
      "transaction() cannot be used inside a transaction: transactions cannot be nested."
    );
  }
  /**
   * Commit this transaction to the datastore, applying all changes.
   */
  commit() {
    return this._control.commit().then(() => void 0);
  }
  /**
   * Cancel this transaction, discarding all changes.
   */
  cancel() {
    return this._control.cancel().then(() => void 0);
  }
};

export {
  Transaction
};
