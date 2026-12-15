import { formatDate } from "@/lib/format";

export type AuditRow = {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  outcome: string;
  actorUserId: string | null;
  createdAt: string;
};

const ACTIONS: Record<string, string> = {
  "store.onboard": "สร้างร้านค้า",
  "store.settings_update": "แก้ไขการตั้งค่าร้าน",
  "store.staff_invite": "เชิญพนักงาน",
  "store.staff_invite_revoke": "ยกเลิกคำเชิญพนักงาน",
  "store.staff_revoke": "ถอดสิทธิ์พนักงาน",
  "store.staff_join": "พนักงานเข้าร่วมร้าน",
};

export function AuditTable({ rows }: { rows: AuditRow[] }) {
  if (rows.length === 0) return <p className="text-muted-foreground">ยังไม่มีรายการ</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">ประวัติความปลอดภัย</caption>
        <thead>
          <tr className="border-b">
            <th scope="col" className="p-2">
              เวลา
            </th>
            <th scope="col" className="p-2">
              การกระทำ
            </th>
            <th scope="col" className="p-2">
              ผลลัพธ์
            </th>
            <th scope="col" className="p-2">
              ผู้ดำเนินการ
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b">
              <td className="p-2 whitespace-nowrap">{formatDate(r.createdAt)}</td>
              <td className="p-2">{ACTIONS[r.action] ?? r.action}</td>
              <td className="p-2">{r.outcome}</td>
              <td className="p-2 font-mono text-xs">{r.actorUserId ?? "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
