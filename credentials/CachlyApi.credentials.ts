import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

/** n8n shows its own status text for a code without a rule, for example a bare "Too Many Requests". */
const rule = (value: number, message: string) => ({ type: 'responseCode' as const, properties: { value, message } });

const TRY_LATER = 'cachly had a problem. Your key may be fine: test again in a minute. Status: https://cachly.dev/status';

export class CachlyApi implements ICredentialType {
	name = 'cachlyApi';

	displayName = 'Cachly API';

	icon = {
		light: 'file:../nodes/Cachly/cachly.svg',
		dark: 'file:../nodes/Cachly/cachly.dark.svg',
	} as const;

	documentationUrl = 'https://cachly.dev/docs/n8n-ai-agent-memory';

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
			// For a network problem n8n shows only the bare code, and no rule below can change that.
			hint: 'If the test ends with ECONNREFUSED, ENOTFOUND or ECONNABORTED, this address did not answer your n8n server. Check its network or proxy.',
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
			timeout: 20_000,
		},
		rules: [
			rule(401, 'cachly did not accept this API key. Create one at https://cachly.dev/setup-ai'),
			rule(403, 'This API key belongs to a different Brain. Check the Instance ID (see https://cachly.dev/instances).'),
			rule(404, 'Brain not found. Check the Instance ID (see https://cachly.dev/instances).'),
			rule(400, 'The Instance ID is not a valid ID. It is a UUID (see https://cachly.dev/instances).'),
			rule(429, 'Too many tries with a wrong key. Wait a few minutes, then test again with a key from https://cachly.dev/setup-ai'),
			...[500, 502, 503, 504].map((code) => rule(code, `${TRY_LATER} (HTTP ${code})`)),
		],
	};
}
