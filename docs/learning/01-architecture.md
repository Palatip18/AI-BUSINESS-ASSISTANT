# Architecture ตาม source ปัจจุบัน

Browser → Next.js 16 (`apps/web`) → same-origin `/api` rewrite → NestJS 12 (`apps/api`) → Prisma 7 pg adapter → PostgreSQL + pgvector

`app.module.ts` รวม Database, Metrics, Auth, Store, Platform, Inventory, Storage, Orders, Billing, Line, AiProvider, Knowledge, Assistant, Dashboard และ Reports เป็น modular monolith. ไม่มี frontend authority สำหรับยอดเครดิต สต็อก การยืนยันชำระเงิน หรือสิทธิ์

Protected requests ผ่าน `AuthGuard`: ตรวจ session, role และ active membership; writes ต้องผ่าน origin/CSRF checks. Service derive merchant ID จาก actor หรือ verified webhook binding แล้วใช้ `PrismaService.withTenant()` เปิด transaction และตั้ง `set_config('app.merchant_id', id, true)`. Context มีอายุเฉพาะ transaction. RLS ปฏิเสธข้อมูลต่างร้าน และ composite FK ป้องกันการเชื่อม parent ต่างร้าน

`withSerializedTransactions()` จัด SQL statements ภายใน transaction connection เดียวให้ทำตามลำดับ เพื่อหลีกเลี่ยง pg concurrent-query deprecation. คนละ transaction ยังทำงานพร้อมกันได้. `withTenant()` retry เฉพาะ deadlock/serialization failures แบบจำกัดครั้ง; callback จึงต้องไม่มี provider calls หรือ side effects นอกฐานข้อมูล

Knowledge ใช้ extract → review/approve → chunk → embedding → pgvector → publish current generation. Retrieval filter tenant/approval/version/model ก่อน ranking. Assistant ใช้ scoped tools และต้องมี explicit confirmation ก่อน reserve stock. Reports สรุป canonical DB aggregates และเรียก model เพื่อ narrative เท่านั้น

การทดสอบใช้ MOCK embeddings/chat/LINE และ synthetic stores. R2 storage, live OIDC, real LINE OAs และ live LLM quality ยังไม่ผ่านการยืนยันใน checkpoint นี้. Report recipient account linking ยังไม่ implement. ดู audit เพื่อแยก implemented, mock-only, partial และ blocked
