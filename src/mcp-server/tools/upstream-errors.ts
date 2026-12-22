/**
 * @fileoverview The failures any tool that calls NIH can end in. The service throws them, and each such tool
 * spreads this list into its `errors`.
 * @module mcp-server/tools/upstream-errors
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';

export const UPSTREAM_ERRORS = [
  {
    reason: 'queue_full',
    code: JsonRpcErrorCode.RateLimited,
    when: 'More requests are waiting for NIH than this call has time for.',
    retryable: true,
    recovery:
      'The shared request queue for NIH is full. Wait the retryAfter seconds in this error, then repeat the same call. nihreporter_list_reference still answers.',
    thrownBy: 'service',
  },
  {
    reason: 'upstream_refused',
    code: JsonRpcErrorCode.RateLimited,
    when: 'NIH refuses requests from this server.',
    retryable: true,
    recovery:
      'NIH is refusing requests from this server for now. Wait the retryAfter seconds, then repeat the call once. nihreporter_list_reference still answers.',
    thrownBy: 'service',
  },
  {
    reason: 'deadline_exceeded',
    code: JsonRpcErrorCode.Timeout,
    when: 'The call ran out of time before every answer from NIH arrived.',
    retryable: true,
    recovery:
      'Repeat the same call. Pages already read are cached for an hour, so it picks up where it stopped.',
    thrownBy: 'service',
  },
  {
    reason: 'upstream_unavailable',
    code: JsonRpcErrorCode.ServiceUnavailable,
    when: 'NIH does not answer, or the data keeps changing while it is read.',
    retryable: true,
    recovery:
      "NIH RePORTER didn't answer after retries. Repeat the call in a minute. nihreporter_list_reference still answers.",
    thrownBy: 'service',
  },
  {
    reason: 'upstream_rejected',
    code: JsonRpcErrorCode.ValidationError,
    when: 'NIH rejects the request without saying why.',
    retryable: false,
    recovery:
      'NIH rejected the request without saying why. Call again with fewer values or filters. For a text search, check the syntax with nihreporter_list_reference topic text_search.',
    thrownBy: 'service',
  },
  {
    reason: 'unexpected_response',
    code: JsonRpcErrorCode.SerializationError,
    when: 'NIH answers in a format this server cannot read.',
    retryable: false,
    recovery:
      "NIH answered in a format this server can't read. Try once more, and use https://reporter.nih.gov if it repeats.",
    thrownBy: 'service',
  },
] as const;
