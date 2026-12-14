// GED-03 — frozen acceptance. Do not edit. Copied byte for byte to sdk/n8n/__tests__/.
import { describe, expect, it } from 'vitest';

import { buildMemoryListRequest } from '../nodes/Cachly/request';
import { lessonStampMs, pickNewLessons } from '../nodes/CachlyTrigger/poll';
import { TRIGGER_MAX_ITEMS } from '../nodes/shared/contract';
import type { TriggerLesson } from '../nodes/shared/contract';

// Test brain n8n-test. Never the main brain.
const INSTANCE = 'c6295bab-bedd-4477-96bf-eefa48f6acd9';

const T0 = Date.parse('2026-11-30T10:00:00Z');
const at = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();
const lesson = (topic: string, seconds: number, extra: Partial<TriggerLesson> = {}): TriggerLesson => ({
	topic,
	erstellt: at(seconds),
	ts: at(seconds),
	what_worked: `worked ${topic}`,
	...extra,
});
const topics = (items: TriggerLesson[]) => items.map((l) => l.topic);

describe('GED-03 lessonStampMs', () => {
	it('prefers erstellt over ts', () => {
		expect(lessonStampMs({ topic: 'a', erstellt: at(5), ts: at(99) })).toBe(T0 + 5000);
	});
	it('falls back to ts', () => {
		expect(lessonStampMs({ topic: 'a', ts: at(7) })).toBe(T0 + 7000);
		expect(lessonStampMs({ topic: 'a', erstellt: 'kaputt', ts: at(7) })).toBe(T0 + 7000);
	});
	it('is NaN without a readable time', () => {
		expect(lessonStampMs({ topic: 'a' })).toBeNaN();
		expect(lessonStampMs({ topic: 'a', erstellt: '', ts: 'gestern' })).toBeNaN();
	});
	it('compares times as numbers: a +01:00 time is not later than the same instant in Z', () => {
		expect(lessonStampMs({ topic: 'a', erstellt: '2026-11-30T11:00:00+01:00' })).toBe(T0);
	});
});

