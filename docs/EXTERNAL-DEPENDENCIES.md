# External dependencies still required

Items below are developed and tested against MOCK providers only. They stay "Implemented but Mock Only" or "Blocked by External Services" until the Owner supplies the listed items and the live test passes. Nothing here has been verified live.

## A. LINE OA (two independent store OAs)
| Requirement | Done | Missing | Owner provides | Connect | Test after connecting |
|---|---|---|---|---|---|
| FR-01.06, SEC-13, AC-29 | Encrypted write-only credentials, Get Bot Info + signed-destination check against MOCK client, rotation, replace | Live Get Bot Info and webhook destination check | For each of 2 stores: channel ID, channel secret, long-lived channel access token; public HTTPS webhook URL | Dashboard > LINE: enter credentials (re-auth), set webhook URL shown by the app in LINE Developers Console, disable native auto-reply | Press Verify; send a text from a real LINE account; confirm one webhook stored; repeat for store B and confirm no cross-delivery |
| FR-03.01, FR-03.04, FR-07.03, FR-06.01 | Signed webhook ingest, dedupe, reply/push via MOCK, evidence upload via web | Live receive/reply/push; LINE image event to payment evidence | Same as above; test LINE accounts (friends of each OA) | Same | Send text and image; observe inbox, reply-token reply, manual push after takeover |
| FR-08.08 | Link code (`LINK <code>`), STOP opt-out, signed-event binding, pending until identity matches, MOCK-tested | Live LINE userId capture | Each recipient adds the OA as friend | Owner adds recipient row; member requests code in Reports page; member sends `LINK <code>` to the OA | Row becomes VERIFIED; `STOP` disables it |
| FR-08.09, AC-28 | Push with retry key, quota/cap check, per-recipient delivery state | Live push, real quota read | Same; confirm free message allowance, never enable paid overage | Enable schedule, set time | Generate report; verify push received; check delivery state SENT vs received; quota exhaustion path |

## B. LLM / embeddings (OPENAI_API_KEY and model choice)
Requirements: FR-04.01, 04.02, 04.03, 04.09, 04.10, FR-06.02, FR-08.06, AC-05, AC-25, BR-17, BR-18.
Done: tool-calling workflow, RAG chunking/indexing/retrieval, grounding rules, credit reservation/settlement; verified with MOCK model and mock embeddings only.
Missing: live Thai understanding, relevance threshold on real embeddings, model-change reindex, live slip vision, report narrative validation.
Owner provides: provider key, chat/embedding model IDs, spend cap. Set `OPENAI_API_KEY`, `OPENAI_CHAT_MODEL`, embedding model env vars (see `.env.example`).
Test: run the evaluation set (missing/conflicting evidence, injection, cross-store chunks) and compare to mock results; check usage rows and ledger settle actual usage.

## C. Google OAuth (FR-01.01, FR-01.05, SEC-01, AC-01)
Done: server-side OIDC validation with issuer/subject, no email-only linking (mock IdP).
Owner provides: Google OAuth client ID/secret and redirect URIs. Test: live sign-up, link, state/nonce/PKCE tamper attempts.

## D. Deployment (FR-08.07, AC-14, NFR hosted checks)
Done: in-process scheduler with dedupe, local build/E2E. Missing: scheduler heartbeat in target deployment, hosted smoke and mobile run. Needs Owner deployment approval (no deploy done).

## E. Other
- FR-06.06 / BR-06 / AC-04 / AC-13 / AC-16 / AC-25: paid slip-verification provider add-on needs a provider, trusted evidence contract and Owner approval of cost.
- FR-08.13: live cost evidence needs a billing-export source.
- SEC-09: retention purge job is not implemented; policy needs Owner decision.
