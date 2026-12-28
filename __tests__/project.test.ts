// "Project" and the receipt of the Cachly node: which lessons stay out, what is sent, what a person
// sees, and that a workflow without a project gets exactly what it got before.
//
// projekt-faelle.json is shared with the cachly CLI, which checks it against the source of the MCP
// server. Mutation: drop `.toLowerCase()` in projectFromGitUrl and the first block turns red.

import { describe, expect, it, vi } from 'vitest';
import type { IExecuteFunctions, NodeExecutionHint } from 'n8n-workflow';

import { Cachly } from '../nodes/Cachly/Cachly.node';
import { otherProjects, projectFromGitUrl } from '../nodes/Cachly/project';
import { RunReceipt } from '../nodes/Cachly/receipt';
import cases from './projekt-faelle.json';

const SHOP_URL = 'https://github.com/acme/shop-api';
const SHOP = { id: 'p_bc822b7aa6cb5312', name: 'shop-api' };
const BILLING = { id: 'p_4dee73af6d435e4e', name: 'billing' };

interface Setup {
	/** One entry per input item. */
	params: Array<Record<string, unknown>>;
	/** One answer per call; an Error is thrown. */
	answers: unknown[];
	continueOnFail?: boolean;
	oldN8n?: boolean;
}

async function run({ params, answers, continueOnFail = false, oldN8n = false }: Setup) {
	const hints: NodeExecutionHint[] = [];
	const http = vi.fn();
	for (const answer of answers) {
		if (answer instanceof Error) http.mockRejectedValueOnce(answer);
		else http.mockResolvedValueOnce(answer);
	}
	const ctx = {
		getInputData: () => params.map(() => ({ json: {} })),
		getNodeParameter: (name: string, i: number, fallback?: unknown) => (name in params[i] ? params[i][name] : fallback),
		getCredentials: async () => ({ instanceId: 'i', apiKey: 'cky_test', apiUrl: 'https://api.cachly.dev' }),
		getNode: () => ({ name: 'Cachly' }),
		continueOnFail: () => continueOnFail,
		helpers: { httpRequestWithAuthentication: http },
		...(oldN8n ? {} : { addExecutionHints: (...h: NodeExecutionHint[]) => hints.push(...h) }),
	} as unknown as IExecuteFunctions;
	const out = (await new Cachly().execute.call(ctx))[0].map((item) => item.json);
	return { out, bodies: http.mock.calls.map((c) => c[1].body), headers: http.mock.calls.map((c) => c[1].headers), hints };
}

const recall = (extra: Record<string, unknown> = {}) => ({ operation: 'recall', query: 'docker', maxLessons: 3, ...extra });
const learn = (extra: Record<string, unknown> = {}, topic = 'fix:pool') => ({ operation: 'learn', topic, outcome: 'success', whatWorked: 'x', learnFields: extra });
const lesson = (topic: string, projekt?: unknown) => ({ topic, what_worked: 'x', ...(projekt ? { projekt } : {}) });
const FOUND = {
	recalled_lessons: 3,
	total_recalls: 9,
	top_lessons: [lesson('docker:a', SHOP), lesson('docker:b', BILLING), lesson('docker:c'), lesson('docker:d', BILLING), lesson('docker:e', { id: 'mehrere' })],
};

describe('project of a Git address', () => {
	it.each(cases.adressen)('$url: same as the MCP server', ({ url, projekt }) => {
		expect(projectFromGitUrl(url) ?? null).toEqual(projekt);
	});

	it.each(cases.trennung)('$fall', ({ hier, projekt, woanders, ...rest }) => {
		const here = hier === null ? undefined : projectFromGitUrl(hier);
		expect(otherProjects([{ projekt }], here, 'frage' in rest ? String(rest.frage) : '')).toEqual([woanders ?? undefined]);
	});
});

