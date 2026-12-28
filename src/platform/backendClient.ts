import { randomUUID } from "../lib/randomUUID";
import { EditorError, type InlineDraft, type LevelChange } from "./editorClient";
import { MainWorkspace } from "./mainWorkspace";
import { taskView, type ClassificationOption, type TaskView } from "@/components/taskView";
import type { TaskPriority } from "@/backend/taskModel";
import type { TaskReorderPlacement, TaskReorderTask, TaskTransitionItem } from "@/backend/protocol";
import type { SortField } from "@/components/taskFilters";
import type { DoneTask } from "@/goals";
import { parseTaskProjection } from "../backend/taskResults";
import { chooseHomeOnNextStart } from "./desktopWorkspace";
import { isMobileApp } from "./runtime";

export type QuickCaptureBackendBridge = {
  createTask: (
    draft: InlineDraft,
    options: CommandOptions & { parentId?: string },
  ) => Promise<TaskMutationResult>;
  listTags: () => Promise<TagListResult>;
  readAttachment: (name: string) => Promise<string>;
  writeAttachment: (dataUrl: string) => Promise<string>;
};

let mainWorkspace: MainWorkspace | null = null;
let remoteBridge: QuickCaptureBackendBridge | null = null;
/** Why the UI's requests are refused while the home closes for a reload or an update. */
let closingHome: string | null = null;

export function setRemoteBackendBridge(bridge: QuickCaptureBackendBridge | null): void {
  remoteBridge = bridge;
}

export function selectMainWorkspace(workspace: MainWorkspace): void {
  if (mainWorkspace && mainWorkspace !== workspace)
    throw new Error("Close the selected workspace before selecting another.");
  mainWorkspace = workspace;
}

export function closeMainWorkspace(): void {
  mainWorkspace = null;
  closingHome = null;
}

export function selectedMainWorkspace(): MainWorkspace | null {
  return mainWorkspace;
}

function selected(): MainWorkspace {
  if (closingHome) throw new EditorError("HOME_CLOSING", closingHome);
  if (!mainWorkspace) throw new EditorError("NO_WORKSPACE", "No task folder is open.");
  return mainWorkspace;
}

// A workspace runs one write at a time and refuses a second. The UI queues instead, so changes
// made faster than the disk keeps up apply in order. A write belongs to the workspace selected
// when it was requested and is dropped unsent if that workspace closes first.
const writeQueues = new WeakMap<MainWorkspace, Promise<unknown>>();

function queued<T>(write: (workspace: MainWorkspace) => Promise<T>): Promise<T> {
  const workspace = selected();
  const send = () =>
    mainWorkspace === workspace
      ? write(workspace)
      : Promise.reject(
          new EditorError("NO_WORKSPACE", "The task folder closed before this change was sent."),
        );
  const next = (writeQueues.get(workspace) ?? Promise.resolve()).then(send);
  writeQueues.set(
    workspace,
    next.catch(() => undefined),
  );
  return next;
}

export async function waitForTaskWrites(): Promise<MainWorkspace> {
  const workspace = selected();
  await writeQueues.get(workspace);
  if (mainWorkspace !== workspace)
    throw new EditorError("NO_WORKSPACE", "The task folder closed before this change was sent.");
  return workspace;
}

function writeKey(options: CommandOptions): string {
  return options.idempotencyKey ?? randomUUID();
}

export type TaskListResult = {
  tasks: TaskView[];
  contextTasks: TaskView[];
  total: number;
  limit: number;
  offset: number;
  workspaceRevision: number;
};
export type TaskListFilters = {
  priority?: TaskPriority;
  tags?: string[];
  search?: string;
  category?: string;
  excludeCategories?: string[];
  sort?: SortField | "queue";
  direction?: "asc" | "desc";
  includeAncestors?: boolean;
  includeDescendants?: boolean;
  closedSince?: string;
  closedBefore?: string;
  dueBefore?: string;
  ids?: readonly string[];
  queued?: true;
  milestones?: true;
  limit?: number;
};

