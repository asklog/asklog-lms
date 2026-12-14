import type { AnyApiFunction } from "../core/types.js";
import * as admin from "./admin/index.js";
import * as catalog from "./catalog/index.js";
import * as guided from "./guided/index.js";
import * as progress from "./progress/index.js";
import * as system from "./system/index.js";

/** Prefixes each function's name with its group: `health` -> `system/health`. */
function namespace(group: string, fns: AnyApiFunction[]): AnyApiFunction[] {
  return fns.map((fn) => ({ ...fn, name: `${group}/${fn.name}` }));
}

export const functions: AnyApiFunction[] = [
  ...namespace(system.group, system.functions),
  ...namespace(catalog.group, catalog.functions),
  ...namespace(progress.group, progress.functions),
  ...namespace(admin.group, admin.functions),
  ...guided.functions,
];
