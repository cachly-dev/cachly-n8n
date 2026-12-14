import type { IDataObject, IPollFunctions, INodeExecutionData, INodeType, INodeTypeDescription } from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { explainError } from '../Cachly/errors';
import { buildMemoryListRequest } from '../Cachly/request';
import type { CachlyCredentials } from '../Cachly/request';
import { TRIGGER_LIST_CAP } from '../shared/contract';
import type { PollCursor, PollFilter, TriggerLesson } from '../shared/contract';
import { lessonStampMs, pickNewLessons } from './poll';

export class CachlyTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Cachly Trigger',
		name: 'cachlyTrigger',
		icon: { light: 'file:cachly.svg', dark: 'file:cachly.dark.svg' },
		group: ['trigger'],
		version: [1],
		description: 'Starts a workflow when a new team-wide lesson appears in your cachly AI Brain',
		subtitle: 'New lesson',
		defaults: {
			name: 'Cachly Trigger',
		},
		polling: true,
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'cachlyApi',
				required: true,
			},
		],
		properties: [
			{
				displayName:
					'Checks the brain on the poll interval you set (every 5 minutes or less often is recommended) and reports team-wide lessons only, at most 50 per check. The first check reports nothing.',
				name: 'notice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				options: [
					{
						displayName: 'Tag',
						name: 'tag',
						type: 'string',
						default: '',
						description: 'Only report lessons that carry this tag',
					},
					{
						displayName: 'Topic Prefix',
						name: 'topicPrefix',
						type: 'string',
						default: '',
						placeholder: 'fix:',
						description: 'Only report lessons whose topic starts with this text',
					},
				],
			},
		],
	};

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const credentials = (await this.getCredentials('cachlyApi')) as unknown as CachlyCredentials;
		let response: { top_lessons?: TriggerLesson[] | null } | null;
		try {
			response = (await this.helpers.httpRequestWithAuthentication.call(
				this,
				'cachlyApi',
				buildMemoryListRequest({ instanceId: credentials.instanceId, apiUrl: credentials.apiUrl }),
			)) as { top_lessons?: TriggerLesson[] | null } | null;
		} catch (error) {
			const problem = explainError(error);
			if (!problem) throw new NodeOperationError(this.getNode(), error as Error);
			throw new NodeOperationError(this.getNode(), problem.message, {
				description: problem.description,
			});
		}
		const lessons = response?.top_lessons ?? [];

		if (lessons.length >= TRIGGER_LIST_CAP) {
			throw new NodeOperationError(
				this.getNode(),
				`The brain lists ${lessons.length} lessons; the API lists at most ${TRIGGER_LIST_CAP}. New lessons could be missing, so the trigger stops.`,
			);
		}

		if (this.getMode() === 'manual') {
			let newest: TriggerLesson | undefined;
			for (const lesson of lessons) {
				const stamp = lessonStampMs(lesson);
				if (Number.isNaN(stamp)) continue;
				if (!newest || stamp > lessonStampMs(newest)) newest = lesson;
			}
			return newest ? [[{ json: newest as IDataObject }]] : null;
		}

		const staticData = this.getWorkflowStaticData('node') as { cursor?: PollCursor };
		const filter = this.getNodeParameter('filters', {}) as PollFilter;
		const result = pickNewLessons(lessons, staticData.cursor, filter);
		staticData.cursor = result.cursor;
		if (result.items.length === 0) return null;
		return [result.items.map((lesson) => ({ json: lesson as IDataObject }))];
	}
}
