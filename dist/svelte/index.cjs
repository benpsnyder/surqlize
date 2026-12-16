"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/svelte/index.ts
var svelte_exports = {};
__export(svelte_exports, {
  pendingStore: () => pendingStore,
  queryStore: () => queryStore
});
module.exports = __toCommonJS(svelte_exports);

// src/store/follow.ts
function followSnapshot(source, run) {
  const update = () => run(source.getSnapshot());
  const stop = source.subscribe(update);
  try {
    update();
    return stop;
  } catch (error) {
    stop();
    throw error;
  }
}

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
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  pendingStore,
  queryStore
});
