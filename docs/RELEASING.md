# Releasing Frugal

Every step here publishes something under the project's accounts, so the maintainer runs it.

## Project identity

Frugal is published as **Frugal** from the `getfrugal` GitHub organization, not a personal account. v1 is not published to npm: it targets free-plan Claude Desktop users, who install the `.mcpb` file.

- **Git author.** This repository sets its own author name and email, so commits never carry a personal address. Check before committing:

```powershell
git config user.name; git config user.email
```

- **GitHub.** Keep your membership in `getfrugal` private: **github.com/orgs/getfrugal/people**, then set your membership's visibility to **Private**.
- **What still shows your account:** replies you write on issues and pull requests, and GitHub's public activity feed for the repository. Releases don't, because the release workflow publishes them as `github-actions[bot]`.

## Before each release

1. Set the version in `package.json` (for example `0.1.1`). The server and the `.mcpb` manifest take it from there when they're built.
2. Run the checks:

```powershell
npm test
```

```powershell
npm run pack:mcpb
```

3. Commit and push to `main`. CI runs the tests on Windows, macOS and Linux.

## GitHub release (the Claude Desktop install file)

Push a tag that matches the version. The release workflow builds `frugal.mcpb` and publishes the release:

```powershell
git tag v0.1.0
```

```powershell
git push origin v0.1.0
```

The README's download link points at `releases/latest/download/frugal.mcpb`, so the file name never changes.

## Landing page

**Settings → Pages →** Source: *Deploy from a branch*, branch `main`, folder `/docs`. The page appears at `https://getfrugal.github.io/frugal/`.

## Test the download like a new user

On a computer, or a Windows account, that has never had Frugal:

1. Download `frugal.mcpb` from the README link while logged out of GitHub.
2. Install it from Claude Desktop's Settings → Extensions → Advanced settings → Install Extension, choose a project folder, and ask *"Give me an overview of my project."*
3. Time it. The goal is a beginner getting this far in under 5 minutes without help.
