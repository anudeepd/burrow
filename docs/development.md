# Development

Burrow combines a Rust backend, a React/TanStack web UI, and a parity harness for Hadoop YARN. The repository has a local mock API for frontend work and a reproducible Hadoop/Spark test cluster for end-to-end verification.

## Set up the toolchains

```bash
make venv          # Python 3.12 venv with PySpark, maturin and pytest for developer tooling
make web-install   # install frontend dependencies with Bun
```

Python is used for cluster tooling and wheel builds; the installed Burrow executable does not require a Python runtime. Bun is used for frontend development and verification.

## Common commands

```bash
make web-dev       # run the frontend against the mock API; no cluster required
make backend       # build the Rust backend
make test          # Rust workspace tests and web unit tests
make lint          # Clippy, rustfmt check and Bun lint/format
make fmt           # format Rust and web sources
make wheel         # build the frontend and a platform wheel
make install-smoke # install a locally built wheel in a throwaway venv and smoke-test it
```

The Python distribution built by `make wheel` is `yarn-burrow`; the installed executable remains `burrow`.

## Sonar before a pull request

`make sonar` runs the same web coverage, production build, Rust coverage and SonarScanner analysis as the SonarQube Cloud workflow. Install the scanner once:

```bash
brew install sonar-scanner
```

Put a [SonarQube Cloud user token](https://docs.sonarsource.com/sonarqube-cloud/managing-your-account/managing-tokens/) in the environment, or store it in the macOS Keychain so it is not written to shell history:

```bash
export SONAR_TOKEN=...

# Alternative: Keychain. The command prompts for the token.
security add-generic-password -a "$USER" -s sonarcloud-token -w
```

Run the check from a feature branch:

```bash
git switch -c fix/sonar-cleanup
make sonar
```

The command uploads a feature-branch analysis, lists open new-code issues, checks the quality gate, and enforces 100% line, branch and overall coverage with zero duplicated lines. It refuses to overwrite the `master` analysis. For an existing pull request, pass its number:

```bash
SONAR_PULL_REQUEST=123 make sonar
```

To scan the current working tree without switching branches, give it an explicit short-lived branch name:

```bash
SONAR_BRANCH=local/working-tree make sonar
```

Use `SONAR_REUSE_COVERAGE=1 make sonar` to skip the test and build phases when the LCOV files are already current. `SONAR_ALLOW_MAIN=1` is only for a deliberate main-branch analysis.
Use `SONAR_DRY_RUN=1 make sonar` to print the branch or pull-request scanner target without uploading anything.

SonarQube Cloud's [official MCP server](https://docs.sonarsource.com/sonarqube-mcp-server/) is useful for agent-side issue and quality-gate queries, and for snippet analysis. It does not replace the scanner because it does not produce full-project coverage or duplication results. Use the [configuration generator](https://mcp.sonarqube.com/config-generator.html) if you want MCP access in addition to `make sonar`; never commit the token.

SonarQube for IDE connected mode can provide earlier editor feedback. It also does not replace the full project analysis.

## Release

The GitHub Actions **Burrow CI and Release** workflow (`ci.yml`) runs only when manually dispatched. Successful runs upload the built web assets and parity report; publishing runs also build and upload six platform wheels. Publishing or an explicit Linux snapshot refresh first updates only Playwright tests tagged `@snapshot`, then runs one full browser verification. Non-publishing runs skip release-version calculation and wheel packaging; they never publish or commit refreshed screenshot baselines. An explicit snapshot refresh uploads the Linux baseline artifact for review. The workflow no longer deletes previous runs or artifacts; GitHub’s retention policy applies.
Wheel jobs cache Rust outputs per target and enable Maturin’s compiler cache, including for containerized Linux builds.

To publish, run **Burrow CI and Release** from the `master` branch, set `publish` to `true`, and select a `bump`:

- `patch` (default): increment the patch component.
- `minor`: increment the minor component and reset patch to zero.
- `major`: increment the major component and reset minor and patch to zero.

After web, Rust, parity, and the exact six-platform wheel checks pass—including install, CLI, health-endpoint, and embedded-SPA smoke tests—Actions applies the selected bump, synchronizes `pyproject.toml`, the Cargo workspace manifest and lockfile, and the internal `burrow-core` dependency, then commits that bump to `master` before publishing those exact wheels to GitHub Releases and PyPI. It refuses to reuse an existing release tag. Leave `publish` unchecked for a CI-only run; that run does not change versions or publish.

PyPI publishing uses Trusted Publishing, so no API token is stored in GitHub. Before the first release, configure a pending GitHub Actions publisher in PyPI with owner `anudeepd`, repository `burrow`, workflow file `ci.yml`, environment `pypi`, and project name `yarn-burrow`. The first successful upload creates the PyPI project if that name is available. Configure the GitHub `pypi` environment with the desired reviewer and branch restrictions before publishing.

For full parity acceptance against the test cluster:

```bash
make cluster-up
make cluster-seed
make acceptance
```

The acceptance run builds and serves Burrow, then runs the P1/P2/P3 parity checks. It writes its report under `parity/report/`. See the [test-cluster guide](../cluster/README.md) for topology, commands and scenarios, and the [parity harness guide](../parity/harness/README.md) for individual stages and fixture replay.

## Repository map

| Path | Contents |
|---|---|
| `crates/burrow-core/` | Configuration, upstream clients, cache, YARN/Spark/log routes |
| `crates/burrow/` | CLI, HTTP server and embedded assets |
| `web/` | TanStack Start single-page application |
| `parity/` | REST inventory and differential harness |
| `cluster/` | Test-cluster CLI and PySpark workloads |
| `fixtures/` | Captured YARN and Spark payloads |
| `docs/` | Architecture, verification, design and contracts |

## Contracts and design

Read these before changing data shapes or the frontend/backend boundary:

- [Backend API contract](contracts/api.md): SPA-to-server HTTP and SSE behavior.
- [Parity DOM contract](contracts/parity-dom.md): the `data-yf`/`data-yv` fields read by the comparison harness.
- [Backend architecture](architecture-backend.md): request path, caching, HA and security.
- [Design system](../DESIGN.md) and [DAG design](design-dag.md): visual tokens, motion and graph behavior.
