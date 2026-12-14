# Release Process

## Changelogs

Each package keeps its `CHANGELOG.md` by hand. A PR that changes what a package's users see adds a line for it under `## Unreleased` at the top of that changelog, in a `### Major Changes`, `### Minor Changes` or `### Patch Changes` section, as the versioning rules below decide. A change nobody outside the repo sees, such as one to CI or tests, needs no entry.

A release renames `## Unreleased` to the version, so afterwards the changelog has no Unreleased section. The next PR with an entry adds the heading again, above the newest version.

The Rust signer and combiner keep their own changelogs in the same form, `rust/signer/CHANGELOG.md` and `rust/combiner/CHANGELOG.md`. Beside each, `MIGRATING.md` lists every difference from the TS service that an operator or client can see. A change that adds, alters or removes such a difference updates it in the same PR, besides its changelog entry.

## Releasing @celo/identity

`@celo/identity` is the only package published to npm. The monitor and the example scripts are not published, but get new versions in the same PR when their changelogs have Unreleased entries. They depend on identity through `workspace:^`, so they always build against the identity in this repo, and a release leaves that dependency as it is.

1. In a PR:
   - Set `version` in `packages/identity/package.json`: a major release if `## Unreleased` lists Major Changes, a minor one if it lists Minor Changes, a patch otherwise.
   - Rename `## Unreleased` in `packages/identity/CHANGELOG.md` to `## <version>`.
   - Do the same version and changelog change for the monitor and the example scripts where their changelogs have Unreleased entries.
2. After the PR merges, tag its merge commit and create the GitHub release, with the version's changelog section as the notes:

   ```bash
   gh release create '@celo/identity@<version>' --target <merge commit> --title '@celo/identity@<version>' --notes-file <section.md>
   ```

   Add `--prerelease` for a version such as `6.0.0-beta.3`.
3. The tag starts `.github/workflows/release.yml`. It checks that the tag names the version in `packages/identity/package.json`, builds the package and publishes it to npm through trusted publishing, with provenance. A prerelease goes to the dist-tag its identifier names (`beta` for `6.0.0-beta.3`), any other version to `latest`.
4. Check that the run passed and that `npm view @celo/identity@<version>` shows the version.

If the tag names another version than `package.json`, the run fails before it publishes. Delete the release and the tag, and create them again on the right commit.

### Prereleases

A prerelease, such as `6.0.0-beta.3`, changes only the version in `packages/identity/package.json`. The changelogs stay as they are, so `## Unreleased` keeps collecting entries until the final release renames it, and the monitor and the example scripts keep their versions. The prerelease's GitHub release takes the Unreleased section as its notes.

## Releasing the Rust signer and combiner

The signer and the combiner each have their own version, in `rust/signer/Cargo.toml` and `rust/combiner/Cargo.toml`, and are released apart. Each reports its version at `/status` and in the body of every JSON answer. Release tags are `odis-signer-<version>` and `odis-combiner-<version>`, the prefixes the TS services' tags use: the Rust versions start at 5, and the TS line on `release/odis-ts-4.x` stays below 5. `odis-common` is not released and keeps the workspace version in the root `Cargo.toml`.

To release the signer (the combiner works the same way, with its own files, workflow and tag):

1. In a PR:
   - Set `version` in `rust/signer/Cargo.toml`: a major release if `## Unreleased` in `rust/signer/CHANGELOG.md` lists Major Changes, a minor one if it lists Minor Changes, a patch otherwise. Run `cargo update --workspace` to write it into `Cargo.lock`.
   - Rename `## Unreleased` in `rust/signer/CHANGELOG.md` to `## <version>`.
2. After the PR merges, tag its merge commit and create the GitHub release, with the version's changelog section as the notes:

   ```bash
   gh release create 'odis-signer-<version>' --target <merge commit> --title 'odis-signer-<version>' --notes-file <section.md>
   ```

   Add `--prerelease` for a version such as `5.0.0-beta.0`.
3. The tag starts `.github/workflows/signer-image.yml` (`combiner-image.yml` for the combiner). It checks that the tag names the version in `rust/signer/Cargo.toml`, then builds the image from the tagged commit and pushes it as `us-west1-docker.pkg.dev/devopsre/social-connect/odis-signer:odis-signer-<version>`.
4. The release image is a new build, not the `rs-<commit>` image that `main` built from the same commit. Deploy it to Celo Sepolia and run the PNP suite in `e2e/` against it, with the version as `DEPLOYED_SIGNER_SERVICE_VERSION` (`DEPLOYED_COMBINER_SERVICE_VERSION` for the combiner), before it goes to mainnet or to operators.

If the tag names another version than `Cargo.toml`, the run fails before it builds. Delete the release and the tag, and create them again on the right commit.

A prerelease is `<version>-beta.<n>`, counting from 0, and follows the identity rules above: only the version in `Cargo.toml` and `Cargo.lock` changes, `## Unreleased` stays, and the GitHub release takes the Unreleased section as its notes.

## Package Versioning

Based on semantic versioning best practices [semver.org](semver.org)

Given a version number MAJOR.MINOR.PATCH, increment the:

* MAJOR version when you make incompatible API changes
* MINOR version when you add functionality in a backward compatible manner
* PATCH version when you make backward compatible bug fixes

Additional labels for pre-release and build metadata are available as extensions to the MAJOR.MINOR.PATCH format.

## TS signer and combiner

The TS signer and combiner are released from `release/odis-ts-4.x`, one branch for both. It takes security fixes, fixes for production bugs and Node 24 patch updates of the images: no features, and no dependency upgrades beyond security fixes. A fix that also applies to the Rust services in `rust/` gets ported to `main` too.

To release one of them:

1. Bump the version in `apps/{signer,combiner}/package.json` in a PR to `release/odis-ts-4.x`.
2. After the PR merges, run `gh release create odis-signer-<version> --target release/odis-ts-4.x` (or `odis-combiner-<version>` for the combiner).
3. The tag job builds the image.