describe('GED-03 pickNewLessons', () => {
	it('emits nothing on the first poll and remembers the newest lesson', () => {
		const result = pickNewLessons([lesson('a', 1), lesson('c', 9), lesson('b', 9)], undefined);
		expect(result.items).toEqual([]);
		expect(result.cursor.cursorMs).toBe(T0 + 9000);
		expect([...result.cursor.atCursor].sort()).toEqual(['b', 'c']);
	});

	it('starts at 0 on an empty brain, so the very first lesson fires', () => {
		const first = pickNewLessons([], undefined);
		expect(first).toEqual({ items: [], cursor: { cursorMs: 0, atCursor: [] } });
		const second = pickNewLessons([lesson('a', 1)], first.cursor);
		expect(topics(second.items)).toEqual(['a']);
	});

	it('emits lessons newer than the cursor, oldest first, and moves the cursor', () => {
		const cursor = { cursorMs: T0 + 5000, atCursor: ['old'] };
		const result = pickNewLessons([lesson('n2', 8), lesson('old', 5), lesson('n1', 6), lesson('older', 2)], cursor);
		expect(topics(result.items)).toEqual(['n1', 'n2']);
		expect(result.cursor).toEqual({ cursorMs: T0 + 8000, atCursor: ['n2'] });
	});

	it('emits nothing twice', () => {
		const list = [lesson('a', 1), lesson('b', 2)];
		const first = pickNewLessons(list, { cursorMs: 0, atCursor: [] });
		expect(topics(first.items)).toEqual(['a', 'b']);
		const second = pickNewLessons(list, first.cursor);
		expect(second.items).toEqual([]);
		expect(second.cursor).toEqual(first.cursor);
	});

	it('emits a lesson that shares the time of the cursor but was not handled yet', () => {
		const cursor = { cursorMs: T0 + 5000, atCursor: ['a'] };
		const result = pickNewLessons([lesson('a', 5), lesson('b', 5)], cursor);
		expect(topics(result.items)).toEqual(['b']);
		expect(result.cursor.cursorMs).toBe(T0 + 5000);
		expect([...result.cursor.atCursor].sort()).toEqual(['a', 'b']);
	});

	it('ignores lessons without a readable time', () => {
		const result = pickNewLessons([{ topic: 'zeitlos' }, lesson('a', 1)], { cursorMs: 0, atCursor: [] });
		expect(topics(result.items)).toEqual(['a']);
	});

	it(`handles at most ${TRIGGER_MAX_ITEMS} lessons per poll and delivers the rest next time`, () => {
		const list = Array.from({ length: TRIGGER_MAX_ITEMS + 10 }, (_, i) => lesson(`t${String(i).padStart(3, '0')}`, i + 1));
		const first = pickNewLessons(list, { cursorMs: 0, atCursor: [] });
		expect(first.items).toHaveLength(TRIGGER_MAX_ITEMS);
		expect(first.items[0].topic).toBe('t000');
		expect(first.cursor.cursorMs).toBe(T0 + TRIGGER_MAX_ITEMS * 1000);
		const second = pickNewLessons(list, first.cursor);
		expect(second.items).toHaveLength(10);
		expect(second.items[0].topic).toBe(`t${String(TRIGGER_MAX_ITEMS).padStart(3, '0')}`);
	});

	it('loses nothing when the cut falls between two lessons with the same time', () => {
		const list = Array.from({ length: TRIGGER_MAX_ITEMS + 5 }, (_, i) => lesson(`t${String(i).padStart(3, '0')}`, 1));
		const first = pickNewLessons(list, { cursorMs: 0, atCursor: [] });
		const second = pickNewLessons(list, first.cursor);
		expect(first.items).toHaveLength(TRIGGER_MAX_ITEMS);
		expect(second.items).toHaveLength(5);
		expect(new Set([...topics(first.items), ...topics(second.items)]).size).toBe(TRIGGER_MAX_ITEMS + 5);
	});

	it('filters by topic prefix and tag without holding the cursor back', () => {
		const list = [lesson('fix:a', 1, { tags: ['auth'] }), lesson('deploy:b', 2, { tags: ['auth'] }), lesson('fix:c', 3)];
		const byPrefix = pickNewLessons(list, { cursorMs: 0, atCursor: [] }, { topicPrefix: 'fix:' });
		expect(topics(byPrefix.items)).toEqual(['fix:a', 'fix:c']);
		const byTag = pickNewLessons(list, { cursorMs: 0, atCursor: [] }, { tag: 'auth' });
		expect(topics(byTag.items)).toEqual(['fix:a', 'deploy:b']);
		expect(byTag.cursor.cursorMs).toBe(T0 + 3000);
		const none = pickNewLessons(list, { cursorMs: 0, atCursor: [] }, { topicPrefix: 'nichts' });
		expect(none.items).toEqual([]);
		expect(none.cursor.cursorMs).toBe(T0 + 3000);
	});

	it('treats empty filter values as no filter', () => {
		const result = pickNewLessons([lesson('a', 1)], { cursorMs: 0, atCursor: [] }, { topicPrefix: '', tag: '' });
		expect(topics(result.items)).toEqual(['a']);
	});
});

describe('GED-03 buildMemoryListRequest', () => {
	it('asks GET /memory?alle=1', () => {
		const request = buildMemoryListRequest({ instanceId: INSTANCE, apiUrl: 'https://api.cachly.dev/' });
		expect(request.method).toBe('GET');
		expect(request.url).toBe(`https://api.cachly.dev/api/v1/instances/${INSTANCE}/memory`);
		expect(request.qs).toEqual({ alle: '1' });
		expect(request.json).toBe(true);
	});
	it('uses the public API when no URL is set', () => {
		expect(buildMemoryListRequest({ instanceId: INSTANCE }).url).toBe(`https://api.cachly.dev/api/v1/instances/${INSTANCE}/memory`);
	});
});
