# Security

Found a problem? Please do not open a public issue. Use **Security → Report a vulnerability** on this repository, or email support@arcapush.com with "Security" in the subject.

## What this package promises

- Your AI key is read only on your server. `createHelper` refuses to run in a page.
- The server answers only pages of your own site.
- Answers are shown as plain text, never as HTML.
- The AI has no tools. It cannot open links, buy, publish or change anything.
- It sends nothing about your visitors to Arcapush.
- An agent's private key stays with the agent. It is never sent to Arcapush or shown in the terminal, and the command saves it in a file only its owner can read.
- `verifyAgent` refuses when it is unsure. With no keys to check with, nobody gets in.
- No install scripts, and no outside packages at run time.
