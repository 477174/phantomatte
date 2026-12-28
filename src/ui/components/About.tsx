import { Github, ExternalLink, Star } from "lucide-react";

const REPO_URL = "https://github.com/477174/phantomatte";

// GitHub sends X-Frame-Options: deny, so a repository cannot be iframe-embedded.
// Instead we present a rich repo card that opens the project on GitHub.
export function About() {
  return (
    <div className="flex flex-col gap-4">
      <a
        href={REPO_URL}
        target="_blank"
        rel="noreferrer noopener"
        className="group flex items-center gap-3 rounded-lg border border-border bg-muted/30 p-4 transition-colors hover:border-primary/50 hover:bg-muted/50"
      >
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-background">
          <Github className="h-6 w-6 text-foreground" />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="font-display text-sm font-semibold text-foreground">477174 / phantomatte</span>
          <span className="truncate text-xs text-muted-foreground">{REPO_URL.replace("https://", "")}</span>
        </span>
        <ExternalLink className="ml-auto h-4 w-4 shrink-0 text-muted-foreground transition-colors group-hover:text-primary" />
      </a>

      <a
        href={REPO_URL}
        target="_blank"
        rel="noreferrer noopener"
        className="inline-flex items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
      >
        <Star className="h-4 w-4" /> View the project on GitHub
      </a>
    </div>
  );
}
