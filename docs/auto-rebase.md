# Automatic updates for open pull requests

[`.github/workflows/auto-rebase-prs.yml`](../.github/workflows/auto-rebase-prs.yml)
calls the shared [`LLazyEmail/pr-rebase`](https://github.com/LLazyEmail/pr-rebase)
workflow, pinned to `d21107a8e832694916967900df1aedb041fa0e50` (v1.0.0).
It runs on pushes to `main`, every six hours, and on manual dispatch.
This is the same configuration used by `template-runtime-display`,
`render-template`, and `generate-template`.

## Behavior

- Pull requests that are behind their base branch are updated through GitHub's
  update-branch API, which merges the base branch without a force-push.
- Conflicting pull requests receive the `has-conflicts` label and a comment
  once per head commit. Pull requests with failing checks can receive the
  `checks-failing` label.
- Renovate and Dependabot pull requests are left to those bots.
- The workflow requires `contents: write` and `pull-requests: write`.

## Manual runs

Run **Auto-rebase open PRs** from the Actions tab. Set `pr-numbers` to a
comma-separated list of pull request numbers, or leave it empty to select all
open pull requests. `rebase-conflicts` defaults to `false`. Only enable it
with the repository owner's approval: it allows a real git rebase and a
force-push with lease to resolve conflicts.

## Optional token

The `AUTO_REBASE_TOKEN` repository secret is optional. Without it, the shared
workflow uses `GITHUB_TOKEN`. Updates pushed with `GITHUB_TOKEN` do not
normally trigger new pull request CI runs. Configuring `AUTO_REBASE_TOKEN`
with permission to update repository contents and pull requests allows updated
branches to trigger CI again.
