import type { IHttpRequestOptions } from 'n8n-workflow';

export type CachlyOperation = 'learn' | 'recall' | 'remember';

export interface CachlyCredentials {
	instanceId: string;
	apiKey: string;
	apiUrl?: string;
}

/** Without a limit of its own a request may hang for five minutes, the default of n8n. */
export const TIMEOUT_MS = 20_000;

/** Splits a comma separated list into trimmed, non-empty entries. */
export function splitList(value: string): string[] {
	return value
		.split(',')
		.map((entry) => entry.trim())
		.filter((entry) => entry !== '');
}

/**
 * Builds the HTTP request for one operation.
 *
 * Paths and body fields follow the cachly REST API:
 *   POST /api/v1/instances/:id/learn    (api/internal/handler/instance_handler.go, LearnRequest)
 *   POST /api/v1/instances/:id/recall   (RecallRequest)
 *   POST /api/v1/instances/:id/context  (ContextRequest)
 * The Authorization header is added by the credential (Bearer <API key>).
 */
export function buildRequest(
	operation: CachlyOperation,
	credentials: Pick<CachlyCredentials, 'instanceId' | 'apiUrl'>,
	body: Record<string, unknown>,
): IHttpRequestOptions {
	const base = (credentials.apiUrl || 'https://api.cachly.dev').replace(/\/+$/, '');
	const path = operation === 'remember' ? 'context' : operation;
	return {
		method: 'POST',
		url: `${base}/api/v1/instances/${encodeURIComponent(credentials.instanceId)}/${path}`,
		headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
		body,
		json: true,
		timeout: TIMEOUT_MS,
	};
}

/**
 * Builds the request that lists the team-wide lessons of a brain
 * (GET /api/v1/instances/:id/memory?alle=1, field `top_lessons`).
 */
export function buildMemoryListRequest(
	credentials: Pick<CachlyCredentials, 'instanceId' | 'apiUrl'>,
): IHttpRequestOptions {
	const base = (credentials.apiUrl || 'https://api.cachly.dev').replace(/\/+$/, '');
	return {
		method: 'GET',
		url: `${base}/api/v1/instances/${encodeURIComponent(credentials.instanceId)}/memory`,
		qs: { alle: '1' },
		headers: { Accept: 'application/json' },
		json: true,
		timeout: TIMEOUT_MS,
	};
}
