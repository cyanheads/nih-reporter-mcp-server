/**
 * @fileoverview Every single value inside a structured output, so that a test can ask of each one whether the
 * rendered text carries it.
 * @module tests/helpers/leaves
 */

type Path = readonly (number | string)[];

/** One value that holds no others, and where it sits. */
export interface Leaf {
  /** The path as text, such as `organization.name`. */
  name: string;
  path: Path;
  value: boolean | number | string | null;
}

/** The leaves of `value`, in order. */
export function leavesOf(value: unknown, path: Path = []): Leaf[] {
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, child]) => leavesOf(child, [...path, key]));
  }
  return [{ name: path.join('.'), path, value: value as Leaf['value'] }];
}

/** A copy of `root` with the value at `path` replaced. */
export function withValueAt<T>(root: T, path: Path, value: unknown): T {
  const copy = structuredClone(root);
  let parent = copy as Record<number | string, unknown>;
  for (const key of path.slice(0, -1)) parent = parent[key] as typeof parent;
  const last = path.at(-1);
  if (last === undefined || !(last in parent)) throw new Error(`Nothing at ${path.join('.')}.`);
  parent[last] = value;
  return copy;
}
