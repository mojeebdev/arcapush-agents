# Releasing

Nothing reaches npm until a maintainer approves it there with two-factor.

## The first release only

npm can trust a workflow only after the package exists, so the first one needs a short-lived token.

1. On npmjs.com: **Access Tokens → Generate New Token → Granular**. Let it stage packages for the `@blindspotlab` scope only, not publish, and expire in 1 day.
2. On GitHub: this repository's **Settings → Secrets and variables → Actions → New repository secret**. Name it `NPM_STAGE_TOKEN` and paste the token there. Never paste it in a chat or a file.
3. Remove `"private": true` from `package.json` in a pull request, and merge it.
4. **Actions → Publish to npm → Run workflow**.
5. On npmjs.com, open the staged package, look at its files, and approve it.
6. Delete the GitHub secret and the npm token.
7. On npmjs.com, in the package's **Settings → Trusted publishing**, add GitHub: `mojeebdev/arcapush-agents`, workflow `publish.yml`, allowed to stage only.

## Every release after that

1. A pull request with the new version in `package.json` and `package-lock.json`, and a section in `CHANGELOG.md`.
2. Merge it, then **Actions → Publish to npm → Run workflow**.
3. Approve it on npmjs.com.

The security watch on arcapush.com emails when a new version appears. If you did not release it, act on that email at once.
