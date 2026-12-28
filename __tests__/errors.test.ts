// Failures of the cachly API must say what happened and what to do next.
// The errors are built the way n8n builds them (NodeApiError around an HTTP failure).

import { describe, expect, it, vi } from 'vitest';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import type { IExecuteFunctions, IPollFunctions, INode, ISupplyDataFunctions, JsonObject } from 'n8n-workflow';

vi.mock('@n8n/ai-node-sdk', () => ({ supplyMemory: (_context: unknown, memory: unknown) => ({ response: memory }) }));

import { CachlyApi } from '../credentials/CachlyApi.credentials';
import { Cachly } from '../nodes/Cachly/Cachly.node';
import { explainError } from '../nodes/Cachly/errors';
import { buildMemoryListRequest, buildRequest, TIMEOUT_MS } from '../nodes/Cachly/request';
import { CachlyMemory } from '../nodes/CachlyMemory/CachlyMemory.node';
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
		// The free plan ends at a number of lessons. That is no ended key, and a new key would not help.
		[402, { code: 'free_lesson_limit', error: 'Free limit reached: 50 of 50 active lessons.' }, /limit of the free plan/, /50 of 50.*https:\/\/cachly\.dev\/pricing/],
		[429, { error: 'rate limit exceeded', upgrade: 'https://cachly.dev/pricing' }, /limit reached/, /https:\/\/cachly\.dev\/pricing/],
		[429, { code: 'free_lesson_limit_busy', error: 'Nothing was written; retry in a moment.' }, /did not store/, /retry in a moment/],
		[409, { error: 'instance not running' }, /Brain is not running/, /Start it at https:\/\/cachly\.dev\/instances/],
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

	it('names the price list once, and only for a limit of the plan', () => {
		const text = (data: Record<string, unknown>, status = 402) => explainError(n8nError(status, data))?.description ?? '';
		const own = 'Upgrade at https://cachly.dev/pricing or archive a lesson.';
		expect(text({ code: 'free_lesson_limit', error: own })).toBe(own);
		expect(text({ error: 'too many requests' }, 429)).not.toMatch(/pricing/);
	});

	it('keeps the raw code out of the first sentence, n8n would replace the whole sentence', () => {
		for (const code of ['ENOTFOUND', 'ECONNREFUSED', 'ECONNABORTED', 'ETIMEDOUT']) {
			const problem = explainError(Object.assign(new Error(code), { code }));
			expect(problem?.message).not.toContain(code);
			expect(problem?.description).toContain(code);
			// What the person sees in the end, after n8n went over it.
			const shown = new NodeOperationError(node, problem!.message, { description: problem!.description });
			expect(shown.message).toBe(problem!.message);
		}
	});

	it('tells a time limit apart from an address that cannot be reached', () => {
		const late = explainError(Object.assign(new Error('timeout of 20000ms exceeded'), { code: 'ECONNABORTED' }));
		expect(late?.message).toMatch(/did not answer in time/);
		expect(late?.description).toMatch(/again.*https:\/\/cachly\.dev\/status/);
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

	it('the credential test has a sentence with an address for every refusal, not the bare status text of n8n', () => {
		const rules = new CachlyApi().test.rules ?? [];
		const byCode = Object.fromEntries(
			rules.map((r) => [(r.properties as { value: number }).value, r.properties.message]),
		);
		for (const code of [400, 401, 403, 404, 429, 500, 502, 503, 504]) {
			expect(byCode[code], `HTTP ${code}`).toMatch(/https:\/\/cachly\.dev\/\w+/);
		}
		// A broken server says nothing about the key.
		expect(byCode[500]).toMatch(/Your key may be fine/);
		expect(byCode[500]).not.toMatch(/did not accept/);
	});

	it('the credential form explains the bare network codes, because no rule can', () => {
		const field = new CachlyApi().properties.find((p) => p.name === 'apiUrl');
		for (const code of ['ECONNREFUSED', 'ENOTFOUND', 'ECONNABORTED']) expect(field?.hint).toContain(code);
	});
});

describe('no request hangs for the five minutes n8n allows', () => {
	it('every request and the credential test end by themselves', () => {
		const brain = { instanceId: 'i' };
		for (const operation of ['learn', 'recall', 'remember'] as const) {
			expect(buildRequest(operation, brain, {}).timeout).toBe(TIMEOUT_MS);
		}
		expect(buildMemoryListRequest(brain).timeout).toBe(TIMEOUT_MS);
		expect(TIMEOUT_MS).toBeLessThanOrEqual(20_000);
		expect(new CachlyApi().test.request.timeout).toBeLessThanOrEqual(20_000);
	});
});

describe('Cachly Memory shows a failure where the workflow is built', () => {
	const supply = async (extra: Record<string, unknown>) => {
		const warn = vi.fn();
		const ctx = {
			getNodeParameter: (name: string, _i: number, fallback?: unknown) => (name === 'recallQuery' ? 'jwt' : fallback),
			getCredentials: async () => ({ instanceId: 'i', apiKey: 'cky_test' }),
			getNode: () => node,
			getWorkflow: () => ({ id: 'wf' }),
			logger: { warn },
			helpers: { httpRequestWithAuthentication: vi.fn().mockRejectedValue(n8nError(401, { reason: 'revoked' })) },
			...extra,
		} as unknown as ISupplyDataFunctions;
		const memory = (await new CachlyMemory().supplyData.call(ctx, 0)).response as { loadMessages(): Promise<unknown[]> };
		return { lessons: await memory.loadMessages(), warn };
	};

	it('as a warning below the output, with the next step', async () => {
		const addExecutionHints = vi.fn();
		const { lessons, warn } = await supply({ addExecutionHints });
		expect(lessons).toEqual([]);
		expect(warn).toHaveBeenCalledTimes(1);
		expect(addExecutionHints).toHaveBeenCalledWith({
			message: expect.stringMatching(/API key was removed.*https:\/\/cachly\.dev\/setup-ai/),
			type: 'warning',
			location: 'outputPane',
		});
	});

	it('and only in the log on an n8n that has no such warnings', async () => {
		const { lessons, warn } = await supply({});
		expect(lessons).toEqual([]);
		expect(warn).toHaveBeenCalledTimes(1);
	});
});
