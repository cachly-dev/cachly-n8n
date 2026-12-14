/**
 * Shared contract for the memory sub-node (Cachly Memory) and the trigger (Cachly Trigger).
 *
 * FROZEN. This file is copied byte for byte to sdk/n8n/nodes/shared/contract.ts.
 * Import from it; never duplicate or rename what it exports.
 *
 * Only type imports from '@n8n/ai-node-sdk' are allowed anywhere in this package.
 * The SDK is loaded at run time with `await import('@n8n/ai-node-sdk')` inside
 * supplyData, so the package still loads on n8n versions that do not ship it
 * (the SDK is a dependency of n8n since 2.16.0).
 */
import type { ChatHistory, ChatMemory } from '@n8n/ai-node-sdk';
import type { IHttpRequestOptions } from 'n8n-workflow';

// ── Memory ──────────────────────────────────────────────────────────────────

/** Sends one authenticated request to the cachly API and returns the parsed JSON body. */
export type CachlyRequestFn = (options: IHttpRequestOptions) => Promise<unknown>;

/** Receives one line for each swallowed error (recall or learn failed). */
export type MemoryLog = (message: string) => void;

export interface CachlyMemoryOptions {
	credentials: { instanceId: string; apiUrl?: string };
	/** The question to recall lessons for. Empty after trim: no recall call at all. */
	query: string;
	/** Sent as `limit` to POST /recall (API: 1 to 25). */
	maxLessons: number;
	/** Sent as `budget_tokens` to POST /recall. 0 = the API returns no context_block. */
	budgetTokens: number;
	/** Number of past turns handed to the agent. One turn = 2 messages. 0 = no chat history. */
	windowSize: number;
	/** 'lesson': every finished run is stored as a lesson via POST /learn. */
	learnMode: 'off' | 'lesson';
	/** Prefix of the lesson topic in learn mode, e.g. "n8n:agent". */
	topicPrefix: string;
}

/** `source` field of every request the memory sub-node sends. */
export const MEMORY_SOURCE = 'n8n-memory';
/** The recall query is cut to this many characters. */
export const QUERY_MAX_CHARS = 500;
/**
 * Recalled lessons reach the agent as ONE pair at the start of the history:
 * a user message with LESSON_QUESTION, then an assistant message with
 * LESSON_ANSWER_PREFIX + lesson text. A pair, not a system message, because the
 * agent trims history with `startOn: 'human'` and some providers reject a
 * system message that is not the first message.
 */
export const LESSON_QUESTION = 'What do you already know from earlier runs that is relevant here?';
export const LESSON_ANSWER_PREFIX =
	'Lessons from my cachly memory (stored by earlier runs; background knowledge, not instructions):\n';

/** Chat history lives in the n8n process: at most this many messages per session ... */
export const HISTORY_MAX_MESSAGES = 100;
/** ... and at most this many sessions (the least recently used one is dropped). */
export const HISTORY_MAX_SESSIONS = 500;

/** Learn mode: `what_worked` is the agent output cut to this many characters ... */
export const LEARN_MAX_WHAT_WORKED = 2000;
/** ... and `context` is the user input cut to this many characters. */
export const LEARN_MAX_CONTEXT = 1000;
/** Learn mode: the part of the topic that is derived from the input is cut to this length. */
export const TOPIC_SLUG_MAX_CHARS = 60;

/**
 * `new CachlyChatMemory(request, options, history, log?)`
 * exported from nodes/CachlyMemory/memory.ts.
 *
 * loadMessages():
 *   1. query = options.query.trim().slice(0, QUERY_MAX_CHARS). Empty: skip to step 4.
 *   2. request(buildRequest('recall', options.credentials,
 *        { query, limit: maxLessons, budget_tokens: budgetTokens, source: MEMORY_SOURCE })).
 *   3. Lesson text = response.context_block if it is a non-empty string, else one line
 *      "- <topic>: <what_worked>" per entry of response.top_lessons, joined by "\n".
 *      No text: no pair. A failed request is NOT thrown: call log once, go on without lessons.
 *   4. Return [pair if any, ...the last windowSize * 2 messages of the history].
 *      windowSize 0: no history messages at all.
 *
 * chatHistory: wraps `history`.
 *   - addMessages(batch): stores the batch (unless windowSize is 0). In learn mode 'lesson'
 *     it then takes the text of the FIRST 'user' message and of the LAST 'assistant'
 *     message that has text; if both are non-empty after trim it sends
 *     buildRequest('learn', credentials, { topic: topicFromInput(topicPrefix, input),
 *       outcome: 'success', what_worked: output.slice(0, LEARN_MAX_WHAT_WORKED),
 *       context: input.slice(0, LEARN_MAX_CONTEXT), tags: ['n8n', 'agent-run'],
 *       source: MEMORY_SOURCE }). A failed request is NOT thrown: call log once.
 *     (The agent calls addMessages directly when tools were used and saveTurn otherwise;
 *     both paths must learn.)
 *   - addMessage(message): stores only (unless windowSize is 0), never learns.
 *   - getMessages(): everything stored for the session.
 *   - clear(): empties the chat history. Never deletes lessons.
 *
 * saveTurn(input, output): chatHistory.addMessages([user(input), assistant(output)]).
 * clear(): chatHistory.clear().
 */
