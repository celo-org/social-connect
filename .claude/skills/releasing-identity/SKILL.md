---
name: releasing-identity
description: Use when asked to release, publish or cut a version of @celo/identity to npm, a final one or a prerelease (beta, rc), or when a `@celo/identity@*` tag or a run of the Release workflow (.github/workflows/release.yml) failed.
---

# Releasing @celo/identity

RELEASE.md holds the rules: which version, what the changelogs get, what a prerelease changes. This skill is the order of the work, the checks between the steps and the points where a human decides. Creating the tag publishes to npm, and npm never takes the same version twice, so every step before the tag is there to make that one right.

Only the Release workflow publishes. Never run `npm publish` yourself: the workflow logs in through npm's trusted publishing and adds provenance, which a local publish can't.

## 1. Before the PR

1. Pick the version from `## Unreleased` in `packages/identity/CHANGELOG.md`: a major release if it lists Major Changes, a minor one if it lists Minor Changes, a patch otherwise. A prerelease is `<that version>-beta.<n>` (6.0.0-beta.3 when Unreleased has Major Changes on 5.1.2), with `n` one above the highest such beta in `npm view @celo/identity versions --json`, or 0 if there is none.
2. Stop if the version is taken. Both commands print nothing for a free version:

   ```bash
   npm view @celo/identity@<version> version
   git ls-remote --tags origin '@celo/identity@<version>'
   ```

3. Check that CI passed on main: `gh run list --branch main --workflow CI --limit 1`.
4. Ask the human to confirm the version, and say where it lands. A final release moves npm's `latest` to it, so a major version breaks everyone who installs without naming a version. A prerelease leaves `latest` alone: its users install `@celo/identity@beta` or the exact version.

## 2. The release PR

Branch from `origin/main` and edit:

| File | Final release | Prerelease |
|---|---|---|
| `packages/identity/package.json` `version` | the version | the version |
| `packages/identity/CHANGELOG.md` | rename `## Unreleased` to `## <version>` | leave it |
| monitor and examples `version` and changelog | where their changelog has `## Unreleased`: version by its sections as in step 1.1, heading renamed to it | leave them |

The monitor and the examples depend on identity through `workspace:^`, so their dependency stays as it is, and `yarn.lock` does not change.

Check before pushing, on a `lib/` that holds only what the current sources build. A used checkout's `lib/` keeps the output of deleted sources, which `yarn clean` does not remove, and `npm pack` lists it although the Release workflow, building from a fresh checkout, never ships it. Ask the human to empty it, as they may not let you delete it yourself, by typing at the prompt:

`! rm -rf packages/identity/lib packages/identity/tsconfig.tsbuildinfo`

The build info goes too, or `tsc --build` takes the project as up to date and builds nothing. Then run `yarn build`, `yarn --cwd=packages/identity test`, `npm pack --dry-run` in `packages/identity`, and `yarn workspace @celo/identity run check:package`, which installs the packed tarball in a scratch directory and so needs the network. The pack holds `package.json`, `README.md`, `CHANGELOG.md` and one `.js` plus one `.d.ts` per module under `lib/`, and no `src/`, tests, mocks or source maps.

Stage the changed files by name, as a checkout often holds untracked files that don't belong in the commit. Commit with a Scoped Commits subject: `identity: release <version>`, or, when the monitor and the examples get versions too, `identity, monitor, examples: release <identity>, <monitor> and <examples>`. The workspace `docs/examples` takes the scope `examples`. Wait until the PR's "CI passed" check is green; a human reviews and merges the PR.

## 3. Tag and publish

1. Find the merge commit and check that it holds the version:

   ```bash
   sha=$(gh pr view <pr> --json mergeCommit -q .mergeCommit.oid)
   git fetch origin && git show "$sha:packages/identity/package.json" | rg '"version"'
   ```

2. Write the notes, outside the repo: the `## <version>` section for a final release, the `## Unreleased` section for a prerelease.

   ```bash
   notes=$(mktemp)
   git show "$sha:packages/identity/CHANGELOG.md" \
     | awk -v h='## <version or Unreleased>' -f .claude/skills/releasing-identity/changelog-section.awk > "$notes"
   ```

   Read the file; an empty one means the heading did not match.
3. Stop and ask the human for the go. Name the tag, the commit and the dist-tag it lands on: `latest`, or for a prerelease its identifier (`beta` for `6.0.0-beta.3`).
4. Create the release, which creates the tag and starts the Release workflow. Add `--prerelease` for a prerelease.

   ```bash
   gh release create '@celo/identity@<version>' --target "$sha" --title '@celo/identity@<version>' --notes-file "$notes"
   ```

5. Watch it: `gh run list --workflow release.yml --limit 1` shows a run for the tag; then `gh run watch <id> --exit-status`. No run means the tag doesn't match the workflow's `@celo/identity@*` trigger.

## 4. After the publish

```bash
npm view @celo/identity@<version> version
npm view @celo/identity dist-tags
npm view @celo/identity@<version> dist.attestations
```

The version shows, the dist-tag points to it and the attestations name a provenance statement. An install test right after the publish can be refused by an age gate, npm's `min-release-age` or this repo's Yarn `npmMinimalAgeGate`: report that, don't lift the gate.

## When the Release run fails

Deleting a release and its tag, and rerunning the workflow, need the human's go like creating the release did.

| Step that failed | On npm? | What to do |
|---|---|---|
| Check that the tag names the package's version | no | `gh release delete '@celo/identity@<version>' --cleanup-tag --yes`, then create the release again on the right commit |
| Install yarn dependencies, Build | no | Rerun with `gh run rerun <id> --failed` if the cause was outside the repo. If the code needs a fix, delete the release and tag as above and release from a commit with the fix |
| Publish, refused at login | no | npm's trusted publisher settings for `@celo/identity` must name the repository `celo-org/social-connect` and the workflow `release.yml`, and allow `npm publish`. Only an npm owner of the package can see them: ask. After the fix, `gh run rerun <id> --failed` |
| Publish, after npm took the version | yes | The version is used up. Fix forward with the next patch or prerelease number |

## Common mistakes

- Tagging a branch head or a later main commit, not the merge commit.
- Renaming `## Unreleased` for a prerelease: it stays until the final release.
- Replacing `workspace:^` in the monitor or the examples with a version range: once a release outgrows the range, Yarn gives them identity from npm, not this repo's.
- Retrying a publish that reached npm under the same version.
