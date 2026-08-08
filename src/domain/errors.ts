// Pure domain error hierarchy (mirrors phantomatte.domain.errors). No IO.

export class PhantomatteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class ClassificationError extends PhantomatteError {}
export class EditError extends PhantomatteError {}
export class FitError extends PhantomatteError {}
export class CodecError extends PhantomatteError {}
export class CancelledError extends PhantomatteError {}
