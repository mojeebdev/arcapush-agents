# Releasing

Nothing reaches npm until a maintainer approves it there with two-factor.

npm trusts this repository's `publish.yml` to queue a release, and nothing more. No npm token exists, and none should be made.

## Every release

1. A pull request with the new version in `package.json` and `package-lock.json`, and a section in `CHANGELOG.md`.
2. Merge it, then **Actions → Publish to npm → Run workflow**.
3. Approve it on npmjs.com.

The security watch on arcapush.com emails when a new version appears. If you did not release it, act on that email at once.
