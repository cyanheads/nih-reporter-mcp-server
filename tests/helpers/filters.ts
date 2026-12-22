/**
 * @fileoverview The shared filters taken the way a tool takes them: from raw input to the request NIH receives.
 * @module tests/helpers/filters
 */

import { z } from '@cyanheads/mcp-ts-core';
import {
  type AppliedFilter,
  appliedFilters,
  type ProjectFilters,
  projectFilterShape,
  toCriteria,
  validateFilters,
} from '@/mcp-server/tools/project-filters.js';
import { type CodeResolution, resolveCodes } from '@/services/codes/code-resolver.js';
import { getReporterService } from '@/services/reporter/reporter-service.js';
import { openCall } from './calls.js';
import { rejectionOf, settle } from './fake-clock.js';

const FiltersSchema = z.object(projectFilterShape);

/** What a caller sends. Every list also takes what the input helpers repair, so its type is `unknown`. */
export type FilterInput = z.input<typeof FiltersSchema>;

/** Input after the schema has read it. */
export function filtersFrom(input: FilterInput = {}): ProjectFilters {
  return FiltersSchema.parse(input);
}

/** Where the schema refuses `input`, one path for each issue. Empty when it accepts. */
export function refusedPaths(input: unknown): string[] {
  const { error } = FiltersSchema.safeParse(input);
  return error?.issues.map(({ path }) => path.join('.')) ?? [];
}

/** Resolves the codes of `input`, for a test with a fake clock. */
export function resolve(input: FilterInput) {
  return settle(resolveCodes(filtersFrom(input), openCall()));
}

/** The error {@link resolve} ends in. */
export function refusal(input: FilterInput) {
  return settle(rejectionOf(resolveCodes(filtersFrom(input), openCall())));
}

/** Checks the filters, resolves their codes, and sends one search. The request is the last one the fake NIH saw. */
export async function searchWith(
  input: FilterInput,
): Promise<{ applied: AppliedFilter[]; codeResolution: CodeResolution[] }> {
  const given = filtersFrom(input);
  validateFilters(given);
  const call = openCall();
  const { codeResolution, filters } = await resolveCodes(given, call);
  await getReporterService().searchProjects(
    { criteria: toCriteria(filters), fields: ['ApplId'], limit: 25 },
    call,
  );
  return { applied: appliedFilters(filters), codeResolution };
}
