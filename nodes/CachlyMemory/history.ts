import type { ChatHistory, Message } from '@n8n/ai-node-sdk';

import { HISTORY_MAX_MESSAGES, HISTORY_MAX_SESSIONS } from '../shared/contract';

// Chat history lives in the n8n process only (same limit as n8n's own "Simple Memory").
// A Map keeps insertion order, so re-inserting a key on use makes the first key the
// least recently used one.
const store = new Map<string, Message[]>();

export function getSessionHistory(sessionKey: string): ChatHistory {
	const existing = store.get(sessionKey);
	const messages = existing ?? [];
	store.delete(sessionKey);
	store.set(sessionKey, messages);
	while (store.size > HISTORY_MAX_SESSIONS) {
		const oldest = store.keys().next().value as string;
		store.delete(oldest);
	}

	const trim = () => {
		if (messages.length > HISTORY_MAX_MESSAGES) {
			messages.splice(0, messages.length - HISTORY_MAX_MESSAGES);
		}
	};

	return {
		async getMessages() {
			return [...messages];
		},
		async addMessage(message: Message) {
			messages.push(message);
			trim();
		},
		async addMessages(batch: Message[]) {
			messages.push(...batch);
			trim();
		},
		async clear() {
			messages.length = 0;
		},
	} as ChatHistory;
}

export function resetSessionHistories(): void {
	store.clear();
}
