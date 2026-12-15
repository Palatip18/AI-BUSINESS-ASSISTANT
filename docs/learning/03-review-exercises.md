# แบบฝึกหัดตรวจ implementation

1. เหตุใด RLS-filtered count ไม่พอสำหรับ global unique index? อธิบายทั้งแถวต่างร้านและ concurrent transactions
2. เมื่อ PostgreSQL เจอ unique violation เหตุใดต้อง rollback ถึง savepoint ก่อนเขียน ledger? Error ชนิดอื่นควรถูกกลืนหรือไม่?
3. แยก `reserve()` retry ออกจากสิทธิ์เรียก provider. ใน test ที่ใช้ deferred embedding promise ผู้เรียกคนที่สองทำอะไรกับ hold ของคนแรกได้บ้าง?
4. ให้ balance=100, held=90. ถ้าปล่อย expired hold 90 แล้วจองใหม่ 90 แต่ใช้ row snapshot เดิม จะได้ผลผิดอย่างไร?
5. การ lock แค่ usage ใน `markIndeterminate()` แต่ expiry lock wallet → hold ทำให้เกิด interleaving แบบใด? อ่าน test ที่ตรวจ waiting lock ผ่าน `pg_locks`
6. สองร้าน settle provider call ID เดียวพร้อมกัน: รวมยอด charge ต้องเท่าใด? แต่ละร้านตรวจ ledger อย่างไรโดยไม่อ่านแถวต่างร้าน?
7. ต่างกันอย่างไรระหว่าง provider รายงานศูนย์, ไม่รายงาน usage, และ duplicate attribution? อะไรปล่อย hold ได้ อะไรต้องคงไว้?
8. เหตุใด 20/20 Playwright tests และ MOCK DB tests จึงยังไม่พิสูจน์ live LINE, LLM quality, billing attribution หลัง crash หรือ production scheduler?

ทดลองตอบด้วย source locations และผลรันจริง ไม่ใช้จำนวน test เพียงอย่างเดียวเป็นหลักฐานความครบถ้วน
