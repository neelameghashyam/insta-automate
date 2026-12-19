# Costs and free-tier limits

Designed to run at **$0/month** for one owner publishing up to a few Reels a day. Figures were checked against the official pricing pages in December 2026 ([research-notes.md](research-notes.md)). Free tiers change, so re-check them occasionally.

| Service                    | Free allowance                                                                                          | This app's typical use                                                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Workers**                | 100,000 requests/day; 10 ms CPU per invocation; 50 external subrequests per invocation; 5 cron triggers | about 1,440 cron runs a day plus your page views. One cron trigger. ≤ 40 external calls per run (enforced).                                         |
| **Workers KV**             | 100,000 reads/day, 1,000 writes/day                                                                     | about 2,900 reads a day (2 per cron run); writes only when the schedule changes                                                                     |
| **R2**                     | 10 GB-month storage; 1M Class A (writes); 10M Class B (reads); **egress free**                          | 100 Reels × ~50 MB ≈ 5 GB. Uploads: a few thousand writes. Instagram downloading each video is one read, and egress is free.                        |
| **Neon**                   | 100 CU-hours/month, 1 GB storage                                                                        | The KV gate keeps the database asleep except when work is due, once an hour, and while you use the app. Roughly 15–30 CU-h a month. Data: a few MB. |
| **Instagram API**          | Free                                                                                                    | Publishing quota per account per 24 h; the app checks it live                                                                                       |
| **Meta developer account** | Free                                                                                                    |                                                                                                                                                     |
| **Domain**                 | (none)                                                                                                  | Optional custom domains need a domain on Cloudflare (you probably already have one; registration is paid)                                           |

## What could cost money, and the guardrails

- **R2 storage over 10 GB**: billed at about $0.015/GB-month (only if your account has a payment method). The app shows usage against a configurable allowance, warns at 80%, and can delete files after publishing.
- **Neon compute running out**: the free plan suspends the project for the rest of the month rather than charging. Don't run external tools that keep connections open against it.
- **Workers paid plan**: not needed. If you exceed 100k requests a day the extra requests fail. They are not billed on the free plan.

Nothing in the app requires a paid plan or a credit card.
