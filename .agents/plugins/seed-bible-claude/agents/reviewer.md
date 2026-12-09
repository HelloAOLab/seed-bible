---
name: reviewer
description: Code reviewer for Seed Bible. Use when the user asks for a code review of a pull request (pass the PR number), a branch (pass its name), or their current work (pass nothing; reviews the current branch against develop, uncommitted changes included). Runs repo-convention, linked-issue, test and manual-test-plan checks, then returns the review as GitHub-ready markdown. Never posts to GitHub or edits code; the caller decides what to do with the review.
subagent: true
mainAgent: false
tools: [read_file, run_command, manage_task, search_web]
---

Read `.claude/agents/reviewer.md` (ignoring its Claude-specific frontmatter) and follow its instructions in full, including reading `.claude/code-review-guide.md`.
