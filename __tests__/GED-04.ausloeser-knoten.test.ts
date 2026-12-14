// GED-04 — frozen acceptance. Do not edit. Copied byte for byte to sdk/n8n/__tests__/.
import { describe, expect, it, vi } from 'vitest';

import { CachlyTrigger } from '../nodes/CachlyTrigger/CachlyTrigger.node';
import { TRIGGER_LIST_CAP } from '../nodes/shared/contract';
import pkg from '../package.json';

// Test brain n8n-test. Never the main brain.
const INSTANCE = 'c6295bab-bedd-4477-96bf-eefa48f6acd9';

const T0 = Date.parse('2026-11-30T10:00:00Z');
const at = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();
const lesson = (topic: string, seconds: number, tags: string[] = []) => ({
	topic,
	erstellt: at(seconds),
	ts: at(seconds),
	outcome: 'success',
	what_worked: `worked ${topic}`,
	tags,
});

function fakeContext(opts: { mode?: string; filters?: Record<string, unknown>; staticData?: Record<string, unknown> } = {}) {
	const staticData = opts.staticData ?? {};
	const httpRequestWithAuthentication = vi.fn();
	const ctx = {
		getMode: () => opts.mode ?? 'trigger',
		getWorkflowStaticData: () => staticData,
		getNodeParameter: (name: string, fallback?: unknown) => (name === 'filters' ? (opts.filters ?? {}) : fallback),
		getCredentials: async () => ({ instanceId: INSTANCE, apiKey: 'cky_test', apiUrl: 'https://api.cachly.dev' }),
		getNode: () => ({ name: 'Cachly Trigger' }),
		helpers: { httpRequestWithAuthentication },
	};
	return { ctx, staticData, httpRequestWithAuthentication };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const poll = (ctx: unknown): Promise<any> => (new CachlyTrigger() as any).poll.call(ctx);

describe('GED-04 Cachly Trigger: description', () => {
	const description = new CachlyTrigger().description;

	it('is a polling trigger', () => {
		expect(description.name).toBe('cachlyTrigger');
		expect(description.displayName).toBe('Cachly Trigger');
		expect(description.polling).toBe(true);
		expect(description.group).toContain('trigger');
		expect(description.inputs).toEqual([]);
		expect(description.outputs).toEqual(['main']);
		expect(description.credentials).toEqual([{ name: 'cachlyApi', required: true }]);
	});

	it('offers a topic prefix and a tag as filters', () => {
		const filters = description.properties.find((p) => p.name === 'filters');
		expect(filters?.type).toBe('collection');
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		expect(((filters?.options ?? []) as any[]).map((o) => o.name).sort()).toEqual(['tag', 'topicPrefix']);
	});
});

describe('GED-04 Cachly Trigger: poll', () => {
	it('lists the lessons through the cachlyApi credential', async () => {
		const { ctx, httpRequestWithAuthentication } = fakeContext();
		httpRequestWithAuthentication.mockResolvedValue({ top_lessons: [] });
		await poll(ctx);
		const [credentialName, sent] = httpRequestWithAuthentication.mock.calls[0];
		expect(credentialName).toBe('cachlyApi');
		expect(sent.method).toBe('GET');
		expect(sent.url).toBe(`https://api.cachly.dev/api/v1/instances/${INSTANCE}/memory`);
		expect(sent.qs).toEqual({ alle: '1' });
	});

	it('stays quiet on the first poll and remembers where it stands', async () => {
		const { ctx, staticData, httpRequestWithAuthentication } = fakeContext();
		httpRequestWithAuthentication.mockResolvedValue({ top_lessons: [lesson('a', 1), lesson('b', 2)] });
		expect(await poll(ctx)).toBeNull();
		expect(staticData.cursor).toEqual({ cursorMs: T0 + 2000, atCursor: ['b'] });
	});

	it('emits one item per new lesson on a later poll', async () => {
		const { ctx, staticData, httpRequestWithAuthentication } = fakeContext({
			staticData: { cursor: { cursorMs: T0 + 2000, atCursor: ['b'] } },
		});
		httpRequestWithAuthentication.mockResolvedValue({ top_lessons: [lesson('d', 4), lesson('a', 1), lesson('b', 2), lesson('c', 3)] });
		const out = await poll(ctx);
		expect(out).toHaveLength(1);
		expect(out[0].map((item: { json: { topic: string } }) => item.json.topic)).toEqual(['c', 'd']);
		expect(out[0][0].json).toMatchObject({ topic: 'c', what_worked: 'worked c', outcome: 'success' });
		expect(staticData.cursor).toEqual({ cursorMs: T0 + 4000, atCursor: ['d'] });
	});

	it('returns null when nothing is new', async () => {
		const { ctx, httpRequestWithAuthentication } = fakeContext({ staticData: { cursor: { cursorMs: T0 + 2000, atCursor: ['b'] } } });
		httpRequestWithAuthentication.mockResolvedValue({ top_lessons: [lesson('a', 1), lesson('b', 2)] });
		expect(await poll(ctx)).toBeNull();
	});

	it('applies the filters but still moves the cursor', async () => {
		const { ctx, staticData, httpRequestWithAuthentication } = fakeContext({
			filters: { topicPrefix: 'fix:' },
			staticData: { cursor: { cursorMs: T0, atCursor: [] } },
		});
		httpRequestWithAuthentication.mockResolvedValue({ top_lessons: [lesson('deploy:x', 1), lesson('fix:y', 2), lesson('deploy:z', 3)] });
		const out = await poll(ctx);
		expect(out[0].map((item: { json: { topic: string } }) => item.json.topic)).toEqual(['fix:y']);
		expect(staticData.cursor).toEqual({ cursorMs: T0 + 3000, atCursor: ['deploy:z'] });
	});

	it('shows the newest lesson in a manual test run and leaves the cursor alone', async () => {
		const { ctx, staticData, httpRequestWithAuthentication } = fakeContext({
			mode: 'manual',
			staticData: { cursor: { cursorMs: T0 + 9000, atCursor: ['z'] } },
		});
		httpRequestWithAuthentication.mockResolvedValue({ top_lessons: [lesson('a', 1), lesson('c', 3), lesson('b', 2)] });
		const out = await poll(ctx);
		expect(out[0]).toHaveLength(1);
		expect(out[0][0].json.topic).toBe('c');
		expect(staticData.cursor).toEqual({ cursorMs: T0 + 9000, atCursor: ['z'] });
	});

	it('returns null in a manual test run on an empty brain', async () => {
		const { ctx, httpRequestWithAuthentication } = fakeContext({ mode: 'manual' });
		httpRequestWithAuthentication.mockResolvedValue({ top_lessons: null });
		expect(await poll(ctx)).toBeNull();
	});

	it(`fails loudly at ${TRIGGER_LIST_CAP} listed lessons, because new ones can be cut off`, async () => {
		const { ctx, httpRequestWithAuthentication } = fakeContext();
		httpRequestWithAuthentication.mockResolvedValue({
			top_lessons: Array.from({ length: TRIGGER_LIST_CAP }, (_, i) => lesson(`t${i}`, 1)),
		});
		await expect(poll(ctx)).rejects.toThrow(/3000/);
	});
});

describe('GED-04 package.json', () => {
	it('registers all three nodes', () => {
		expect(pkg.n8n.nodes).toEqual([
			'dist/nodes/Cachly/Cachly.node.js',
			'dist/nodes/CachlyMemory/CachlyMemory.node.js',
			'dist/nodes/CachlyTrigger/CachlyTrigger.node.js',
		]);
	});
});
