# AI Agents

Open-source, reusable AI agents built by [AI Studio Uganda](https://aistudio.ug). Each agent follows the [Agentic protocol](https://marketplace.aistudio.ug) and can be deployed standalone or composed into multi-agent systems.

## Agents

| Agent | Description | Status |
|-------|-------------|--------|
| [gmaps-scraper](./gmaps-scraper/) | Google Maps business scraper with email extraction and MX verification | Published |

## How to Use

1. Pick an agent from the table above
2. Follow the README in its folder
3. `npm install && npm start`
4. Send tasks via `POST /task`

## Publishing

All agents include an `agent.yaml` manifest and can be published on the [AI Agent Marketplace](https://marketplace.aistudio.ug).

## License

MIT
