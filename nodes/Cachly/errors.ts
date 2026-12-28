/**
 * Turns a failed call to the cachly API into two sentences: what happened and
 * what to do next. n8n shows the first as the error and the second below it.
 *
 * The `reason` codes come from the API (api/internal/middleware/apikey_auth.go).
 */
export interface CachlyProblem {
	message: string;
	description: string;
}

const NEW_KEY = 'Create a key at https://cachly.dev/setup-ai and paste it into the "Cachly API" credential.';
const CHECK_ID =
	'Check the Instance ID in the "Cachly API" credential. It is listed at https://cachly.dev/instances (Instances page).';

const KEY_PROBLEMS: Record<string, string> = {
	unknown_key: 'cachly does not know this API key',
	revoked: 'cachly: this API key was removed',
	expired: 'cachly: this API key has expired',
	trial_claimed: 'cachly: this test Brain was moved into an account',
	account_deleted: 'cachly: the account behind this API key was deleted',
};

const NETWORK_CODES = ['ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNABORTED'];
/** Our own time limit (request.ts) arrives as ECONNABORTED. */
const TIMEOUT_CODES = ['ETIMEDOUT', 'ECONNABORTED'];

const PRICING = 'https://cachly.dev/pricing';
/** The text of the API, plus the price list when the text does not name it yet. */
const withPricing = (text: string): string => (text.includes(PRICING) ? text : `${text} See ${PRICING}`.trim());

type Loose = Record<string, unknown> | undefined;

const asObject = (value: unknown): Loose => {
	if (typeof value === 'string') {
		try {
			return asObject(JSON.parse(value));
		} catch {
			return undefined;
		}
	}
	return value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined;
};

/** n8n hands over either the HTTP client error or a NodeApiError around it. */
function readFailure(error: unknown): { status: number; data: Loose; code: string } {
	const e = asObject(error);
	const response = asObject(e?.response);
	const cause = asObject(e?.cause);
	const causeResponse = asObject(cause?.response);
	const status = Number(
		e?.httpCode ?? response?.status ?? e?.statusCode ?? causeResponse?.status ?? cause?.statusCode,
	);
	const data = asObject(
		asObject(e?.context)?.data ?? response?.data ?? response?.body ?? causeResponse?.data,
	);
	const code = [e?.code, cause?.code, e?.httpCode].find((c) => NETWORK_CODES.includes(String(c)));
	return { status, data, code: code ? String(code) : '' };
}

export function explainError(error: unknown): CachlyProblem | undefined {
	const { status, data, code } = readFailure(error);
	const reason = typeof data?.reason === 'string' ? data.reason : '';
	const text = typeof data?.error === 'string' ? data.error : '';

	// The code stands in the description: n8n replaces a message that holds one with its own sentence.
	if (TIMEOUT_CODES.includes(code)) {
		return {
			message: 'cachly did not answer in time',
			description: `Run the workflow again in a minute (${code}). Status: https://cachly.dev/status`,
		};
	}
	if (code) {
		return {
			message: 'cachly: the API is not reachable',
			description: `Check the API URL in the "Cachly API" credential and the network of your n8n server (${code}).`,
		};
	}
	if (status === 401) {
		return { message: KEY_PROBLEMS[reason] ?? 'cachly did not accept the API key', description: NEW_KEY };
	}
	if (status === 402 && data?.code === 'free_lesson_limit') {
		return { message: 'cachly: the limit of the free plan is reached', description: withPricing(text) };
	}
	if (status === 402) {
		return {
			message: 'cachly: the access of this key has ended',
			description: `Reading still works, writing needs a new key. ${NEW_KEY}`,
		};
	}
	if (status === 403) {
		if (reason === 'instance_mismatch') {
			return { message: 'cachly: this API key belongs to a different Brain', description: CHECK_ID };
		}
		if (reason === 'scope_read_only') {
			return { message: 'cachly: this API key can only read', description: `Use a key with write access. ${NEW_KEY}` };
		}
		return { message: 'cachly refused the request', description: text || NEW_KEY };
	}
	if (status === 404) return { message: 'cachly: Brain not found', description: CHECK_ID };
	if (status === 400 && /instance id/i.test(text)) {
		return {
			message: 'cachly: the Instance ID is not a valid ID',
			description: `It is a UUID like 8e03addd-a2d9-406e-bcbb-d6d8c938a3d0. ${CHECK_ID}`,
		};
	}
	if (status === 409 && /not running/i.test(text)) {
		return {
			message: 'cachly: the Brain is not running',
			description: 'Start it at https://cachly.dev/instances, then run the workflow again.',
		};
	}
	if (status === 409) return { message: 'cachly did not store the lesson', description: text };
	if (status === 429) {
		if (reason === 'too_many_failures') {
			return {
				message: 'cachly: sign-in paused after too many failed tries',
				description: 'Wait a few minutes, then use a valid key.',
			};
		}
		if (data?.code === 'free_lesson_limit_busy') return { message: 'cachly did not store the lesson', description: text };
		// Only a limit of the plan names an address to upgrade. A plain "too many requests" does not.
		const next = text || 'Try again later.';
		return { message: 'cachly: limit reached', description: data?.upgrade ? withPricing(next) : next };
	}
	if (status >= 500) {
		return { message: `cachly: the server had a problem (HTTP ${status})`, description: 'Try again in a minute.' };
	}
	return undefined;
}
