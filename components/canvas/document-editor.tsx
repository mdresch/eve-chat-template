"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Placeholder from "@tiptap/extension-placeholder";
import {
  Table,
  TableCell,
  TableHeader,
  TableRow,
} from "@tiptap/extension-table";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import {
  BoldIcon,
  CheckIcon,
  Code2Icon,
  CodeIcon,
  CopyIcon,
  DownloadIcon,
  FileTextIcon,
  Heading1Icon,
  Heading2Icon,
  Heading3Icon,
  ItalicIcon,
  KanbanIcon,
  ListIcon,
  ListOrderedIcon,
  ListTodoIcon,
  ListTreeIcon,
  PresentationIcon,
  PrinterIcon,
  QuoteIcon,
  Redo2Icon,
  SparklesIcon,
  StrikethroughIcon,
  TableIcon,
  Undo2Icon,
} from "lucide-react";
import type { CanvasEditorProps } from "@/components/canvas/registry";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { exportMarkdownToDocxBlob } from "@/lib/canvas/document-docx";
import {
  countDocumentWords,
  extractDocumentHeadings,
  htmlToDocumentMarkdown,
  markdownToDocumentHtml,
} from "@/lib/canvas/document-markdown";
import type { DocumentCanvasContent } from "@/lib/canvas/types";
import { getCanvasStarterTemplatesByKind } from "@/lib/canvas/starter-templates";
import { cn } from "@/lib/utils";

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function toSafeFilename(title: string, ext: string): string {
  const base = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${base || "document"}.${ext}`;
}

export default function DocumentEditor({
  activeVersion,
  artifact,
  onAskEve,
  onChangeContent,
  onCrossArtifactAction,
  onSelectionChange,
}: CanvasEditorProps) {
  const docContent = activeVersion.content as DocumentCanvasContent;
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [selectedText, setSelectedText] = useState("");
  const [copiedMd, setCopiedMd] = useState(false);
  const [exportingDocx, setExportingDocx] = useState(false);
  const lastVersionIdRef = useRef(activeVersion.id);
  const lastEmittedMarkdownRef = useRef(docContent.markdown);

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4] },
      }),
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({
        placeholder: "Start writing, or ask eve to draft sections…",
      }),
    ],
    content: docContent.tiptapJson ?? markdownToDocumentHtml(docContent.markdown),
    onUpdate: ({ editor: instance }) => {
      const nextMarkdown = htmlToDocumentMarkdown(instance.getHTML());
      lastEmittedMarkdownRef.current = nextMarkdown;
      onChangeContent({
        kind: "document",
        markdown: nextMarkdown,
        tiptapJson: instance.getJSON() as Record<string, unknown>,
        schemaVersion: 2,
      });
    },
    onSelectionUpdate: ({ editor: instance }) => {
      const { from, to, empty } = instance.state.selection;
      if (empty) {
        setSelectedText("");
        onSelectionChange?.(undefined);
        return;
      }
      const text = instance.state.doc.textBetween(from, to, " ").trim();
      setSelectedText(text);
      onSelectionChange?.(
        text
          ? {
              summary: `Selected ${text.length} chars`,
              text,
            }
          : undefined,
      );
    },
  });

  // Sync external version changes (restore, switching artifact tabs, or eve updates)
  // without clobbering cursor during local typing.
  useEffect(() => {
    if (!editor) return;
    const versionChanged = activeVersion.id !== lastVersionIdRef.current;
    const externalMarkdownChanged =
      docContent.markdown !== lastEmittedMarkdownRef.current;

    if (versionChanged || externalMarkdownChanged) {
      lastVersionIdRef.current = activeVersion.id;
      lastEmittedMarkdownRef.current = docContent.markdown;
      editor.commands.setContent(
        docContent.tiptapJson ?? markdownToDocumentHtml(docContent.markdown),
        {
          emitUpdate: false,
        },
      );
      setSelectedText("");
      onSelectionChange?.(undefined);
    }
  }, [activeVersion.id, docContent.markdown, docContent.tiptapJson, editor, onSelectionChange]);

  const headings = useMemo(
    () => extractDocumentHeadings(docContent.markdown),
    [docContent.markdown],
  );
  const stats = useMemo(
    () => countDocumentWords(docContent.markdown),
    [docContent.markdown],
  );

  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(docContent.markdown);
      setCopiedMd(true);
      window.setTimeout(() => setCopiedMd(false), 1800);
    } catch {}
  };

  const handleDownloadMarkdown = () => {
    const blob = new Blob([docContent.markdown], {
      type: "text/markdown;charset=utf-8",
    });
    triggerDownload(blob, toSafeFilename(artifact.title, "md"));
  };

  const handleDownloadDocx = async () => {
    setExportingDocx(true);
    try {
      const blob = await exportMarkdownToDocxBlob(
        artifact.title,
        docContent.markdown,
      );
      triggerDownload(blob, toSafeFilename(artifact.title, "docx"));
    } finally {
      setExportingDocx(false);
    }
  };

  const toolbarBtn = (
    label: string,
    icon: React.ReactNode,
    onClick: () => void,
    active = false,
    disabled = false,
  ) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-label={label}
          className="size-7"
          disabled={!editor || disabled}
          onClick={onClick}
          size="icon-xs"
          type="button"
          variant={active ? "secondary" : "ghost"}
        >
          {icon}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Formatting toolbar */}
      <div className="canvas-no-print flex flex-wrap items-center justify-between gap-1 border-b border-border/70 bg-muted/20 px-2.5 py-1.5">
        <div className="flex flex-wrap items-center gap-0.5">
          {toolbarBtn(
            "Undo",
            <Undo2Icon className="size-3.5" />,
            () => editor?.chain().focus().undo().run(),
            false,
            !editor?.can().undo(),
          )}
          {toolbarBtn(
            "Redo",
            <Redo2Icon className="size-3.5" />,
            () => editor?.chain().focus().redo().run(),
            false,
            !editor?.can().redo(),
          )}
          <span className="mx-1 h-4 w-px bg-border/80" />
          {toolbarBtn(
            "Heading 1",
            <Heading1Icon className="size-3.5" />,
            () => editor?.chain().focus().toggleHeading({ level: 1 }).run(),
            editor?.isActive("heading", { level: 1 }),
          )}
          {toolbarBtn(
            "Heading 2",
            <Heading2Icon className="size-3.5" />,
            () => editor?.chain().focus().toggleHeading({ level: 2 }).run(),
            editor?.isActive("heading", { level: 2 }),
          )}
          {toolbarBtn(
            "Heading 3",
            <Heading3Icon className="size-3.5" />,
            () => editor?.chain().focus().toggleHeading({ level: 3 }).run(),
            editor?.isActive("heading", { level: 3 }),
          )}
          <span className="mx-1 h-4 w-px bg-border/80" />
          {toolbarBtn(
            "Bold",
            <BoldIcon className="size-3.5" />,
            () => editor?.chain().focus().toggleBold().run(),
            editor?.isActive("bold"),
          )}
          {toolbarBtn(
            "Italic",
            <ItalicIcon className="size-3.5" />,
            () => editor?.chain().focus().toggleItalic().run(),
            editor?.isActive("italic"),
          )}
          {toolbarBtn(
            "Strikethrough",
            <StrikethroughIcon className="size-3.5" />,
            () => editor?.chain().focus().toggleStrike().run(),
            editor?.isActive("strike"),
          )}
          {toolbarBtn(
            "Inline code",
            <CodeIcon className="size-3.5" />,
            () => editor?.chain().focus().toggleCode().run(),
            editor?.isActive("code"),
          )}
          <span className="mx-1 h-4 w-px bg-border/80" />
          {toolbarBtn(
            "Bullet list",
            <ListIcon className="size-3.5" />,
            () => editor?.chain().focus().toggleBulletList().run(),
            editor?.isActive("bulletList"),
          )}
          {toolbarBtn(
            "Numbered list",
            <ListOrderedIcon className="size-3.5" />,
            () => editor?.chain().focus().toggleOrderedList().run(),
            editor?.isActive("orderedList"),
          )}
          {toolbarBtn(
            "Task list",
            <ListTodoIcon className="size-3.5" />,
            () => editor?.chain().focus().toggleTaskList().run(),
            editor?.isActive("taskList"),
          )}
          {toolbarBtn(
            "Blockquote",
            <QuoteIcon className="size-3.5" />,
            () => editor?.chain().focus().toggleBlockquote().run(),
            editor?.isActive("blockquote"),
          )}
          {toolbarBtn(
            "Code block",
            <Code2Icon className="size-3.5" />,
            () => editor?.chain().focus().toggleCodeBlock().run(),
            editor?.isActive("codeBlock"),
          )}
          {toolbarBtn(
            "Insert table",
            <TableIcon className="size-3.5" />,
            () =>
              editor
                ?.chain()
                .focus()
                .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                .run(),
            editor?.isActive("table"),
          )}
          {editor?.isActive("table") ? (
            <div className="ml-1 flex items-center gap-0.5 rounded border border-border/70 bg-background px-1 text-[10px]">
              <button
                className="cursor-pointer px-1 py-0.5 hover:bg-muted"
                onClick={() => editor.chain().focus().addRowAfter().run()}
                type="button"
              >
                +row
              </button>
              <button
                className="cursor-pointer px-1 py-0.5 hover:bg-muted"
                onClick={() => editor.chain().focus().addColumnAfter().run()}
                type="button"
              >
                +col
              </button>
              <button
                className="cursor-pointer px-1 py-0.5 text-destructive hover:bg-muted"
                onClick={() => editor.chain().focus().deleteTable().run()}
                type="button"
              >
                del
              </button>
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-1">
          {toolbarBtn(
            "Toggle outline",
            <ListTreeIcon className="size-3.5" />,
            () => setOutlineOpen((prev) => !prev),
            outlineOpen,
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="xs" type="button" variant="outline">
                Templates
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              {getCanvasStarterTemplatesByKind("document").map((tpl) => (
                <DropdownMenuItem
                  key={tpl.id}
                  onSelect={() =>
                    onChangeContent(
                      tpl.createContent(),
                      `Loaded ${tpl.label} template`,
                    )
                  }
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium">{tpl.label}</div>
                    <div className="line-clamp-2 text-[11px] text-muted-foreground">
                      {tpl.description}
                    </div>
                  </div>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="xs" type="button" variant="outline">
                <DownloadIcon className="size-3" />
                Export
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onSelect={() => void handleCopyMarkdown()}>
                {copiedMd ? (
                  <CheckIcon className="size-3.5 text-emerald-500" />
                ) : (
                  <CopyIcon className="size-3.5" />
                )}
                {copiedMd ? "Copied Markdown" : "Copy Markdown"}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={handleDownloadMarkdown}>
                <FileTextIcon className="size-3.5" />
                Download .md
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={exportingDocx}
                onSelect={() => void handleDownloadDocx()}
              >
                <DownloadIcon className="size-3.5" />
                {exportingDocx ? "Building .docx…" : "Download .docx"}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => window.print()}>
                <PrinterIcon className="size-3.5" />
                Print / Save PDF
              </DropdownMenuItem>
              {onAskEve ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() =>
                      onAskEve(
                        `Create a structured slide deck artifact from the "${artifact.title}" document (artifactId: ${artifact.id}) using canvas_create_artifact with kind "slides".`,
                      )
                    }
                  >
                    <PresentationIcon className="size-3.5" />
                    Generate Slide Deck
                  </DropdownMenuItem>
                  {onCrossArtifactAction ? (
                    <DropdownMenuItem
                      onSelect={() =>
                        void onCrossArtifactAction({
                          type: "document_to_board",
                          artifactId: artifact.id,
                          title: artifact.title,
                          doc: docContent,
                        })
                      }
                    >
                      <KanbanIcon className="size-3.5" />
                      Convert to Board
                    </DropdownMenuItem>
                  ) : null}
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Selection quick action bar */}
      {selectedText && onAskEve ? (
        <div className="canvas-no-print flex items-center justify-between gap-2 border-b border-border/60 bg-muted/40 px-3 py-1.5 text-xs">
          <span className="min-w-0 truncate text-muted-foreground">
            Selected: <span className="text-foreground">“{selectedText.slice(0, 60)}{selectedText.length > 60 ? "…" : ""}”</span>
          </span>
          <Button
            className="h-6 shrink-0 gap-1 text-[11px]"
            onClick={() =>
              onAskEve(
                `Revise or expand the selected passage in "${artifact.title}": `,
              )
            }
            size="xs"
            type="button"
            variant="secondary"
          >
            <SparklesIcon className="size-3" />
            Ask eve
          </Button>
        </div>
      ) : null}

      {/* Editor + optional Outline sidebar */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {outlineOpen ? (
          <aside className="canvas-no-print hidden w-48 shrink-0 overflow-y-auto border-r border-border/60 bg-muted/10 p-3 sm:block">
            <p className="mb-2 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              Outline
            </p>
            {headings.length === 0 ? (
              <p className="text-[11px] text-muted-foreground">
                Add headings (H1–H3) to build an outline.
              </p>
            ) : (
              <ul className="space-y-1 text-xs">
                {headings.map((h, idx) => (
                  <li
                    className={cn(
                      "truncate text-muted-foreground",
                      h.level === 1 && "font-medium text-foreground",
                      h.level === 2 && "pl-2",
                      h.level >= 3 && "pl-4 text-[11px]",
                    )}
                    key={`${h.index}:${idx}`}
                  >
                    {h.text}
                  </li>
                ))}
              </ul>
            )}
          </aside>
        ) : null}

        <div className="canvas-doc-prose min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-8 sm:py-6">
          <div className="mx-auto max-w-2xl">
            <EditorContent editor={editor} />
          </div>
        </div>
      </div>

      {/* Footer status bar */}
      <div className="canvas-no-print flex shrink-0 items-center justify-between border-t border-border/60 bg-muted/15 px-3 py-1 text-[11px] text-muted-foreground">
        <span>
          {stats.words} word{stats.words === 1 ? "" : "s"} · {stats.characters} chars
        </span>
        <span className="font-mono">Markdown synced</span>
      </div>
    </div>
  );
}
