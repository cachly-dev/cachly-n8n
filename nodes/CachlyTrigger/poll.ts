import { TRIGGER_MAX_ITEMS } from '../shared/contract';
import type { PollCursor, PollFilter, PollResult, TriggerLesson } from '../shared/contract';

/** Creation time in milliseconds; NaN when neither `erstellt` nor `ts` is readable. */
export function lessonStampMs(lesson: TriggerLesson): number {
	const created = Date.parse(String(lesson.erstellt ?? ''));
	if (!Number.isNaN(created)) return created;
	return Date.parse(String(lesson.ts ?? ''));
}

function passes(lesson: TriggerLesson, filter?: PollFilter): boolean {
	if (filter?.topicPrefix && !lesson.topic.startsWith(filter.topicPrefix)) return false;
	if (filter?.tag && !(Array.isArray(lesson.tags) && lesson.tags.includes(filter.tag))) return false;
	return true;
}

function compareTopics(a: string, b: string): number {
	if (a < b) return -1;
	return a > b ? 1 : 0;
}

export function pickNewLessons(
	lessons: TriggerLesson[],
	cursor: PollCursor | undefined,
	filter?: PollFilter,
): PollResult {
	const stamped = lessons
		.map((lesson) => ({ lesson, stamp: lessonStampMs(lesson) }))
		.filter((entry) => !Number.isNaN(entry.stamp));

	if (!cursor) {
		const newest = stamped.reduce((max, entry) => Math.max(max, entry.stamp), 0);
		return {
			items: [],
			cursor: {
				cursorMs: newest,
				atCursor: stamped.filter((entry) => entry.stamp === newest).map((entry) => entry.lesson.topic),
			},
		};
	}

	const fresh = stamped
		.filter(
			(entry) =>
				entry.stamp > cursor.cursorMs ||
				(entry.stamp === cursor.cursorMs && !cursor.atCursor.includes(entry.lesson.topic)),
		)
		.sort((a, b) => a.stamp - b.stamp || compareTopics(a.lesson.topic, b.lesson.topic))
		.slice(0, TRIGGER_MAX_ITEMS);

	if (fresh.length === 0) return { items: [], cursor };

	const lastStamp = fresh[fresh.length - 1].stamp;
	const atLast = fresh.filter((entry) => entry.stamp === lastStamp).map((entry) => entry.lesson.topic);
	return {
		items: fresh.filter((entry) => passes(entry.lesson, filter)).map((entry) => entry.lesson),
		cursor: {
			cursorMs: lastStamp,
			atCursor: lastStamp === cursor.cursorMs ? [...cursor.atCursor, ...atLast] : atLast,
		},
	};
}
