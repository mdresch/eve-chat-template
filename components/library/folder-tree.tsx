"use client";

import { useMemo, useState, type DragEvent } from "react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  EllipsisIcon,
  FolderIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { isDescendantFolderPath } from "@/lib/canvas/vfs";
import type { VfsFileDto, VfsFolderDto } from "@/lib/db/vfs";
import { cn } from "@/lib/utils";

type FolderNode = {
  readonly path: string;
  readonly name: string;
  readonly children: FolderNode[];
};

function buildFolderTree(folders: readonly VfsFolderDto[]): FolderNode {
  const byPath = new Map<string, FolderNode>();
  const root: FolderNode = { path: "/", name: "/", children: [] };
  byPath.set("/", root);

  const sorted = [...folders].sort((a, b) => a.path.localeCompare(b.path));
  for (const folder of sorted) {
    if (folder.path === "/") continue;
    const node: FolderNode = { path: folder.path, name: folder.name, children: [] };
    byPath.set(folder.path, node);
  }

  for (const folder of sorted) {
    if (folder.path === "/") continue;
    const node = byPath.get(folder.path)!;
    const parent = byPath.get(folder.parentPath) ?? root;
    parent.children.push(node);
  }

  return root;
}

export function FolderTree({
  activeFolderPath,
  files,
  folders,
  onCreateFolder,
  onDeleteFolder,
  onDropArtifactOnFolder,
  onRenameFolder,
  onSelectFolder,
}: {
  readonly activeFolderPath: string;
  readonly files: readonly VfsFileDto[];
  readonly folders: readonly VfsFolderDto[];
  readonly onCreateFolder: (path: string) => void | Promise<void>;
  readonly onDeleteFolder: (
    path: string,
    mode: "move-to-root" | "delete-recursive",
  ) => void | Promise<void>;
  readonly onDropArtifactOnFolder: (
    artifactId: string,
    targetFolderPath: string,
  ) => void | Promise<void>;
  readonly onRenameFolder: (fromPath: string, toPath: string) => void | Promise<void>;
  readonly onSelectFolder: (path: string) => void;
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(["/"]));
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const [newFolderParent, setNewFolderParent] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState("");
  const [renameTarget, setRenameTarget] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);

  const tree = useMemo(() => buildFolderTree(folders), [folders]);

  const countFilesUnder = (folderPath: string): number =>
    files.filter((file) =>
      folderPath === "/"
        ? true
        : isDescendantFolderPath(file.folderPath, folderPath),
    ).length;

  const toggleExpand = (path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>, path: string) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDropTarget(path);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>, path: string) => {
    event.preventDefault();
    setDropTarget(null);
    const artifactId = event.dataTransfer.getData("application/x-eve-artifact-id");
    if (artifactId) {
      void onDropArtifactOnFolder(artifactId, path);
    }
  };

  const renderNode = (node: FolderNode, depth: number) => {
    const isRoot = node.path === "/";
    const isExpanded = expanded.has(node.path) || isRoot;
    const isActive = activeFolderPath === node.path;
    const isDrop = dropTarget === node.path;
    const count = countFilesUnder(node.path);

    return (
      <div key={node.path}>
        <div
          className={cn(
            "group flex items-center gap-1 rounded-md px-1.5 py-1 text-xs transition-colors",
            isActive
              ? "bg-muted font-medium text-foreground"
              : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
            isDrop && "ring-1 ring-foreground/50 bg-muted/70",
          )}
          onDragLeave={() => {
            if (dropTarget === node.path) setDropTarget(null);
          }}
          onDragOver={(e) => handleDragOver(e, node.path)}
          onDrop={(e) => handleDrop(e, node.path)}
          style={{ paddingLeft: `${depth * 12 + 4}px` }}
        >
          {node.children.length > 0 && !isRoot ? (
            <button
              aria-label={isExpanded ? "Collapse folder" : "Expand folder"}
              className="shrink-0 cursor-pointer p-0.5 hover:text-foreground"
              onClick={() => toggleExpand(node.path)}
              type="button"
            >
              {isExpanded ? (
                <ChevronDownIcon className="size-3" />
              ) : (
                <ChevronRightIcon className="size-3" />
              )}
            </button>
          ) : (
            <span className="size-4 shrink-0" />
          )}

          <button
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
            onClick={() => onSelectFolder(node.path)}
            type="button"
          >
            {isActive || isExpanded ? (
              <FolderOpenIcon className="size-3.5 shrink-0" />
            ) : (
              <FolderIcon className="size-3.5 shrink-0" />
            )}
            <span className="truncate">{isRoot ? "All files (/)" : node.name}</span>
          </button>

          <span className="shrink-0 text-[10px] tabular-nums opacity-70">
            {count}
          </span>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                aria-label="Folder actions"
                className="shrink-0 cursor-pointer rounded p-0.5 opacity-0 hover:bg-background group-hover:opacity-100 focus-visible:opacity-100"
                type="button"
              >
                <EllipsisIcon className="size-3" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem
                onSelect={() => {
                  setNewFolderParent(node.path);
                  setNewFolderName("");
                }}
              >
                <FolderPlusIcon className="size-3.5" />
                New subfolder
              </DropdownMenuItem>
              {!isRoot ? (
                <>
                  <DropdownMenuItem
                    onSelect={() => {
                      setRenameTarget(node.path);
                      setRenameValue(node.path);
                    }}
                  >
                    <PencilIcon className="size-3.5" />
                    Rename / Move…
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => setDeleteTarget(node.path)}
                    variant="destructive"
                  >
                    <Trash2Icon className="size-3.5" />
                    Delete folder…
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {isExpanded && node.children.length > 0 ? (
          <div>{node.children.map((child) => renderNode(child, depth + 1))}</div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="mb-1 flex items-center justify-between px-2">
        <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          Folders
        </span>
        <Button
          aria-label="New folder"
          onClick={() => {
            setNewFolderParent(activeFolderPath);
            setNewFolderName("");
          }}
          size="icon-xs"
          type="button"
          variant="ghost"
        >
          <FolderPlusIcon className="size-3.5" />
        </Button>
      </div>

      {renderNode(tree, 0)}

      {/* New folder dialog */}
      <Dialog
        onOpenChange={(open) => {
          if (!open) setNewFolderParent(null);
        }}
        open={newFolderParent !== null}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>New Folder</DialogTitle>
            <DialogDescription>
              Create inside <span className="font-mono">{newFolderParent}</span> (supports nested paths like <span className="font-mono">specs/v2</span>).
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              const clean = newFolderName.trim();
              if (!clean || newFolderParent === null) return;
              const target =
                newFolderParent === "/"
                  ? `/${clean}`
                  : `${newFolderParent}/${clean}`;
              void onCreateFolder(target);
              setExpanded((prev) => new Set([...prev, newFolderParent]));
              setNewFolderParent(null);
            }}
          >
            <Input
              autoFocus
              className="font-mono text-xs"
              onChange={(event) => setNewFolderName(event.target.value)}
              placeholder="project-apollo"
              value={newFolderName}
            />
            <div className="flex justify-end gap-2">
              <Button
                onClick={() => setNewFolderParent(null)}
                size="xs"
                type="button"
                variant="ghost"
              >
                Cancel
              </Button>
              <Button disabled={!newFolderName.trim()} size="xs" type="submit">
                Create
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Rename / move folder dialog */}
      <Dialog
        onOpenChange={(open) => {
          if (!open) setRenameTarget(null);
        }}
        open={renameTarget !== null}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Rename or Move Folder</DialogTitle>
            <DialogDescription>
              Updates this folder and all descendant file paths atomically.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              const clean = renameValue.trim();
              if (!clean || !renameTarget) return;
              void onRenameFolder(renameTarget, clean);
              setRenameTarget(null);
            }}
          >
            <Input
              autoFocus
              className="font-mono text-xs"
              onChange={(event) => setRenameValue(event.target.value)}
              value={renameValue}
            />
            <div className="flex justify-end gap-2">
              <Button
                onClick={() => setRenameTarget(null)}
                size="xs"
                type="button"
                variant="ghost"
              >
                Cancel
              </Button>
              <Button disabled={!renameValue.trim()} size="xs" type="submit">
                Save path
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete folder dialog */}
      <Dialog
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        open={deleteTarget !== null}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete Folder</DialogTitle>
            <DialogDescription>
              Choose what happens to files inside{" "}
              <span className="font-mono">{deleteTarget}</span>.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Button
              onClick={() => {
                if (deleteTarget) {
                  void onDeleteFolder(deleteTarget, "move-to-root");
                  setDeleteTarget(null);
                }
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              Keep files (move to /)
            </Button>
            <Button
              onClick={() => {
                if (deleteTarget) {
                  void onDeleteFolder(deleteTarget, "delete-recursive");
                  setDeleteTarget(null);
                }
              }}
              size="sm"
              type="button"
              variant="destructive"
            >
              Delete folder and all files inside
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
