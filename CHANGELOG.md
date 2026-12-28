# Changelog

## 0.2.1

- Slow and mobile connections: the command waits longer to connect, and reading is tried again when a connection drops
- When Arcapush does not answer, the message says why

## 0.2.0

- **For AI agents:** `/agent` registers an agent on Arcapush with its own key, prepares listings for its owner, and shows other websites who stands behind it. In a terminal: `npx @blindspotlab/arcapush-agents agent --help`
- **For websites:** `/verify` checks a visiting agent's pass
- Both are a beta. Nobody outside BlindspotLab has reviewed them yet

## 0.1.1

- `npx @blindspotlab/arcapush-agents --version` shows the version instead of an error
- The first release made without any npm token

## 0.1.0

The first release: a helper for your own site that answers from your Arcapush listing.

- A setup command that adds one file, after you say yes
- Works without AI. Claude, OpenAI or your own AI can be added
- Next.js, and any server that speaks Request and Response
