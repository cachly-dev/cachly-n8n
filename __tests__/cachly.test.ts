import { describe, expect, it, vi } from 'vitest';
import type { IExecuteFunctions } from 'n8n-workflow';

import { Cachly } from '../nodes/Cachly/Cachly.node';
import { CachlyApi } from '../credentials/CachlyApi.credentials';
import { buildRequest, splitList } from '../nodes/Cachly/request';

const INSTANCE = '8e03addd-a2d9-406e-bcbb-d6d8c938a3d0';

function fakeContext(params: Record<string, unknown>, response: unknown = { ok: true }) {
	const httpRequestWithAuthentication = vi.fn().mockResolvedValue(response);
	const ctx = {
		getInputData: () => [{ json: {} }],
		getNodeParameter: (name: string, _i: number, fallback?: unknown) =>
			name in params ? params[name] : fallback,
		getCredentials: async () => ({ instanceId: INSTANCE, apiKey: 'cky_test', apiUrl: 'https://api.cachly.dev' }),
		getNode: () => ({ name: 'Cachly' }),
		continueOnFail: () => false,
		helpers: { httpRequestWithAuthentication },
	} as unknown as IExecuteFunctions;
	return { ctx, httpRequestWithAuthentication };
}

async function run(params: Record<string, unknown>, response?: unknown) {
	const { ctx, httpRequestWithAuthentication } = fakeContext(params, response);
	const out = await new Cachly().execute.call(ctx);
	const [credentialName, options] = httpRequestWithAuthentication.mock.calls[0] ?? [];
	return { out, credentialName, options, calls: httpRequestWithAuthentication.mock.calls.length };
}

describe('Cachly node: Learn', () => {
	it('posts to /learn with the lesson fields', async () => {
		const { out, credentialName, options } = await run({
			operation: 'learn',
			topic: 'fix:jwt',
			outcome: 'success',
			whatWorked: 'Clock skew leeway 30s',
			learnFields: { whatFailed: 'retry', severity: 'minor', tags: 'auth, jwt', filePaths: 'a.ts,b.ts', commands: 'npm test' },
		});
		expect(credentialName).toBe('cachlyApi');
		expect(options.method).toBe('POST');
		expect(options.url).toBe(`https://api.cachly.dev/api/v1/instances/${INSTANCE}/learn`);
		expect(options.headers['Content-Type']).toBe('application/json');
		expect(options.body).toEqual({
			topic: 'fix:jwt',
			outcome: 'success',
			what_worked: 'Clock skew leeway 30s',
			source: 'n8n',
			what_failed: 'retry',
			severity: 'minor',
			tags: ['auth', 'jwt'],
			commands: ['npm test'],
			file_paths: ['a.ts', 'b.ts'],
		});
		expect(out[0][0].json).toEqual({ ok: true });
	});

	it('refuses success without what_worked before any request', async () => {
		const { ctx, httpRequestWithAuthentication } = fakeContext({ operation: 'learn', topic: 't', outcome: 'success', whatWorked: ' ' });
		await expect(new Cachly().execute.call(ctx)).rejects.toThrow(/What Worked/);
		expect(httpRequestWithAuthentication).not.toHaveBeenCalled();
	});

	it('allows failure without what_worked', async () => {
		const { options } = await run({ operation: 'learn', topic: 't', outcome: 'failure', whatWorked: '' });
		expect(options.body.outcome).toBe('failure');
	});
});

describe('Cachly node: Recall', () => {
	const answer = { recalled_lessons: 2, total_recalls: 5, top_lessons: [{ topic: 'a' }, { topic: 'b' }] };

	it('posts to /recall with query and limit', async () => {
		const { out, options } = await run({ operation: 'recall', query: 'jwt', maxLessons: 5, splitLessons: false }, answer);
		expect(options.method).toBe('POST');
		expect(options.url).toBe(`https://api.cachly.dev/api/v1/instances/${INSTANCE}/recall`);
		expect(options.body).toEqual({ query: 'jwt', limit: 5, source: 'n8n' });
		expect(out[0]).toHaveLength(1);
		expect(out[0][0].json).toEqual(answer);
	});

	it('can return one item per lesson', async () => {
		const { out } = await run({ operation: 'recall', query: 'jwt', maxLessons: 8, splitLessons: true }, answer);
		expect(out[0].map((i) => i.json.topic)).toEqual(['a', 'b']);
	});
});

describe('Cachly node: Remember Context', () => {
	it('posts to /context with key, content and ttl', async () => {
		const { options } = await run({ operation: 'remember', key: 'auth.ts', content: 'editing line 4', ttl: 3600 });
		expect(options.method).toBe('POST');
		expect(options.url).toBe(`https://api.cachly.dev/api/v1/instances/${INSTANCE}/context`);
		expect(options.body).toEqual({ key: 'auth.ts', content: 'editing line 4', ttl: 3600 });
	});
});

describe('helpers and credentials', () => {
	it('splitList trims and drops empty entries', () => {
		expect(splitList(' a, ,b ,, c')).toEqual(['a', 'b', 'c']);
	});

	it('buildRequest honours a custom API URL without trailing slash', () => {
		const r = buildRequest('learn', { instanceId: 'x', apiUrl: 'https://self.example/' }, {});
		expect(r.url).toBe('https://self.example/api/v1/instances/x/learn');
	});

	it('node is usable as agent tool and has no memory connection', () => {
		const d = new Cachly().description;
		expect(d.usableAsTool).toBe(true);
		expect(d.outputs).toEqual(['main']);
		expect(d.inputs).toEqual(['main']);
	});

	it('credential sends a Bearer header and tests against the instance endpoint', () => {
		const c = new CachlyApi();
		expect(c.name).toBe('cachlyApi');
		expect((c.authenticate as { properties: { headers: Record<string, string> } }).properties.headers.Authorization).toBe(
			'=Bearer {{$credentials.apiKey}}',
		);
		expect(c.test.request.url).toBe('=/api/v1/instances/{{$credentials.instanceId}}');
		expect(c.test.request.method).toBe('GET');
	});
});