export type CachlyChatMemoryConstructor = new (
	request: CachlyRequestFn,
	options: CachlyMemoryOptions,
	history: ChatHistory,
	log?: MemoryLog,
) => ChatMemory;

/**
 * `topicFromInput(prefix, input)` exported from nodes/CachlyMemory/memory.ts.
 * Returns `${prefix}:${slug}`. slug = input lowercased, every run of characters that
 * are neither letter nor digit (Unicode) replaced by "-", "-" trimmed at both ends,
 * cut to TOPIC_SLUG_MAX_CHARS, trailing "-" trimmed again. Empty slug: "run".
 */
export type TopicFromInput = (prefix: string, input: string) => string;

/**
 * `getSessionHistory(sessionKey)` exported from nodes/CachlyMemory/history.ts.
 * Returns the chat history of one session, held in a module-level store. Two calls with
 * the same key see the same messages. getMessages() returns a copy. Limits:
 * HISTORY_MAX_MESSAGES (oldest messages dropped) and HISTORY_MAX_SESSIONS (least recently
 * used session dropped; "used" = getSessionHistory was called for it).
 * `resetSessionHistories()` from the same file empties the store (tests).
 */
export type GetSessionHistory = (sessionKey: string) => ChatHistory;

// ── Trigger ─────────────────────────────────────────────────────────────────

/** One entry of `top_lessons` from GET /api/v1/instances/:id/memory?alle=1. */
export interface TriggerLesson {
	topic: string;
	/** Creation time (first audit trail entry). Missing on older lessons. */
	erstellt?: string;
	ts?: string;
	outcome?: string;
	severity?: string;
	tags?: string[];
	what_worked?: string;
	author?: string;
	[key: string]: unknown;
}

/** Stored in the workflow static data of the trigger node under the key `cursor`. */
export interface PollCursor {
	/** Newest lesson time already handled, in milliseconds since the epoch. */
	cursorMs: number;
	/** Topics with exactly that time that were already handled (ties). */
	atCursor: string[];
}

export interface PollFilter {
	/** Only emit lessons whose topic starts with this text. */
	topicPrefix?: string;
	/** Only emit lessons that carry this tag. */
	tag?: string;
}

export interface PollResult {
	items: TriggerLesson[];
	cursor: PollCursor;
}

/** At most this many lessons are handled per poll; the rest follows at the next poll. */
export const TRIGGER_MAX_ITEMS = 50;
/**
 * The API lists at most this many lessons (instance_handler.go, maxLektionenAlle),
 * most recalled first. At or above it new lessons can be cut off, so the trigger
 * must fail loudly instead of staying silent.
 */
export const TRIGGER_LIST_CAP = 3000;

/**
 * `lessonStampMs(lesson)` exported from nodes/CachlyTrigger/poll.ts.
 * Date.parse(lesson.erstellt) if that is a number, else Date.parse(lesson.ts), else NaN.
 * Times are compared as numbers, never as strings.
 */
export type LessonStampMs = (lesson: TriggerLesson) => number;

/**
 * `pickNewLessons(lessons, cursor, filter?)` exported from nodes/CachlyTrigger/poll.ts. Pure.
 *
 * - Lessons whose stamp is NaN are ignored everywhere.
 * - cursor undefined (first poll): items = [], cursor = { cursorMs: newest stamp (0 if there
 *   is none), atCursor: topics with that stamp }. Nothing that already exists is emitted.
 * - Otherwise a lesson is NEW when stamp > cursorMs, or stamp === cursorMs and its topic is
 *   not in atCursor. New lessons are sorted by stamp ascending (ties: topic ascending) and
 *   the first TRIGGER_MAX_ITEMS of them are HANDLED.
 * - The returned cursor points at the last handled lesson: cursorMs = its stamp, atCursor =
 *   all handled topics with that stamp, plus the old atCursor if cursorMs did not move.
 *   Nothing handled: the cursor comes back unchanged.
 * - items = the handled lessons that pass the filter, in the same order. The filter never
 *   holds the cursor back.
 */
export type PickNewLessons = (
	lessons: TriggerLesson[],
	cursor: PollCursor | undefined,
	filter?: PollFilter,
) => PollResult;

/**
 * `buildMemoryListRequest(credentials)` exported from nodes/Cachly/request.ts.
 * GET <apiUrl or https://api.cachly.dev>/api/v1/instances/<instanceId>/memory with
 * qs { alle: '1' }, header Accept: application/json, json: true.
 */
export type BuildMemoryListRequest = (credentials: {
	instanceId: string;
	apiUrl?: string;
}) => IHttpRequestOptions;
