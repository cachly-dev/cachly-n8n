// GED-02 — frozen acceptance. Do not edit. Copied byte for byte to sdk/n8n/__tests__/.
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The node must load the SDK with `await import('@n8n/ai-node-sdk')` inside supplyData.
// The stand-in hands the memory object straight back, so the test can use it.
vi.mock('@n8n/ai-node-sdk', () => ({
	supplyMemory: vi.fn((_context: unknown, memory: unknown) => ({ response: memory })),
}));

import { CachlyMemory } from '../nodes/CachlyMemory/CachlyMemory.node';
import { resetSessionHistories } from '../nodes/CachlyMemory/history';
import { LESSON_ANSWER_PREFIX, MEMORY_SOURCE } from '../nodes/shared/contract';
import pkg from '../package.json';

// Test brain n8n-test. Never the main brain.
const INSTANCE = 'c6295bab-bedd-4477-96bf-eefa48f6acd9';

function fakeContext(params: Record<string, unknown>, response: unknown = { context_block: 'BLOCK' }) {
	const httpRequestWithAuthentication = vi.fn().mockResolvedValue(response);
	const warn = vi.fn();
	const ctx = {
		getNodeParameter: (name: string, _itemIndex: number, fallback?: unknown) => (name in params ? params[name] : fallback),
		getCredentials: async () => ({ instanceId: INSTANCE, apiKey: 'cky_test', apiUrl: 'https://api.cachly.dev' }),
		getNode: () => ({ name: 'Cachly Memory' }),
		getWorkflow: () => ({ id: 'wf1' }),
		logger: { warn, info: vi.fn(), debug: vi.fn(), error: vi.fn() },
		helpers: { httpRequestWithAuthentication },
	};
	return { ctx, httpRequestWithAuthentication, warn };
}

const PARAMS = {
	recallQuery: 'jwt clock skew',
	maxLessons: 4,
	budgetTokens: 250,
	sessionId: 'chat-1',
	windowSize: 10,
	learnMode: 'off',
	topicPrefix: 'n8n:agent',
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function supply(ctx: unknown): Promise<any> {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const node = new CachlyMemory() as any;
	return (await node.supplyData.call(ctx, 0)).response;
}

beforeEach(() => resetSessionHistories());

describe('GED-02 Cachly Memory: description', () => {
	const description = new CachlyMemory().description;
	const byName = Object.fromEntries(description.properties.map((p) => [p.name, p]));

	it('is a memory sub-node for the AI Agent', () => {
		expect(description.name).toBe('cachlyMemory');
		expect(description.displayName).toBe('Cachly Memory');
		expect(description.inputs).toEqual([]);
		expect(description.outputs).toEqual(['ai_memory']);
		expect(description.credentials).toEqual([{ name: 'cachlyApi', required: true }]);
	});

	it('works without any setting behind a chat trigger', () => {
		expect(byName.recallQuery.default).toBe('={{ $json.chatInput }}');
		expect(byName.sessionId.default).toBe('={{ $json.sessionId }}');
		expect(byName.maxLessons.default).toBe(5);
		expect(byName.budgetTokens.default).toBe(600);
		expect(byName.windowSize.default).toBe(10);
		expect(byName.topicPrefix.default).toBe('n8n:agent');
	});

	it('does not learn unless the user switches it on', () => {
		expect(byName.learnMode.default).toBe('off');
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		expect((byName.learnMode.options as any[]).map((o) => o.value).sort()).toEqual(['lesson', 'off']);
	});
});

describe('GED-02 Cachly Memory: supplyData', () => {
	it('recalls through the cachlyApi credential with the node parameters', async () => {
		const { ctx, httpRequestWithAuthentication } = fakeContext(PARAMS);
		const memory = await supply(ctx);
		const messages = await memory.loadMessages();
		expect(httpRequestWithAuthentication).toHaveBeenCalledTimes(1);
		const [credentialName, sent] = httpRequestWithAuthentication.mock.calls[0];
		expect(credentialName).toBe('cachlyApi');
		expect(sent.url).toBe(`https://api.cachly.dev/api/v1/instances/${INSTANCE}/recall`);
		expect(sent.body).toEqual({ query: 'jwt clock skew', limit: 4, budget_tokens: 250, source: MEMORY_SOURCE });
		expect(messages[1].content[0].text).toBe(`${LESSON_ANSWER_PREFIX}BLOCK`);
	});

	it('keeps chat history per workflow and session', async () => {
		const first = await supply(fakeContext({ ...PARAMS, recallQuery: '' }).ctx);
		await first.saveTurn('question', 'answer');
		const sameSession = await supply(fakeContext({ ...PARAMS, recallQuery: '' }).ctx);
		expect(await sameSession.loadMessages()).toHaveLength(2);
		const otherSession = await supply(fakeContext({ ...PARAMS, recallQuery: '', sessionId: 'chat-2' }).ctx);
		expect(await otherSession.loadMessages()).toHaveLength(0);
	});

	it('learns after the run when learn mode is on', async () => {
		const { ctx, httpRequestWithAuthentication } = fakeContext({ ...PARAMS, recallQuery: '', learnMode: 'lesson' }, { ok: true });
		const memory = await supply(ctx);
		await memory.saveTurn('How do I fix JWT clock skew?', 'Use a leeway of 30 seconds.');
		const [credentialName, sent] = httpRequestWithAuthentication.mock.calls[0];
		expect(credentialName).toBe('cachlyApi');
		expect(sent.url).toBe(`https://api.cachly.dev/api/v1/instances/${INSTANCE}/learn`);
		expect(sent.body.topic).toBe('n8n:agent:how-do-i-fix-jwt-clock-skew');
	});

	it('warns in the n8n log instead of failing the agent when the API is down', async () => {
		const { ctx, httpRequestWithAuthentication, warn } = fakeContext(PARAMS);
		httpRequestWithAuthentication.mockRejectedValue(new Error('ECONNREFUSED'));
		const memory = await supply(ctx);
		expect(await memory.loadMessages()).toEqual([]);
		expect(warn).toHaveBeenCalledTimes(1);
	});
});

describe('GED-02 package.json', () => {

	it('registers the node', () => {
		expect(pkg.n8n.nodes).toContain('dist/nodes/CachlyMemory/CachlyMemory.node.js');
		expect(pkg.n8n.nodes).toContain('dist/nodes/Cachly/Cachly.node.js');
	});

	it('declares the AI node SDK the way n8n demands it', () => {
		expect(pkg.peerDependencies).toEqual({ 'n8n-workflow': '*', '@n8n/ai-node-sdk': '*' });
		expect(pkg.n8n.aiNodeSdkVersion).toBe(1);
		expect(pkg.devDependencies['@n8n/ai-node-sdk']).toBeTruthy();
	});

	it('ships no runtime dependency', () => {
		expect(Object.keys(pkg.dependencies ?? {})).toEqual([]);
	});
});
