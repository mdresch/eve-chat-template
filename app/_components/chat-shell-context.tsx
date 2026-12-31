"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { ChatListItem, SetupStatus, Viewer } from "@/lib/chat/types";
import type { WorkspaceDto } from "@/lib/chat/workspace-context";

export type EnabledConnections = {
  readonly linear: boolean;
  readonly notion: boolean;
  readonly sentry: boolean;
  readonly atlassian: boolean;
  readonly shortcut: boolean;
};

type ChatShellContextValue = {
  readonly activeChatId: string | null;
  readonly activeWorkspaceId: string | null;
  readonly chats: readonly ChatListItem[];
  readonly collapseDesktopSidebar: () => void;
  readonly desktopSidebarOpen: boolean;
  readonly enabledConnections: EnabledConnections;
  readonly isLoadingChats: boolean;
  readonly openCommandPalette: () => void;
  readonly openSidebar: () => void;
  readonly refreshWorkspaces: () => Promise<void>;
  readonly removeChat: (chatId: string) => void;
  readonly requestSignIn: (draft?: string) => void;
  readonly setActiveChatId: (chatId: string | null) => void;
  readonly setActiveWorkspaceId: (workspaceId: string | null) => void;
  readonly setConnectionEnabled: (
    connection: keyof EnabledConnections,
    enabled: boolean,
  ) => void;
  readonly setupStatus: SetupStatus;
  readonly touchChat: (
    chat: Omit<ChatListItem, "sandboxContainerName" | "status"> & {
      readonly sandboxContainerName?: ChatListItem["sandboxContainerName"];
      readonly status?: ChatListItem["status"];
    },
  ) => void;
  readonly updateChatTitle: (chatId: string, title: string) => void;
  readonly viewer: Viewer | null;
  readonly workspaces: readonly WorkspaceDto[];
};

const ChatShellContext = createContext<ChatShellContextValue | null>(null);

export function ChatShellProvider({
  children,
  value,
}: {
  readonly children: ReactNode;
  readonly value: ChatShellContextValue;
}) {
  return <ChatShellContext.Provider value={value}>{children}</ChatShellContext.Provider>;
}

export function useChatShell() {
  const value = useContext(ChatShellContext);

  if (!value) {
    throw new Error("useChatShell must be used inside AgentChatShell.");
  }

  return value;
}
