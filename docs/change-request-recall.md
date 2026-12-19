# Change request: batch recall

**From:** Meera Kulkarni, Operations Head, Greenkettle Pharmacy Group
**Received:** 9 Dec 2026
**Reply sent:** 16 Dec 2026 (Team No 5 chat, to mentor Shaurya Pandey)
**Status:** No approval received by 19 Dec, so it moves to Phase 2 (first item). v1.0.0 stays as planned.

## The request

"We had a recall notice yesterday for a batch of pantoprazole and it took us most of the day on the phone to find where it was. I need to be able to enter a batch as recalled and have it blocked everywhere at once."

## What changes

- A new **Recall batch** action: staff enter the medicine, the batch number and a reason. The batch is marked Recalled, with who did it and when.
- A recalled batch is **blocked at all 7 sites at once**: it cannot be issued, transferred or dispatched.
- Stock already **in transit** is flagged. When it arrives it is received but stays blocked.
- A **Where is this batch?** view shows the units at each site and in transit, so nobody has to phone around.
- Open screens update instantly (live updates already exist), with a Recalled badge in inventory and batch views.
- Recalled batches go on the return-to-supplier list.

## Effort

About **2-3 working days** for one developer:

| Part | Time |
|---|---|
| Database + recall and where-is-it API | 1 day |
| Blocking rules in transfers and issues + tests | 1 day |
| Screens (recall form, badge, where-is-it view) | 0.5-1 day |

## Risk

- **Medium.** It touches the transfer and issue rules. Automated tests run on every change to catch mistakes.
- **Opening stock has no supplier batch numbers.** The item file gave expiry dates only, so opening stock is stored as `OPEN-<expiry date>`. A recall by supplier batch number can only match stock received through purchase orders, unless the client sends batch numbers for current stock.
- Units **already sold** to customers cannot be blocked by the system.
- **Timeline:** release v1.0.0 is due 25 Dec. It was offered for v1.0.0 if approved by 18 Dec; otherwise it is the first item of Phase 2.

## Already in place that helps

- Expired batches are already blocked at transfer create and dispatch (PR #14). Recall will reuse the same blocking check.