export type CategoryListResult = { categories: ClassificationOption[] };
export type TagListResult = { tags: ClassificationOption[] };
export type CommandOptions = { idempotencyKey?: string };

export type TaskMutationResult = {
  task: TaskView;
  operationId?: string;
  changed?: boolean;
};
/** A reorder, status batch or redo: the tasks it returned, in request order. */
export type TaskGroupResult = {
  tasks: TaskView[];
  operationId?: string;
  changed: boolean;
};
export type OperationUndoResult = {
  operationId?: string;
  undoneOperationId: string;
  tasks: TaskView[];
  deletedTaskIds?: string[];
  changed: boolean;
};

/** One page of one list. Empty tags and a blank search are left out; search is trimmed. */
export type TaskListQuery = TaskListFilters & {
  status?: string | readonly string[];
  offset?: number;
  unblocked?: boolean;
};

export async function listTasks(query: TaskListQuery = {}): Promise<TaskListResult> {
  return selected().tasks(listArgs(query));
}

function listArgs({
  status,
  offset = 0,
  unblocked = false,
  ...filters
}: TaskListQuery): Record<string, unknown> {
  return {
    ...(status !== undefined ? { status } : {}),
    ...(unblocked ? { unblocked: true } : {}),
    ...(filters.category !== undefined ? { category: filters.category } : {}),
    ...(filters.excludeCategories !== undefined
      ? { excludeCategories: filters.excludeCategories }
      : {}),
    ...(filters.priority !== undefined ? { priority: filters.priority } : {}),
    ...(filters.tags !== undefined && filters.tags.length > 0 ? { tags: filters.tags } : {}),
    ...(filters.search !== undefined && filters.search.trim() !== ""
      ? { search: filters.search.trim() }
      : {}),
    ...(filters.sort !== undefined ? { sort: filters.sort } : {}),
    ...(filters.direction !== undefined ? { direction: filters.direction } : {}),
    ...(filters.includeAncestors ? { includeAncestors: true } : {}),
    ...(filters.includeDescendants ? { includeDescendants: true } : {}),
    ...(filters.closedSince !== undefined ? { closedSince: filters.closedSince } : {}),
    ...(filters.closedBefore !== undefined ? { closedBefore: filters.closedBefore } : {}),
    ...(filters.dueBefore !== undefined ? { dueBefore: filters.dueBefore } : {}),
    ...(filters.ids !== undefined ? { ids: filters.ids } : {}),
    ...(filters.queued ? { queued: true } : {}),
    ...(filters.milestones ? { milestones: true } : {}),
    ...(filters.limit !== undefined ? { limit: filters.limit } : {}),
    offset,
  };
}

/**
 * Several lists and, if asked, every category, answered from one look at the folder. Each read
 * stats every task file, which is most of what a refresh costs on Windows.
 */
export async function listTasksTogether(
  queries: TaskListQuery[],
  withCategories: boolean,
): Promise<{ lists: TaskListResult[]; categories?: ClassificationOption[] }> {
  const { pages, categories } = await selected().tasksTogether(
    queries.map(listArgs),
    withCategories,
  );
  return {
    lists: pages,
    ...(categories ? { categories: classificationOptions(categories) } : {}),
  };
}

function classificationOptions(
  entries: { slug: string; taskCount: number }[],
): ClassificationOption[] {
  return entries.map((entry) => ({ ...entry, label: entry.slug }));
}

export async function listCategories(): Promise<CategoryListResult> {
  return { categories: classificationOptions(await selected().categories()) };
}

export async function listTags(): Promise<TagListResult> {
  if (remoteBridge) return remoteBridge.listTags();
  return { tags: classificationOptions(await selected().tags()) };
}

/** The newest thing an agent did to a task. */
export type AgentChange = { taskId: string; agent: string; command: string; at: string };

/**
 * What agents changed through the CLI on this device after `since`, newest first, one entry per
 * task. Other devices' changes carry no record of who made them, so they never show here.
 */