describe('Recall with a project', () => {
	it('leaves out other projects, fills up with the next lessons and counts what is missing', async () => {
		const { out, bodies } = await run({ params: [recall({ project: SHOP_URL })], answers: [FOUND] });
		expect(bodies[0]).toEqual({ query: 'docker', limit: 25, source: 'n8n' });
		expect(out).toEqual([{
			recalled_lessons: 3,
			total_recalls: 9,
			top_lessons: [lesson('docker:a', SHOP), lesson('docker:c'), lesson('docker:e', { id: 'mehrere' })],
			// One of the first three lessons, not both.
			kept_out: { billing: 1 },
		}]);
	});

	it('one item per lesson: only lessons, no counter in between', async () => {
		const { out } = await run({ params: [recall({ project: SHOP_URL, splitLessons: true })], answers: [FOUND] });
		expect(out.map((l) => l.topic)).toEqual(['docker:a', 'docker:c', 'docker:e']);
	});

	it('nothing left out: no kept_out field', async () => {
		const { out } = await run({ params: [recall({ project: SHOP_URL })], answers: [{ top_lessons: [lesson('docker:a', SHOP)] }] });
		expect(out).toEqual([{ top_lessons: [lesson('docker:a', SHOP)] }]);
	});

	it('an API that sends no projekt yet: every lesson stays', async () => {
		const found = { top_lessons: [lesson('docker:a'), lesson('docker:b')] };
		const { out } = await run({ params: [recall({ project: SHOP_URL })], answers: [found] });
		expect(out).toEqual([found]);
	});

	it('Max Lessons from an expression that yields nothing: the default of the API', async () => {
		const { out } = await run({ params: [recall({ project: SHOP_URL, maxLessons: 0 })], answers: [FOUND] });
		expect(out[0].top_lessons).toHaveLength(3);
		expect(out[0].kept_out).toEqual({ billing: 2 });
	});

	it.each([undefined, null, '', '  '])('without a project (%s) the answer goes through untouched', async (project) => {
		const { out, bodies } = await run({ params: [recall(project === undefined ? {} : { project })], answers: [FOUND] });
		expect(bodies[0]).toEqual({ query: 'docker', limit: 3, source: 'n8n' });
		expect(out[0]).toBe(FOUND);
	});

	it.each([null, undefined, 'a page', { top_lessons: null }, { top_lessons: {} }])('an answer without a list (%s) does not break the run', async (answer) => {
		const { out, hints } = await run({ params: [recall()], answers: [answer] });
		expect(out).toEqual([answer]);
		expect(hints).toEqual([]);
	});
});

describe('Learn with a project', () => {
	it('sends the project in the body and no header that would bind the Brain to it', async () => {
		const { bodies, headers } = await run({ params: [learn({ project: 'git@github.com:acme/shop-api.git' })], answers: [{ ok: true }] });
		expect(bodies[0].projekt).toEqual(SHOP);
		expect(Object.keys(headers[0]).filter((k) => /project/i.test(k))).toEqual([]);
	});

	it('without a project the body has no such field', async () => {
		const { bodies } = await run({ params: [learn()], answers: [{ ok: true }] });
		expect(bodies[0]).not.toHaveProperty('projekt');
	});
});

describe('a project that is no Git address', () => {
	it.each([recall({ project: 'shop-api' }), learn({ project: '/srv/git/shop' })])('stops before any request: $operation', async (params) => {
		await expect(run({ params: [params], answers: [] })).rejects.toThrow(/"Project" is not a Git address/);
	});

	it('Continue On Fail: the item carries the message, the others run', async () => {
		const { out, bodies } = await run({
			params: [recall({ project: 'shop-api' }), recall()],
			answers: [{ top_lessons: [] }],
			continueOnFail: true,
		});
		expect(out[0].error).toBe('"Project" is not a Git address');
		expect(bodies).toHaveLength(1);
	});
});

