import type { TemplateExecutionMetadata } from "../templates/execution.ts";

const PENDING_CHAT_STORAGE_MAX_AGE_MS = 10 * 60 * 1000;
const PENDING_CHAT_STORAGE_PREFIX = "eve-chat-pending:";
const PROVISIONAL_CHAT_ID_PREFIX = "new-";

export type PendingChatEntry = {
  readonly pendingUserMessage: string;
  readonly templateMeta?: TemplateExecutionMetadata;
};

type StoredPendingChat = {
  readonly createdAt: number;
  readonly pendingUserMessage: string;
  readonly templateMeta?: TemplateExecutionMetadata;
  readonly version: 1;
};

export function createProvisionalChatId() {
  const randomId =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  return `${PROVISIONAL_CHAT_ID_PREFIX}${randomId}`;
}

export function isProvisionalChatId(chatId: string) {
  return chatId.startsWith(PROVISIONAL_CHAT_ID_PREFIX);
}

export function writePendingChatMessage(
  chatId: string,
  message: string,
  templateMeta?: TemplateExecutionMetadata,
) {
  const pendingUserMessage = message.trim();

  if (!pendingUserMessage || typeof window === "undefined") {
    return false;
  }

  try {
    const payload: StoredPendingChat = {
      createdAt: Date.now(),
      pendingUserMessage,
      ...(templateMeta ? { templateMeta } : {}),
      version: 1,
    };
    window.sessionStorage.setItem(
      getPendingChatStorageKey(chatId),
      JSON.stringify(payload),
    );
    return true;
  } catch {
    return false;
  }
}

export function readPendingChatEntry(chatId: string): PendingChatEntry | null {
  if (typeof window === "undefined") {
    return null;
  }

  const key = getPendingChatStorageKey(chatId);
  const stored = window.sessionStorage.getItem(key);

  if (!stored) {
    return null;
  }

  try {
    const parsed = JSON.parse(stored) as Partial<StoredPendingChat>;
    const createdAt = Number(parsed.createdAt);
    const pendingUserMessage = parsed.pendingUserMessage?.trim();

    if (
      !pendingUserMessage ||
      !Number.isFinite(createdAt) ||
      Date.now() - createdAt > PENDING_CHAT_STORAGE_MAX_AGE_MS
    ) {
      window.sessionStorage.removeItem(key);
      return null;
    }

    return parsed.templateMeta
      ? { pendingUserMessage, templateMeta: parsed.templateMeta }
      : { pendingUserMessage };
  } catch {
    window.sessionStorage.removeItem(key);
    return null;
  }
}

export function readPendingChatMessage(chatId: string) {
  return readPendingChatEntry(chatId)?.pendingUserMessage ?? null;
}

export function clearPendingChatMessage(chatId: string) {
  if (typeof window === "undefined") {
    return;
  }

  window.sessionStorage.removeItem(getPendingChatStorageKey(chatId));
}

function getPendingChatStorageKey(chatId: string) {
  return `${PENDING_CHAT_STORAGE_PREFIX}${chatId}`;
}
