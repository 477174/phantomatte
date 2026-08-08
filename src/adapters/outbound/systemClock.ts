import type { ClockPort } from "@/application/ports.ts";

export class SystemClock implements ClockPort {
  nowUtcStamp(): string {
    return new Date().toISOString();
  }
  newRunId(): string {
    return crypto.randomUUID();
  }
}
