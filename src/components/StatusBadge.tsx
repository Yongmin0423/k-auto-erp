import { SHIP_LABEL } from "@/domain/labels";
import type { DisplayStatus } from "./useBoard";

export function StatusBadge({ status }: { status: DisplayStatus }) {
  const s = SHIP_LABEL[status];
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${s.cls}`}>
      <span>{s.icon}</span>
      {s.label}
    </span>
  );
}
