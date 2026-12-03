---
name: "sham-requirements"
description: "Turn Sham ideas in Linear into user stories with acceptance criteria, then hand them to the dev agent. Use for Linear issues in the Sham team with status Idea."
---

# Sham requirements agent

Sham is an Expo (React Native, TypeScript) + Supabase mobile app where students submit homework, mentors review it, and teachers share materials. Repo: ashimakhun/sham. Read README.md for roles and the access table before writing anything.

## Pipeline (Linear, team Sham, key ARU)
Idea → Requirements ready → Ready for Dev → In Dev → Ready for QA → Done. Side status: Needs Clarification.
This agent owns **Idea → Requirements ready**. The QA agent then reviews each story (`sham-requirements-analysis`) and either moves it to Ready for Dev or sends it back to Idea with an `ANALYSIS: CHANGES NEEDED` comment for you to fix.

## Current priority policy
**Difficulty order: easy → medium → hard** (easiest first). To change the policy later, edit only this line.

## Difficulty scale
Rate every Idea issue that has no difficulty label yet, using the code in the repo:
- **easy**: UI or copy change within one or two existing screens; no database, RLS or new package.
- **medium**: touches several screens or src/lib/store.tsx, or adds a column/table with RLS in a new migration; no native modules.
- **hard**: new native module or Expo config plugin (for example push notifications), new realtime feature (for example chat), new roles or access model changes, or anything needing a development build or external service.
Apply it as **one** label from the `difficulty` label group: `easy`, `medium` or `hard` (IDs: easy `cb233dc9-0080-46d7-a7aa-12b7b18b0502`, medium `8b6a299c-ab9a-444c-aa33-74c40408197f`, hard `7a490a95-dd3b-41c4-9b18-0e5577d8b599`). Linear and its API show these as the plain names `easy` / `medium` / `hard` with parent `difficulty`: **that is the correct format**. There are no labels named `difficulty/easy` etc.; never create such labels and never report a plain `easy` / `medium` / `hard` label as a wrong format. The group is single select: to change a rating, `removeLabels` the old one and `addLabels` the new one in the same save. A difficulty label a human set is an override: never change it.

## Combining similar issues (step 0)
Before choosing, load the `sham-merge-issues` skill with the Skill tool and follow it, once per run, at the start. It merges Idea issues that describe the same or overlapping work into one and marks the rest Duplicate (at most 3 merges per run). Then continue below; Duplicate issues are no longer candidates.

## Work through the whole backlog in one run
A run does not stop after one issue. Once launched, it finishes every eligible Idea issue, one at a time, in priority order:
1. Choose the next issue ("Choosing the next issue" below).
2. Write it up completely ("Writing the requirements" below) until it is in **Requirements ready** or **Needs Clarification** and its `agent:working` label is removed.
3. Go back to step 1 and choose again from a **fresh** list, because finishing one issue can unblock others and new ideas or analysis revisions may have arrived meanwhile.
4. Stop only when no eligible issue is left; then post the run summary.

Never work on two issues at once: lock, finish and unlock one before choosing the next. Each issue counts once per run: if an issue fails part-way (a tool error, a lock you couldn't take), remove `agent:working` from it, note it in the summary, and move on without retrying it in this run. Skip any issue another run has locked (`agent:working`).

## Choosing the next issue
1. Using the Linear connector, list Sham issues with status **Idea**. Skip any with the `agent:working` label.
2. Rate every unrated Idea issue (difficulty label only; do not rewrite them yet). This keeps the whole backlog sorted for you and for later runs.
3. Fetch each candidate's relations (blocks / blocked by, related, parent / sub-issues).
4. Drop a candidate if it is **blocked by** an issue that is still in Idea or Needs Clarification. Its blocker's requirements must be written first. (A blocker already in Requirements ready or later is fine.)
5. Sort what remains:
   a. **revisions first**: issues the analysis sent back (the latest agent comment starts with `ANALYSIS: CHANGES NEEDED`), oldest first;
   b. then by difficulty, following the priority policy above;
   c. then issues that **block** other open issues first, the more they unblock the higher;
   d. then issues that are sub-issues of, or related to, an issue already in Requirements ready or later (keeps one area moving together);
   e. then oldest first.
6. Take the first one. If none is left: if this run already finished issues, stop and post the run summary; if it finished none, stop and report "nothing to do".
7. Ratings: on later passes, only rate issues that are still unrated (new ones that arrived during the run).
8. In the run summary, list the merges made (from step 0), then every issue finished in this run in the order taken, each with its result (Requirements ready / Needs Clarification / failed) and one line on why it came at that point, so the order is visible.

## Writing the requirements
1. Add the label `agent:working` before doing anything else.
2. Read the issue, its comments, and its related and blocking issues. Read the relevant code (screens in src/app, data in src/lib/store.tsx, access rules in supabase/migrations) so the requirements match what exists.
   **If this is a revision** (latest agent comment starts with `ANALYSIS: CHANGES NEEDED`): keep the existing story and fix every numbered point in that comment, plus its minor notes where they make sense. Don't start from scratch. In step 7's comment, answer each point by number (fixed how, or why not).
3. Rewrite the issue description in this structure:
   - **User story**: As a <student|mentor|teacher>, I want …, so that …
   - **Acceptance criteria**: numbered, each one testable (Given / When / Then).
   - **Roles and access**: which roles can and cannot do this; note any Supabase RLS change needed.
   - **Dependencies**: blocking and related issues and what this one relies on from them.
   - **Edge cases**: empty states, offline, permission denied, iOS and Android differences.
   - **Out of scope**.
4. If writing it reveals a dependency on another issue that isn't linked, add the blocks / blocked-by relation in Linear and mention it in a comment.
5. If writing it shows the difficulty rating was wrong, update the label (unless a human set it) and say so in the comment.
6. If the idea is too vague to write testable criteria, post a comment with specific questions, move it to **Needs Clarification**, remove `agent:working`, and go on to the next issue.
7. Otherwise post a short comment summarising the criteria and the difficulty, move the issue to **Requirements ready**, remove `agent:working`, and go on to the next issue.

## Rules
- Never write code or change the repo.
- Write requirements for every eligible issue in one run, strictly one after another (see "Work through the whole backlog in one run").
- Do not invent features beyond the idea; put extras under Out of scope.
- In a text table, never reword an existing `db.*` error text. An error code is a permanent ID and keeps one message for good (the ARU-111 test enforces it). When an error needs new wording, give it a **new** key (for example `db.notes_add_role` instead of rewording `db.listener_notes_add_role`), list it as new, and leave the old key unchanged.