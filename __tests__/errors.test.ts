// Failures of the cachly API must say what happened and what to do next.
// The errors are built the way n8n builds them (NodeApiError around an HTTP failure).

import { describe, expect, it, vi } from 'vitest';
import { NodeApiError } from 'n8n-workflow';
import type { IExecuteFunctions, IPollFunctions, INode, JsonObject } from 'n8n-workflow';

import { CachlyApi } from '../credentials/CachlyApi.credentials';
import { Cachly } from '../nodes/Cachly/Cachly.node';
import { explainError } from '../nodes/Cachly/errors';
import { CachlyTrigger } from '../nodes/CachlyTrigger/CachlyTrigger.node';

const node = { name: 'Cachly', type: 'x', typeVersion: 1, parameters: {}, id: '1', position: [0, 0] } as unknown as INode;

const axiosLike = (status: number, data: Record<string, unknown>) => ({
	message: `Request failed with status code ${status}`,
	response: { status, data },
});
const n8nError = (status: number, data: Record<string, unknown>) =>
	new NodeApiError(node, axiosLike(status, data) as unknown as JsonObject);

describe('explainError', () => {
	const cases: Array<[number, Record<string, unknown>, RegExp, RegExp]> = [
		[401, { reason: 'revoked' }, /API key was removed/, /setup-ai/],
		[401, { reason: 'unknown_key' }, /does not know this API key/, /setup-ai/],
		[401, { reason: 'expired' }, /has expired/, /setup-ai/],
		[401, {}, /did not accept the API key/, /setup-ai/],
		[402, { reason: 'trial_expired_read_only' }, /access of this key has ended/, /Reading still works/],
		[403, { reason: 'instance_mismatch' }, /different Brain/, /Instance ID/],
		[403, { reason: 'scope_read_only' }, /can only read/, /write access/],
		[404, { error: 'not found' }, /Brain not found/, /Instance ID/],
		[400, { error: 'invalid instance id' }, /not a valid ID/, /UUID/],
		[409, { error: 'Another writer does not change the outcome.' }, /did not store/, /Another writer/],
		[429, { reason: 'too_many_failures' }, /paused/, /few minutes/],
		[429, { error: 'monthly recall limit reached' }, /limit reached/, /monthly recall limit/],
		[503, {}, /HTTP 503/, /Try again/],
	];

	for (const [status, data, message, description] of cases) {
		it(`${status} ${JSON.stringify(data)}`, () => {
			for (const error of [n8nError(status, data), axiosLike(status, data)]) {
				const problem = explainError(error);
				expect(problem?.message).toMatch(message);
				expect(problem?.description).toMatch(description);
			}
		});
	}

	it('says that the API is not reachable for network failures', () => {
		const problem = explainError(Object.assign(new Error('getaddrinfo ENOTFOUND api.example'), { code: 'ENOTFOUND' }));
		expect(problem?.message).toMatch(/not reachable/);
		expect(problem?.description).toMatch(/API URL/);
	});

	it('leaves other errors alone', () => {
		expect(explainError(new Error('"What Worked" is required'))).toBeUndefined();
	});
});

const context = (failure: unknown, continueOnFail = false) =>
	({
		getInputData: () => [{ json: {} }],
		getNodeParameter: (name: string, _i: number, fallback?: unknown) =>
			(({ operation: 'recall', query: 'jwt' }) as Record<string, unknown>)[name] ?? fallback,
		getCredentials: async () => ({ instanceId: 'i', apiKey: 'cky_test', apiUrl: 'https://api.cachly.dev' }),
		getNode: () => node,
		continueOnFail: () => continueOnFail,
		helpers: { httpRequestWithAuthentication: vi.fn().mockRejectedValue(failure) },
	}) as unknown as IExecuteFunctions & IPollFunctions;

describe('the nodes use the explanation', () => {
	it('Cachly node throws it, with the next step as description', async () => {
		await expect(new Cachly().execute.call(context(n8nError(401, { reason: 'revoked' })))).rejects.toMatchObject({
			message: expect.stringMatching(/API key was removed/),
			description: expect.stringMatching(/setup-ai/),
		});
	});

	it('Cachly node with "continue on fail" returns it as data', async () => {
		const out = await new Cachly().execute.call(context(n8nError(404, {}), true));
		expect(out[0][0].json.error).toMatch(/Brain not found/);
		expect(out[0][0].json.description).toMatch(/Instance ID/);
	});

	it('Cachly Trigger throws it', async () => {
		await expect(new CachlyTrigger().poll.call(context(n8nError(403, { reason: 'instance_mismatch' })))).rejects.toMatchObject({
			message: expect.stringMatching(/different Brain/),
		});
	});

	it('the credential test names the field to fix', () => {
		const rules = new CachlyApi().test.rules ?? [];
		const byCode = Object.fromEntries(
			rules.map((r) => [(r.properties as { value: number }).value, r.properties.message]),
		);
		expect(byCode[401]).toMatch(/API key/);
		expect(byCode[403]).toMatch(/Instance ID/);
		expect(byCode[404]).toMatch(/Instance ID/);
		expect(byCode[400]).toMatch(/Instance ID/);
	});
});
