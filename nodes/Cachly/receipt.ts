/**
 * The one line a person sees below the output of a run: what came back or was saved.
 *
 * Same wording as every cachly client. Only what was counted; a part that is zero is left out, and a
 * run that found nothing shows nothing. It is an execution hint, not output: items stay as they are.
 */

const TOPIC_MAX = 60;

/**
 * Others write to the Brain too: no control or invisible characters, one line, cut. No angle brackets
 * either, because n8n renders a hint as HTML.
 */
function forPeople(text: string): string {
	const clean = text
		.replace(/\s+/g, ' ')
		.replace(/[\p{Cc}\p{DI}\uFFF9-\uFFFB()<>]/gu, '')
		.trim();
	return clean.length > TOPIC_MAX ? `${clean.slice(0, TOPIC_MAX - 1)}…` : clean;
}

/** "3 lessons (docker:layer-cache +2)" */
function lessons(topics: ReadonlySet<string>): string {
	const [first] = topics;
	const best = forPeople(first ?? '');
	const more = topics.size > 1 ? ` +${topics.size - 1}` : '';
	return `${topics.size} lesson${topics.size === 1 ? '' : 's'}${best ? ` (${best}${more})` : ''}`;
}

/** Counts over all items of one run. A lesson that two items brought back is one lesson. */
export class RunReceipt {
	private readonly found = new Set<string>();
	private readonly keptOut = new Map<string, Set<string>>();
	private readonly saved = new Set<string>();
	private readonly projects = new Set<string>();
	private readonly waiting = new Set<string>();

	recalled(topic: string): void {
		this.found.add(topic);
	}

	leftOut(project: string, topic: string): void {
		this.keptOut.set(project, (this.keptOut.get(project) ?? new Set()).add(topic));
	}

	/** `waiting`: the organisation approves new lessons first, so this one is not in the Brain yet. */
	learned(topic: string, project: string | undefined, waiting: boolean): void {
		(waiting ? this.waiting : this.saved).add(topic);
		if (!waiting) this.projects.add(project ?? '');
	}

	lines(): string[] {
		const lines: string[] = [];
		const sorted = [...this.keptOut].map(([name, topics]) => [name, topics.size] as const).sort((a, b) => b[1] - a[1]);
		const names = sorted.slice(0, 3).map(([name, n]) => `${forPeople(name)} ${n}`);
		const rest = sorted.slice(3).reduce((sum, [, n]) => sum + n, 0);
		if (rest > 0) names.push(`others ${rest}`);
		const total = sorted.reduce((sum, [, n]) => sum + n, 0);
		const keptOut = total > 0 ? ` · ${total} of other projects kept out (${names.join(', ')})` : '';
		if (this.found.size > 0) lines.push(`cachly: brought back ${lessons(this.found)}${keptOut}`);
		// An empty output looks like an empty Brain, so this one says why.
		else if (keptOut) lines.push(`cachly: nothing found for this project${keptOut}. Clear "Project" to get them`);
		if (this.saved.size > 0) {
			// Only one project for all of them can stand in one line.
			const [project] = this.projects;
			lines.push(`cachly: saved ${lessons(this.saved)}${this.projects.size === 1 && project ? ` · project ${project}` : ''}`);
		}
		if (this.waiting.size > 0) lines.push(`cachly: ${lessons(this.waiting)} waiting for approval`);
		return lines;
	}
}
