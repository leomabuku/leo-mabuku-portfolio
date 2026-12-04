# Release policy

## Versioning

Use semantic versions. While the project is 0.x, minor releases may include
reviewed breaking changes. Patch releases are for compatible fixes.

## Pre-release checklist

- [ ] The canonical upstream commit is tagged and reviewed.
- [ ] An owner-approved license exists.
- [ ] `python -m pytest -q` passes.
- [ ] `python -m build` creates a wheel and sdist.
- [ ] Both artifacts install in a clean Python 3.10+ virtual environment.
- [ ] `tongalang --version`, `tongalang FILE` and `python -m tongalang FILE` work.
- [ ] All 17 examples run with their documented input.
- [ ] The changelog and compatibility notes are current.
- [ ] Documentation claims match the release.
- [ ] Windows, macOS and Linux installation instructions have been checked.
- [ ] The VS Code extension package is built from the matching grammar.
- [ ] Artifact checksums are generated.

## Publication is owner-gated

Preparing files does not publish them. Leo must explicitly approve each channel:

1. Create and push the upstream version tag.
2. Publish the GitHub release and assets.
3. Confirm the PyPI package name/account, then upload with Twine.
4. Confirm the VS Code publisher/token, then publish the extension.
5. Deploy the matching documentation version.
6. Update the website status from "prepared" to "published" with the real URL.

Never put PyPI, GitHub, Cloudflare or Marketplace credentials in this repository.