export async function listAgentChanges(since: string): Promise<AgentChange[]> {
  // No CLI runs on a phone, and there each question costs a look at every task file.
  if (isMobileApp()) return [];
  const { activity } = (await selected().reader.query("activity.list", {
    from: "cli",
    since,
    limit: 100,
  })) as {
    activity: {
      taskIds: string[];
      actor: { kind: string; label: string };
      command: string;
      createdAt: string;
    }[];
  };
  const newest = new Map<string, AgentChange>();
  for (const { taskIds, actor, command, createdAt } of activity) {
    if (actor.kind !== "agent") continue;
    for (const taskId of taskIds)
      if (!newest.has(taskId))
        newest.set(taskId, { taskId, agent: actor.label, command, at: createdAt });
  }
  return [...newest.values()];
}

/** Every done task: its id, when it was done and its category, for the goal report. */
export async function listCompletions(): Promise<(DoneTask & { id: string })[]> {
  const { completions } = (await selected().reader.query("task.completions")) as {
    completions: { id: string; closedAt: string; category: string | null }[];
  };
  return completions.map(({ id, closedAt, category }) => ({
    id,
    closedAt,
    category: category === null ? null : { slug: category },
  }));
}

export async function getTask(id: string): Promise<{ task: TaskView }> {
  const result = await selected().reader.query("task.get", { id });
  return { task: taskView(parseTaskProjection(result.task)) };
}

export async function createTask(
  draft: InlineDraft,
  options: CommandOptions & { parentId?: string },
): Promise<TaskMutationResult> {
  if (remoteBridge) return remoteBridge.createTask(draft, options);
  return queued((workspace) =>
    options.parentId
      ? workspace.createChild(options.parentId, draft, writeKey(options))
      : workspace.save(draft, writeKey(options)),
  );
}

export async function updateTask(
  id: string,
  draft: InlineDraft,
  expectedVersion: number,
  options: CommandOptions,
): Promise<TaskMutationResult> {
  return queued((workspace) => workspace.save(draft, writeKey(options), id, expectedVersion));
}

// Images never change once written, so each is read at most once per open workspace.
const images = new WeakMap<MainWorkspace, Map<string, Promise<string>>>();

function imagesOf(workspace: MainWorkspace): Map<string, Promise<string>> {
  let cached = images.get(workspace);
  if (!cached) images.set(workspace, (cached = new Map()));
  return cached;
}

/** The image as a data URL. A missing one is read again next time, since it may sync later. */
export function readAttachment(name: string): Promise<string> {
  if (remoteBridge) return remoteBridge.readAttachment(name);
  const workspace = selected();
  const cached = imagesOf(workspace);
  let image = cached.get(name);
  if (!image) {
    image = workspace.editor
      .readAttachment(name)
      .then(({ type, data }) => `data:${type};base64,${data}`);
    cached.set(name, image);
    image.catch(() => cached.delete(name));
  }
  return image;
}

