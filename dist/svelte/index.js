import {
  followSnapshot
} from "../chunk-LKRVEDCZ.js";
import "../chunk-MLKGABMK.js";

// src/svelte/index.ts
var SKIPPED = Object.freeze({ status: "skipped" });
var NO_OPS = Object.freeze([]);
function queryStore(query) {
  return {
    subscribe(run) {
      if (!query) {
        run(SKIPPED);
        return () => {
        };
      }
      return followSnapshot(query, run);
    }
  };
}
function pendingStore(store) {
  return {
    subscribe(run) {
      if (!store) {
        run(NO_OPS);
        return () => {
        };
      }
      return followSnapshot(store.pending, run);
    }
  };
}
export {
  pendingStore,
  queryStore
};
