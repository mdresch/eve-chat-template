"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArchiveIcon,
  ArrowLeftIcon,
  BrainCircuitIcon,
  CheckIcon,
  FileTextIcon,
  FolderTreeIcon,
  MessageSquarePlusIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  SaveIcon,
  ShieldCheckIcon,
  Trash2Icon,
} from "lucide-react";
import {
  archiveWorkspaceAction,
  deleteWorkspaceMemoryAction,
  updateWorkspaceAction,
  upsertWorkspaceMemoryAction,
} from "@/app/actions/workspaces";
import { useChatShell } from "@/app/_components/chat-shell-context";
import { WorkspaceIntelligenceCanvas } from "@/components/workspace/intelligence-canvas";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { joinVfsPath } from "@/lib/canvas/vfs";
import {
  MAX_WORKSPACE_INSTRUCTIONS_CHARS,
  WORKSPACE_ISOLATION_CLASSES,
  WORKSPACE_MEMORY_KIND_VALUES,
  WORKSPACE_MEMORY_STORE_VALUES,
  type WorkspaceDto,
  type WorkspaceIsolationClass,
  type WorkspaceMemoryItemDto,
  type WorkspaceMemoryKind,
  type WorkspaceMemoryStore,
} from "@/lib/chat/workspace-context";
import type { WorkspaceArtifactSummaryDto } from "@/lib/db/artifacts";
import type { VfsFileDto } from "@/lib/db/vfs";
import type { LoadedWorkspaceCanvas } from "@/lib/db/workspace-canvas";
import { cn } from "@/lib/utils";

const ALL_CONNECTIONS = [
  "linear",
  "notion",
  "sentry",
  "atlassian",
  "shortcut",
] as const;

