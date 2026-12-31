"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArchiveIcon,
  BriefcaseIcon,
  CheckIcon,
  FolderIcon,
  PinIcon,
  PlusIcon,
  ScrollTextIcon,
} from "lucide-react";
import { createWorkspaceAction } from "@/app/actions/workspaces";
import { useChatShell } from "@/app/_components/chat-shell-context";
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
import type { WorkspaceDto, WorkspaceVisibility } from "@/lib/chat/workspace-context";
import { cn } from "@/lib/utils";

export function WorkspacesIndex({
  initialWorkspaces,
  migrationRequired = false,
}: {
  readonly initialWorkspaces: readonly WorkspaceDto[];
  readonly migrationRequired?: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { activeWorkspaceId, refreshWorkspaces, setActiveWorkspaceId } = useChatShell();

  const [workspaces, setWorkspaces] = useState<WorkspaceDto[]>([...initialWorkspaces]);
  const [showArchived, setShowArchived] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [rootFolderPath, setRootFolderPath] = useState("");
  const [visibility, setVisibility] = useState<WorkspaceVisibility>("private");
  const [instructionsMd, setInstructionsMd] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (searchParams.get("create") === "1") {
      setCreateOpen(true);
    }
  }, [searchParams]);

  const visibleWorkspaces = workspaces.filter((ws) =>
    showArchived ? Boolean(ws.archivedAt) : !ws.archivedAt,
  );
  const archivedCount = workspaces.filter((ws) => Boolean(ws.archivedAt)).length;

  const handleCreate = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Workspace name is required.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const created = await createWorkspaceAction({
        name: trimmed,
        description: description.trim() || null,
        rootFolderPath: rootFolderPath.trim() || undefined,
        visibility,
        instructionsMd: instructionsMd.trim() || null,
      });
      setWorkspaces((prev) => [created, ...prev]);
      setActiveWorkspaceId(created.id);
      await refreshWorkspaces();
      setCreateOpen(false);
      setName("");
      setDescription("");
      setRootFolderPath("");
      setInstructionsMd("");
      router.push(`/workspaces/${created.slug}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create workspace.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-16 pb-10 sm:px-8">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div className="space-y-1">
            <h1 className="flex items-center gap-2 text-lg font-medium text-foreground">
              <BriefcaseIcon className="size-4 text-muted-foreground" />
              Workspaces
            </h1>
            <p className="text-xs text-muted-foreground">
              Group instructions, pinned artifacts, scoped Library folders, memory stores, and sandbox defaults.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {archivedCount > 0 ? (
              <Button
                onClick={() => setShowArchived((prev) => !prev)}
                size="sm"
                type="button"
                variant={showArchived ? "secondary" : "outline"}
              >
                <ArchiveIcon className="size-3.5" />
                {showArchived ? "Active" : `Archived (${archivedCount})`}
              </Button>
            ) : null}
            <Button
              disabled={migrationRequired}
              onClick={() => setCreateOpen(true)}
              size="sm"
              type="button"
            >
              <PlusIcon className="size-3.5" />
              New workspace
            </Button>
          </div>
        </div>

        {migrationRequired ? (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-foreground">
            Workspace tables are not yet available. Apply database migrations (`0008_universal_workspaces.sql`) to enable workspaces.
          </div>
        ) : visibleWorkspaces.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border p-10 text-center">
            <BriefcaseIcon className="size-6 text-muted-foreground" />
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">
                {showArchived ? "No archived workspaces" : "No workspaces yet"}
              </p>
              <p className="max-w-sm text-xs text-muted-foreground">
                {showArchived
                  ? "Archived workspaces will appear here."
                  : "Create your first workspace to keep instructions, memory, and artifacts organized around an objective."}
              </p>
            </div>
            {!showArchived ? (
              <Button onClick={() => setCreateOpen(true)} size="sm" type="button">
                <PlusIcon className="size-3.5" />
                Create workspace
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {visibleWorkspaces.map((ws) => {
              const isActive = activeWorkspaceId === ws.id;
              return (
                <div
                  className={cn(
                    "flex flex-col justify-between gap-3 rounded-lg border bg-card p-4 transition-colors",
                    isActive ? "border-foreground/40" : "border-border/80 hover:border-foreground/25",
                  )}
                  key={ws.id}
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <Link
                          className="truncate text-sm font-medium text-foreground hover:underline"
                          href={`/workspaces/${ws.slug}`}
                        >
                          {ws.name}
                        </Link>
                        <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                          /{ws.slug}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {isActive ? (
                          <Badge className="gap-1 text-[10px]">
                            <CheckIcon className="size-2.5" />
                            Active
                          </Badge>
                        ) : null}
                        <Badge className="text-[10px] capitalize" variant="outline">
                          {ws.visibility}
                        </Badge>
                      </div>
                    </div>

                    {ws.description ? (
                      <p className="line-clamp-2 text-xs text-muted-foreground">
                        {ws.description}
                      </p>
                    ) : null}

                    <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1 font-mono">
                        <FolderIcon className="size-3" />
                        {ws.rootFolderPath}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <PinIcon className="size-3" />
                        {ws.pinnedArtifactIds.length} pinned
                      </span>
                      {ws.instructionsMd ? (
                        <span className="inline-flex items-center gap-1">
                          <ScrollTextIcon className="size-3" />
                          v{ws.instructionsVersion} instructions
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-1.5 border-t border-border/60 pt-2.5">
                    {!ws.archivedAt ? (
                      <Button
                        onClick={() => setActiveWorkspaceId(isActive ? null : ws.id)}
                        size="xs"
                        type="button"
                        variant={isActive ? "secondary" : "ghost"}
                      >
                        {isActive ? "Clear active" : "Set active"}
                      </Button>
                    ) : null}
                    <Button asChild size="xs" variant="outline">
                      <Link href={`/workspaces/${ws.slug}`}>Open</Link>
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <Dialog onOpenChange={setCreateOpen} open={createOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>New workspace</DialogTitle>
            <DialogDescription>
              Scope instructions, Library files, memory, and sandbox defaults for a project or objective.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="space-y-1">
              <label className="font-medium text-foreground" htmlFor="ws-name">
                Name
              </label>
              <Input
                id="ws-name"
                onChange={(e) => setName(e.target.value)}
                placeholder="Q1 Strategy & Planning"
                value={name}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-foreground" htmlFor="ws-desc">
                Description
              </label>
              <Input
                id="ws-desc"
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Short summary of this workspace"
                value={description}
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="font-medium text-foreground" htmlFor="ws-folder">
                  Root Library folder (optional)
                </label>
                <Input
                  className="font-mono text-xs"
                  id="ws-folder"
                  onChange={(e) => setRootFolderPath(e.target.value)}
                  placeholder="/workspaces/auto-slug"
                  value={rootFolderPath}
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-foreground" htmlFor="ws-visibility">
                  Visibility
                </label>
                <select
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs outline-none focus:border-ring"
                  id="ws-visibility"
                  onChange={(e) =>
                    setVisibility(e.target.value as WorkspaceVisibility)
                  }
                  value={visibility}
                >
                  <option value="private">Private</option>
                  <option value="team">Team</option>
                  <option value="public">Public</option>
                </select>
              </div>
            </div>
            <div className="space-y-1">
              <label className="font-medium text-foreground" htmlFor="ws-instr">
                Workspace instructions (optional)
              </label>
              <Textarea
                className="min-h-24 font-mono text-xs"
                id="ws-instr"
                maxLength={4000}
                onChange={(e) => setInstructionsMd(e.target.value)}
                placeholder="Persistent context and conventions eve should follow in this workspace…"
                value={instructionsMd}
              />
            </div>
            {error ? <p className="text-destructive">{error}</p> : null}
          </div>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              onClick={() => setCreateOpen(false)}
              size="sm"
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              disabled={submitting}
              onClick={() => void handleCreate()}
              size="sm"
              type="button"
            >
              {submitting ? "Creating…" : "Create workspace"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
