import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class CachlyApi implements ICredentialType {
	name = 'cachlyApi';

	displayName = 'Cachly API';

	icon = {
		light: 'file:../nodes/Cachly/cachly.svg',
		dark: 'file:../nodes/Cachly/cachly.dark.svg',
	} as const;

	documentationUrl = 'https://cachly.dev/docs';

	properties: INodeProperties[] = [
		{
			displayName: 'Instance ID',
			name: 'instanceId',
			type: 'string',
			default: '',
			required: true,
			description: 'ID of your cachly Brain instance (UUID, shown in the dashboard)',
		},
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description: 'cachly API key (starts with cky_), sent as Bearer token',
		},
		{
			displayName: 'API URL',
			name: 'apiUrl',
			type: 'string',
			default: 'https://api.cachly.dev',
			description: 'Only change this for a self-hosted cachly API',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.apiUrl}}',
			url: '=/api/v1/instances/{{$credentials.instanceId}}',
			method: 'GET',
		},
		rules: [
			{
				type: 'responseCode',
				properties: {
					value: 401,
					message: 'cachly did not accept this API key. Create one at https://cachly.dev/setup-ai',
				},
			},
			{
				type: 'responseCode',
				properties: {
					value: 403,
					message: 'This API key belongs to a different Brain. Check the Instance ID.',
				},
			},
			{
				type: 'responseCode',
				properties: {
					value: 404,
					message: 'Brain not found. Check the Instance ID (see https://cachly.dev/instances).',
				},
			},
			{
				type: 'responseCode',
				properties: { value: 400, message: 'The Instance ID is not a valid ID. It is a UUID.' },
			},
		],
	};
}
