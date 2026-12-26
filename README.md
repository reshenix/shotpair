# ShotPair

Before and after screenshots of your site on every pull request.

ShotPair builds the old version and the new one, opens both in Chrome at desktop and phone width, and shows only the parts that changed. It also lists crashes, failed requests and missing pages that the change adds. It needs no preview deployment, no baseline images and no test code.

<img src="docs/example.png" width="560" alt="Two phone screenshots side by side. Before: product cards stacked. After: the cards are squeezed into one row.">

This change looked fine on a desktop. ShotPair showed that it broke the shop on phones.

## On GitHub

```yaml
# .github/workflows/shotpair.yml
name: ShotPair
on: pull_request
permissions:
  contents: write        # stores the screenshots in the shotpair-images branch
  pull-requests: write   # posts the comment
jobs:
  shots:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with: { fetch-depth: 2, persist-credentials: false }
      - uses: actions/setup-node@v7
        with: { node-version: 24 }
      - uses: reshenix/shotpair@v0
```

Pull requests from forks get a read-only token, so there the report is saved in the run's artifacts instead of a comment. Do not switch the workflow to `pull_request_target`: it would run a stranger's code with write access.

## On your computer

```
node src/cli.mjs --before main --after HEAD
```

Only committed changes are compared. Run with `--help` for all options.

## How it works

- `package.json` projects are installed and built with the detected package manager, then the output folder is served, or the `preview`, `start` or `dev` script is run. Use `start`, `build`, `dist` or `root` when that guess is wrong.
- Pages are found by following links from `/`, up to 10. Set `paths` to choose them yourself.
- Every page is loaded twice per version. Whatever differs between two loads of the same version is ignored, together with a small area around it.
- A problem is reported only if it appears in both loads of the new version and in neither load of the old one.

## Limits

- Pages behind a login are not supported yet.
- Both versions use whatever database or API your start command points to.
- Screenshots stop at 8,000 pixels of page height.
- A real change right next to constantly moving content can be missed.
- Screenshots are kept in your repository. In a public repository they are public.
