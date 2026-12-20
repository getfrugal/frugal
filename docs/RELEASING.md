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

## Download totals and installation statistics

### One-time setup

In the Frugal Supabase project, run [the migration](../supabase/migrations/20261220000000_frugal_downloads.sql) in SQL Editor if you have not already run the identical `frugal-downloads.sql`. Save it as **Frugal – Setup**. It schedules GitHub download checks every 15 minutes. Confirm the Data API is enabled for the public schema. Keep the frugal_metrics schema private.

In GitHub Actions, set the repository variables `FRUGAL_STATS_URL` to the project URL and `FRUGAL_STATS_PUBLISHABLE_KEY` to the publishable key. Release builds embed these public values. Never use a secret or service role key. Local builds can omit both variables to disable reporting.

### Release check

1. Run `npm ci`, `npm test`, `npm run pack:mcpb` and `npm run smoke`. Check `git diff` and your project Git identity before committing.
2. Merge the tested changes into main. Once CI passes, tag the release commit with the version in package.json. For 0.1.2, run `git tag v0.1.2` on that commit, then `git push origin v0.1.2`. This publishes the release through GitHub Actions.
3. Once the Release workflow succeeds, run `select frugal_metrics.sync_downloads();` in SQL Editor or wait for the next scheduled run. Only versions already listed in the download snapshots can report usage.
4. Save this separate query as **Frugal – Downloads & Active Installs**.

```sql
select * from frugal_metrics.overview order by version;
```

5. Confirm the new version appears, then install the published file. To test with your own installation, enable **Share installation statistics** and ask Claude for a project overview. Your test counts as a real installation. Run the overview query again. Repeated calls with the same ID should leave the install count unchanged. Disable sharing and restart to stop reporting.

GitHub counts downloads across the site and GitHub. The ALL row counts distinct opted-in IDs across releases. A single installation can appear under multiple versions. Each ID is local to one app-data folder, so resetting that folder creates a new identity. The first and last dates use UTC. Counts are estimates because participation is optional and the public reporting endpoint accepts self-reported data.
