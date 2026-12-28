import { createHash } from 'crypto';

/**
 * Which Git project a lesson comes from.
 *
 * Since MCP server 0.14.85 a lesson carries the project it was learned in (`projekt {id, name}`), and
 * the AI editors use it to leave out lessons of other projects. A workflow has no project folder, so
 * nothing here guesses one: the user names the Git address, and without it every lesson counts.
 *
 * A small copy of the rules in the MCP server. A lesson is left out only with proof, the stamp of
 * another project. __tests__/projekt-faelle.json holds the cases both have to agree on.
 */
export interface Project {
	id: string;
	name: string;
}

/** The project behind a Git address. Undefined for a path on disk or a bare name. */
export function projectFromGitUrl(gitUrl: string): Project | undefined {
	const url = gitUrl.trim();
	// https://token@host/owner/repo.git and ssh://git@host:22/owner/repo.git, else git@host:owner/repo.git
	const m =
		/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/\s]+@)?([^:/\s]+)(?::\d+)?\/(.+)$/i.exec(url) ??
		/^(?:[^@/\s]+@)?([^:/\s]+):([^/\\].*)$/.exec(url);
	const parts = (m?.[2] ?? '')
		.replace(/\\/g, '/')
		.replace(/\/+$/, '')
		.replace(/\.git$/i, '')
		.split('/')
		.filter(Boolean);
	if (!m || parts.length === 0) return undefined;
	const canonical = `git:${m[1].toLowerCase()}/${parts.join('/').toLowerCase()}`;
	const name = parts[parts.length - 1]
		.replace(/[^a-zA-Z0-9._-]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 48);
	return {
		id: `p_${createHash('sha256').update(canonical).digest('hex').slice(0, 16)}`,
		name: name || 'project',
	};
}

/** For comparing: `Shop_API` and `shop-api` are the same project. */
const norm = (s: string): string =>
	s
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');

/** Equal, or one continues the other: `shop-api` and `shop-api-docs`. */
const near = (a: string, b: string): boolean => a === b || a.startsWith(`${b}-`) || b.startsWith(`${a}-`);

/** Also a shared first word: `shop-api` and `shop-web` are one product. When in doubt yes, and the lesson shows. */
const related = (a: string, b: string): boolean =>
	near(a, b) || (a.split('-')[0] === b.split('-')[0] && a.split('-')[0].length >= 4);

/** The name in a stamp that proves another project. No readable stamp, no proof: undefined. */
function otherName(stamp: unknown, here: Project): string | undefined {
	const s = stamp as { id?: unknown; name?: unknown } | null | undefined;
	// "mehrere": learned in several projects, holds everywhere.
	if (!s || typeof s.id !== 'string' || !s.id || s.id === 'mehrere' || s.id === here.id) return undefined;
	return typeof s.name === 'string' ? s.name : '';
}

/**
 * For each lesson the other project it belongs to, or undefined when it may show. A query that names
 * one of these projects wants its lessons, so then every lesson may show.
 */
export function otherProjects(
	lessons: ReadonlyArray<{ projekt?: unknown }>,
	here: Project | undefined,
	query: string,
): Array<string | undefined> {
	if (!here) return lessons.map(() => undefined);
	const own = norm(here.name);
	const names = lessons.map((lesson) => otherName(lesson.projekt, here));
	const asked = names.some((name) => {
		const n = norm(name ?? '');
		return n.length > 2 && !near(n, own) && `-${norm(query)}-`.includes(`-${n}-`);
	});
	return names.map((name) =>
		asked || name === undefined || related(norm(name), own) ? undefined : name || 'another project',
	);
}
