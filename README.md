# n8n-nodes-cachly

**Explain it once. Every AI knows it.** Your n8n workflows can read and write the same shared team memory that your AI coding tools use.

n8n community node for the [cachly](https://cachly.dev) AI Brain. It stores lessons, looks them up again and keeps short working notes. It can also be used as a tool by an AI agent in n8n. A lesson written here is found by Claude Code, Cursor, Copilot or JetBrains through the [cachly MCP server](https://www.npmjs.com/package/@cachly-dev/mcp-server), and the other way round.

Get an instance ID and API key: [cachly.dev/setup-ai](https://cachly.dev/setup-ai). There is a free plan.

Hosted in the EU ([what leaves your machine](https://cachly.dev/docs/eu-hosted-mcp-memory-server)). By default, no generative AI model reads or rewrites your lessons. A small ranking model in the EU only scores them.

Three nodes: **Cachly** (actions and tool), **Cachly Memory** (memory for the AI Agent node) and **Cachly Trigger** (starts a workflow on a new lesson).

## Install

On self-hosted n8n: Settings, Community Nodes, Install, then enter `@cachly-dev/n8n-nodes-cachly`. (n8n Cloud only offers verified community nodes.)

To let an AI Agent use the node as a tool, start n8n with `N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true`.

## Credentials

Create a credential of type "Cachly API":

| Field | Meaning |
| --- | --- |
| Instance ID | ID (UUID) of your Brain instance, shown in the cachly dashboard |
| API Key | cachly API key (`cky_...`), sent as `Authorization: Bearer <key>` |
| API URL | Default `https://api.cachly.dev`. Only change it for a self-hosted API. |

The credential test calls `GET /api/v1/instances/<Instance ID>`.

## Example workflow

Stores one lesson and recalls it. In n8n: copy the block, click into an empty workflow and paste. Then open both cachly nodes, choose your "Cachly API" credential and run it.

```json
{
  "nodes": [
    {
      "id": "8f1c0a52-6b0e-4d2a-9c57-0d6f3b1a7e01",
      "name": "Start",
      "type": "n8n-nodes-base.manualTrigger",
      "typeVersion": 1,
      "position": [0, 0],
      "parameters": {}
    },
    {
      "id": "8f1c0a52-6b0e-4d2a-9c57-0d6f3b1a7e02",
      "name": "Store lesson",
      "type": "@cachly-dev/n8n-nodes-cachly.cachly",
      "typeVersion": 1,
      "position": [240, 0],
      "parameters": {
        "operation": "learn",
        "topic": "n8n:invoices:duplicate-check",
        "outcome": "success",
        "whatWorked": "Check the invoice number against the last 30 days before booking."
      }
    },
    {
      "id": "8f1c0a52-6b0e-4d2a-9c57-0d6f3b1a7e03",
      "name": "Recall lesson",
      "type": "@cachly-dev/n8n-nodes-cachly.cachly",
      "typeVersion": 1,
      "position": [480, 0],
      "parameters": {
        "operation": "recall",
        "query": "invoice duplicate check",
        "maxLessons": 3
      }
    }
  ],
  "connections": {
    "Start": { "main": [[{ "node": "Store lesson", "type": "main", "index": 0 }]] },
    "Store lesson": { "main": [[{ "node": "Recall lesson", "type": "main", "index": 0 }]] }
  }
}
```

The second node returns the lesson in `top_lessons`.

## Operations

| Operation | Like MCP tool | REST call |
| --- | --- | --- |
| Learn | `learn_from_attempts` | `POST /api/v1/instances/{id}/learn` |
| Recall | `smart_recall` (reduced, see below) | `POST /api/v1/instances/{id}/recall` |
| Remember Context | `remember_context` | `POST /api/v1/instances/{id}/context` |

Fields:

- **Learn**: `topic`, `outcome` (success, partial, failure), `what_worked` (required unless the outcome is failure), optional `what_failed`, `context`, `severity`, `tags`, `commands`, `file_paths`, `author`, `project`. Put the key fact first in `what_worked`: only the first characters appear in briefings.
- **Recall**: `query` (words), `limit` (1 to 25, API default 8), optional `project`. The REST endpoint filters by words. It does not run the semantic search of the MCP tool `smart_recall`. Each recall counts against the monthly recall quota of your plan.
- **Remember Context**: `key`, `content` (cut after 4096 characters), `ttl` in seconds (default 86400, values above 7 days fall back to 24 hours). The note is stored as `cachly:ctx:wip:<key>`. The REST endpoint always uses the category `wip`; the MCP tool allows other categories.

The API redacts secrets in lessons sent to `/learn` and flags suspicious instructions.

### One Brain, several projects

A workflow has no project folder, so by default **Recall** returns lessons of every project and **Learn** stores a lesson that shows everywhere. Give the node the Git address you clone from (`https://github.com/acme/shop-api`) to change that:

- **Recall** then leaves out lessons that were learned in another Git project, as your AI editors do. Lessons without a project, and lessons learned in several projects, still show. So does another project that your query names. The answer gets a field `kept_out` with the number per project, only if something was left out.
- **Learn** (Additional Fields, Project) stores where the lesson comes from. Your AI editors then leave it out in other projects.

### What you see

After a run the output panel shows one line, for example:

```
cachly: brought back 3 lessons (docker:layer-cache +2) · 2 of other projects kept out (billing 2)
cachly: saved 1 lesson (docker:layer-cache) · project shop-api
```

It counts the whole run. The line is a hint for you, the output items do not change. A run that finds nothing shows no line, unless only lessons of other projects matched: then it says so.

## Cachly Memory (memory for the AI Agent)

Plug it into the **Memory** slot of the AI Agent node. Before every answer the agent receives the lessons from your brain that match the question. The lessons arrive as background knowledge, not as instructions.

Requires n8n 2.16 or newer. The node **Cachly** keeps working on older versions. On n8n before 2.16 the memory node reports "Cachly Memory needs n8n 2.16 or newer" when it is plugged in.

| Field | Default | Meaning |
| --- | --- | --- |
| Recall Query | `{{ $json.chatInput }}` | The question the lessons are looked up for. Empty: no lookup. |
| Session ID | `{{ $json.sessionId }}` | Same ID, same chat history. |
| Max Lessons | 5 | 1 to 25 lessons per answer |
| Lesson Budget (Tokens) | 600 | Size limit of the lesson text |
| Context Window Length | 10 | Past question and answer pairs the agent sees. 0 keeps no chat history. |
| Learn Mode | Off | Off: the brain is only read. On: one lesson is written after each run, topic from the question. |
| Topic Prefix | `n8n:agent` | Start of the topic in learn mode |

Limits:

- Each agent answer with a question costs 1 recall of the recall quota of your plan.
- The chat history lives in the n8n process: it is gone after a restart and is not shared between workers in queue mode (same as n8n's own Simple Memory). At most 100 messages per session and 500 sessions.
- Learn mode is off by default. When on, every run adds one lesson to the brain.
- It looks in the lessons of every project. For one project only, give the agent the node Cachly as a tool with **Project** set.
- If the API fails (for example the quota is used up), the agent answers without lessons. The node shows a warning, and the n8n log has it too.

**Memory or tool?** Use Cachly Memory when the agent should always see matching lessons without asking. Use the node Cachly as a tool when the agent should decide itself when to look up or store something.

## Cachly Trigger (new lesson)

Starts a workflow when a new lesson appears in the brain. The node checks on the poll interval you set. We recommend every 5 minutes or less often, because each check reads the whole lesson list.

- Only team-wide lessons are reported.
- At most 50 lessons per check. The rest follows at the next check.
- The first check reports nothing. It only notes where the brain stands.
- Filters: topic prefix and tag. A filter never holds back the position, so filtered-out lessons are not reported later.
- A test run (Execute step) shows the newest lesson.
- A lesson learned in a Git project carries it in `projekt.name`. Put an IF node behind the trigger to react to one project only.
- From 3000 listed lessons on, the node stops with an error, because new lessons could be cut off from the list.
- It polls. It is not an instant trigger: the API does not push new lessons.

Tested in a real n8n 2.49.9 run against a test brain.

## When something fails

| You see | What to do |
| --- | --- |
| cachly does not know this API key / this API key was removed / has expired | Create a key at [cachly.dev/setup-ai](https://cachly.dev/setup-ai) and paste it into the credential |
| this API key belongs to a different Brain / Brain not found | Check the Instance ID in the credential ([cachly.dev/instances](https://cachly.dev/instances)) |
| the access of this key has ended | Reading still works. Create a new key to write again |
| this API key can only read | Use a key with write access |
| the limit of the free plan is reached / limit reached | See the plans at [cachly.dev/pricing](https://cachly.dev/pricing). Existing lessons stay readable |
| the Brain is not running | Start it at [cachly.dev/instances](https://cachly.dev/instances), then run the workflow again |
| cachly did not answer in time | A request gives up after 20 seconds. Run the workflow again in a minute ([status](https://cachly.dev/status)) |
| the API is not reachable, or the credential test shows ECONNREFUSED, ENOTFOUND or ECONNABORTED | Check the API URL in the credential and the network of your n8n server |
| The AI Agent does not offer Cachly as a tool | Start n8n with `N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true` |
| Cachly Memory needs n8n 2.16 or newer | Update n8n, or use the node Cachly |
| The agent answers without lessons | The Cachly Memory node shows a warning below its output, on newer n8n versions. The n8n log has the same line, it starts with `Cachly Memory:` |

## Development

```
npm ci --ignore-scripts   # n8n-workflow pulls a native module that is not needed here
npm test
npm run lint
npm run build
```

## Licence

MIT. The package layout follows the n8n community node starter. The structure was inspired by the MIT-licensed postiz-n8n; no code from Postiz itself is used.
