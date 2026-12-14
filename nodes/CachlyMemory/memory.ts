import type { ChatHistory, ChatMemory, Message } from '@n8n/ai-node-sdk';

import { explainError } from '../Cachly/errors';
import { buildRequest } from '../Cachly/request';
import {
	LEARN_MAX_CONTEXT,
	LEARN_MAX_WHAT_WORKED,
	LESSON_ANSWER_PREFIX,
	LESSON_QUESTION,
	MEMORY_SOURCE,
	QUERY_MAX_CHARS,
	TOPIC_SLUG_MAX_CHARS,
} from '../shared/contract';
import type { CachlyMemoryOptions, CachlyRequestFn, MemoryLog } from '../shared/contract';

/** Returns `${prefix}:${slug}`; see TopicFromInput in the contract. */
export function topicFromInput(prefix: string, input: string): string {
	const slug = input
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, TOPIC_SLUG_MAX_CHARS)
		.replace(/-+$/, '');
	return `${prefix}:${slug === '' ? 'run' : slug}`;
}

function textOf(message: Message): string {
	return message.content
		.map((part) => (part.type === 'text' ? part.text : ''))
		.join('')
		.trim();
}

function textMessage(role: 'user' | 'assistant', text: string): Message {
	return { role, content: [{ type: 'text', text }] };
}

function describeError(error: unknown): string {
	const problem = explainError(error);
	if (problem) return `${problem.message}. ${problem.description}`;
	return error instanceof Error ? error.message : String(error);
}

export class CachlyChatMemory implements ChatMemory {
	readonly chatHistory: ChatHistory;

	constructor(
		private readonly request: CachlyRequestFn,
		private readonly options: CachlyMemoryOptions,
		private readonly history: ChatHistory,
		private readonly log: MemoryLog = () => {},
	) {
		this.chatHistory = {
			getMessages: () => this.history.getMessages(),
			addMessage: async (message) => {
				if (this.options.windowSize > 0) await this.history.addMessage(message);
			},
			addMessages: async (batch) => {
				if (this.options.windowSize > 0) await this.history.addMessages(batch);
				if (this.options.learnMode === 'lesson') await this.learn(batch);
			},
			clear: () => this.history.clear(),
		};
	}

	async loadMessages(): Promise<Message[]> {
		const result: Message[] = [];
		const lessons = await this.recallText();
		if (lessons !== '') {
			result.push(textMessage('user', LESSON_QUESTION));
			result.push(textMessage('assistant', `${LESSON_ANSWER_PREFIX}${lessons}`));
		}
		if (this.options.windowSize > 0) {
			const stored = await this.history.getMessages();
			result.push(...stored.slice(-this.options.windowSize * 2));
		}
		return result;
	}

	async saveTurn(input: string, output: string): Promise<void> {
		await this.chatHistory.addMessages([textMessage('user', input), textMessage('assistant', output)]);
	}

	async clear(): Promise<void> {
		await this.chatHistory.clear();
	}

	private async recallText(): Promise<string> {
		const query = this.options.query.trim().slice(0, QUERY_MAX_CHARS);
		if (query === '') return '';
		try {
			const response = (await this.request(
				buildRequest('recall', this.options.credentials, {
					query,
					limit: this.options.maxLessons,
					budget_tokens: this.options.budgetTokens,
					source: MEMORY_SOURCE,
				}),
			)) as { context_block?: unknown; top_lessons?: unknown } | null | undefined;
			const block = response?.context_block;
			if (typeof block === 'string' && block !== '') return block;
			const lessons = response?.top_lessons;
			if (!Array.isArray(lessons)) return '';
			return lessons
				.map(
					(l: { topic?: unknown; what_worked?: unknown }) =>
						`- ${String(l.topic ?? '')}: ${String(l.what_worked ?? '')}`,
				)
				.join('\n');
		} catch (error) {
			this.log(`Cachly Memory: recall failed, continuing without lessons (${describeError(error)})`);
			return '';
		}
	}

	private async learn(batch: Message[]): Promise<void> {
		const firstUser = batch.find((m) => m.role === 'user' && textOf(m) !== '');
		const lastAssistant = [...batch].reverse().find((m) => m.role === 'assistant' && textOf(m) !== '');
		if (!firstUser || !lastAssistant) return;
		const input = textOf(firstUser);
		const output = textOf(lastAssistant);
		try {
			await this.request(
				buildRequest('learn', this.options.credentials, {
					topic: topicFromInput(this.options.topicPrefix, input),
					outcome: 'success',
					what_worked: output.slice(0, LEARN_MAX_WHAT_WORKED),
					context: input.slice(0, LEARN_MAX_CONTEXT),
					tags: ['n8n', 'agent-run'],
					source: MEMORY_SOURCE,
				}),
			);
		} catch (error) {
			this.log(`Cachly Memory: learning failed, the agent run is not affected (${describeError(error)})`);
		}
	}
}
