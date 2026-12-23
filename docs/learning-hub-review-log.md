# QA Learning Hub review log

**Date:** 23 December 2026  
**Live site:** https://learning-hub.zoonou.com/  
**Scope:** Learner-facing pages, plus Admin → Users → View Questions for the reported results mismatch.  
**Test user:** JettNash  
**Status:** Resolution-order code changes have been applied locally. Resolved items are crossed off below. LH-11, LH-12, LH-13, and LH-22 remain open. LH-14 and LH-15 admin visibility settings were left unchanged; the Info page now describes the current configured behaviour. The live site still shows the original behaviour until these local changes are deployed. Test Quiz is an internal harness for the generic quiz format and is not a learner-facing page.

This log records the original shortlist and additional defects or improvements found during the live review. It was updated after further clarification on LH-01, LH-02, LH-03, LH-14, LH-15, LH-16, and LH-17.

---

## Test notes

During review, the JettNash test account was used as follows:

- Issue Verification completed at 100%
- Non-Functional Testing completed at 100%
- Exploratory Testing completed at 73%
- Ticket Template opened only as far as the intro screen

Other user records were viewed only. No admin resets, visibility changes, password changes, or deletions were made.

Live admin configuration checked on 23 December 2026:

- Default pass percentage: **80%**
- Show End Results: **on**
- Show Question Feedback: **off**
- Show Pass/Fail Status on the homepage: **off**
- Show Pass Threshold Label: **off**
- Default timer: **0 seconds / no time limit**

---

## Shortlist

### ~~LH-01 — Quiz progress bar stays visually empty, and completed quizzes reopen at 0/15~~

| Field | Detail |
|---|---|
| Type | Defect |
| Severity | Medium |
| Area | Quiz pages |
| Status | Resolved locally |

**Observed:**

1. Each quiz page shows two progress indicators in the top-right: `Question: X/15` and a progress bar. During an attempt the question counter updates correctly, but the bar remains visually empty.
2. If a quiz is already completed, for example 15/15, reopening it shows the intro text **Progress: 15/15 questions completed**, while the header still shows **Question: 0/15**. The Continue button accessibility label also says the quiz will continue from question 16.
3. After continuing into the completed results screen, the header still shows **Question: 0/15**.

**Reproduction:** Start Issue Verification. After answering question 1, the counter moved to `Question: 2/15`, and `#progress-fill` width became `6.67%`, but the fill had no visible colour. Later, reopening completed Issue Verification and Non-Functional quizzes for JettNash showed intro progress `15/15` and header text `Question: 0/15`.

**Likely cause:**

- Quiz HTML uses `<div id="progress-fill">` with no `progress-fill` class. Live `styles/quiz.css` only styles `.progress-fill`, so the fill never receives the blue background. JavaScript still updates the width.
- Quiz HTML hardcodes `Question: 0/15`. The intro page and completed results path do not call the quiz progress updater, so the header stays at the default even when `questionHistory.length` is 15.
- `endGame()` tries to hide `#quiz-progress`, but the markup uses class `quiz-progress` and no matching id, so the stale header remains visible on the results screen.

**Affected files:** All `frontend/pages/*-quiz.html` pages share this markup. Progress updates live in the per-quiz scripts and `frontend/quiz-helper.js`.

**Suggested fix:** Add `class="progress-fill"` to `#progress-fill`, or style `#progress-fill` directly. After progress loads, set the header counter and bar from the saved question count, including 15/15 on a completed quiz. Hide or update that header on the results screen.

**Resolution:** Learner quiz pages now include the `progress-fill` class and `#quiz-progress`. `BaseQuiz.updateHeaderProgress()` sets the counter and bar from saved history, including completed quizzes, and the results screen hides the header progress.

---

### ~~LH-02 — Quiz results show conflicting pass/fail statuses~~

| Field | Detail |
|---|---|
| Type | Defect |
| Severity | High |
| Area | Quiz results |
| Status | Resolved locally |

**Observed:** After completing Exploratory Testing with 73%, the results screen showed:

