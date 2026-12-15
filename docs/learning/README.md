# Learning Pack — review checkpoint 2026-12-15

อ่านจาก implementation ที่ตรวจใน review branch นี้ ข้อจำกัดและผลรันอยู่ใน [QA checkpoint](../qa/CHECKPOINT-20261215.md) และ [Requirement Audit](../REQUIREMENT-AUDIT-145.md) ไม่ถือว่า mock tests พิสูจน์ live providers

1. [Architecture และ request flow](01-architecture.md)
2. [Credit Engine และ transaction recovery](02-credit-engine.md)
3. [แบบฝึกหัดตรวจหลักฐาน](03-review-exercises.md)

SRS ภาษาไทยและอังกฤษเป็นขอบเขตข้อกำหนด ส่วน source code และ migrations เป็นหลักฐานพฤติกรรมจริง เอกสารนี้ไม่เปลี่ยน SRS และไม่ประกาศพร้อม production

## Added in the final-completion round (read these files)
- `apps/api/src/line/recipient-link.ts`: FR-08.08. Member requests a one-time code (`POST /store/reports/recipients/:id/link-code`, hash stored, 15 min), sends `LINK <code>` to the store OA; the signed webhook userId is the only identity evidence; mismatch burns the code and stays PENDING; `STOP` opts out. Hooked in `LineService.ingest` before customer handling.
- `apps/api/src/assistant/inbox.service.ts` `conversations()`: FR-03.03 filters (`filter`, `q`).
- `apps/api/src/gap-tests/*`: one spec per audit gap; each header says which requirement it proves. `pnpm test:db` (all) and `pnpm test:db:seed` (seed on an empty DB).
- `tests/e2e/tests/responsive-a11y.spec.ts`, `ui-states.spec.ts`: viewport + axe, empty/error/drill-down.
- `docs/EXTERNAL-DEPENDENCIES.md`: what still needs LINE/OpenAI/Google/deploy.
