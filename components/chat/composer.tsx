"use client";

import { upload } from "@vercel/blob/client";
import {
  AlertTriangleIcon,
  ArrowUpIcon,
  FileTextIcon,
  FolderIcon,
  FolderOpenIcon,
  LayoutTemplateIcon,
  Loader2Icon,
  PaperclipIcon,
  PlugIcon,
  SquareIcon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import {
  TemplatePicker,
  type TemplatePickerHandle,
} from "@/components/chat/template-picker";
import { LibraryPickerDialog } from "@/components/library/library-picker-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  CANVAS_DRAG_MIME,
  parseCanvasDragPayload,
} from "@/lib/canvas/layout-state";
import {
  LARGE_PASTE_THRESHOLD_CHARS,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_BLOB_UPLOAD_BYTES,
  buildTenantBlobPathname,
  dedupeAttachments,
  formatAttachmentSize,
  isAllowedAttachmentMimeType,
  type ComposerAttachment,
} from "@/lib/chat/attachments";
import {
  CHAT_MESSAGE_COUNTER_THRESHOLD_RATIO,
  getChatMessageLength,
  MAX_CHAT_MESSAGE_CHARS,
} from "@/lib/chat/limits";
import type { VfsFileDto } from "@/lib/db/vfs";
import type { TemplateExecutionMetadata } from "@/lib/templates/execution";
import type { ChatTemplateWithVersionsDto } from "@/lib/templates/types";
import { cn } from "@/lib/utils";

export type ChatComposerHandle = {
  readonly focus: () => void;
  readonly openTemplates: () => void;
};