- Heading: **Quiz Failed!**
- Score: **Final Score: 73%**
- Summary: **Good work! You've passed the quiz!**
- Recommendation: **Aim for at least 80% to pass.**

**Cause:** Pass/fail uses the admin pass percentage, which is currently 80% by default. Performance messages still treat 70% as a pass:

```14:18:frontend/quizzes/exploratory-quiz.js
            performanceThresholds: [
                { threshold: 90, message: '🏆 Outstanding! You\'re an exploratory testing expert!' },
                { threshold: 80, message: '👏 Great job! You\'ve shown strong exploratory testing instincts!' },
                { threshold: 70, message: '👍 Good work! You\'ve passed the quiz!' },
```

The same 70% “You've passed” message exists across the quiz modules. `BaseQuiz.getPerformanceMessage()` picks the first threshold the score meets, so 73% can fail the quiz and still be told it passed.

A related live issue: completed Issue Verification and Non-Functional intro pages showed **Pass Percentage: 70%**, while the loaded quiz pass percentage was already 80%. The intro can render before admin pass settings finish loading.

**Shared fix for all quizzes:** Yes. Every quiz extends `BaseQuiz` in `frontend/quiz-helper.js`, and the results summary is rendered by `BaseQuiz.getPerformanceMessage()` / `renderEndScreenDetails()`. Pass percentage is already loaded into `this.passPercentage` from admin settings. One change in `BaseQuiz` can therefore cover every quiz:

- Decide pass/fail from the configured pass percentage for that quiz.
- Never show a “passed” message when the score is below that configured value.
- Keep quiz-specific flavour text for high scores if wanted, but gate the pass wording on `this.passPercentage`.
- Use the same configured value in the heading, summary, recommendations, and intro Pass Percentage label.
- Wait for pass settings to load before showing the intro, so the intro does not fall back to the default 70%.

Recommendations already use `this.passPercentage`. The conflicting summary is the remaining hardcoded 70% threshold.

**Resolution:** `getPerformanceMessage()` now gates pass wording on the configured pass percentage, and quiz intros wait for those settings before rendering.

---

### ~~LH-03 — Issue Verification and Non-Functional results vs Admin View Questions~~

| Field | Detail |
|---|---|
| Type | Defect |
| Severity | High |
| Area | Learner results / Admin → Users → View Questions |
| Status | Resolved locally |

**Reported behaviour:** After completing Issue Verification and Non-Functional Testing, some questions were shown as incorrect even though the comments were successful, for example “Perfect!” or “Excellent!”. Admin View Questions was also reported to disagree with a perfect learner attempt.

**Screenshot evidence:** The attached learner Question Review shows Issue Verification answers that are the correct options, with successful comments, marked **Incorrect**:

- Q8: “Raise new tickets and note if they're related to recent fixes” / “Perfect! This tracks new issues properly.”
- Q12: “Test each environment, document specific behaviours, note any variations” / “Excellent! This provides complete environment coverage.”
- Q15: “Analyse fix impact, regression findings, and new issues to recommend next steps” / “Perfect! This provides informed testing recommendations.”

Those three answers are the highest-experience correct options in `frontend/data/issueVerification-scenarios.js`.

**Confirmed stored mismatch:** A view-only check of stored progress found the same pattern.

SFourie Issue Verification:

- Q8, Q12, and Q15 stored the correct option text, experience 20/25/25, and the Perfect/Excellent comments above
- Each of those records has `isCorrect: false`
- Total experience is 230 rather than 300, which matches those three questions not awarding XP
- Admin View Questions currently scores the attempt at **100%** and marks all 15 **CORRECT**, because admin treats a question as passed when selected experience is greater than 0

The same stored pattern also appears on:

- Dmitry Issue Verification Q13: correct answer, “Perfect!” comment, experience 25, `isCorrect: false`
- SFourie Non-Functional Q15: correct answer, “Perfect!” comment, experience 25, `isCorrect: false`

Learner Question Review uses `isCorrect === true`, so it shows **Incorrect** and still prints the stored success comment. Admin View Questions uses experience greater than 0, so it can show **CORRECT** / 100% for the same answers. That is the learner/admin mismatch.

