// GED-01 — frozen acceptance. Do not edit. Copied byte for byte to sdk/n8n/__tests__/.
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CachlyChatMemory, topicFromInput } from '../nodes/CachlyMemory/memory';
import { getSessionHistory, resetSessionHistories } from '../nodes/CachlyMemory/history';
import {
	HISTORY_MAX_MESSAGES,
	HISTORY_MAX_SESSIONS,
	LESSON_ANSWER_PREFIX,
	LESSON_QUESTION,
	MEMORY_SOURCE,
} from '../nodes/shared/contract';
import type { CachlyMemoryOptions } from '../nodes/shared/contract';

// Test brain n8n-test. Never the main brain.
const INSTANCE = 'c6295bab-bedd-4477-96bf-eefa48f6acd9';
const BASE = `https://api.cachly.dev/api/v1/instances/${INSTANCE}`;

type Msg = { role: string; content: Array<{ type: string; text?: string }> };
const user = (text: string): Msg => ({ role: 'user', content: [{ type: 'text', text }] });
const assistant = (text: string): Msg => ({ role: 'assistant', content: [{ type: 'text', text }] });
const textOf = (m: Msg) => m.content.map((c) => c.text ?? '').join('');

function options(over: Partial<CachlyMemoryOptions> = {}): CachlyMemoryOptions {
	return {
		credentials: { instanceId: INSTANCE, apiUrl: 'https://api.cachly.dev' },
		query: 'jwt clock skew',
		maxLessons: 5,
		budgetTokens: 600,
		windowSize: 10,
		learnMode: 'off',
		topicPrefix: 'n8n:agent',
		...over,
	};
}

let session = 0;
function setup(over: Partial<CachlyMemoryOptions> = {}, response: unknown = { top_lessons: [] }) {
	const request = vi.fn().mockResolvedValue(response);
	const log = vi.fn();
	const history = getSessionHistory(`s${++session}`);
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const memory = new CachlyChatMemory(request, options(over), history as any, log) as any;
	return { request, log, history, memory };
}

beforeEach(() => resetSessionHistories());

describe('GED-01 recall before the answer', () => {
	it('asks POST /recall with query, limit, budget_tokens and source', async () => {
		const { memory, request } = setup({ query: '  jwt clock skew  ', maxLessons: 7, budgetTokens: 300 });
		await memory.loadMessages();
		expect(request).toHaveBeenCalledTimes(1);
		const sent = request.mock.calls[0][0];
		expect(sent.method).toBe('POST');
		expect(sent.url).toBe(`${BASE}/recall`);
		expect(sent.body).toEqual({ query: 'jwt clock skew', limit: 7, budget_tokens: 300, source: MEMORY_SOURCE });
	});

	it('hands the context_block to the agent as one user/assistant pair', async () => {
		const { memory } = setup({}, { context_block: 'BLOCK: leeway 30s', top_lessons: [{ topic: 't', what_worked: 'w' }] });
		const messages: Msg[] = await memory.loadMessages();
		expect(messages).toHaveLength(2);
		expect(messages[0].role).toBe('user');
		expect(textOf(messages[0])).toBe(LESSON_QUESTION);
		expect(messages[1].role).toBe('assistant');
		expect(textOf(messages[1])).toBe(`${LESSON_ANSWER_PREFIX}BLOCK: leeway 30s`);
	});

	it('builds the text from top_lessons when there is no context_block', async () => {
		const { memory } = setup({}, {
			top_lessons: [
				{ topic: 'fix:jwt', what_worked: 'Clock skew leeway 30s' },
				{ topic: 'fix:cors', what_worked: 'Allow the preview origin' },
			],
		});
		const messages: Msg[] = await memory.loadMessages();
		expect(textOf(messages[1])).toBe(
			`${LESSON_ANSWER_PREFIX}- fix:jwt: Clock skew leeway 30s\n- fix:cors: Allow the preview origin`,
		);
	});

	it('adds no pair when the brain has nothing', async () => {
		for (const response of [{ top_lessons: [] }, { top_lessons: null }, {}]) {
			const { memory } = setup({}, response);
			expect(await memory.loadMessages()).toEqual([]);
		}
	});

	it('sends no request for an empty query', async () => {
		const { memory, request } = setup({ query: '   ' });
		expect(await memory.loadMessages()).toEqual([]);
		expect(request).not.toHaveBeenCalled();
	});

	it('cuts the query to 500 characters', async () => {
		const { memory, request } = setup({ query: 'a'.repeat(700) });
		await memory.loadMessages();
		expect(request.mock.calls[0][0].body.query).toHaveLength(500);
	});

	it('does not break the agent when recall fails: logs once, returns the chat history', async () => {
		const { memory, request, log, history } = setup();
		await history.addMessages([user('hi'), assistant('hello')] as never);
		request.mockRejectedValue(new Error('402 quota'));
		const messages: Msg[] = await memory.loadMessages();
		expect(messages.map(textOf)).toEqual(['hi', 'hello']);
		expect(log).toHaveBeenCalledTimes(1);
	});

	it('puts the lesson pair before the last windowSize turns of the chat history', async () => {
		const { memory, history } = setup({ windowSize: 1 }, { context_block: 'L' });
		await history.addMessages([user('q1'), assistant('a1'), user('q2'), assistant('a2'), user('q3'), assistant('a3')] as never);
		const messages: Msg[] = await memory.loadMessages();
		expect(messages.map(textOf)).toEqual([LESSON_QUESTION, `${LESSON_ANSWER_PREFIX}L`, 'q3', 'a3']);
	});
});

