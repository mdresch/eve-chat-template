"use client";

import {
  ArrowUpIcon,
  LayoutTemplateIcon,
  Loader2Icon,
  SquareIcon,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import {
  TemplatePicker,
  type TemplatePickerHandle,
} from "@/components/chat/template-picker";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  CHAT_MESSAGE_COUNTER_THRESHOLD_RATIO,
  getChatMessageLength,
  MAX_CHAT_MESSAGE_CHARS,
} from "@/lib/chat/limits";
import type { TemplateExecutionMetadata } from "@/lib/templates/execution";
import type { ChatTemplateWithVersionsDto } from "@/lib/templates/types";
import { cn } from "@/lib/utils";

export type ChatComposerHandle = {
  readonly focus: () => void;
  readonly openTemplates: () => void;
};

export function ChatComposer({
  autoFocus = true,
  className,
  composerRef,
  disabled = false,
  disabledReason,
  enableTemplates = false,
  footerStart,
  isBusy = false,
  isPreparing = false,
  maxLength = MAX_CHAT_MESSAGE_CHARS,
  onChange,
  onStop,
  onSubmit,
  onTemplateSubmit,
  placeholder = "Ask eve anything...",
  requestedTemplate,
  templateContext,
  value,
}: {
  readonly autoFocus?: boolean;
  readonly className?: string;
  readonly composerRef?: Ref<ChatComposerHandle>;
  readonly disabled?: boolean;
  readonly disabledReason?: string;
  readonly enableTemplates?: boolean;
  readonly footerStart?: ReactNode;
  readonly isBusy?: boolean;
  readonly isPreparing?: boolean;
  readonly maxLength?: number;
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
}) {
  const composerId = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pickerRef = useRef<TemplatePickerHandle>(null);
  const openedBySlashRef = useRef(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState("");
  const textareaDisabled = disabled || isPreparing;
  const trimmedValue = value.trim();
  const charCount = getChatMessageLength(trimmedValue);
  const isOverMaxLength = charCount > maxLength;
  const showCharCounter =
    charCount >= Math.floor(maxLength * CHAT_MESSAGE_COUNTER_THRESHOLD_RATIO);
  const effectivePlaceholder = isBusy ? "Queue a prompt while eve is replying..." : placeholder;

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
    [enableTemplates, onChange],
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
        className,
      )}
      data-chat-composer
      onSubmit={handleSubmit}
    >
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
