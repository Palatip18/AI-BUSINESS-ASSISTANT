# Credit Engine: อ่านพร้อม source และ regression tests

อ้างอิง `apps/api/src/billing/credit-engine.ts`, `billing.db-spec.ts`, `credit-regressions.db-spec.ts` และ `knowledge/knowledge.db-spec.ts`. เครดิตเป็น SIMULATED; ไม่ใช่เงินจริง. ใช้ bigint minor units และ captured rate versions

## Transaction boundaries

1. เปิด tenant transaction; lock wallet → hold/usage → ledger ตามลำดับเดียวกัน
2. `reserveForCall()` จอง worst-case credits และ commit ก่อนเรียก provider
3. เรียก provider นอก transaction โดยมี token/deadline bounds
4. เปิด transaction ใหม่เพื่อ `settle()`, `release()` หรือ `markIndeterminate()`

`reserve()` เป็น low-level idempotent lookup: call key เดิมที่ยัง HELD และ input ตรงกันคืน `existing:true`. Flag นี้ไม่ได้อนุญาตให้เรียก provider อีกครั้ง. Runtime callers ทุกตัวใช้ `reserveForCall()` ซึ่งปฏิเสธ existing reservation ด้วย 409 ก่อนเข้าสู่ provider error handler; ผู้แพ้จึงไม่ปล่อย hold ของผู้ชนะ

หลัง `releaseExpiredHolds()` เปลี่ยนยอด held ต้องอ่าน wallet ใหม่ก่อนตรวจ available balance. Row ที่เคย SELECT มาเป็น snapshot แม้ยังถือ lock อยู่

## Settlement และ SAVEPOINT

Global partial unique index บน `(provider, model, provider_call_id)` ยังคงอยู่ และครอบคลุมทุก tenant. RLS ซ่อนแถวต่างร้าน ดังนั้น `count()` ก่อน update ป้องกัน duplicate ไม่ได้ และยังมี check-then-write race

`settle()` claim provider ID ด้วย update หนึ่ง column ใต้ SAVEPOINT ก่อนเขียน billable lines. ถ้า unique index แจ้ง `P2002`, ใช้ `ROLLBACK TO SAVEPOINT` แล้ว `RELEASE SAVEPOINT` ทำให้ transaction ใช้งานต่อได้. Error อื่นปล่อยออกไปให้ transaction ทั้งก้อน rollback. ไม่ตั้ง privileged RLS context เพื่อหาแถวคู่กรณี

Call ID ซ้ำ → ไม่หักเครดิตซ้ำ, billable counters คงศูนย์, usage เป็น `PENDING_RECONCILIATION`, hold ปิดและคืนเต็มผ่าน HOLD_RELEASE. Counters ศูนย์แปลว่าไม่รับรองยอด billable ของรายการนี้; status บอกความไม่แน่นอน ไม่ใช่หลักฐาน provider ใช้ศูนย์ tokens. ไม่เปิดเผย tenant หรือ usage ID ของรายการเดิม

Call ID เป็น null ใช้ได้หลายรายการ; ไม่ถือว่าเป็น ID ซ้ำ. Retry ของ hold ที่ปิดแล้วคืน charge เดิมและไม่สร้าง ledger effect ใหม่

## Missing usage, bound และ rejection

- ต้องรายงานทุกหมวดที่จองไว้ หมวดละหนึ่งค่า ไม่ติดลบ; missing/negative/unknown/repeated category → คง HELD และตั้ง reconciliation โดยไม่แต่งยอดใช้. ภายหลังเรียก `settle()` ด้วยข้อมูลครบเพื่อ settle hold ที่ยัง HELD ได้
- รายงานศูนย์ครบทุกหมวด → settle ศูนย์และคืน hold
- Usage เกิน bound → หักไม่เกินที่จองไว้ และ flag reconciliation
- Provider ยืนยันว่าไม่ bill → `release()` คืนเต็มครั้งเดียว
- Timeout/unknown result → `markIndeterminate()` ใช้ wallet → hold locks เช่นเดียวกับ expiry; คง hold และ flag. Expiry ไม่ปล่อย usage ที่ถูก mark แล้ว

Ledger append-only. HOLD เพิ่ม held; CHARGE ลด balance และ held; HOLD_RELEASE ลด held ส่วนที่เหลือ. ตรวจ `wallet.balance = SUM(balance_delta)` และ `wallet.held = SUM(held_delta)` แยกต่อ tenant รวมถึงหลัง concurrent duplicate settlement

## ข้อจำกัดที่ยังเปิด

ไม่มี automated credit reconciliation worker หรือ correction UI/API. Duplicate record ไม่เก็บ disputed provider ID/raw reported units และ hold ปิดแล้ว จึงเรียก `settle()` ซ้ำเพื่อแก้ attribution ไม่ได้ ต้องมีขั้นตอน reconciliation ที่ออกแบบและตรวจเพิ่ม. FR-09.04 จึงยังเป็น Partial

Expiry ของ usage PENDING ยังอาศัยสมมติฐานว่าไม่มีผล provider ค้างอยู่; process crash หลังส่ง request แต่ก่อน markIndeterminate อาจแยกไม่ออกจากงานที่ยังไม่เคยส่ง. Checkpoint นี้แก้ race ของ marker ที่ทำงานอยู่ แต่ไม่ได้พิสูจน์ crash-safe external exactly-once invocation
