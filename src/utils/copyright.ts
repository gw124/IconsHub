/**
 * 版权年份计算（纯函数，便于测试）。
 * - autoRange=false：只显示起始年份；
 * - 起始年份缺失、等于或晚于当前年份：只显示当前年份；
 * - 其余情况显示“起始年份-当前年份”。
 */
export interface CopyrightInfo {
  startYear: number | null;
  autoRange: boolean;
}

export function formatCopyrightYear(info: CopyrightInfo | null | undefined, now: Date = new Date()): string {
  const currentYear = now.getFullYear();
  const start = info && Number.isInteger(info.startYear) ? (info.startYear as number) : null;
  const validStart = start !== null && start >= 1 && start <= 9999 ? start : null;
  if (!info || info.autoRange === false) {
    return String(validStart !== null && validStart < currentYear ? validStart : currentYear);
  }
  if (validStart === null || validStart >= currentYear) return String(currentYear);
  return `${validStart}-${currentYear}`;
}
