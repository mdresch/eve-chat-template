"use client";

import {
  BriefcaseIcon,
  CalendarClockIcon,
  Columns2Icon,
  FilePlus2Icon,
  FileTextIcon,
  FolderIcon,
  FolderTreeIcon,
  GitCompareArrowsIcon,
  LayoutTemplateIcon,
  MessageSquareIcon,
  PanelRightIcon,
  PlugIcon,
  PlusIcon,
  SettingsIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { EnabledConnections } from "@/app/_components/chat-shell-context";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import type { WorkspaceArtifactKind } from "@/lib/canvas/types";
import type { ChatListItem } from "@/lib/chat/types";
import type { WorkspaceDto } from "@/lib/chat/workspace-context";
import type { VfsFileDto } from "@/lib/db/vfs";
import type { ChatTemplateWithVersionsDto } from "@/lib/templates/types";

export const EVE_COMMAND_ACTION_EVENT = "eve:command-action";

export type CommandActionDetail =
  | { readonly type: "toggle-canvas" }
  | { readonly type: "split-canvas" }
  | { readonly type: "compare-versions" }
  | { readonly type: "open-artifact"; readonly artifactId: string }
  | { readonly type: "create-artifact"; readonly kind: WorkspaceArtifactKind };

function dispatchCommandAction(detail: CommandActionDetail) {
  window.dispatchEvent(
    new CustomEvent<CommandActionDetail>(EVE_COMMAND_ACTION_EVENT, { detail }),
  );
}

const CONNECTION_KEYS: readonly (keyof EnabledConnections)[] = [
  "linear",
  "notion",
  "sentry",
  "atlassian",
  "shortcut",
];

export function GlobalCommandPalette({
  activeWorkspaceId,
  chats,
  enabledConnections,
  onNewChat,
  onOpenChange,
  onSelectWorkspace,
  onToggleConnection,
  open,
  workspaces,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly chats: readonly ChatListItem[];
  readonly workspaces: readonly WorkspaceDto[];
  readonly activeWorkspaceId: string | null;
  readonly onSelectWorkspace: (workspaceId: string | null) => void;
  readonly enabledConnections: EnabledConnections;
  readonly onToggleConnection: (
    connection: keyof EnabledConnections,
    enabled: boolean,
  ) => void;
  readonly onNewChat: () => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const isChatRoute = pathname.startsWith("/chat/");

  const [files, setFiles] = useState<VfsFileDto[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [templates, setTemplates] = useState<ChatTemplateWithVersionsDto[]>([]);
  const [loadedOnce, setLoadedOnce] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onOpenChange, open]);

  useEffect(() => {
    if (!open || loadedOnce) return;
    let cancelled = false;
    void (async () => {
      try {
        const [libRes, tplRes] = await Promise.all([
          fetch("/api/library?recursive=true").catch(() => null),
          fetch("/api/templates").catch(() => null),
        ]);
        if (!cancelled && libRes?.ok) {
          const libData = (await libRes.json()) as {
            files?: VfsFileDto[];
            folders?: { path: string }[];
          };
          setFiles((libData.files ?? []).slice(0, 30));
          setFolders(
            (libData.folders ?? [])
              .map((f) => f.path)
              .filter((p) => p && p !== "/")
              .slice(0, 15),
          );
        }
        if (!cancelled && tplRes?.ok) {
          const tplData = (await tplRes.json()) as {
            templates?: ChatTemplateWithVersionsDto[];
          };
          setTemplates((tplData.templates ?? []).slice(0, 15));
        }
        if (!cancelled) setLoadedOnce(true);
      } catch {
        // Palette remains usable with local state even if optional fetches fail.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadedOnce, open]);

  const run = (fn: () => void) => {
    onOpenChange(false);
    fn();
  };

  return (
    <CommandDialog
      description="Jump to workspaces, artifacts, chats, templates, connections, or layout actions."
      onOpenChange={onOpenChange}
      open={open}
      title="Command Palette"
    >
      <CommandInput placeholder="Search workspaces, artifacts, chats, or commands…" />
      <CommandList>
        <CommandEmpty>No results found.</CommandEmpty>

        <CommandGroup heading="Quick Actions & Layout">
          <CommandItem onSelect={() => run(onNewChat)}>
            <PlusIcon />
            <span>New session</span>
          </CommandItem>
          {isChatRoute ? (
            <>
              <CommandItem
                onSelect={() => run(() => dispatchCommandAction({ type: "toggle-canvas" }))}
              >
                <PanelRightIcon />
                <span>Toggle Canvas</span>
              </CommandItem>
              <CommandItem
                onSelect={() => run(() => dispatchCommandAction({ type: "split-canvas" }))}
              >
                <Columns2Icon />
                <span>Split Right</span>
              </CommandItem>
              <CommandItem
                onSelect={() =>
                  run(() => dispatchCommandAction({ type: "compare-versions" }))
                }
              >
                <GitCompareArrowsIcon />
                <span>Compare Versions</span>
              </CommandItem>
              <CommandItem
                onSelect={() =>
                  run(() =>
                    dispatchCommandAction({
                      type: "create-artifact",
                      kind: "document",
                    }),
                  )
                }
              >
                <FilePlus2Icon />
                <span>New Document in Canvas</span>
              </CommandItem>
              <CommandItem
                onSelect={() =>
                  run(() =>
                    dispatchCommandAction({
                      type: "create-artifact",
                      kind: "sheet",
                    }),
                  )
                }
              >
                <FilePlus2Icon />
                <span>New Sheet in Canvas</span>
              </CommandItem>
              <CommandItem
                onSelect={() =>
                  run(() =>
                    dispatchCommandAction({
                      type: "create-artifact",
                      kind: "slides",
                    }),
                  )
                }
              >
                <FilePlus2Icon />
                <span>New Slides in Canvas</span>
              </CommandItem>
            </>
          ) : null}
          <CommandItem onSelect={() => run(() => router.push("/workspaces"))}>
            <BriefcaseIcon />
            <span>Go to Workspaces</span>
          </CommandItem>
          <CommandItem onSelect={() => run(() => router.push("/library"))}>
            <FolderTreeIcon />
            <span>Go to Library</span>
          </CommandItem>
          <CommandItem onSelect={() => run(() => router.push("/templates"))}>
            <LayoutTemplateIcon />
            <span>Go to Templates</span>
          </CommandItem>
          <CommandItem onSelect={() => run(() => router.push("/settings"))}>
            <SettingsIcon />
            <span>Go to Settings</span>
          </CommandItem>
        </CommandGroup>

        {workspaces.length > 0 ? (
          <>
            <CommandSeparator />
            <CommandGroup heading="Workspaces">
              <CommandItem onSelect={() => run(() => onSelectWorkspace(null))}>
                <BriefcaseIcon />
                <span>All workspaces</span>
                {activeWorkspaceId === null ? (
                  <CommandShortcut>Active</CommandShortcut>
                ) : null}
              </CommandItem>
              {workspaces.map((ws) => (
                <CommandItem
                  key={ws.id}
                  onSelect={() =>
                    run(() => {
                      onSelectWorkspace(ws.id);
                      router.push(`/workspaces/${ws.slug}`);
                    })
                  }
                >
                  <BriefcaseIcon />
                  <span>{ws.name}</span>
                  <CommandShortcut>
                    {activeWorkspaceId === ws.id ? "Active" : ws.slug}
                  </CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        ) : null}

        {files.length > 0 || folders.length > 0 ? (
          <>
            <CommandSeparator />
            <CommandGroup heading="Artifacts & Folders">
              {files.map((file) => (
                <CommandItem
                  key={file.id}
                  onSelect={() =>
                    run(() => {
                      if (isChatRoute && file.chatId && pathname.includes(file.chatId)) {
                        dispatchCommandAction({
                          type: "open-artifact",
                          artifactId: file.id,
                        });
                      } else {
                        router.push(
                          `/library?path=${encodeURIComponent(file.fullPath)}`,
                        );
                      }
                    })
                  }
                >
                  <FileTextIcon />
                  <span className="truncate">{file.title}</span>
                  <CommandShortcut>{file.fullPath}</CommandShortcut>
                </CommandItem>
              ))}
              {folders.map((folderPath) => (
                <CommandItem
                  key={folderPath}
                  onSelect={() =>
                    run(() =>
                      router.push(
                        `/library?folder=${encodeURIComponent(folderPath)}`,
                      ),
                    )
                  }
                >
                  <FolderIcon />
                  <span className="font-mono text-xs">{folderPath}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        ) : null}

        {chats.length > 0 ? (
          <>
            <CommandSeparator />
            <CommandGroup heading="Recent Chats">
              {chats.slice(0, 12).map((chat) => (
                <CommandItem
                  key={chat.id}
                  onSelect={() => run(() => router.push(`/chat/${chat.id}`))}
                >
                  <MessageSquareIcon />
                  <span className="truncate">{chat.title}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        ) : null}

        {templates.length > 0 ? (
          <>
            <CommandSeparator />
            <CommandGroup heading="Prompt Templates">
              {templates.map((tpl) => (
                <CommandItem
                  key={tpl.id}
                  onSelect={() => run(() => router.push("/templates"))}
                >
                  <LayoutTemplateIcon />
                  <span className="truncate">{tpl.name}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        ) : null}

        <CommandSeparator />
        <CommandGroup heading="Connections">
          {CONNECTION_KEYS.map((key) => {
            const enabled = enabledConnections[key];
            return (
              <CommandItem
                key={key}
                onSelect={() => run(() => onToggleConnection(key, !enabled))}
              >
                <PlugIcon />
                <span className="capitalize">
                  {enabled ? "Disable" : "Enable"} {key}
                </span>
                <CommandShortcut>{enabled ? "On" : "Off"}</CommandShortcut>
              </CommandItem>
            );
          })}
        </CommandGroup>

        <CommandSeparator />
        <CommandGroup heading="Scheduled Jobs">
          <CommandItem onSelect={() => run(() => router.push("/jobs"))}>
            <CalendarClockIcon />
            <span>Open Jobs, Schedules &amp; MCP Gateway</span>
          </CommandItem>
          <CommandItem onSelect={() => run(() => router.push("/assessments"))}>
            <ShieldCheckIcon />
            <span>Open Assessments &amp; Standards</span>
          </CommandItem>
          <CommandItem onSelect={() => run(() => router.push("/jobs?create=1"))}>
            <PlusIcon />
            <span>New governed job or schedule</span>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
