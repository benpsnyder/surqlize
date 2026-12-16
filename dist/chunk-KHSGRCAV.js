// src/utils/server-version.ts
import { isVersionSupported } from "surrealdb";
function verifiedServer(version, floor) {
  return typeof version === "string" && /^(?:surrealdb-)?\d+\.\d+\.\d+(?:\+[a-z0-9.-]+)?$/i.test(version) && isVersionSupported(version, floor);
}

export {
  verifiedServer
};
