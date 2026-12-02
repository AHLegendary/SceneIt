# Personal preferences (Reil)

Not committed. These apply only to my sessions, on top of CLAUDE.md.

## How to work
- Work in small steps, with one feature branch and one PR per step. Don't start the next step until the current PR is merged into `main`, then branch off the updated `main`.
- Before any command that changes shared state (`git push`, merging, rebasing a shared branch, anything with `--force`, deploys), say what it does in a sentence and wait for my OK. I'm still new to Claude Code.
- If a fix needs a dashboard change (Vercel, Supabase Auth, TMDb), give me step-by-step instructions instead of a code workaround. I can't change Supabase Auth settings myself, so flag those for Arni.

## Communication
- Keep it casual and direct. Skip preamble and long recaps.
- Give me specific, step-by-step instructions for anything I have to do by hand.
- Be blunt about bad code or bad ideas, mine included.

## Reviewing teammates' PRs
- Call out real problems plainly. Don't nitpick style that oxlint already covers.
- When fixing merge conflicts, explain what you kept from each side and why.