describe('GED-01 after the run', () => {
	it('saveTurn stores the turn and sends nothing when learn mode is off', async () => {
		const { memory, request, history } = setup({ query: '' });
		await memory.saveTurn('question', 'answer');
		expect(request).not.toHaveBeenCalled();
		expect((await history.getMessages()).map((m: never) => textOf(m))).toEqual(['question', 'answer']);
	});

	it('saveTurn stores a lesson via POST /learn in learn mode', async () => {
		const { memory, request } = setup({ query: '', learnMode: 'lesson', topicPrefix: 'n8n:support' });
		await memory.saveTurn('How do I fix JWT clock skew?', 'Use a leeway of 30 seconds.');
		expect(request).toHaveBeenCalledTimes(1);
		const sent = request.mock.calls[0][0];
		expect(sent.url).toBe(`${BASE}/learn`);
		expect(sent.body).toEqual({
			topic: 'n8n:support:how-do-i-fix-jwt-clock-skew',
			outcome: 'success',
			what_worked: 'Use a leeway of 30 seconds.',
			context: 'How do I fix JWT clock skew?',
			tags: ['n8n', 'agent-run'],
			source: MEMORY_SOURCE,
		});
	});

	it('also learns when the agent writes the turn through chatHistory.addMessages (runs with tools)', async () => {
		const { memory, request } = setup({ query: '', learnMode: 'lesson' });
		await memory.chatHistory.addMessages([
			user('Which invoice is open?'),
			{ role: 'assistant', content: [{ type: 'tool-call', toolName: 'lookup', input: '{}' }] },
			{ role: 'tool', content: [{ type: 'tool-result', toolCallId: '1', result: 'RE-7' }] },
			assistant('Invoice RE-7 is open.'),
		]);
		expect(request).toHaveBeenCalledTimes(1);
		const body = request.mock.calls[0][0].body;
		expect(body.topic).toBe('n8n:agent:which-invoice-is-open');
		expect(body.what_worked).toBe('Invoice RE-7 is open.');
		expect(await memory.chatHistory.getMessages()).toHaveLength(4);
	});

	it('cuts what_worked to 2000 and context to 1000 characters', async () => {
		const { memory, request } = setup({ query: '', learnMode: 'lesson' });
		await memory.saveTurn('i'.repeat(1500), 'o'.repeat(2500));
		const body = request.mock.calls[0][0].body;
		expect(body.what_worked).toHaveLength(2000);
		expect(body.context).toHaveLength(1000);
	});

	it('learns nothing from an empty answer and nothing from a single addMessage', async () => {
		const { memory, request } = setup({ query: '', learnMode: 'lesson' });
		await memory.saveTurn('question', '   ');
		await memory.chatHistory.addMessage(assistant('answer'));
		expect(request).not.toHaveBeenCalled();
	});

	it('does not break the agent when learning fails: logs once', async () => {
		const { memory, request, log } = setup({ query: '', learnMode: 'lesson' });
		request.mockRejectedValue(new Error('500'));
		await expect(memory.saveTurn('question', 'answer')).resolves.toBeUndefined();
		expect(log).toHaveBeenCalledTimes(1);
	});

	it('keeps no chat history when windowSize is 0, but still learns', async () => {
		const { memory, request, history } = setup({ query: '', windowSize: 0, learnMode: 'lesson' });
		await memory.saveTurn('question', 'answer');
		expect(await history.getMessages()).toEqual([]);
		expect(request).toHaveBeenCalledTimes(1);
	});

	it('hands over no chat history when windowSize is 0, even if the session holds messages', async () => {
		const { memory, history } = setup({ query: '', windowSize: 0 });
		await history.addMessages([user('old'), assistant('old')] as never);
		expect(await memory.loadMessages()).toEqual([]);
	});

	it('clear empties the chat history and sends nothing', async () => {
		const { memory, request, history } = setup({ query: '' });
		await memory.saveTurn('question', 'answer');
		await memory.clear();
		expect(await history.getMessages()).toEqual([]);
		expect(request).not.toHaveBeenCalled();
	});
});

