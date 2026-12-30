# Shared credit ledger

Both apps read the same `users.current_credit_balance`. The meaning of each record matters more than the balance alone. See [SQL functions](../../vgaidatabase.sql) and the [migration ledger](../../../vgai2admin/migration/README.md).

| Record | Meaning and owner |
|---|---|
| `credit_topups` | Customer Razorpay orders. Only `success` counts toward paid totals. Keep pending/failed attempts visible for support. The stored checkout signature is never customer-facing. |
| `admin_credit_grants` | Free credit with a balance-after audit value, **never a purchase**. `grant_kind=welcome` is the one-time 30-credit bonus for a new account, created by customer `create_user_with_welcome_bonus` on first account sync. Existing balances and prior welcome grants keep their original amounts. The RPC is service-role only. `admin` denotes operator grants. Don't fake a Razorpay order. |
| `project_expence_tracker` | Exact historical spelling. One running total per project, not a transaction log. Snapshot project ID and name with no project FK, so deletion preserves spend. Join to live projects only to decide availability and display metadata. |
| `users.miscellaneous_credit_spent` | Non-project work such as research, scripts and library generation. Don't double-book as project spend. |

Customer `credits.py` supports project kinds LLM, image, animation and voiceover. SQL additionally supports project-level miscellaneous spend. Admin includes that column; the customer usage view currently uses user-level miscellaneous. Before booking into a new category, reconcile **both** usage views and totals. Never infer spend simply by subtracting balance from purchased credits.

See [customer charges and verification](../billing.md) and [admin support/grants](../../../vgai2admin/context/payments.md). Changes to grants, settlement or spend accounting must cover concurrent requests, retries and deleted projects without touching live balances.