**Current JettNash re-check:** Fresh JettNash Issue Verification and Non-Functional attempts currently reload as 15/15 Correct on the learner review and as 100% / all CORRECT in Admin View Questions. Live timers are currently set to no time limit, so a new JettNash run does not recreate the older mismatch.

**Likely cause:** Quiz scoring marks a timeout as incorrect even if the randomly selected option is the right one. Timeout handling does not award XP, but the stored selected answer still keeps the correct option text, success comment, and option experience. Learner review then shows Incorrect beside “Perfect!”, while admin marks the question passed from experience. The per-quiz history save does not currently store `timedOut`, which makes the timeout harder to see later.

A second scoring risk remains: correctness is decided with object identity, `selectedAnswer === correctAnswer`. That should be replaced with a stable comparison such as original option index or highest experience, and timeouts should stay incorrect without keeping a success comment.

**Suggested fix:** Use one correctness rule for learner scoring, stored `isCorrect`, timeout handling, learner Question Review, and Admin View Questions. A timed-out question should remain incorrect, show a timeout comment, and not keep a Perfect/Excellent outcome. Show the outcome comment in View Questions so the mismatch is obvious.

**Resolution:** Scoring now uses one correctness rule, timeouts stay incorrect with a timeout comment, and Admin View Questions uses stored correctness rather than experience. Existing historical records that were saved with the old timeout behaviour are unchanged.

---

### ~~LH-04 — View Guide distracts from opening the quiz~~

| Field | Detail |
|---|---|
| Type | UX defect / improvement |
| Severity | Medium |
| Area | Homepage quiz cards |
| Status | Resolved locally |

**Observed:** The whole quiz card is clickable, but the prominent **View Guide** button makes that easy to miss. There is no **Go to Quiz** button. 22 guide buttons were visible on the homepage.

**Requested change:** Add a **Go to Quiz** button next to **View Guide**.

**Suggested fix:** Keep the card clickable, and add an explicit **Go to Quiz** control beside **View Guide**. Quizzes with no guide, such as Ticket Template and the interview quizzes, should still show **Go to Quiz**.

**Resolution:** Homepage cards now show **Go to Quiz** beside **View Guide**, including quizzes with no guide.

---

### ~~LH-05 — Quiz questions still use “It has been observed”~~

| Field | Detail |
|---|---|
| Type | Content defect |
| Severity | Medium |
| Area | Ticket Template and Raising Tickets quizzes |
| Status | Resolved locally |

**Observed:** Live question banks still use the discouraged phrasing.

Ticket Template:

- Option text: “It has been observed that the app crashes immediately after selecting a photo to upload as a profile picture”
- Outcome text also repeats the phrase
- Advanced option: “'It has been observed' or 'It is expected'”

Raising Tickets:

- “It has been observed that the app crashes immediately after selecting a photo to upload as a profile picture.”

**Suggested fix:** Rewrite those options in the direct ticket style already treated as correct, and keep the teaching point without modelling the discouraged phrase as sample ticket text where possible.

**Resolution:** Sample ticket options now use direct wording. The advanced Ticket Template question still names the discouraged phrases because that question asks which phrases to avoid.

---

### ~~LH-06 — Copyright year is out of date~~

| Field | Detail |
|---|---|
| Type | Content defect |
| Severity | Low |
| Area | Footer |
| Status | Resolved locally |

**Observed:** Homepage, Badges, and Info footers show **© 2024 Zoonou. All rights reserved.**  
**Requested change:** Update the copyright to 2027.

Also noted: the login page has no copyright footer.

**Resolution:** Homepage, Badges, and Info footers now show © 2027. The login page still has no copyright footer.

---

### ~~LH-07 — Badges button on the Badges page does not match the homepage~~

| Field | Detail |
|---|---|
| Type | UI defect |
| Severity | Low |
| Area | Badges page header |
| Status | Resolved locally |

**Observed:**

| Page | Badges button |
|---|---|
| Homepage | Dark slate, with Info, Badges, Profile, Logout |
| Badges page | Bright blue active button; Info and Profile missing |