describe('GED-01 topicFromInput', () => {
	it('builds prefix:slug', () => {
		expect(topicFromInput('n8n:agent', 'How do I fix JWT clock-skew?!')).toBe('n8n:agent:how-do-i-fix-jwt-clock-skew');
	});
	it('keeps letters of other alphabets', () => {
		expect(topicFromInput('p', 'Wie löse ich das Größen-Problem')).toBe('p:wie-löse-ich-das-größen-problem');
	});
	it('cuts the slug to 60 characters without a trailing dash', () => {
		const topic = topicFromInput('p', `${'abcd '.repeat(12)}tail`);
		const slug = topic.slice(2);
		expect(slug.length).toBeLessThanOrEqual(60);
		expect(slug.endsWith('-')).toBe(false);
		expect(slug.startsWith('abcd-abcd-')).toBe(true);
	});
	it('falls back to "run" when nothing is left', () => {
		expect(topicFromInput('p', ' ?!… ')).toBe('p:run');
	});
});

describe('GED-01 session history', () => {
	it('shares messages between two handles of the same session and separates sessions', async () => {
		await getSessionHistory('a').addMessage(user('one') as never);
		expect(await getSessionHistory('a').getMessages()).toHaveLength(1);
		expect(await getSessionHistory('b').getMessages()).toHaveLength(0);
	});

	it('returns a copy from getMessages', async () => {
		const history = getSessionHistory('a');
		await history.addMessage(user('one') as never);
		(await history.getMessages()).push(user('intruder') as never);
		expect(await history.getMessages()).toHaveLength(1);
	});

	it(`keeps at most ${HISTORY_MAX_MESSAGES} messages per session, dropping the oldest`, async () => {
		const history = getSessionHistory('a');
		for (let i = 1; i <= HISTORY_MAX_MESSAGES + 20; i++) await history.addMessage(user(`m${i}`) as never);
		const messages = (await history.getMessages()) as unknown as Msg[];
		expect(messages).toHaveLength(HISTORY_MAX_MESSAGES);
		expect(textOf(messages[0])).toBe('m21');
	});

	it(`keeps at most ${HISTORY_MAX_SESSIONS} sessions, dropping the least recently used`, async () => {
		for (let i = 0; i <= HISTORY_MAX_SESSIONS; i++) await getSessionHistory(`k${i}`).addMessage(user('x') as never);
		expect(await getSessionHistory(`k${HISTORY_MAX_SESSIONS}`).getMessages()).toHaveLength(1);
		expect(await getSessionHistory('k0').getMessages()).toHaveLength(0);
	});

	it('clear empties one session', async () => {
		const history = getSessionHistory('a');
		await history.addMessage(user('one') as never);
		await history.clear();
		expect(await history.getMessages()).toEqual([]);
	});
});
