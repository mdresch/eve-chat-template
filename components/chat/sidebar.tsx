"use client";

import {
  ArrowRightIcon,
  BriefcaseIcon,
  CalendarClockIcon,
  CheckIcon,
  ChevronsUpDownIcon,
  ContainerIcon,
  EllipsisIcon,
  FolderTreeIcon,
  LayoutTemplateIcon,
  PanelLeftIcon,
  PlusIcon,
  SearchIcon,
  ShieldCheckIcon,
  Trash2Icon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useRef } from "react";
import {
  AuthDisplayLoggedIn,
  AuthDisplayLoggedOut,
} from "@/components/auth/auth-display";
import { UserMenu } from "@/components/auth/user-menu";
import { VercelIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ChatListItem, SetupStatus, Viewer } from "@/lib/chat/types";
import type { WorkspaceDto } from "@/lib/chat/workspace-context";
import { cn } from "@/lib/utils";

const activeRowClass = "bg-muted/50 text-foreground hover:bg-muted/60";
const inactiveRowClass = "text-muted-foreground hover:bg-muted/50 hover:text-foreground";

export function ChatSidebar({
  activeChatId,
  activeWorkspaceId = null,
  className,
  chats,
  hasMoreChats = false,
  isLoadingChats = false,
  isLoadingMore = false,
  onDeleteChat,
  onLoadMoreChats,
  onNavigate,
  onNewChat,
  onOpenCommandPalette,
  onSelectWorkspace,
  onSignIn,
  onToggleSidebar,
  setupStatus,
  viewer,
  workspaces = [],
}: {
  readonly activeChatId: string | null;
  readonly activeWorkspaceId?: string | null;
  readonly className?: string;
  readonly chats: readonly ChatListItem[];
  readonly hasMoreChats?: boolean;
  readonly isLoadingChats?: boolean;
  readonly isLoadingMore?: boolean;
  readonly onDeleteChat: (chatId: string) => void | Promise<void>;
  readonly onLoadMoreChats?: () => void | Promise<void>;
  readonly onNavigate?: (chatId?: string | null) => void;
  readonly onNewChat: () => void;
  readonly onOpenCommandPalette?: () => void;
  readonly onSelectWorkspace?: (workspaceId: string | null) => void;
  readonly onSignIn?: () => void;
  readonly onToggleSidebar?: () => void;
  readonly setupStatus: SetupStatus;
  readonly viewer: Viewer | null;
  readonly workspaces?: readonly WorkspaceDto[];
}) {
  const activeWorkspace = activeWorkspaceId
    ? workspaces.find((ws) => ws.id === activeWorkspaceId) ?? null
    : null;
  const authDisabled = !setupStatus.appReady;
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const sentinel = sentinelRef.current;

    if (!sentinel || !hasMoreChats || !onLoadMoreChats) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !isLoadingMore) {
          void onLoadMoreChats();
        }
      },
      { threshold: 0.1 },
    );

    observer.observe(sentinel);

    return () => observer.disconnect();
  }, [hasMoreChats, isLoadingMore, onLoadMoreChats]);

  return (
    <aside
      className={cn(
        "flex h-full w-64 shrink-0 flex-col border-r border-border bg-background",
        className,
      )}
    >
      <div className="flex flex-col gap-1 px-2 pt-2 pb-2">
        <div className="flex items-center justify-between">
          <button
            aria-label="New session"
            className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
            onClick={() => {
              onNewChat();
              onNavigate?.(null);
            }}
            type="button"
          >
            <VercelIcon className="size-3.5 text-foreground" />
          </button>
          {onToggleSidebar ? (
            <Button
              aria-label="Close sidebar"
              className="text-muted-foreground/55 hover:text-muted-foreground"
              onClick={onToggleSidebar}
              size="icon-sm"
              type="button"
              variant="ghost"
            >
              <PanelLeftIcon className="size-4" />
            </Button>
          ) : null}
        </div>
        {onOpenCommandPalette ? (
          <button
            className="flex h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/20 px-2 text-xs text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
            onClick={onOpenCommandPalette}
            type="button"
          >
            <span className="flex items-center gap-1.5">
              <SearchIcon className="size-3.5" />
              <span>Search…</span>
            </span>
            <kbd className="rounded border border-border/70 bg-background/70 px-1 py-0.5 font-mono text-[10px]">
              ⌘K
            </kbd>
          </button>
        ) : null}
        {viewer && onSelectWorkspace ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                className="flex h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-border/60 bg-background px-2 text-xs text-foreground transition-colors hover:bg-muted/50"
                type="button"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <BriefcaseIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate font-medium">
                    {activeWorkspace ? activeWorkspace.name : "All workspaces"}
                  </span>
                </span>
                <ChevronsUpDownIcon className="size-3 shrink-0 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              <DropdownMenuItem onSelect={() => onSelectWorkspace(null)}>
                <CheckIcon
                  className={cn(
                    "size-3.5",
                    activeWorkspaceId === null ? "opacity-100" : "opacity-0",
                  )}
                />
                <span>All workspaces</span>
              </DropdownMenuItem>
              {workspaces.length > 0 ? <DropdownMenuSeparator /> : null}
              {workspaces.map((ws) => (
                <DropdownMenuItem
                  key={ws.id}
                  onSelect={() => onSelectWorkspace(ws.id)}
                >
                  <CheckIcon
                    className={cn(
                      "size-3.5",
                      activeWorkspaceId === ws.id ? "opacity-100" : "opacity-0",
                    )}
                  />
                  <span className="truncate">{ws.name}</span>
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link href="/workspaces" onClick={() => onNavigate?.(null)}>
                  <BriefcaseIcon className="size-3.5" />
                  <span>Manage workspaces</span>
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/workspaces?create=1" onClick={() => onNavigate?.(null)}>
                  <PlusIcon className="size-3.5" />
                  <span>New workspace</span>
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <Suspense
          fallback={
            <SidebarNavLinksView
              activeChatId={activeChatId}
              onNavigate={onNavigate}
              onNewChat={onNewChat}
              pathname={null}
            />
          }
        >
          <SidebarNavLinks
            activeChatId={activeChatId}
            onNavigate={onNavigate}
            onNewChat={onNewChat}
          />
        </Suspense>
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-2">
        {chats.length ? (
          <div>
            {chats.map((chat) => {
              const active = activeChatId === chat.id;
              const sandboxContainerName = chat.sandboxContainerName;

              return (
                <div
                  className={cn(
                    "group/session relative mb-0.5 rounded-md transition-colors hover:bg-muted/50 hover:text-foreground",
                    active ? activeRowClass : inactiveRowClass,
                  )}
                  key={chat.id}
                >
                  <Link
                    className="flex h-8 min-w-0 items-center gap-2 px-2 pr-8 text-sm"
                    href={`/chat/${chat.id}`}
                    onClick={() => onNavigate?.(chat.id)}
                  >
                    <ChatStatusDot status={chat.status} />
                    <span className="block truncate">{chat.title}</span>
                    <span className="sr-only">Updated {formatHistoryTime(chat.updatedAt)}</span>
                  </Link>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        aria-label="Chat actions"
                        className="absolute top-1/2 right-1 -translate-y-1/2 opacity-0 transition-opacity hover:bg-muted group-hover/session:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
                        size="icon-xs"
                        type="button"
                        variant="ghost"
                      >
                        <EllipsisIcon className="size-3.5" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" sideOffset={6}>
                      {sandboxContainerName ? (
                        <>
                          <DropdownMenuItem
                            onSelect={() => {
                              void navigator.clipboard.writeText(sandboxContainerName);
                            }}
                            title={`Docker sandbox container — click to copy: ${sandboxContainerName}`}
                          >
                            <ContainerIcon className="size-4" />
                            <span className="truncate font-mono text-xs">
                              {sandboxContainerName}
                            </span>
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                        </>
                      ) : null}
                      <DropdownMenuItem
                        onSelect={(event) => {
                          event.preventDefault();
                          void onDeleteChat(chat.id);
                        }}
                        variant="destructive"
                      >
                        <Trash2Icon className="size-4" />
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              );
            })}
          </div>
        ) : null}
        {hasMoreChats ? (
          <div ref={sentinelRef} className="px-2 py-2">
            {isLoadingMore ? (
              <p className="text-xs text-muted-foreground">Loading more...</p>
            ) : (
              <button
                className="text-xs text-muted-foreground transition-colors hover:text-foreground"
                onClick={() => void onLoadMoreChats?.()}
                type="button"
              >
                Load more
              </button>
            )}
          </div>
        ) : null}
      </div>

      <div className="border-t border-border px-2 py-3">
        {viewer ? (
          <UserMenu viewer={viewer} />
        ) : isLoadingChats ? (
          <>
            <AuthDisplayLoggedIn>
              <div className="h-8 rounded-md bg-muted/25" />
            </AuthDisplayLoggedIn>
            <AuthDisplayLoggedOut>
              <SidebarSignInButton
                authDisabled={false}
                onNavigate={onNavigate}
                onSignIn={onSignIn}
              />
            </AuthDisplayLoggedOut>
          </>
        ) : (
          <SidebarSignInButton
            authDisabled={authDisabled}
            onNavigate={onNavigate}
            onSignIn={onSignIn}
          />
        )}
      </div>
    </aside>
  );
}

function SidebarSignInButton({
  authDisabled,
  onNavigate,
  onSignIn,
}: {
  readonly authDisabled: boolean;
  readonly onNavigate?: (chatId?: string | null) => void;
  readonly onSignIn?: () => void;
}) {
  return (
    <button
      className="flex h-8 w-full items-center justify-between rounded-md px-2 text-sm text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
      disabled={authDisabled}
      onClick={() => {
        onSignIn?.();
        onNavigate?.();
      }}
      type="button"
    >
      <span className="min-w-0">Sign in</span>
      <ArrowRightIcon className="size-3.5" />
    </button>
  );
}

function formatHistoryTime(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function ChatStatusDot({ status }: { readonly status: ChatListItem["status"] }) {
  const label =
    status === "generating" ? "Generating a response" : status === "ended" ? "Chat ended" : "Ready";

  return (
    <>
      <span
        aria-hidden
        className={cn(
          "size-2 shrink-0 rounded-full",
          status === "generating" && "bg-amber-500",
          status === "ended" && "bg-red-500",
          status === "ready" && "bg-emerald-500",
        )}
      />
      <span className="sr-only">{label}</span>
    </>
  );
}

function SidebarNavLinks({
  activeChatId,
  onNavigate,
  onNewChat,
}: {
  readonly activeChatId: string | null;
  readonly onNavigate?: (chatId?: string | null) => void;
  readonly onNewChat: () => void;
}) {
  const pathname = usePathname();
  return (
    <SidebarNavLinksView
      activeChatId={activeChatId}
      onNavigate={onNavigate}
      onNewChat={onNewChat}
      pathname={pathname}
    />
  );
}

function SidebarNavLinksView({
  activeChatId,
  onNavigate,
  onNewChat,
  pathname,
}: {
  readonly activeChatId: string | null;
  readonly onNavigate?: (chatId?: string | null) => void;
  readonly onNewChat: () => void;
  readonly pathname: string | null;
}) {
  const workspacesActive = Boolean(pathname?.startsWith("/workspaces"));
  const jobsActive = Boolean(pathname?.startsWith("/jobs"));
  const assessmentsActive = Boolean(pathname?.startsWith("/assessments"));
  const templatesActive = pathname === "/templates";
  const libraryActive = pathname === "/library";
  const newSessionActive =
    activeChatId === null &&
    !workspacesActive &&
    !jobsActive &&
    !assessmentsActive &&
    pathname !== "/templates" &&
    pathname !== "/library" &&
    pathname !== "/settings";

  return (
    <>
      <button
        className={cn(
          "flex h-8 items-center gap-2 rounded-md px-2 text-left text-sm transition-colors",
          newSessionActive ? activeRowClass : inactiveRowClass,
        )}
        onClick={() => {
          onNewChat();
          onNavigate?.(null);
        }}
        type="button"
      >
        <PlusIcon className="size-4" />
        New session
      </button>
      <Link
        className={cn(
          "flex h-8 items-center gap-2 rounded-md px-2 text-left text-sm transition-colors",
          workspacesActive ? activeRowClass : inactiveRowClass,
        )}
        href="/workspaces"
        onClick={() => onNavigate?.(null)}
      >
        <BriefcaseIcon className="size-4" />
        Workspaces
      </Link>
      <Link
        className={cn(
          "flex h-8 items-center gap-2 rounded-md px-2 text-left text-sm transition-colors",
          jobsActive ? activeRowClass : inactiveRowClass,
        )}
        href="/jobs"
        onClick={() => onNavigate?.(null)}
      >
        <CalendarClockIcon className="size-4" />
        Jobs
      </Link>
      <Link
        className={cn(
          "flex h-8 items-center gap-2 rounded-md px-2 text-left text-sm transition-colors",
          assessmentsActive ? activeRowClass : inactiveRowClass,
        )}
        href="/assessments"
        onClick={() => onNavigate?.(null)}
      >
        <ShieldCheckIcon className="size-4" />
        Assessments
      </Link>
      <Link
        className={cn(
          "flex h-8 items-center gap-2 rounded-md px-2 text-left text-sm transition-colors",
          libraryActive ? activeRowClass : inactiveRowClass,
        )}
        href="/library"
        onClick={() => onNavigate?.(null)}
      >
        <FolderTreeIcon className="size-4" />
        Library
      </Link>
      <Link
        className={cn(
          "flex h-8 items-center gap-2 rounded-md px-2 text-left text-sm transition-colors",
          templatesActive ? activeRowClass : inactiveRowClass,
        )}
        href="/templates"
        onClick={() => onNavigate?.(null)}
      >
        <LayoutTemplateIcon className="size-4" />
        Templates
      </Link>
    </>
  );
}