Homepage Badges uses `--primary-color` (`#2c3e50`). `frontend/badges.html` hardcodes a brighter blue and an `.active` style.

**Suggested fix:** Reuse the homepage header button set and colours on the Badges page.

**Resolution:** The Badges page now uses the same Info / Badges / Profile / Logout header set and shared button styles.

---

## Additional defects

### ~~LH-08 — Pass percentage is inconsistent across the learner UI~~

| Field | Detail |
|---|---|
| Type | Defect |
| Severity | Medium |
| Area | Info, Badges, quiz intro |
| Status | Resolved locally |

**Observed:**

- Info page: “80% or higher is considered passing”
- Badges: “Complete the … quiz with 80%+ score”
- Issue Verification and Exploratory intro: Pass Percentage 80% after settings load
- Completed Issue Verification and Non-Functional intros on 23 December 2026: Pass Percentage **70%**, even though the loaded quiz pass percentage was 80%
- Ticket Template intro previously showed Pass Percentage 70%

Learners can see more than one pass rule. The intro can render the default 70% before admin pass settings load. Badge and Info copy are hardcoded to 80%.

**Suggested fix:** Drive every learner-facing pass percentage from the admin setting for that quiz, and do not render the intro until that value is loaded.

**Resolution:** Quiz intros wait for pass settings, and Info/Badges copy now refers to the configured pass percentage rather than a hardcoded 80%.

---

### ~~LH-09 — Header navigation is inconsistent~~

| Field | Detail |
|---|---|
| Type | Defect |
| Severity | Low |
| Area | Learner pages |
| Status | Resolved locally |

**Observed:**

- Homepage: Info, Badges, Profile, Logout
- Info: Info, Badges, Hub
- Badges: Badges, Logout
- Quiz pages: Logout only

**Resolution:** Info, Badges, and learner quiz pages now use the same Info / Badges / Profile / Logout header set.

---

### ~~LH-10 — Timeout scoring disagrees between stored answers and admin~~

| Field | Detail |
|---|---|
| Type | Defect |
| Severity | High |
| Area | Quiz timeout / admin scoring |

Covered under LH-03. A timed-out question can store the correct option text and a successful comment, keep the option experience, and still save `isCorrect: false`. Learner review then shows Incorrect. Admin View Questions can mark the same question passed because experience is greater than 0.

Timeouts should remain incorrect, should not keep a success comment, and admin should honour that. History should also store `timedOut`.

**Resolution:** Covered by the LH-03 scoring fix. New attempts store `timedOut`, keep timeouts incorrect, and use the timeout comment in learner review and Admin View Questions.

---

### LH-11 — Admin user details can show stale quiz status

| Field | Detail |
|---|---|
| Type | Defect |
| Severity | Medium |
| Area | Admin → Users → View Details |

**Observed:** After JettNash completed Non-Functional Testing, the already-open details overlay still showed Non-Functional as Not Started, 0/15. The quiz-questions API already had the 100% attempt. Reopening details is required to see the new result.

---

### LH-12 — Admin Attempts often stays at 0

| Field | Detail |
|---|---|
| Type | Defect |
| Severity | Low |
| Area | Admin → Users → View Details |

**Observed:** Completed quizzes such as Communication and Issue Verification showed Attempts: 0. Tester Mindset showed Attempts: 2. Attempt counting is unreliable.

---

### LH-13 — Some guide links include a trailing `?`

| Field | Detail |
|---|---|
| Type | Defect |
| Severity | Low |
| Area | Homepage View Guide |

**Observed:** Issue Verification, Reports, and Risk Analysis guide URLs end with `?`.

---

### ~~LH-14 — Homepage pass/fail visibility is controlled by an admin setting~~

| Field | Detail |
|---|---|
| Type | Configuration note |
| Severity | Low |
| Area | Homepage |
| Status | Resolved locally as documentation; admin setting left unchanged |

Admin → Quiz Configuration includes **Show Pass/Fail Status**. When enabled, completed homepage cards show Passed or Failed. When disabled, completed quizzes show a neutral **Completed** state.

