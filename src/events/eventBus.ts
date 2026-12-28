// Typed pub/sub EventBus (EventBusPort impl). Pure TS, no DOM.

import type { PipelineEvent, PipelineEventType } from "./events.ts";

export interface EventBusPort {
  emit(e: PipelineEvent): void;
  on(type: PipelineEventType | "*", handler: (e: PipelineEvent) => void): () => void;
}

export class EventBus implements EventBusPort {
  private handlers = new Map<string, Set<(e: PipelineEvent) => void>>();

  emit(e: PipelineEvent): void {
    this.handlers.get(e.type)?.forEach((h) => h(e));
    this.handlers.get("*")?.forEach((h) => h(e));
  }

  on(type: PipelineEventType | "*", handler: (e: PipelineEvent) => void): () => void {
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    set.add(handler);
    return () => set!.delete(handler);
  }
}