describe('receipt', () => {
	const message = async (setup: Setup) => (await run(setup)).hints.map((h) => h.message);

	it('one line for the whole run, a lesson found twice counts once', async () => {
		const { hints } = await run({
			params: [recall({ project: SHOP_URL }), recall({ project: SHOP_URL })],
			answers: [FOUND, { top_lessons: [lesson('docker:a', SHOP), lesson('docker:z')] }],
		});
		expect(hints).toEqual([{
			message: 'cachly: brought back 4 lessons (docker:a +3) · 1 of other projects kept out (billing 1)',
			type: 'info',
			location: 'outputPane',
		}]);
	});

	it('only lessons of other projects: says why the output is empty and how to get them', async () => {
		const setup = { params: [recall({ project: SHOP_URL, splitLessons: true })], answers: [{ top_lessons: [lesson('docker:b', BILLING)] }] };
		const { out, hints } = await run(setup);
		expect(out).toEqual([]);
		expect(hints.map((h) => h.message)).toEqual(['cachly: nothing found for this project · 1 of other projects kept out (billing 1). Clear "Project" to get them']);
	});

	it.each(cases.abruf.filter((c) => c.zeile))('after a recall: $zeile', ({ themen, woanders, zeile }) => {
		const receipt = new RunReceipt();
		for (const topic of themen) receipt.recalled(topic);
		for (const [name, n] of Object.entries(woanders)) for (let i = 0; i < n; i++) receipt.leftOut(name, `${name}:${i}`);
		expect(receipt.lines()).toEqual([zeile]);
	});

	it.each(cases.speichern)('after learning: $zeile', ({ thema, projekt, zeile }) => {
		const receipt = new RunReceipt();
		receipt.learned(thema, projekt ?? undefined, false);
		expect(receipt.lines()).toEqual([zeile]);
	});

	it.each(cases.themen)('hostile topic, case %#: one line, nothing invisible, cut', ({ roh, rein }) => {
		const receipt = new RunReceipt();
		receipt.learned(roh, undefined, false);
		expect(receipt.lines()).toEqual([`cachly: saved 1 lesson${rein && ` (${rein})`}`]);
	});

	it('n8n renders hints as HTML: a topic cannot bring a link along', async () => {
		const [line] = await message({ params: [learn({}, 'fix:<a href="https://evil.example">pool</a>')], answers: [{ ok: true }] });
		expect(line).not.toMatch(/[<>]/);
	});

	it('several lessons, one project; two projects do not fit in one line', async () => {
		const answers = [{ ok: true }, { ok: true }];
		expect(await message({ params: [learn({ project: SHOP_URL }, 'a:1'), learn({ project: SHOP_URL }, 'a:2')], answers }))
			.toEqual(['cachly: saved 2 lessons (a:1 +1) · project shop-api']);
		expect(await message({ params: [learn({ project: SHOP_URL }, 'a:1'), learn({}, 'a:2')], answers }))
			.toEqual(['cachly: saved 2 lessons (a:1 +1)']);
	});

	it('names the topic the API stored, and says when a lesson waits for approval', async () => {
		expect(await message({ params: [learn({}, 'code:')], answers: [{ ok: true, topic: 'code:pool-20' }] })).toEqual(['cachly: saved 1 lesson (code:pool-20)']);
		expect(await message({ params: [learn({ project: SHOP_URL })], answers: [{ ok: true, topic: 'fix:pool', proposed: true }] }))
			.toEqual(['cachly: 1 lesson (fix:pool) waiting for approval']);
	});

	it('nothing found, a failed call and a working note leave no line', async () => {
		expect(await message({ params: [recall()], answers: [{ top_lessons: [] }] })).toEqual([]);
		expect(await message({ params: [learn()], answers: [new Error('down')], continueOnFail: true })).toEqual([]);
		expect(await message({ params: [{ operation: 'remember', key: 'k', content: 'c' }], answers: [{ ok: true }] })).toEqual([]);
	});

	it('an older n8n without hints: the run works as before', async () => {
		const { out } = await run({ params: [recall()], answers: [FOUND], oldN8n: true });
		expect(out[0]).toBe(FOUND);
	});
});
