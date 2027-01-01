---
name: lago-publish
description: Prepare a Lago production pull request or merge into main, including drafting the in-app release announcement and obtaining approval for its exact wording. Use for Lago production publishing and release-note preparation.
---

# Publish Lago

`main` deploys to production on Railway. Use the repository's regular PR workflow and apply this release-note procedure before merging.

1. Fetch `origin/main`. Review the full proposed PR diff against it and read the relevant parts of `SPEC.md`. Confirm which changes members will see in production. Omit changes behind disabled production flags and internal-only work.
2. For a member-facing release, update `src/release-notes.json` with the next integer above the announcement version on `origin/main` (start at 1 if absent). Replace the previous highlights with one to four short Swiss Standard German entries. Each entry has a unique `title` and a plain-text `description` that explains what members can do or what changed. For an internal-only release, keep the production announcement and its version. Keep the in-app title exactly «Was ist neu?» without a version number. When the requester specifies a public release version, store it separately as `releaseName` (for example, `"1.2"`); the dialog displays it as small muted footer text. Never put the version in the heading or highlight titles.
3. Include the announcement version and exact wording in the PR description or show them to the requester in chat. Explicitly ask for approval before merging. A GitHub code-owner approval on the current PR head counts when the PR presents the exact wording for review. When using chat, obtain explicit approval of that version and wording and also satisfy GitHub's required review. For internal-only releases, state in the PR that no new announcement is included.
4. Verify that the approved copy and version match the final PR head and that `main` has not already used the new version. If the version or wording changes, update the review copy and get fresh approval. Wait for GitHub's required checks and reviews. Merge only when the requester has also authorized the merge.
