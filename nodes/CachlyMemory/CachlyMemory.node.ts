import type { ISupplyDataFunctions, INodeType, INodeTypeDescription, SupplyData } from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import type { CachlyCredentials } from '../Cachly/request';
import { getSessionHistory } from './history';
import { CachlyChatMemory } from './memory';

export class CachlyMemory implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Cachly Memory',
		name: 'cachlyMemory',
		icon: { light: 'file:cachly.svg', dark: 'file:cachly.dark.svg' },
		group: ['transform'],
		version: [1],
		subtitle: 'Lessons for the agent',
		description: 'Gives an AI Agent the matching lessons from your cachly AI Brain before every answer',
		defaults: {
			name: 'Cachly Memory',
		},
		codex: {
			categories: ['AI'],
			subcategories: {
				AI: ['Memory'],
			},
		},
		inputs: [],
		outputs: [NodeConnectionTypes.AiMemory],
		outputNames: ['Memory'],
		credentials: [
			{
				name: 'cachlyApi',
				required: true,
			},
		],
		properties: [
			{
				displayName:
					'Before each answer the agent gets the lessons from your brain that match the question. Each answer costs 1 recall of your monthly quota. Needs n8n 2.16 or newer.',
				name: 'notice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Recall Query',
				name: 'recallQuery',
				type: 'string',
				default: '={{ $json.chatInput }}',
				description:
					'The question the lessons are looked up for. The default works behind a Chat Trigger. Empty: no lesson lookup.',
			},
			{
				displayName: 'Session ID',
				name: 'sessionId',
				type: 'string',
				default: '={{ $json.sessionId }}',
				description:
					'Conversations with the same ID share one chat history. The history lives in the n8n process and is gone after a restart.',
			},
			{
				displayName: 'Max Lessons',
				name: 'maxLessons',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 25 },
				default: 5,
				description: 'How many lessons at most are looked up per answer',
			},
			{
				displayName: 'Lesson Budget (Tokens)',
				name: 'budgetTokens',
				type: 'number',
				typeOptions: { minValue: 0 },
				default: 600,
				description: 'Upper limit for the size of the lesson text sent to the agent. 0 returns no lesson text.',
			},
			{
				displayName: 'Context Window Length',
				name: 'windowSize',
				type: 'number',
				typeOptions: { minValue: 0 },
				default: 10,
				description: 'How many past question and answer pairs the agent sees. 0 keeps no chat history.',
			},
			{
				displayName: 'Learn Mode',
				name: 'learnMode',
				type: 'options',
				default: 'off',
				options: [
					{
						name: 'Off',
						value: 'off',
						description: 'The brain is only read, never written',
					},
					{
						name: 'Store Each Run as a Lesson',
						value: 'lesson',
						description: 'After every run one lesson is written: topic from the question, answer as what worked',
					},
				],
				description: 'Whether finished agent runs are written back to the brain',
			},
			{
				displayName: 'Topic Prefix',
				name: 'topicPrefix',
				type: 'string',
				default: 'n8n:agent',
				description: 'Start of the lesson topic in learn mode',
				displayOptions: { show: { learnMode: ['lesson'] } },
			},
		],
	};

	async supplyData(this: ISupplyDataFunctions, itemIndex: number): Promise<SupplyData> {
		let supplyMemory: typeof import('@n8n/ai-node-sdk').supplyMemory;
		try {
			({ supplyMemory } = await import('@n8n/ai-node-sdk'));
		} catch (error) {
			throw new NodeOperationError(this.getNode(), 'Cachly Memory needs n8n 2.16 or newer', {
				itemIndex,
				description: error instanceof Error ? error.message : undefined,
			});
		}

		const credentials = (await this.getCredentials('cachlyApi')) as unknown as CachlyCredentials;
		const sessionId = String(this.getNodeParameter('sessionId', itemIndex, '') ?? '');
		const history = getSessionHistory(`${this.getWorkflow().id}:${sessionId}`);

		const memory = new CachlyChatMemory(
			(options) => this.helpers.httpRequestWithAuthentication.call(this, 'cachlyApi', options),
			{
				credentials: { instanceId: credentials.instanceId, apiUrl: credentials.apiUrl },
				query: String(this.getNodeParameter('recallQuery', itemIndex, '') ?? ''),
				maxLessons: this.getNodeParameter('maxLessons', itemIndex, 5) as number,
				budgetTokens: this.getNodeParameter('budgetTokens', itemIndex, 600) as number,
				windowSize: this.getNodeParameter('windowSize', itemIndex, 10) as number,
				learnMode: this.getNodeParameter('learnMode', itemIndex, 'off') as 'off' | 'lesson',
				topicPrefix: String(this.getNodeParameter('topicPrefix', itemIndex, 'n8n:agent')),
			},
			history,
			(message) => {
				this.logger.warn(message);
				// The log belongs to the server. Whoever builds the workflow sees this line below the output.
				// n8n renders a hint as HTML, and older versions have none.
				this.addExecutionHints?.({ message: message.replace(/[<>]/g, ''), type: 'warning', location: 'outputPane' });
			},
		);

		return supplyMemory(this, memory);
	}
}