export function WorkspaceDetail({
  initialCanvas = null,
  initialMemory,
  initialPinnedArtifacts,
  initialScopedFiles,
  initialWorkspace,
}: {
  readonly initialCanvas?: LoadedWorkspaceCanvas | null;
  readonly initialWorkspace: WorkspaceDto;
  readonly initialMemory: readonly WorkspaceMemoryItemDto[];
  readonly initialPinnedArtifacts: readonly WorkspaceArtifactSummaryDto[];
  readonly initialScopedFiles: readonly VfsFileDto[];
}) {
  const router = useRouter();
  const { activeWorkspaceId, refreshWorkspaces, setActiveWorkspaceId } = useChatShell();

  const [workspace, setWorkspace] = useState<WorkspaceDto>(initialWorkspace);
  const [section, setSection] = useState<"canvas" | "overview" | "governance">(
    initialCanvas ? "canvas" : "overview",
  );

  const handleSelectCanvasPrompt = (prompt: string) => {
    // The home composer restores this draft; activate the workspace as "New chat" does.
    window.sessionStorage.setItem("eve-chat-draft", prompt);
    setActiveWorkspaceId(workspace.id);
    router.push("/");
  };

  // Instructions
  const [instructionsDraft, setInstructionsDraft] = useState(
    initialWorkspace.instructionsMd ?? "",
  );
  const [savingInstructions, setSavingInstructions] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Pinned artifacts
  const [pinnedArtifacts, setPinnedArtifacts] = useState<WorkspaceArtifactSummaryDto[]>([
    ...initialPinnedArtifacts,
  ]);

  // Memory explorer
  const [memoryItems, setMemoryItems] = useState<WorkspaceMemoryItemDto[]>([
    ...initialMemory,
  ]);
  const [activeStore, setActiveStore] = useState<WorkspaceMemoryStore>("semantic");
  const [excludeAccountMemory, setExcludeAccountMemory] = useState(
    initialWorkspace.excludeAccountMemory,
  );
  const [memKey, setMemKey] = useState("");
  const [memValue, setMemValue] = useState("");
  const [memKind, setMemKind] = useState<WorkspaceMemoryKind>("fact");
  const [savingMemory, setSavingMemory] = useState(false);

  // Connections & Sandbox profile
  const [allowedConnections, setAllowedConnections] = useState<string[]>(
    initialWorkspace.allowedConnections
      ? [...initialWorkspace.allowedConnections]
      : [...ALL_CONNECTIONS],
  );
  const [isolationClass, setIsolationClass] = useState<WorkspaceIsolationClass>(
    initialWorkspace.defaultSandboxProfile?.isolationClass ?? "untrusted_linux",
  );
  const [networkPolicyId, setNetworkPolicyId] = useState(
    initialWorkspace.defaultSandboxProfile?.networkPolicyId ?? "",
  );
  const [secretBrokerProfile, setSecretBrokerProfile] = useState(
    initialWorkspace.defaultSandboxProfile?.secretBrokerProfile ?? "",
  );
  const [savingGovernance, setSavingGovernance] = useState(false);

  // Archive dialog
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiving, setArchiving] = useState(false);

  const isActive = activeWorkspaceId === workspace.id;
  const filteredMemory = memoryItems.filter((item) => item.store === activeStore);

  const flashStatus = (msg: string) => {
    setErrorMessage(null);
    setStatusMessage(msg);
    window.setTimeout(() => setStatusMessage((cur) => (cur === msg ? null : cur)), 2500);
  };

  const handleSaveInstructions = async () => {
    setSavingInstructions(true);
    setErrorMessage(null);
    try {
      const updated = await updateWorkspaceAction({
        workspaceId: workspace.id,
        instructionsMd: instructionsDraft.trim() || null,
      });
      setWorkspace(updated);
      await refreshWorkspaces();
      flashStatus(`Saved instructions (v${updated.instructionsVersion}).`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to save instructions.",
      );
    } finally {
      setSavingInstructions(false);
    }
  };

  const handleTogglePin = async (artifact: { id: string } & Partial<WorkspaceArtifactSummaryDto>) => {
    const exists = workspace.pinnedArtifactIds.includes(artifact.id);
    const nextIds = exists
      ? workspace.pinnedArtifactIds.filter((id) => id !== artifact.id)
      : [...workspace.pinnedArtifactIds, artifact.id];
    try {
      const updated = await updateWorkspaceAction({
        workspaceId: workspace.id,
        pinnedArtifactIds: nextIds,
      });
      setWorkspace(updated);
      if (exists) {
        setPinnedArtifacts((prev) => prev.filter((item) => item.id !== artifact.id));
      } else {
        const matched = initialScopedFiles.find((f) => f.id === artifact.id);
        if (matched) {
          setPinnedArtifacts((prev) => [
            ...prev,
            {
              id: matched.id,
              chatId: matched.chatId,
              kind: matched.kind,
              title: matched.title,
              folderPath: matched.folderPath,
              fileName: matched.fileName,
              starred: matched.starred,
              tags: [...matched.tags],
              updatedAt: matched.updatedAt,
              activeVersionNumber: matched.versionNumber,
            },
          ]);
        }
      }
      flashStatus(exists ? "Unpinned artifact." : "Pinned artifact.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to update pins.");
    }
  };

  const handleUpsertMemory = async () => {
    if (!memKey.trim() || !memValue.trim()) {
      setErrorMessage("Memory key and value are required.");
      return;
    }
    setSavingMemory(true);
    setErrorMessage(null);
    try {
      const saved = await upsertWorkspaceMemoryAction({
        workspaceId: workspace.id,
        store: activeStore,
        kind: memKind,
        key: memKey.trim(),
        value: memValue.trim(),
      });
      setMemoryItems((prev) => [
        saved,
        ...prev.filter((item) => item.id !== saved.id),
      ]);
      setMemKey("");
      setMemValue("");
      flashStatus("Memory saved.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to save memory.");
    } finally {
      setSavingMemory(false);
    }
  };

  const handleDeleteMemory = async (itemId: string) => {
    try {
      await deleteWorkspaceMemoryAction(workspace.id, itemId);
      setMemoryItems((prev) => prev.filter((item) => item.id !== itemId));
      flashStatus("Memory entry removed.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to delete memory.");
    }
  };

  const handleSaveGovernance = async () => {
    setSavingGovernance(true);
    setErrorMessage(null);
    try {
      const updated = await updateWorkspaceAction({
        workspaceId: workspace.id,
        excludeAccountMemory,
        allowedConnections,
        defaultSandboxProfile: {
          isolationClass,
          ...(networkPolicyId.trim() ? { networkPolicyId: networkPolicyId.trim() } : {}),
          ...(secretBrokerProfile.trim()
            ? { secretBrokerProfile: secretBrokerProfile.trim() }
            : {}),
        },
      });
      setWorkspace(updated);
      await refreshWorkspaces();
      flashStatus("Governance settings saved.");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to save settings.",
      );
    } finally {
      setSavingGovernance(false);
    }
  };

  const handleArchive = async () => {
    setArchiving(true);
    try {
      await archiveWorkspaceAction(workspace.id);
      if (isActive) {
        setActiveWorkspaceId(null);
      }
      await refreshWorkspaces();
      router.push("/workspaces");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to archive workspace.",
      );
      setArchiving(false);
      setArchiveOpen(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-16 pb-10 sm:px-8">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        {/* Header */}
        <div className="space-y-3 border-b border-border pb-4">
          <Link
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            href="/workspaces"
          >
            <ArrowLeftIcon className="size-3" />
            All workspaces
          </Link>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-medium text-foreground">
                  {workspace.name}
                </h1>
                <Badge className="font-mono text-[10px]" variant="outline">
                  /{workspace.slug}
                </Badge>
                <Badge className="text-[10px] capitalize" variant="secondary">
                  {workspace.visibility}
                </Badge>
                {workspace.archivedAt ? (
                  <Badge variant="destructive">Archived</Badge>
                ) : null}
              </div>
              {workspace.description ? (
                <p className="text-xs text-muted-foreground">
                  {workspace.description}
                </p>
              ) : null}
              <Link
                className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground hover:text-foreground"
                href={`/library?folder=${encodeURIComponent(workspace.rootFolderPath)}`}
              >
                <FolderTreeIcon className="size-3" />
                {workspace.rootFolderPath}
              </Link>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                onClick={() => setActiveWorkspaceId(isActive ? null : workspace.id)}
                size="sm"
                type="button"
                variant={isActive ? "secondary" : "outline"}
              >
                {isActive ? <CheckIcon className="size-3.5" /> : null}
                {isActive ? "Active workspace" : "Set active"}
              </Button>
              <Button asChild size="sm">
                <Link
                  href="/"
                  onClick={() => setActiveWorkspaceId(workspace.id)}
                >
                  <MessageSquarePlusIcon className="size-3.5" />
                  New chat
                </Link>
              </Button>
            </div>
          </div>

          {/* Two-level progressive disclosure tabs */}
          <div className="flex flex-wrap items-center gap-1 pt-1">
            {initialCanvas ? (
              <button
                className={cn(
                  "cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                  section === "canvas"
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                )}
                onClick={() => {
                  setSection("canvas");
                }}
                type="button"
              >
                Intelligence Canvas
              </button>
            ) : null}
            <button
              className={cn(
                "cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                section === "overview"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
              )}
              onClick={() => setSection("overview")}
              type="button"
            >
              Overview &amp; Files
            </button>
            <button
              className={cn(
                "cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                section === "governance"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
              )}
              onClick={() => setSection("governance")}
              type="button"
            >
              Memory, Connections &amp; Governance
            </button>
          </div>
        </div>

        {statusMessage ? (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-foreground">
            {statusMessage}
          </div>
        ) : null}
        {errorMessage ? (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {errorMessage}
          </div>
        ) : null}

        {/* Primary: Dynamic Frictionless UI Intelligence Canvas */}
        {section === "canvas" && initialCanvas ? (
          <WorkspaceIntelligenceCanvas
            initialLayout={initialCanvas.layout}
            initialSnapshot={initialCanvas.snapshot}
            onSelectPrompt={handleSelectCanvasPrompt}
          />
        ) : section === "overview" ? (
          <div className="space-y-6">
            <section className="space-y-2 rounded-lg border border-border bg-card p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-medium text-foreground">
                    Workspace instructions
                  </h2>
                  <Badge className="font-mono text-[10px]" variant="outline">
                    v{workspace.instructionsVersion}
                  </Badge>
                </div>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {instructionsDraft.length} / {MAX_WORKSPACE_INSTRUCTIONS_CHARS}
                </span>
              </div>
              <Textarea
                className="min-h-32 font-mono text-xs"
                maxLength={MAX_WORKSPACE_INSTRUCTIONS_CHARS}
                onChange={(e) => setInstructionsDraft(e.target.value)}
                placeholder="Instructions, domain glossary, and output conventions eve should apply inside this workspace…"
                value={instructionsDraft}
              />
              <div className="flex justify-end">
                <Button
                  disabled={savingInstructions}
                  onClick={() => void handleSaveInstructions()}
                  size="sm"
                  type="button"
                >
                  <SaveIcon className="size-3.5" />
                  {savingInstructions ? "Saving…" : "Save instructions"}
                </Button>
              </div>
            </section>

            <section className="space-y-3 rounded-lg border border-border bg-card p-4">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                  <PinIcon className="size-3.5 text-muted-foreground" />
                  Pinned artifacts ({pinnedArtifacts.length})
                </h2>
              </div>
              {pinnedArtifacts.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No pinned artifacts yet. Pin any file from the scoped Library list below.
                </p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {pinnedArtifacts.map((item) => {
                    const fullPath = joinVfsPath(item.folderPath, item.fileName);
                    return (
                      <div
                        className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-background px-3 py-2 text-xs"
                        key={item.id}
                      >
                        <Link
                          className="flex min-w-0 flex-1 items-center gap-2 hover:underline"
                          href={
                            item.chatId
                              ? `/chat/${item.chatId}?artifact=${encodeURIComponent(item.id)}`
                              : `/library?path=${encodeURIComponent(fullPath)}`
                          }
                        >
                          <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" />
                          <span className="truncate font-medium">{item.title}</span>
                          <Badge className="shrink-0 text-[10px]" variant="outline">
                            {item.kind}
                          </Badge>
                        </Link>
                        <Button
                          aria-label={`Unpin ${item.title}`}
                          onClick={() => void handleTogglePin(item)}
                          size="icon-xs"
                          type="button"
                          variant="ghost"
                        >
                          <PinOffIcon className="size-3" />
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="space-y-3 rounded-lg border border-border bg-card p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                  <FolderTreeIcon className="size-3.5 text-muted-foreground" />
                  Scoped Library ({initialScopedFiles.length})
                </h2>
                <Button asChild size="xs" variant="outline">
                  <Link
                    href={`/library?folder=${encodeURIComponent(workspace.rootFolderPath)}`}
                  >
                    Open in Library
                  </Link>
                </Button>
              </div>
              {initialScopedFiles.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No artifacts under{" "}
                  <span className="font-mono">{workspace.rootFolderPath}</span> yet.
                </p>
              ) : (
                <div className="divide-y divide-border/60 rounded-md border border-border/70">
                  {initialScopedFiles.map((file) => {
                    const isPinned = workspace.pinnedArtifactIds.includes(file.id);
                    return (
                      <div
                        className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                        key={file.id}
                      >
                        <Link
                          className="flex min-w-0 flex-1 items-center gap-2 hover:underline"
                          href={
                            file.chatId
                              ? `/chat/${file.chatId}?artifact=${encodeURIComponent(file.id)}`
                              : `/library?path=${encodeURIComponent(file.fullPath)}`
                          }
                        >
                          <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" />
                          <span className="truncate font-medium">{file.title}</span>
                          <span className="hidden truncate font-mono text-[10px] text-muted-foreground sm:inline">
                            {file.fullPath}
                          </span>
                        </Link>
                        <Button
                          onClick={() => void handleTogglePin(file)}
                          size="xs"
                          type="button"
                          variant={isPinned ? "secondary" : "ghost"}
                        >
                          {isPinned ? (
                            <>
                              <PinOffIcon className="size-3" />
                              Unpin
                            </>
                          ) : (
                            <>
                              <PinIcon className="size-3" />
                              Pin
                            </>
                          )}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        ) : (
          /* Level 2: 4-Store Memory, Connections, Sandbox Profile & Archive */
          <div className="space-y-6">
            <section className="space-y-3 rounded-lg border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                  <BrainCircuitIcon className="size-4 text-muted-foreground" />
                  Memory stores
                </h2>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                  <input
                    checked={excludeAccountMemory}
                    className="rounded border-border"
                    onChange={(e) => setExcludeAccountMemory(e.target.checked)}
                    type="checkbox"
                  />
                  Exclude account memory
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {WORKSPACE_MEMORY_STORE_VALUES.map((store) => (
                  <button
                    className={cn(
                      "cursor-pointer rounded-md border px-2.5 py-1 text-xs capitalize transition-colors",
                      activeStore === store
                        ? "border-foreground/30 bg-muted font-medium text-foreground"
                        : "border-border/60 text-muted-foreground hover:text-foreground",
                    )}
                    key={store}
                    onClick={() => setActiveStore(store)}
                    type="button"
                  >
                    {store} ({memoryItems.filter((i) => i.store === store).length})
                  </button>
                ))}
              </div>

              <div className="grid gap-2 rounded-md border border-border/70 bg-muted/20 p-3 sm:grid-cols-12">
                <Input
                  className="h-8 text-xs sm:col-span-3"
                  onChange={(e) => setMemKey(e.target.value)}
                  placeholder="Key (e.g. target_release)"
                  value={memKey}
                />
                <select
                  aria-label="Memory kind"
                  className="h-8 rounded-md border border-input bg-background px-2 text-xs sm:col-span-2"
                  onChange={(e) => setMemKind(e.target.value as WorkspaceMemoryKind)}
                  value={memKind}
                >
                  {WORKSPACE_MEMORY_KIND_VALUES.map((kind) => (
                    <option key={kind} value={kind}>
                      {kind}
                    </option>
                  ))}
                </select>
                <Input
                  className="h-8 text-xs sm:col-span-5"
                  onChange={(e) => setMemValue(e.target.value)}
                  placeholder="Value…"
                  value={memValue}
                />
                <Button
                  className="h-8 sm:col-span-2"
                  disabled={savingMemory}
                  onClick={() => void handleUpsertMemory()}
                  size="xs"
                  type="button"
                >
                  <PlusIcon className="size-3" />
                  Save
                </Button>
              </div>

              {filteredMemory.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No entries in the <span className="font-medium">{activeStore}</span> store.
                </p>
              ) : (
                <div className="divide-y divide-border/60 rounded-md border border-border/70">
                  {filteredMemory.map((item) => (
                    <div
                      className="flex items-start justify-between gap-2 px-3 py-2 text-xs"
                      key={item.id}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-medium text-foreground">
                            {item.key}
                          </span>
                          <Badge className="px-1.5 py-0 text-[10px]" variant="outline">
                            {item.kind}
                          </Badge>
                        </div>
                        <p className="text-muted-foreground">{item.value}</p>
                      </div>
                      <Button
                        aria-label={`Delete memory ${item.key}`}
                        onClick={() => void handleDeleteMemory(item.id)}
                        size="icon-xs"
                        type="button"
                        variant="ghost"
                      >
                        <Trash2Icon className="size-3 text-muted-foreground hover:text-destructive" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="space-y-4 rounded-lg border border-border bg-card p-4">
              <h2 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                <ShieldCheckIcon className="size-4 text-muted-foreground" />
                Connections &amp; sandbox profile
              </h2>

              <div className="space-y-2">
                <div className="text-xs font-medium text-foreground">
                  Allowed connections
                </div>
                <div className="flex flex-wrap gap-3">
                  {ALL_CONNECTIONS.map((conn) => {
                    const checked = allowedConnections.includes(conn);
                    return (
                      <label
                        className="flex cursor-pointer items-center gap-1.5 text-xs capitalize text-foreground"
                        key={conn}
                      >
                        <input
                          checked={checked}
                          onChange={(e) => {
                            setAllowedConnections((prev) =>
                              e.target.checked
                                ? [...new Set([...prev, conn])]
                                : prev.filter((item) => item !== conn),
                            );
                          }}
                          type="checkbox"
                        />
                        {conn}
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-foreground" htmlFor="ws-iso">
                    Default isolation class
                  </label>
                  <select
                    className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                    id="ws-iso"
                    onChange={(e) =>
                      setIsolationClass(e.target.value as WorkspaceIsolationClass)
                    }
                    value={isolationClass}
                  >
                    {WORKSPACE_ISOLATION_CLASSES.map((cls) => (
                      <option key={cls} value={cls}>
                        {cls}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-foreground" htmlFor="ws-net">
                    Network policy ID
                  </label>
                  <Input
                    className="font-mono text-xs"
                    id="ws-net"
                    onChange={(e) => setNetworkPolicyId(e.target.value)}
                    placeholder="deny-by-default"
                    value={networkPolicyId}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-foreground" htmlFor="ws-broker">
                    Secret broker profile
                  </label>
                  <Input
                    className="font-mono text-xs"
                    id="ws-broker"
                    onChange={(e) => setSecretBrokerProfile(e.target.value)}
                    placeholder="default"
                    value={secretBrokerProfile}
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <Button
                  disabled={savingGovernance}
                  onClick={() => void handleSaveGovernance()}
                  size="sm"
                  type="button"
                >
                  <SaveIcon className="size-3.5" />
                  {savingGovernance ? "Saving…" : "Save governance settings"}
                </Button>
              </div>
            </section>

            {!workspace.archivedAt ? (
              <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-xs">
                <div>
                  <div className="font-medium text-foreground">Archive workspace</div>
                  <p className="text-muted-foreground">
                    Hides this workspace from the switcher while preserving artifacts and history.
                  </p>
                </div>
                <Button
                  onClick={() => setArchiveOpen(true)}
                  size="sm"
                  type="button"
                  variant="destructive"
                >
                  <ArchiveIcon className="size-3.5" />
                  Archive workspace
                </Button>
              </section>
            ) : null}
          </div>
        )}
      </div>

      <Dialog onOpenChange={setArchiveOpen} open={archiveOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Archive {workspace.name}?</DialogTitle>
            <DialogDescription>
              This removes the workspace from active lists and the sidebar switcher. Your Library files and version history remain preserved.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              onClick={() => setArchiveOpen(false)}
              size="sm"
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              disabled={archiving}
              onClick={() => void handleArchive()}
              size="sm"
              type="button"
              variant="destructive"
            >
              {archiving ? "Archiving…" : "Confirm archive"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
