import type { SolveOutput } from "@/domain/models.ts";

export interface SolveRequest {
  bands: Uint8Array[];
  width: number;
  height: number;
  keys: string[];
}

export type SolveResponse =
  | { type: "progress"; fraction: number }
  | { type: "done"; output: SolveOutput }
  | { type: "error"; error: string };
