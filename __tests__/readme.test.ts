// The README is the npm page. Its example workflow must import as it is: known
// node types, parameters the nodes really have, connections between real nodes.

import { describe, expect, it } from 'vitest';

import { Cachly } from '../nodes/Cachly/Cachly.node';
import pkg from '../package.json';
// @ts-expect-error vitest reads the file as text; the n8n lint forbids node:fs here
import readmeText from '../README.md?raw';

const readme = (readmeText as string).replace(/\r\n/g, '\n');

interface WorkflowNode {
	name: string;
	type: string;
	parameters: Record<string, unknown>;
}

const example = (): { nodes: WorkflowNode[]; connections: Record<string, { main: Array<Array<{ node: string }>> }> } => {
	const block = /## Example workflow[\s\S]*?```json\n([\s\S]*?)\n```/.exec(readme)?.[1];
	if (!block) throw new Error('README has no example workflow');
	return JSON.parse(block);
};

describe('README', () => {
	it('has an example workflow that stores a lesson and recalls it', () => {
		const cachly = example().nodes.filter((n) => n.type === `${pkg.name}.cachly`);
		expect(cachly.map((n) => n.parameters.operation)).toEqual(['learn', 'recall']);
	});

	it('uses only parameters the node has', () => {
		const known = new Set(new Cachly().description.properties.map((p) => p.name));
		for (const node of example().nodes.filter((n) => n.type === `${pkg.name}.cachly`)) {
			expect(Object.keys(node.parameters).filter((k) => !known.has(k))).toEqual([]);
		}
	});

	it('connects only nodes that exist', () => {
		const { nodes, connections } = example();
		const names = new Set(nodes.map((n) => n.name));
		for (const [from, out] of Object.entries(connections)) {
			expect(names).toContain(from);
			for (const to of out.main.flat()) expect(names).toContain(to.node);
		}
	});

	it('says where the node runs and what the error messages mean', () => {
		expect(readme).toMatch(/self-hosted n8n/i);
		expect(readme).toContain('## When something fails');
	});

	it('names every sentence the nodes can show, so a search in the README finds it', () => {
		const table = readme.slice(readme.indexOf('## When something fails'));
		for (const words of ['limit of the free plan', 'the Brain is not running', 'did not answer in time', 'not reachable', 'ECONNREFUSED']) {
			expect(table).toContain(words);
		}
	});

	it('has no long dashes', () => {
		expect(readme).not.toMatch(/[–—]/);
	});
});

describe('package.json', () => {
	it('pins a node-cli that n8n accepts for verification (0.23.0 or later)', () => {
		const range = pkg.devDependencies['@n8n/node-cli'];
		const [major, minor] = (/(\d+)\.(\d+)/.exec(range) ?? ['', '0', '0']).slice(1).map(Number);
		expect(major! > 0 || minor! >= 23).toBe(true);
	});
});