Live configuration currently has `showIndexStatus: false`, so completed cards use the grey completed-neutral style and hide PASS/FAIL badges. Exploratory at 73% therefore looks the same as a 100% completion. That matches the current admin setting and the Info page note about neutral completed status.

This is not logged as a product defect while the setting is off. If pass/fail needs to be visible, enable **Show Pass/Fail Status**. The Info page should describe whichever mode is actually configured.

**Resolution:** Admin visibility was left unchanged. The Info page now describes that homepage pass/fail display depends on **Show Pass/Fail Status**.

---

### ~~LH-15 — Per-question feedback visibility is controlled by an admin setting~~

| Field | Detail |
|---|---|
| Type | Configuration note |
| Severity | Low |
| Area | Quiz outcome screen |
| Status | Resolved locally as documentation; admin setting left unchanged |

Admin → Quiz Configuration includes **Show Question Feedback**. When enabled, each answer can show Correct/Incorrect and the teaching comment. When disabled, the outcome screen shows neutral text such as “Thank you for your answer. Let's continue to the next question.”

Live configuration currently has `showQuestionFeedback: false` and `showEndResults: true`. Learners therefore do not see correctness after each question, but they do see the teaching comments in the end-of-quiz review.

This is not logged as a product defect while the setting is off. The Info page should say that question-by-question feedback depends on this admin setting.

**Resolution:** Admin visibility was left unchanged. The Info page now says question feedback depends on **Show Question Feedback** and end results depend on **Show End Results**.

---

### ~~LH-16 — Info page does not match actual learner behaviour~~

| Field | Detail |
|---|---|
| Type | Content defect |
| Severity | Medium |
| Area | Info page |
| Status | Resolved locally |

**Requested change:** Adjust the Info page so it describes what the live product actually does.

Current Info claims that do not match the live learner experience:

- Pass mark is always “80% or higher”. Pass percentage is admin-configured, currently 80% by default, and can differ by quiz.
- Badge award text is hardcoded to 80%.
- Colour guide labels “Completed (Below 80%)” and “Completed (80% or Higher)” even when homepage pass/fail is hidden by admin setting.
- Profile settings can show overall completion percentage, quizzes completed/passed/in progress, and learning history. The live profile overlay only shows username, role, and change password.
- Badges can be shared. The Badges page has no share action.
- Timer always shows in the top-right. Timers can be disabled; live quizzes currently show **No time limit**.
- The page does not mention that question feedback and homepage pass/fail visibility are admin-controlled.

**Suggested fix:** Rewrite the Info page to the current behaviour:

- Pass percentage comes from admin settings and may vary by quiz.
- Homepage completed cards show either pass/fail or a neutral Completed state, depending on **Show Pass/Fail Status**.
- Question feedback after each answer depends on **Show Question Feedback**. End results depend on **Show End Results**.
- Profile currently shows account details and password change. Progress is shown on the homepage and Badges page.
- Remove badge sharing unless that feature is added.
- Describe timers as optional and admin-controlled.

**Resolution:** The Info page now describes admin-configured pass percentage, optional timers, profile limits, badge progress without sharing, and the admin visibility settings.

---

### ~~LH-17 — Quiz content typos and awkward labels~~

| Field | Detail |
|---|---|
| Type | Content defect |
| Severity | Low |
| Area | Question banks / homepage and admin labels |
| Status | Resolved locally |

The following content issues were confirmed in the question banks or display names. Suggested corrections are included for the later fix pass.

**Spelling and grammar**