export function ChatComposer({
  attachments = [],
  autoFocus = true,
  blobUserId,
  chatId,
  className,
  composerRef,
  disabled = false,
  disabledReason,
  enableAttachments = false,
  enableTemplates = false,
  enabledConnections,
  footerStart,
  isBusy = false,
  isPreparing = false,
  maxLength = MAX_CHAT_MESSAGE_CHARS,
  onAttachmentsChange,
  onChange,
  onStop,
  onSubmit,
  onTemplateSubmit,
  placeholder = "Ask eve anything...",
  requestedTemplate,
  templateContext,
  value,
  workspaceId,
}: {
  readonly attachments?: readonly ComposerAttachment[];
  readonly autoFocus?: boolean;
  readonly blobUserId?: string | null;
  readonly chatId?: string | null;
  readonly className?: string;
  readonly composerRef?: Ref<ChatComposerHandle>;
  readonly disabled?: boolean;
  readonly disabledReason?: string;
  readonly enableAttachments?: boolean;
  readonly enableTemplates?: boolean;
  readonly enabledConnections?: readonly string[];
  readonly footerStart?: ReactNode;
  readonly isBusy?: boolean;
  readonly isPreparing?: boolean;
  readonly maxLength?: number;
  readonly onAttachmentsChange?: (next: ComposerAttachment[]) => void;
  readonly onChange: (value: string) => void;
  readonly onStop?: () => void;
  readonly onSubmit: (value: string) => void | Promise<void>;
  readonly onTemplateSubmit?: (
    value: string,
    meta?: TemplateExecutionMetadata,
  ) => void | Promise<void>;
  readonly placeholder?: string;
  readonly requestedTemplate?: {
    readonly template: ChatTemplateWithVersionsDto;
    readonly nonce: number;
  } | null;
  readonly templateContext?: Record<string, unknown>;
  readonly value: string;
  readonly workspaceId?: string | null;
}) {
  const composerId = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pickerRef = useRef<TemplatePickerHandle>(null);
  const openedBySlashRef = useRef(false);
  const attachmentsRef = useRef<readonly ComposerAttachment[]>(attachments);
  attachmentsRef.current = attachments;
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState("");
  const [libraryAttachOpen, setLibraryAttachOpen] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
  const [pendingLargePaste, setPendingLargePaste] = useState<string | null>(null);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionFiles, setMentionFiles] = useState<VfsFileDto[]>([]);
  const [mentionFolders, setMentionFolders] = useState<string[]>([]);
  const [mentionLoading, setMentionLoading] = useState(false);
  const textareaDisabled = disabled || isPreparing;
  const trimmedValue = value.trim();
  const charCount = getChatMessageLength(trimmedValue);
  const isOverMaxLength = charCount > maxLength;
  const showCharCounter =
    charCount >= Math.floor(maxLength * CHAT_MESSAGE_COUNTER_THRESHOLD_RATIO);
  const effectivePlaceholder = isBusy ? "Queue a prompt while eve is replying..." : placeholder;

  const updateAttachments = useCallback(
    (updater: (prev: readonly ComposerAttachment[]) => ComposerAttachment[]) => {
      const next = dedupeAttachments(updater(attachmentsRef.current));
      attachmentsRef.current = next;
      onAttachmentsChange?.(next);
    },
    [onAttachmentsChange],
  );

  const uploadSingleFile = useCallback(
    async (file: File, source: "upload" | "paste" = "upload") => {
      if (!onAttachmentsChange) return;
      if (attachmentsRef.current.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
        setAttachmentNotice(
          `Maximum of ${MAX_ATTACHMENTS_PER_MESSAGE} attachments per message.`,
        );
        return;
      }
      if (file.size > MAX_BLOB_UPLOAD_BYTES) {
        setAttachmentNotice(
          `"${file.name}" exceeds the ${formatAttachmentSize(MAX_BLOB_UPLOAD_BYTES)} upload limit.`,
        );
        return;
      }
      const mimeType = file.type || "application/octet-stream";
      if (!isAllowedAttachmentMimeType(mimeType, file.name)) {
        setAttachmentNotice(`"${file.name}" uses an unsupported file type.`);
        return;
      }
      if (!blobUserId) {
        setAttachmentNotice("Sign in to upload file attachments.");
        return;
      }

      setAttachmentNotice(null);
      const localId = crypto.randomUUID();
      const pathname = buildTenantBlobPathname(
        blobUserId,
        workspaceId ?? null,
        file.name,
        localId.slice(0, 12),
      );

      updateAttachments((prev) => [
        ...prev,
        {
          id: localId,
          title: file.name,
          mimeType,
          sizeBytes: file.size,
          parseStatus: "uploading",
          source,
          blobPathname: pathname,
        },
      ]);

      try {
        const blob = await upload(pathname, file, {
          access: "private",
          handleUploadUrl: "/api/attachments/upload",
          multipart: file.size > 4 * 1024 * 1024,
          clientPayload: JSON.stringify({
            mimeType,
            filename: file.name,
          }),
        });

        updateAttachments((prev) =>
          prev.map((item) =>
            item.id === localId ? { ...item, parseStatus: "processing" } : item,
          ),
        );

        const completeRes = await fetch("/api/attachments/complete", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            blobPathname: blob.pathname,
            blobUrl: blob.url,
            filename: file.name,
            mimeType,
            sizeBytes: file.size,
            workspaceId: workspaceId ?? null,
            chatId: chatId ?? null,
          }),
        });

        if (!completeRes.ok) {
          const errBody = (await completeRes.json().catch(() => ({}))) as {
            error?: string;
          };
          throw new Error(errBody.error || `HTTP ${completeRes.status}`);
        }

        const { attachment } = (await completeRes.json()) as {
          attachment: {
            id: string;
            filename: string;
            mimeType: string;
            sizeBytes: number;
            pageOrRowCount: number | null;
            parseStatus: ComposerAttachment["parseStatus"];
            extractedPreview: string | null;
            errorSummary: string | null;
            blobPathname: string;
          };
        };

        updateAttachments((prev) =>
          prev.map((item) =>
            item.id === localId
              ? {
                  ...item,
                  attachmentId: attachment.id,
                  title: attachment.filename,
                  mimeType: attachment.mimeType,
                  sizeBytes: attachment.sizeBytes,
                  pageOrRowCount: attachment.pageOrRowCount,
                  parseStatus: attachment.parseStatus,
                  blobPathname: attachment.blobPathname,
                  preview: attachment.extractedPreview ?? undefined,
                  error: attachment.errorSummary ?? undefined,
                }
              : item,
          ),
        );
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Upload failed.";
        updateAttachments((prev) =>
          prev.map((item) =>
            item.id === localId
              ? { ...item, parseStatus: "failed", error: message }
              : item,
          ),
        );
      }
    },
    [blobUserId, chatId, onAttachmentsChange, updateAttachments, workspaceId],
  );

  const handleAttachLibraryFile = useCallback(
    (file: VfsFileDto) => {
      updateAttachments((prev) => [
        ...prev,
        {
          id: `lib-${file.id}`,
          artifactId: file.id,
          fullPath: file.fullPath,
          title: file.title,
          kind: file.kind,
          versionNumber: file.versionNumber,
          parseStatus: "ready",
          source: "library",
        },
      ]);
      window.requestAnimationFrame(() => {
        textareaRef.current?.focus({ preventScroll: true });
      });
    },
    [updateAttachments],
  );

  const handleFilesSelected = useCallback(
    (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      for (const file of Array.from(fileList)) {
        void uploadSingleFile(file, "upload");
      }
    },
    [uploadSingleFile],
  );

  const handleDrop = useCallback(
    (event: DragEvent<HTMLFormElement>) => {
      if (!enableAttachments || textareaDisabled) return;
      const canvasRaw = event.dataTransfer.getData(CANVAS_DRAG_MIME);
      if (canvasRaw) {
        const payload = parseCanvasDragPayload(canvasRaw);
        if (payload) {
          event.preventDefault();
          setIsDragOver(false);
          const fullPath =
            payload.folderPath && payload.fileName
              ? `${payload.folderPath.replace(/\/+$/, "")}/${payload.fileName}`
              : undefined;
          updateAttachments((prev) => [
            ...prev,
            {
              id: `lib:${payload.artifactId}`,
              source: "library",
              artifactId: payload.artifactId,
              title: payload.title,
              mimeType: "application/vnd.eve-artifact",
              sizeBytes: 0,
              parseStatus: "ready",
              ...(fullPath ? { fullPath } : {}),
            },
          ]);
          return;
        }
      }
      if (event.dataTransfer.files && event.dataTransfer.files.length > 0) {
        event.preventDefault();
        setIsDragOver(false);
        handleFilesSelected(event.dataTransfer.files);
      } else {
        setIsDragOver(false);
      }
    },
    [enableAttachments, handleFilesSelected, textareaDisabled, updateAttachments],
  );

  const handlePaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      if (!enableAttachments || textareaDisabled) return;
      const pasted = event.clipboardData.getData("text/plain");
      if (pasted.length > LARGE_PASTE_THRESHOLD_CHARS) {
        setPendingLargePaste(pasted);
      }
    },
    [enableAttachments, textareaDisabled],
  );

  useEffect(() => {
    if (mentionQuery === null || !enableAttachments) return;
    let cancelled = false;
    setMentionLoading(true);
    void (async () => {
      try {
        const res = await fetch("/api/library?recursive=true");
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          files?: VfsFileDto[];
          folders?: { path: string }[];
        };
        if (!cancelled) {
          setMentionFiles(data.files ?? []);
          setMentionFolders(
            (data.folders ?? []).map((f) => f.path).filter(Boolean),
          );
        }
      } catch {
        // Ignore transient mention lookup failure.
      } finally {
        if (!cancelled) {
          setMentionLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enableAttachments, mentionQuery]);

  const filteredMentions = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return mentionFiles
      .filter(
        (file) =>
          !q ||
          file.title.toLowerCase().includes(q) ||
          file.fullPath.toLowerCase().includes(q),
      )
      .slice(0, 5);
  }, [mentionFiles, mentionQuery]);

  const filteredMentionFolders = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return mentionFolders
      .filter((path) => path !== "/" && (!q || path.toLowerCase().includes(q)))
      .slice(0, 4);
  }, [mentionFolders, mentionQuery]);

  const filteredMentionConnections = useMemo(() => {
    if (mentionQuery === null || !enabledConnections?.length) return [];
    const q = mentionQuery.toLowerCase();
    return enabledConnections.filter(
      (name) => !q || name.toLowerCase().includes(q),
    );
  }, [enabledConnections, mentionQuery]);

  useImperativeHandle(
    composerRef,
    () => ({
      focus: () => textareaRef.current?.focus({ preventScroll: true }),
      openTemplates: () => {
        if (!enableTemplates || textareaDisabled) {
          return;
        }
        openedBySlashRef.current = false;
        setPickerOpen(true);
        setPickerSearch("");
      },
    }),
    [enableTemplates, textareaDisabled],
  );

  const handleValueChange = useCallback(
    (nextValue: string) => {
      onChange(nextValue);
      if (enableAttachments) {
        const mentionMatch = nextValue.match(/(?:^|\s)@([^\s@]{0,40})$/);
        if (mentionMatch) {
          setMentionQuery(mentionMatch[1] ?? "");
        } else {
          setMentionQuery(null);
        }
      }
      if (!enableTemplates) {
        return;
      }
      if (nextValue.startsWith("/") && !nextValue.includes("\n")) {
        openedBySlashRef.current = true;
        setPickerOpen(true);
        setPickerSearch(nextValue.slice(1));
      } else if (openedBySlashRef.current) {
        openedBySlashRef.current = false;
        setPickerOpen(false);
        setPickerSearch("");
      }
    },
    [enableAttachments, enableTemplates, onChange],
  );

  const handleTemplateInsert = useCallback(
    (text: string) => {
      onChange(text);
      setPickerSearch("");
      window.requestAnimationFrame(() => {
        textareaRef.current?.focus({ preventScroll: true });
      });
    },
    [onChange],
  );

  const handleTemplateSend = useCallback(
    async (text: string, meta?: TemplateExecutionMetadata) => {
      setPickerSearch("");
      if (onTemplateSubmit) {
        await onTemplateSubmit(text, meta);
        return;
      }
      await onSubmit(text);
    },
    [onSubmit, onTemplateSubmit],
  );

  useEffect(() => {
    if (!autoFocus || textareaDisabled) {
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      textareaRef.current?.focus({ preventScroll: true });
    });

    return () => window.cancelAnimationFrame(frame);
  }, [autoFocus, textareaDisabled]);

  const submitValue = useCallback(() => {
    const text = value.trim();
    if (!text || disabled || isPreparing || getChatMessageLength(text) > maxLength) {
      return;
    }

    void onSubmit(text);
  }, [disabled, isPreparing, maxLength, onSubmit, value]);

  const handleSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      submitValue();
    },
    [submitValue],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (pickerOpen) {
        if (event.key === "Escape") {
          event.preventDefault();
          openedBySlashRef.current = false;
          setPickerOpen(false);
          setPickerSearch("");
          return;
        }

        if (event.key === "ArrowDown") {
          event.preventDefault();
          pickerRef.current?.moveSelection(1);
          return;
        }

        if (event.key === "ArrowUp") {
          event.preventDefault();
          pickerRef.current?.moveSelection(-1);
          return;
        }

        if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
          event.preventDefault();
          const selected = pickerRef.current?.selectActive() ?? false;
          if (!selected && event.key === "Enter") {
            openedBySlashRef.current = false;
            setPickerOpen(false);
            setPickerSearch("");
            submitValue();
          }
          return;
        }
      }

      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        submitValue();
      }
    },
    [pickerOpen, submitValue],
  );

  const form = (
    <form
      className={cn(
        "relative min-w-0 rounded-[14px] border border-border/80 bg-card/95 shadow-sm transition-colors focus-within:border-border focus-within:ring-[1px] focus-within:ring-foreground/5 dark:bg-muted/45 dark:focus-within:ring-white/5",
        isDragOver && "border-foreground/50 ring-2 ring-foreground/10",
        className,
      )}
      data-chat-composer
      onDragLeave={() => setIsDragOver(false)}
      onDragOver={(event) => {
        if (!enableAttachments || textareaDisabled) return;
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          setIsDragOver(true);
        }
      }}
      onDrop={handleDrop}
      onSubmit={handleSubmit}
    >
      {enableAttachments ? (
        <>
          <input
            aria-hidden="true"
            className="hidden"
            multiple
            onChange={(event) => {
              handleFilesSelected(event.target.files);
              event.target.value = "";
            }}
            ref={fileInputRef}
            tabIndex={-1}
            type="file"
          />
          <LibraryPickerDialog
            mode="attach"
            onAttach={handleAttachLibraryFile}
            onOpenChange={setLibraryAttachOpen}
            open={libraryAttachOpen}
          />
        </>
      ) : null}
      {mentionQuery !== null && enableAttachments ? (
        <div className="absolute right-2 bottom-full left-2 z-30 mb-1.5 max-h-56 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-md">
          <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
            Mention Library artifact
          </div>
          {mentionLoading ? (
            <div className="flex items-center gap-2 px-2 py-2 text-xs text-muted-foreground">
              <Loader2Icon className="size-3.5 animate-spin" /> Loading Library…
            </div>
          ) : filteredMentions.length === 0 &&
            filteredMentionFolders.length === 0 &&
            filteredMentionConnections.length === 0 ? (
            <div className="px-2 py-2 text-xs text-muted-foreground">
              No matching artifacts, folders, or connections.
            </div>
          ) : (
            <div className="space-y-1">
              {filteredMentions.length > 0 ? (
                <div>
                  <div className="px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                    Artifacts
                  </div>
                  {filteredMentions.map((file) => (
                    <button
                      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted"
                      key={file.id}
                      onClick={() => {
                        handleAttachLibraryFile(file);
                        onChange(value.replace(/(?:^|\s)@([^\s@]{0,40})$/, " ").trimStart());
                        setMentionQuery(null);
                      }}
                      type="button"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <FileTextIcon className="size-3 shrink-0 text-muted-foreground" />
                        <span className="truncate font-medium">{file.title}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                        {file.fullPath}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}
              {filteredMentionFolders.length > 0 ? (
                <div>
                  <div className="px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                    Folders
                  </div>
                  {filteredMentionFolders.map((folderPath) => (
                    <button
                      className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted"
                      key={folderPath}
                      onClick={() => {
                        onChange(
                          value.replace(
                            /(?:^|\s)@([^\s@]{0,40})$/,
                            ` ${folderPath} `,
                          ).trimStart(),
                        );
                        setMentionQuery(null);
                      }}
                      type="button"
                    >
                      <FolderIcon className="size-3 shrink-0 text-muted-foreground" />
                      <span className="truncate font-mono text-[11px]">{folderPath}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              {filteredMentionConnections.length > 0 ? (
                <div>
                  <div className="px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                    Connections
                  </div>
                  {filteredMentionConnections.map((conn) => (
                    <button
                      className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted"
                      key={conn}
                      onClick={() => {
                        onChange(
                          value.replace(/(?:^|\s)@([^\s@]{0,40})$/, ` @${conn} `).trimStart(),
                        );
                        setMentionQuery(null);
                      }}
                      type="button"
                    >
                      <PlugIcon className="size-3 shrink-0 text-muted-foreground" />
                      <span className="capitalize">{conn}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
      {attachments.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 px-3 pt-2.5 sm:px-4">
          {attachments.map((att) => {
            const sizeLabel = formatAttachmentSize(att.sizeBytes);
            const statusText =
              att.parseStatus === "uploading"
                ? "Uploading"
                : att.parseStatus === "processing"
                  ? "Parsing"
                  : att.parseStatus === "truncated"
                    ? "Truncated"
                    : att.parseStatus === "failed"
                      ? "Failed"
                      : att.parseStatus === "pending"
                        ? "Stored"
                        : null;
            return (
              <div
                className={cn(
                  "flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1 text-[11px]",
                  att.parseStatus === "failed"
                    ? "border-destructive/40 bg-destructive/5 text-destructive"
                    : att.parseStatus === "truncated"
                      ? "border-amber-500/40 bg-amber-500/5 text-amber-700 dark:text-amber-300"
                      : "border-border/70 bg-muted/40 text-foreground",
                )}
                key={att.id}
                title={att.error ?? att.fullPath ?? att.title}
              >
                {att.parseStatus === "uploading" ||
                att.parseStatus === "processing" ? (
                  <Loader2Icon className="size-3 shrink-0 animate-spin text-muted-foreground" />
                ) : att.parseStatus === "truncated" ||
                  att.parseStatus === "failed" ? (
                  <AlertTriangleIcon className="size-3 shrink-0" />
                ) : (
                  <FileTextIcon className="size-3 shrink-0 text-muted-foreground" />
                )}
                <span className="max-w-[160px] truncate font-medium">
                  {att.title}
                </span>
                {sizeLabel ? (
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {sizeLabel}
                  </span>
                ) : null}
                {typeof att.pageOrRowCount === "number" ? (
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {att.pageOrRowCount}p/r
                  </span>
                ) : null}
                {statusText ? (
                  <span className="shrink-0 rounded bg-background/70 px-1 text-[10px]">
                    {statusText}
                  </span>
                ) : null}
                <button
                  aria-label={`Remove ${att.title}`}
                  className="ml-0.5 shrink-0 cursor-pointer text-muted-foreground hover:text-foreground"
                  onClick={() =>
                    updateAttachments((prev) =>
                      prev.filter((item) => item.id !== att.id),
                    )
                  }
                  type="button"
                >
                  <XIcon className="size-3" />
                </button>
              </div>
            );
          })}
        </div>
      ) : null}
      {pendingLargePaste ? (
        <div className="mx-3 mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/80 bg-muted/40 px-2.5 py-1.5 text-[11px] sm:mx-4">
          <span className="text-muted-foreground">
            Large paste ({pendingLargePaste.length.toLocaleString()} chars)
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              onClick={() => {
                const text = pendingLargePaste;
                setPendingLargePaste(null);
                onChange(value.replace(text, "").trim());
                const file = new File(
                  [text],
                  `pasted-context-${Date.now()}.md`,
                  { type: "text/markdown" },
                );
                void uploadSingleFile(file, "paste");
              }}
              size="xs"
              type="button"
              variant="secondary"
            >
              Save as attachment
            </Button>
            <Button
              onClick={() => setPendingLargePaste(null)}
              size="xs"
              type="button"
              variant="ghost"
            >
              Keep inline
            </Button>
          </div>
        </div>
      ) : null}
      {attachmentNotice ? (
        <p className="px-3 pt-1.5 text-[11px] text-amber-600 sm:px-4 dark:text-amber-400">
          {attachmentNotice}
        </p>
      ) : null}
      {enableTemplates ? (
        <TemplatePicker
          onClearSlashTrigger={() => {
            if (value.startsWith("/")) {
              openedBySlashRef.current = false;
              onChange("");
            }
          }}
          onInsert={handleTemplateInsert}
          onOpenChange={(nextOpen) => {
            setPickerOpen(nextOpen);
            if (!nextOpen) {
              openedBySlashRef.current = false;
              setPickerSearch("");
            }
          }}
          onSearchQueryChange={setPickerSearch}
          onSend={handleTemplateSend}
          open={pickerOpen}
          pickerRef={pickerRef}
          requestedTemplate={requestedTemplate}
          searchQuery={pickerSearch}
          templateContext={templateContext ?? {}}
        />
      ) : null}
      <label className="sr-only" htmlFor={composerId}>
        Message eve
      </label>
      <textarea
        autoFocus={autoFocus}
        className="max-h-56 min-h-12 w-full resize-none bg-transparent px-3 pt-3 pb-1 text-base leading-6 outline-none placeholder:text-muted-foreground/45 disabled:cursor-not-allowed disabled:opacity-60 sm:px-4 md:text-[15px] dark:placeholder:text-muted-foreground/60"
        data-chat-composer-input
        disabled={textareaDisabled}
        id={composerId}
        onChange={(event) => handleValueChange(event.target.value)}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        placeholder={effectivePlaceholder}
        ref={textareaRef}
        rows={2}
        value={value}
      />
      {isOverMaxLength ? (
        <p
          className="px-3 pb-1 text-xs font-medium text-destructive sm:px-4"
          role="alert"
        >
          Messages must be {maxLength.toLocaleString()} characters or fewer.
        </p>
      ) : null}
      <div className="flex min-h-9 items-center justify-between gap-2 px-3 pt-1 pb-2 sm:gap-3 sm:px-4">
        <div className="-ml-2 flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
          {enableAttachments ? (
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <Button
                      aria-label="Attach files or Library artifacts"
                      className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
                      disabled={textareaDisabled}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <PaperclipIcon className="size-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent side="top">Attach (or type @)</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="start" side="top">
                <DropdownMenuItem
                  onSelect={() => fileInputRef.current?.click()}
                >
                  <UploadIcon className="mr-2 size-3.5" />
                  Upload files (up to 50 MB)
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => setLibraryAttachOpen(true)}
                >
                  <FolderOpenIcon className="mr-2 size-3.5" />
                  Attach from Library
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {enableTemplates ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label="Insert template"
                  className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
                  disabled={textareaDisabled}
                  onClick={() => {
                    openedBySlashRef.current = false;
                    setPickerOpen((prev) => !prev);
                    setPickerSearch("");
                  }}
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  <LayoutTemplateIcon className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top">Templates (or type /)</TooltipContent>
            </Tooltip>
          ) : null}
          {footerStart ?? <span className="block h-8" />}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {showCharCounter ? (
            <span
              className={cn(
                "text-[11px] tabular-nums",
                isOverMaxLength
                  ? "font-medium text-destructive"
                  : "text-amber-600 dark:text-amber-400",
              )}
            >
              {charCount.toLocaleString()} / {maxLength.toLocaleString()}
            </span>
          ) : null}
          {isPreparing ? (
            <Button
              aria-label="Preparing chat"
              className="size-6 rounded-md bg-foreground/75 text-background"
              disabled
              size="icon-xs"
              type="button"
            >
              <Loader2Icon className="size-3 animate-spin" />
            </Button>
          ) : isBusy ? (
            trimmedValue.length > 0 ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    aria-label="Queue message (sends when eve finishes)"
                    className="size-6 cursor-pointer rounded-md bg-foreground text-background hover:bg-foreground/90 disabled:cursor-not-allowed disabled:opacity-30"
                    disabled={disabled || isOverMaxLength}
                    size="icon-xs"
                    type="submit"
                  >
                    <ArrowUpIcon className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">Queue message (sends when eve finishes)</TooltipContent>
              </Tooltip>
            ) : (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    aria-label="Stop response"
                    className="size-6 cursor-pointer rounded-md bg-foreground/15 text-foreground/80 shadow-none hover:bg-destructive hover:text-destructive-foreground transition-colors"
                    onClick={onStop}
                    size="icon-xs"
                    type="button"
                  >
                    <SquareIcon className="size-2.5 fill-current" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">Stop response</TooltipContent>
              </Tooltip>
            )
          ) : (
            <Button
              aria-label="Send message"
              className="size-6 cursor-pointer rounded-md bg-foreground text-background hover:bg-foreground/90 disabled:cursor-not-allowed disabled:pointer-events-auto disabled:opacity-30"
              disabled={disabled || trimmedValue.length === 0 || isOverMaxLength}
              size="icon-xs"
              type="submit"
            >
              <ArrowUpIcon className="size-3.5" />
            </Button>
          )}
        </div>
      </div>
    </form>
  );

  if (!disabledReason || (!disabled && !isPreparing)) {
    return form;
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div aria-label={disabledReason} className="min-w-0" tabIndex={0}>
          {form}
        </div>
      </TooltipTrigger>
      <TooltipContent side="top">{disabledReason}</TooltipContent>
    </Tooltip>
  );
}
