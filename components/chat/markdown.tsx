"use client";

import { cjk } from "@streamdown/cjk";
import { code } from "@streamdown/code";
import { math } from "@streamdown/math";
import { mermaid } from "@streamdown/mermaid";
import {
  isValidElement,
  memo,
  useMemo,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { Streamdown } from "streamdown";
import { CitationChip } from "@/components/chat/citation-chip";
import { parseCitationHref, type CitationSource } from "@/lib/chat/citations";
import { isSafeExternalUrl } from "@/lib/chat/safe-links";
import { cn } from "@/lib/utils";

const streamdownPlugins = { cjk, code, math, mermaid };
const COLLAPSE_CODE_LINE_THRESHOLD = 30;

export type MarkdownProps = ComponentProps<typeof Streamdown> & {
  readonly isStreaming?: boolean;
  readonly citations?: readonly CitationSource[];
  readonly onOpenArtifact?: (artifactId: string) => void;
};

function extractNodeText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") {
    return "";
  }
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractNodeText).join("");
  }
  if (isValidElement(node)) {
    return extractNodeText((node.props as { children?: ReactNode }).children);
  }
  return "";
}

function CollapsiblePre({
  children,
  className,
  isStreaming,
  ...props
}: ComponentProps<"pre"> & { readonly isStreaming: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const lineCount = useMemo(() => {
    const text = extractNodeText(children);
    if (!text) return 0;
    return text.replace(/\n$/, "").split("\n").length;
  }, [children]);

  const shouldCollapse = !isStreaming && lineCount > COLLAPSE_CODE_LINE_THRESHOLD;

  return (
    <div className="relative my-2">
      <pre
        className={cn(
          shouldCollapse && !expanded && "max-h-56 overflow-hidden",
          className,
        )}
        {...props}
      >
        {children}
      </pre>
      {shouldCollapse ? (
        <div
          className={cn(
            "flex justify-center pt-1",
            !expanded &&
              "pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-background via-background/85 to-transparent pt-8 pb-2",
          )}
        >
          <button
            className="pointer-events-auto inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground shadow-xs transition-colors hover:text-foreground"
            onClick={() => setExpanded((prev) => !prev)}
            type="button"
          >
            {expanded ? (
              <>
                <ChevronUpIcon className="size-3" />
                Collapse
              </>
            ) : (
              <>
                <ChevronDownIcon className="size-3" />
                Show more ({lineCount} lines)
              </>
            )}
          </button>
        </div>
      ) : null}
    </div>
  );
}

const markdownComponents: MarkdownProps["components"] = {
  h1: ({ className, ...props }) => (
    <h1
      className={cn("mt-7 mb-4 px-3 text-xl leading-7 font-medium tracking-normal", className)}
      {...props}
    />
  ),
  h2: ({ className, ...props }) => (
    <h2
      className={cn("mt-6 mb-3 px-3 text-base leading-6 font-medium tracking-normal", className)}
      {...props}
    />
  ),
  h3: ({ className, ...props }) => (
    <h3
      className={cn("mt-5 mb-2 px-3 text-sm leading-6 font-medium tracking-normal", className)}
      {...props}
    />
  ),
  h4: ({ className, ...props }) => (
    <h4
      className={cn("mt-4 mb-2 px-3 text-sm leading-6 font-medium tracking-normal", className)}
      {...props}
    />
  ),
  h5: ({ className, ...props }) => (
    <h5
      className={cn("mt-4 mb-2 px-3 text-xs leading-5 font-medium tracking-normal", className)}
      {...props}
    />
  ),
  h6: ({ className, ...props }) => (
    <h6
      className={cn(
        "mt-4 mb-2 px-3 text-xs leading-5 font-medium tracking-normal text-muted-foreground",
        className,
      )}
      {...props}
    />
  ),
  p: ({ className, ...props }) => (
    <p className={cn("px-3 text-[15px] leading-6 text-foreground", className)} {...props} />
  ),
  ul: ({ className, ...props }) => (
    <ul
      className={cn(
        "flex list-disc flex-col gap-1.5 px-3 pl-8 text-[15px] leading-6 text-foreground",
        className,
      )}
      {...props}
    />
  ),
  ol: ({ className, ...props }) => (
    <ol
      className={cn(
        "flex list-decimal flex-col gap-1.5 px-3 pl-8 text-[15px] leading-6 text-foreground",
        className,
      )}
      {...props}
    />
  ),
  li: ({ className, ...props }) => (
    <li className={cn("pl-1 text-[15px] leading-6 text-foreground", className)} {...props} />
  ),
  blockquote: ({ className, ...props }) => (
    <blockquote
      className={cn(
        "mx-3 border-l-2 border-border pl-3 text-[15px] leading-6 text-muted-foreground",
        className,
      )}
      {...props}
    />
  ),
  hr: ({ className, ...props }) => (
    <hr className={cn("mx-3 my-4 border-border/70", className)} {...props} />
  ),
  strong: ({ className, ...props }) => (
    <strong className={cn("font-medium text-foreground", className)} {...props} />
  ),
  a: ({ className, href, children, ...props }) => {
    if (!isSafeExternalUrl(href)) {
      return (
        <span
          className={cn(
            "font-medium text-muted-foreground underline decoration-dotted underline-offset-4",
            className,
          )}
          title="Blocked unsafe link scheme"
        >
          {children}
        </span>
      );
    }

    return (
      <a
        className={cn(
          "font-medium text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground",
          className,
        )}
        href={href}
        rel="noreferrer"
        target="_blank"
        {...props}
      >
        {children}
      </a>
    );
  },
  details: ({ className, ...props }) => (
    <details
      className={cn(
        "mx-3 my-3 rounded-lg border border-border/70 bg-muted/20 px-3 py-2 text-[15px] leading-6 text-foreground open:bg-muted/15",
        className,
      )}
      {...props}
    />
  ),
  summary: ({ className, ...props }) => (
    <summary
      className={cn(
        "cursor-pointer select-none font-medium text-foreground/90 transition-colors hover:text-foreground",
        className,
      )}
      {...props}
    />
  ),
  inlineCode: ({ className, ...props }) => (
    <code
      className={cn(
        "rounded-md border border-border/70 bg-muted/40 px-1.5 py-0.5 font-mono text-[0.92em] text-foreground",
        className,
      )}
      {...props}
    />
  ),
};

export const Markdown = memo(function Markdown({
  citations,
  className,
  components: customComponents,
  isStreaming = false,
  onOpenArtifact,
  ...props
}: MarkdownProps) {
  const mergedComponents = useMemo<MarkdownProps["components"]>(
    () => ({
      ...markdownComponents,
      a: ({ className: linkClassName, href, children, ...linkProps }) => {
        const citeIndex = parseCitationHref(href);
        if (citeIndex !== null && citations && citations.length > 0) {
          const source = citations.find((s) => s.index === citeIndex);
          if (source) {
            return (
              <CitationChip onOpenArtifact={onOpenArtifact} source={source} />
            );
          }
        }
        if (!isSafeExternalUrl(href)) {
          return (
            <span
              className={cn(
                "font-medium text-muted-foreground underline decoration-dotted underline-offset-4",
                linkClassName,
              )}
              title="Blocked unsafe link scheme"
            >
              {children}
            </span>
          );
        }

        return (
          <a
            className={cn(
              "font-medium text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground",
              linkClassName,
            )}
            href={href}
            rel="noreferrer"
            target="_blank"
            {...linkProps}
          >
            {children}
          </a>
        );
      },
      pre: (preProps) => <CollapsiblePre isStreaming={isStreaming} {...preProps} />,
      ...customComponents,
    }),
    [citations, customComponents, isStreaming, onOpenArtifact],
  );

  return (
    <Streamdown
      className={cn(
        "min-w-0 text-[15px] leading-6 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
        className,
      )}
      components={mergedComponents}
      plugins={streamdownPlugins}
      {...props}
    />
  );
});
