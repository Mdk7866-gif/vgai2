# Customer billing

[Shared ledger](shared/ledger.md) defines what counts as spend, purchase or grant. Paths below are under `backend/app/` or `frontendweb/src/`.

## Spending

Use `credits.py` helpers **before** provider work. The `spend_credits` RPC is authoritative for concurrent spend; insufficient balance maps to HTTP 402. Never replace it with a read/check/write. Project reservation books a separate expense RPC and compensates the debit if booking fails. Matching refund helpers reverse both balance and spend when provider work fails. Cancellation after generation starts and stale successful results are not refunds. Animation cancelled during first-frame prompt preparation is refundable if video has not yet been submitted.

| Action | Where the price is defined and mirrored |
|---|---|
| Scene split | `routes/project/scenesplitcommon.py`: manual `ceil(words/200)`, Base `ceil(words/100)`, Pro **3 × rounded Base**. Check project page and `GenerateScenesManualPopUp`. Don't multiply an already rounded manual estimate. |
| Images, thumbnail, animation, rewrite | `credits.py` sets in-app image rates: Base **5** and Pro **25** per image, including scene images, thumbnails, character sheets and style demos. `lib/credits.ts` mirrors them. Scene Regenerate can add a separate 1-credit text rewrite. Animation pricing is separate. |
| Research and scripts | `routes/scriptgenerationtemplate/viralscripttopicresearch.py`; research is flat, scripts and Improvise round up using the stored length band's upper bound. Check script page and feedback dialog. |
| Drafts and demos | `routes/library_chat_workspace.py` and `LibraryWorkspaceChat.tsx`. Send shows the text cost (Luna **2** or Sol **5** per message), the Base image price (5 each), and the maximum cost (22 or 25). An edit uses one text call with a completion limit and no retries; automatic rendering is limited to four images per send. Reserve text first, then reserve exactly the required images before rendering. If the edit or its automatic previews fail, refund those reservations and keep the prior drafts. The explicit **2 more demos** action costs 10 credits. A stale older sheet can be rendered at Save for 5, shown in advance. |

Studio Help uses a separate fixed **1 credit per message** (`routes/studio_help.py`, `StudioHelp.tsx`). An authenticated request reserves miscellaneous credits before one bounded Luna call with no retries. A failed or empty answer refunds the credit. Opening Help, choosing a sample question, and reading the transcript are free.

Manual scene splitting and manual image prompts charge **before** opening the copy tool. Scene JSON paste-back retries are free. A usable automatic split draft that needs narration review is charged at the normal rate even if discarded; confirming it does not call the model or charge again. Failed or structurally invalid automatic drafts are refunded. Manual image prompt copying still costs `ceil(saved scenes/5)`; it does not call an image model, so Base/Pro rates do not apply. For Regenerate, reserve rewrite and image costs separately. If the second reservation fails, reverse the rewrite fee; if rendering fails after a successful saved rewrite, only refund the rendering cost.

`CreditBalanceContext` owns the shared pill. Use `refreshBalance` for preflight and reconciliation after errors/cancels, functional `reserveBalance` for optimistic spending and `setBalance` for authoritative replies. Test parallel clicks, insufficient funds and failures, not just the happy path.

## Razorpay and profile

`components/profile/AddCreditsPopUp.tsx` takes USD input (100 credits per dollar), but Checkout bills INR at 100 paise per credit. Keep `PAISE_PER_CREDIT` aligned with `routes/payments/crud.py`, not an independent FX conversion. `/payments/create-order` writes pending; `/payments/verify` validates the signed Checkout callback. The **registered** `/payments/webhook` verifies `X-Razorpay-Signature` over raw bytes with `RAZORPAY_WEBHOOK_SECRET` before parsing. No user session is required. Handle `payment.captured` and `payment.failed`. Both success paths use locked `settle_credit_topup`; failure updates must not overwrite a successful settlement. Test duplicate, out-of-order and concurrent callbacks with fixtures.

`PaymentAndUsageHistoryTabCard` fetches history on first tab visit; refresh after top-up. Show payment IDs for successes and failed attempts when available, never pending attempts or signatures. A failed-payment notice explains no credits were added, usual reversal within five working days plus bank processing, and support. Purchased credits don't expire and are non-refundable. Coordinate policy changes with pricing/legal pages and [deployment prerequisites](../DOCKERHUB_DEPLOY.md).
