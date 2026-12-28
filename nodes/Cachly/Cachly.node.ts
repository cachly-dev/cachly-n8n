import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { explainError } from './errors';
import { otherProjects, projectFromGitUrl } from './project';
import type { Project } from './project';
import { RunReceipt } from './receipt';
import { buildRequest, splitList } from './request';
import type { CachlyCredentials, CachlyOperation } from './request';

/** The most lessons the API returns for one recall. */
const RECALL_MAX = 25;

export class Cachly implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Cachly',
		name: 'cachly',
		icon: { light: 'file:cachly.svg', dark: 'file:cachly.dark.svg' },
		group: ['input'],
		version: [1],
		subtitle: '={{$parameter["operation"]}}',
		description: 'Store and recall lessons in your cachly AI Brain',
		defaults: {
			name: 'Cachly',
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [
			{
				name: 'cachlyApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'recall',
				options: [
					{
						name: 'Learn',
						value: 'learn',
						action: 'Store a lesson in the brain',
						description: 'Store a lesson (what worked, what failed) so later runs can find it',
					},
					{
						name: 'Recall',
						value: 'recall',
						action: 'Recall lessons from the brain',
						description: 'Look up stored lessons that match a topic or question',
					},
					{
						name: 'Remember Context',
						value: 'remember',
						action: 'Store a working note',
						description: 'Store a short working note under a key (expires after a time)',
					},
				],
			},

			// Learn
			{
				displayName: 'Topic',
				name: 'topic',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'fix:auth-jwt-clock-skew',
				description: 'Short name of the lesson, ideally category:keyword',
				displayOptions: { show: { operation: ['learn'] } },
			},
			{
				displayName: 'Outcome',
				name: 'outcome',
				type: 'options',
				default: 'success',
				required: true,
				options: [
					{ name: 'Success', value: 'success' },
					{ name: 'Partial', value: 'partial' },
					{ name: 'Failure', value: 'failure' },
				],
				description: 'How the attempt ended',
				displayOptions: { show: { operation: ['learn'] } },
			},
			{
				displayName: 'What Worked',
				name: 'whatWorked',
				type: 'string',
				typeOptions: { rows: 4 },
				default: '',
				description:
					'What solved the problem. Required for Success and Partial. Put the key fact first: only the first characters show up in briefings.',
				displayOptions: { show: { operation: ['learn'] } },
			},
			{
				displayName: 'Additional Fields',
				name: 'learnFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: { show: { operation: ['learn'] } },
				options: [
					{
						displayName: 'Author',
						name: 'author',
						type: 'string',
						default: '',
						description: 'Who wrote the lesson',
					},
					{
						displayName: 'Commands',
						name: 'commands',
						type: 'string',
						default: '',
						description: 'Comma-separated list of commands that were used',
					},
					{
						displayName: 'Context',
						name: 'context',
						type: 'string',
						typeOptions: { rows: 3 },
						default: '',
						description: 'Background to the lesson',
					},
					{
						displayName: 'File Paths',
						name: 'filePaths',
						type: 'string',
						default: '',
						description: 'Comma-separated list of files the lesson is about',
					},
					{
						displayName: 'Project',
						name: 'project',
						type: 'string',
						default: '',
						placeholder: 'https://github.com/acme/shop-api',
						description:
							'Git address of the project the lesson comes from. AI editors then show the lesson only in this project. Empty: it shows in every project.',
					},
					{
						displayName: 'Severity',
						name: 'severity',
						type: 'options',
						default: 'major',
						options: [
							{ name: 'Critical', value: 'critical' },
							{ name: 'Major', value: 'major' },
							{ name: 'Minor', value: 'minor' },
						],
						description: 'How much the lesson matters',
					},
					{
						displayName: 'Tags',
						name: 'tags',
						type: 'string',
						default: '',
						description: 'Comma-separated list of tags',
					},
					{
						displayName: 'What Failed',
						name: 'whatFailed',
						type: 'string',
						typeOptions: { rows: 3 },
						default: '',
						description: 'What did not work, so nobody tries it again',
					},
				],
			},

			// Recall
			{
				displayName: 'Query',
				name: 'query',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'login redirect loop after OAuth callback',
				description:
					'Words to look for in the stored lessons. The REST endpoint filters by words, it does not do the semantic search of the MCP tool smart_recall.',
				displayOptions: { show: { operation: ['recall'] } },
			},
			{
				displayName: 'Max Lessons',
				name: 'maxLessons',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 25 },
				default: 8,
				description: 'Number of lessons to ask for (the API default is 8, the maximum 25)',
				displayOptions: { show: { operation: ['recall'] } },
			},
			{
				displayName: 'One Item per Lesson',
				name: 'splitLessons',
				type: 'boolean',
				default: false,
				description:
					'Whether to return each lesson as its own item instead of one item with the whole answer',
				displayOptions: { show: { operation: ['recall'] } },
			},
			{
				displayName: 'Project',
				name: 'project',
				type: 'string',
				default: '',
				placeholder: 'https://github.com/acme/shop-api',
				description:
					'Git address of the project this workflow works for. Lessons learned in another project are left out. Empty: lessons of every project.',
				displayOptions: { show: { operation: ['recall'] } },
			},

			// Remember context
			{
				displayName: 'Key',
				name: 'key',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'auth.ts',
				description:
					'Name of the note. Colons are replaced by underscores. The note is stored under cachly:ctx:wip:KEY.',
				displayOptions: { show: { operation: ['remember'] } },
			},
			{
				displayName: 'Content',
				name: 'content',
				type: 'string',
				typeOptions: { rows: 4 },
				default: '',
				required: true,
				description: 'The note itself. The API cuts it after 4096 characters.',
				displayOptions: { show: { operation: ['remember'] } },
			},
			{
				displayName: 'Expires After (Seconds)',
				name: 'ttl',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 604800 },
				default: 86400,
				description:
					'How long the note is kept. Values above 7 days (604800) or below 1 fall back to 24 hours.',
				displayOptions: { show: { operation: ['remember'] } },
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const receipt = new RunReceipt();

		for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
			try {
				const operation = this.getNodeParameter('operation', itemIndex) as CachlyOperation;
				const credentials = (await this.getCredentials(
					'cachlyApi',
					itemIndex,
				)) as unknown as CachlyCredentials;

				const extra =
					operation === 'learn' ? (this.getNodeParameter('learnFields', itemIndex, {}) as IDataObject) : {};
				// An expression can also yield nothing.
				const gitUrl = String(
					(operation === 'recall' ? this.getNodeParameter('project', itemIndex, '') : extra.project) ?? '',
				);
				let project: Project | undefined;
				if (gitUrl.trim() !== '') {
					project = projectFromGitUrl(gitUrl);
					if (!project) {
						throw new NodeOperationError(this.getNode(), '"Project" is not a Git address', {
							itemIndex,
							description: 'Use the address you clone from, for example https://github.com/acme/shop-api',
						});
					}
				}

				let body: IDataObject;
				let maxLessons = 0;
				if (operation === 'learn') {
					const outcome = this.getNodeParameter('outcome', itemIndex) as string;
					const whatWorked = this.getNodeParameter('whatWorked', itemIndex, '') as string;
					if (outcome !== 'failure' && whatWorked.trim() === '') {
						throw new NodeOperationError(
							this.getNode(),
							`"What Worked" is required for outcome ${outcome}`,
							{ itemIndex },
						);
					}
					body = {
						topic: this.getNodeParameter('topic', itemIndex) as string,
						outcome,
						what_worked: whatWorked,
						source: 'n8n',
					};
					if (extra.whatFailed) body.what_failed = extra.whatFailed as string;
					if (extra.context) body.context = extra.context as string;
					if (extra.severity) body.severity = extra.severity as string;
					if (extra.author) body.author = extra.author as string;
					if (extra.tags) body.tags = splitList(extra.tags as string);
					if (extra.commands) body.commands = splitList(extra.commands as string);
					if (extra.filePaths) body.file_paths = splitList(extra.filePaths as string);
					if (project) body.projekt = { ...project };
				} else if (operation === 'recall') {
					const limit = this.getNodeParameter('maxLessons', itemIndex, 8) as number;
					maxLessons = Math.max(1, Number(limit) || 8);
					body = {
						query: this.getNodeParameter('query', itemIndex) as string,
						// With a project some lessons drop out below, and the next ones move up.
						limit: project ? RECALL_MAX : limit,
						source: 'n8n',
					};
				} else {
					body = {
						key: this.getNodeParameter('key', itemIndex) as string,
						content: this.getNodeParameter('content', itemIndex) as string,
						ttl: this.getNodeParameter('ttl', itemIndex, 86400) as number,
					};
				}

				const response = (await this.helpers.httpRequestWithAuthentication.call(
					this,
					'cachlyApi',
					buildRequest(operation, credentials, body),
				)) as IDataObject;

				if (operation === 'recall') {
					const found = Array.isArray(response?.top_lessons) ? (response.top_lessons as IDataObject[]) : [];
					const other = otherProjects(found, project, body.query as string);
					let lessons = found;
					let answer = response;
					if (project) {
						lessons = found.filter((_, i) => other[i] === undefined).slice(0, maxLessons);
						answer = { ...response, top_lessons: lessons };
						// What would have been in this list without the project.
						const keptOut = new Map<string, number>();
						other.slice(0, maxLessons).forEach((name, i) => {
							if (name === undefined) return;
							keptOut.set(name, (keptOut.get(name) ?? 0) + 1);
							receipt.leftOut(name, String(found[i].topic ?? ''));
						});
						if (keptOut.size > 0) answer.kept_out = Object.fromEntries(keptOut);
					}
					for (const lesson of lessons) receipt.recalled(String(lesson.topic ?? ''));

					if (this.getNodeParameter('splitLessons', itemIndex, false)) {
						for (const lesson of lessons) {
							returnData.push({ json: lesson, pairedItem: { item: itemIndex } });
						}
					} else {
						returnData.push({ json: answer, pairedItem: { item: itemIndex } });
					}
				} else {
					if (operation === 'learn') {
						receipt.learned(String(response?.topic ?? body.topic), project?.name, response?.proposed === true);
					}
					returnData.push({ json: response, pairedItem: { item: itemIndex } });
				}
			} catch (error) {
				const problem = explainError(error);
				if (this.continueOnFail()) {
					returnData.push({
						json: problem
							? { error: problem.message, description: problem.description }
							: { error: (error as Error).message },
						pairedItem: { item: itemIndex },
					});
					continue;
				}
				if (problem) {
					throw new NodeOperationError(this.getNode(), problem.message, {
						itemIndex,
						description: problem.description,
					});
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex });
			}
		}

		// Older n8n versions have no hints; the run works without them.
		for (const message of receipt.lines()) {
			this.addExecutionHints?.({ message, type: 'info', location: 'outputPane' });
		}
		return [returnData];
	}
}