| Location | Current | Suggested |
|---|---|---|
| Non-Functional title | No-Functional Limitations | Non-Functional Limitations |
| Content Copy option | inconsitencies | inconsistencies |
| Content Copy outcome | Content testing should specifically addresses platform consistency. | Content testing should specifically address platform consistency. |
| Content Copy outcome | These type of issues | These types of issues |
| Issue Verification outcome | While new issue can be stated | While a new issue can be stated |
| Issue Verification outcome | Comprehensive reporting needed is required | Comprehensive reporting is required |
| Issue Verification outcome | which & how many issues | which issues, and how many, |
| Issue Verification outcome | which that has tickets are intended for verification | which tickets are intended for verification |
| CMS Testing option | Skim read submitted documentation submitted by the client | Skim-read the documentation submitted by the client |
| CMS Testing outcome | may yet not be | may not yet be |
| Email Testing outcome | may not yet not be set up | may not yet be set up |
| Email Testing outcome | disrupt on going monitoring | disrupt ongoing monitoring |
| Email Testing outcome | missing final full stop | add the missing full stop |
| Ticket Template option | 'This size of this image is inconsistent... | 'This size of this image is inconsistent... → 'The size of this image is inconsistent... |
| Ticket Template outcome | Correct - Immediate reporting ensures accuracy and ensures | Immediate reporting keeps the details accurate and gives the developer more time... |
| Raising Tickets option | The testers opinion | The tester's opinion |
| Communication / Functional Interview outcome | chat channels cant provide | chat channels can't provide |
| Script Metrics outcome | wont address | won't address |
| Standard Script Testing outcome | starts with lowercase “both positive tests” | capitalise the sentence |
| Non-Functional outcomes | leading spaces before “While some types...” and “Non-functional testing should be performed...” | remove the leading spaces |
| Non-Functional outcome | starts with lowercase “when a test is selected” | capitalise the sentence |

**Awkward homepage / admin labels**

- Homepage description for Content Copy: “Test content copying” → “Test content and copy proofing”
- Homepage description for Standard Script Testing: “Test standard script” → “Practise the standard script testing approach”
- Admin and quiz intro titles are longer than homepage titles, for example “Issue Verification & Validation” vs “Issue Verification”. Align the visible names, or keep the shorter homepage name and use the longer title only on the quiz intro.

British spellings such as behaviour, prioritise, and specialised are consistent with the rest of the question banks and are not logged as defects.

**Resolution:** The listed spelling, grammar, and homepage description corrections are applied. Homepage titles stay shorter, and the longer quiz intro titles remain on the intro screens.

---

## Additional improvements

### ~~LH-18 — Make quiz cards’ primary action obvious~~

Add **Go to Quiz** as requested in LH-04, and keep **View Guide** as the secondary action.

**Resolution:** Covered by LH-04.

### ~~LH-19 — Align all pass/fail copy with admin settings~~

Quiz results, intro Pass Percentage, Info, Badges, homepage status, and recommendations should all use the configured pass percentage for that quiz.

**Resolution:** Covered by LH-02 and LH-08.

### ~~LH-20 — Show outcome comments in Admin View Questions~~

View Questions currently shows status, question, selected answer, and correct answer. Adding the stored comment would make LH-03 easier to verify.

**Resolution:** Admin View Questions now includes a Comment column.

### ~~LH-21 — Keep learner headers consistent~~

Use the same Info / Badges / Profile / Logout set on Info, Badges, and quiz pages where those actions are available.

**Resolution:** Covered by LH-09.

### LH-22 — Review hardcoded 15-question assumptions

Homepage progress, category totals, and several quiz scripts assume 15 questions. If quiz length becomes configurable, those displays will drift.

---

## Suggested resolution order

1. ~~LH-02 conflicting quiz result statuses, using the shared `BaseQuiz` pass-percentage fix~~
2. ~~LH-03 / LH-10 correctness mismatch between learner results, stored history, and Admin View Questions~~
3. ~~LH-01 progress bar and completed-quiz 0/15 header~~
4. ~~LH-04 / LH-18 Go to Quiz~~
5. ~~LH-05 ticket phrasing~~
6. ~~LH-08 / LH-16 pass percentage and Info page accuracy~~
7. ~~LH-17 content corrections~~
8. ~~LH-07 Badges button and LH-09 header consistency~~
9. ~~LH-06 copyright 2027~~
10. ~~LH-14 and LH-15 only if the current admin visibility settings should change~~ — settings left unchanged; Info page updated

Still open: LH-11, LH-12, LH-13, LH-22.