/** Stores an image given as a data URL and returns its name. */
export async function writeAttachment(dataUrl: string): Promise<string> {
  if (remoteBridge) return remoteBridge.writeAttachment(dataUrl);
  const workspace = selected();
  const [header, data] = dataUrl.split(",", 2);
  const type = header.slice("data:".length, header.indexOf(";"));
  const name = await workspace.editor.writeAttachment(type, data);
  imagesOf(workspace).set(name, Promise.resolve(dataUrl));
  return name;
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/** The canceled tasks a purge removes. A refusal names linking tasks in `details.references`. */
export function purgeCanceled(preview: boolean): Promise<{ purgedIds: string[] }> {
  return queued(async (workspace) => {
    const result = await workspace.editor.remove("task.purgeCanceled", {}, preview);
    if (!isStringList(result.purgedIds))
      throw new Error("The editor returned an invalid purge result.");
    return { purgedIds: result.purgedIds };
  });
}

export type ClearDoneScope = "attachments" | "tasks";
export type ClearDoneResult = {
  clearedIds: string[];
  keptIds: string[];
  removedAttachments: string[];
  bytes: number;
  exportLocation?: string;
};

/** Deletes done tasks closed before `closedBefore` (all when null), or only their images. */
export function clearDone(
  closedBefore: string | null,
  scope: ClearDoneScope,
  options: { preview?: boolean; export?: boolean } = {},
): Promise<ClearDoneResult> {
  return queued(async (workspace) => {
    const result = await workspace.editor.remove(
      "task.clearDone",
      { closedBefore, scope, ...(options.export ? { export: true } : {}) },
      options.preview ?? false,
    );
    if (
      !isStringList(result.clearedIds) ||
      !isStringList(result.keptIds) ||
      !isStringList(result.removedAttachments) ||
      typeof result.bytes !== "number" ||
      (result.exportLocation !== undefined && typeof result.exportLocation !== "string")
    )
      throw new Error("The editor returned an invalid result for deleting done tasks.");
    return {
      clearedIds: result.clearedIds,
      keptIds: result.keptIds,
      removedAttachments: result.removedAttachments,
      bytes: result.bytes,
      ...(result.exportLocation === undefined ? {} : { exportLocation: result.exportLocation }),
    };
  });
}

export type RenameResult = { taskIds: string[]; merged: boolean; operationId?: string };

/** Renames a category or tag on every task; `merged` when the new name was already in use. */
export function renameClassification(
  kind: "category" | "tag",
  from: string,
  to: string,
): Promise<RenameResult> {
  return queued(async (workspace) => {
    const result = await workspace.editor.rename(`${kind}.rename`, from, to);
    const tasks = result.tasks as { id?: unknown }[] | undefined;
    if (
      !Array.isArray(tasks) ||
      !isStringList(tasks.map((task) => task.id)) ||
      typeof result.merged !== "boolean" ||
      (result.operationId !== undefined && typeof result.operationId !== "string")
    )
      throw new Error("The editor returned an invalid rename result.");
    return {
      taskIds: tasks.map((task) => task.id as string),
      merged: result.merged,
      ...(result.operationId === undefined ? {} : { operationId: result.operationId }),
    };
  });
}

export async function updateTaskLevel(
  task: TaskView,
  change: LevelChange,
  options: CommandOptions,
): Promise<TaskMutationResult> {
  return queued((workspace) => workspace.level(task.id, task.version, change, writeKey(options)));
}

export async function deleteTask(
  id: string,
  expectedVersion: number,
  options: CommandOptions,
): Promise<TaskMutationResult> {
  return queued((workspace) =>
    workspace.status("task.delete", id, expectedVersion, writeKey(options)),
  );
}

export async function transitionTask(
  command: "task.start" | "task.pause" | "task.complete" | "task.reopen" | "task.cancel",
  id: string,
  expectedVersion: number,
  options: CommandOptions,
): Promise<TaskMutationResult> {
  return queued((workspace) => workspace.status(command, id, expectedVersion, writeKey(options)));
}

export async function transitionTasks(
  tasks: TaskTransitionItem[],
  options: CommandOptions,
): Promise<TaskGroupResult> {
  return queued((workspace) => workspace.transitionMany(tasks, writeKey(options)));
}

export async function undoOperation(
  operationId: string,
  options: CommandOptions,
): Promise<OperationUndoResult> {
  return queued(async (workspace) => {
    const { removedIds, ...result } = await workspace.undo(operationId, writeKey(options));
    return { ...result, undoneOperationId: operationId, deletedTaskIds: removedIds };
  });
}

export async function redoOperation(
  operationId: string,
  options: CommandOptions,
): Promise<TaskGroupResult> {
  return queued((workspace) => workspace.redo(operationId, writeKey(options)));
}

export async function moveTask(
  id: string,
  parentId: string | null,
  expectedVersion: number,
  options: CommandOptions,
): Promise<TaskMutationResult> {
  return queued((workspace) =>
    workspace.relationship("task.move", id, expectedVersion, parentId, writeKey(options)),
  );
}

export async function reorderTasks(
  tasks: TaskReorderTask[],
  placement: TaskReorderPlacement,
  options: CommandOptions,
): Promise<TaskGroupResult> {
  return queued((workspace) => workspace.reorder(tasks, placement, writeKey(options)));
}

export async function addDependency(
  id: string,
  dependsOnId: string,
  expectedVersion: number,
  options: CommandOptions,
): Promise<TaskMutationResult> {
  return queued((workspace) =>
    workspace.relationship(
      "task.dependency.add",
      id,
      expectedVersion,
      dependsOnId,
      writeKey(options),
    ),
  );
}

export async function removeDependency(
  id: string,
  dependsOnId: string,
  expectedVersion: number,
  options: CommandOptions,
): Promise<TaskMutationResult> {
  return queued((workspace) =>
    workspace.relationship(
      "task.dependency.remove",
      id,
      expectedVersion,
      dependsOnId,
      writeKey(options),
    ),
  );
}

export async function getWorkspaceChanges(): Promise<{
  revision: number;
  conflictCopies: number;
}> {
  return selected().changes();
}

/** One task that sync left in more than one version: the one in the list first, then the copies. */
export type SyncConflict = { issueId: string; versions: { versionRef: string; task: TaskView }[] };

/** Saves every task, image and shared setting as one zip in the home's `exports/`. */
export function exportAllTasks(): Promise<string> {
  return selected().editor.exportWorkspace();
}

/** The same zip as a file for the browser to save, for a home that lives in the browser. */
export async function downloadAllTasks(): Promise<File> {
  const { name, data } = await selected().editor.downloadWorkspace();
  const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
  return new File([bytes], name, { type: "application/zip" });
}

/**
 * The conflicts this app can settle: a task in the list with copies beside it, all readable.
 * Anything else doctor reports stays with the CLI.
 */
export async function listSyncConflicts(): Promise<SyncConflict[]> {
  const { issues, versionRefs } = await selected().editor.inspectConflicts();
  if (!Array.isArray(issues) || !Array.isArray(versionRefs))
    throw new Error("The editor returned an invalid conflict list.");
  const versions = new Map<string, { canonical: boolean; task: unknown }>(
    versionRefs.map((version) => [version.versionRef, version]),
  );
  return issues.flatMap((issue) => {
    if (issue.code !== "CONFLICT_COPY") return [];
    const found = (issue.versionRefs as string[]).map((versionRef) => ({
      versionRef,
      ...versions.get(versionRef)!,
    }));
    if (found.some((version) => !version.task)) return [];
    return [
      {
        issueId: issue.issueId as string,
        versions: found
          .sort((a, b) => Number(b.canonical) - Number(a.canonical))
          .map(({ versionRef, task }) => ({
            versionRef,
            // A version outside the list has no list version or computed blockers.
            task: taskView(
              parseTaskProjection({ ...(task as object), version: 1, blockedByIds: [] }),
            ),
          })),
      },
    ];
  });
}

export function keepSyncConflictVersion(issueId: string, versionRef: string): Promise<void> {
  return queued((workspace) => workspace.editor.keepConflictVersion(issueId, versionRef));
}

export async function closeBackendSession(): Promise<void> {
  await mainWorkspace?.reader.close();
}

/**
 * Stops new UI requests, finishes durable saves and closes the backend, before a reload or an
 * update replaces the page. `reason` is what refused requests say meanwhile.
 */
export async function closeHome(reason: string): Promise<void> {
  const workspace = selected();
  workspace.assertCanClose();
  closingHome = reason;
  const recheck = () => {
    if (mainWorkspace !== workspace)
      throw new EditorError("NO_WORKSPACE", "The selected home changed while preparing to close.");
    workspace.assertCanClose();
  };
  try {
    await writeQueues.get(workspace);
    recheck();
    await workspace.documents?.waitForIdle();
    recheck();
    await closeBackendSession();
    recheck();
  } catch (error) {
    closingHome = null;
    throw error;
  }
}

/** Intentional native reload only: closes this home, then shows setup. */
export async function switchHome(): Promise<void> {
  await closeHome("Opening another home; wait for setup.");
  chooseHomeOnNextStart();
  window.location.reload();
}
