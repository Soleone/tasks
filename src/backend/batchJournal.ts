import { existsSync, lstatSync, readdirSync, renameSync, unlinkSync } from "node:fs";
import path from "node:path";
import { canonicalJson } from "./canonicalJson.js";
import { CommandError } from "./errors.js";
import { parseCanonicalJson } from "./strictJson.js";
import {
  isTransferTemporary,
  readCanonicalRoot,
  readRegularFile,
  exactHash,
} from "./canonicalReader.js";
import type { CanonicalSnapshot, FileObservation } from "./canonicalReader.js";
import {
  localDomain,
  parseIntentEnvelope,
  syncDirectory,
  writeDurableFile,
} from "./localDomain.js";
import type { Request } from "./protocol.js";
import type { RootBinding } from "./queryCache.js";
import { taskFilePath, validateGraph, validateTask } from "./taskModel.js";
import { historyOrigin, historyTasks, parseUndo, planUndo, UNDO_COMMANDS } from "./undoPlan.js";
import type { HistorySource, UndoPlan } from "./undoPlan.js";

type BatchFile = { taskId: string; beforeBytes: string | null; nextBytes: string | null };
export type BatchIntent = {
  format: "taskdb.pending-batch";
  version: 1;
  root: RootBinding;
  cachePath: string;
  request: Request;
  operationId: string;
  at: string;
  sources: HistorySource[];
  files: BatchFile[];
  guards: FileObservation[];
};
function conflict(): never {
  throw new CommandError(
    "RECOVERY_CONFLICT",
    "batch has missing, divergent or invalid evidence; preserve it for inspection",
  );
}
function stagePath(intent: BatchIntent, index: number): string {
  return path.join(
    intent.root.rootPath,
    "tasks",
    `.syncthing.taskdb-batch-${intent.operationId}-${index}.tmp`,
  );
}
export function batchIntentPlan(intent: BatchIntent): UndoPlan {
  const before = intent.files.flatMap((file) =>
    file.beforeBytes === null
      ? []
      : [validateTask(parseCanonicalJson(Buffer.from(file.beforeBytes, "base64")), file.taskId)],
  );
  validateGraph(before);
  return planUndo(
    parseUndo(intent.request.command, intent.request.args),
    before,
    intent.at,
    intent.sources,
  );
}

export function parseBatchIntent(value: unknown, root: RootBinding): BatchIntent {
  try {
    const request = parseIntentEnvelope(value, root, "taskdb.pending-batch", UNDO_COMMANDS);
    const intent = value as BatchIntent;
    if (
      !Array.isArray(intent.sources) ||
      intent.sources.some(
        (source) =>
          typeof source.id !== "string" || !source.id || typeof source.command !== "string",
      )
    )
      conflict();
    if (
      !Array.isArray(intent.files) ||
      new Set(intent.files.map((file) => file.taskId)).size !== intent.files.length ||
      !Array.isArray(intent.guards)
    )
      conflict();
    const fileByTaskId = new Map(intent.files.map((file) => [file.taskId, file]));
    const guardByPath = new Map(intent.guards.map((guard) => [guard.relativePath, guard]));
    if (guardByPath.size !== intent.guards.length || !guardByPath.has("workspace.json")) conflict();
    for (const guard of intent.guards) {
      if (
        (guard.relativePath !== "workspace.json" && !taskFilePath.test(guard.relativePath)) ||
        !/^[0-9a-f]{64}$/.test(guard.sha256)
      )
        conflict();
      if (
        /^tasks\/[A-Za-z0-9_-]+\.json$/.test(guard.relativePath) &&
        !fileByTaskId.has(guard.relativePath.slice("tasks/".length, -".json".length))
      )
        conflict();
    }
    const guardLowerStems = new Set(
      intent.guards.map((guard) => path.basename(guard.relativePath).split(".")[0].toLowerCase()),
    );
    for (const file of intent.files) {
      if (file.beforeBytes === null && file.nextBytes === null) conflict();
      for (const bytes of [file.beforeBytes, file.nextBytes]) {
        if (bytes === null) continue;
        if (typeof bytes !== "string" || Buffer.from(bytes, "base64").toString("base64") !== bytes)
          conflict();
        validateTask(parseCanonicalJson(Buffer.from(bytes, "base64")), file.taskId);
      }
      const beforeBytes = file.beforeBytes;
      if (
        beforeBytes === null
          ? guardLowerStems.has(file.taskId.toLowerCase())
          : guardByPath.get(`tasks/${file.taskId}.json`)?.sha256 !==
            exactHash(Buffer.from(beforeBytes, "base64"))
      )
        conflict();
      if (
        (beforeBytes === null || file.nextBytes === null) &&
        !intent.sources.some((source) => {
          const origin = historyOrigin(source);
          return (
            origin.command === "task.create" &&
            (beforeBytes ?? file.nextBytes) ===
              Buffer.from(`${JSON.stringify(origin.after)}\n`).toString("base64")
          );
        })
      )
        conflict();
    }
    const parsed = { ...intent, request };
    const plan = batchIntentPlan(parsed);
    const plannedById = new Map(plan.tasks.map((task) => [task.id, task]));
    const removedIds = new Set(plan.removedIds);
    if (plan.affectedIds.length === 0 || plan.tasks.some((task) => !fileByTaskId.has(task.id)))
      conflict();
    for (const file of intent.files) {
      const next = plannedById.get(file.taskId);
      if (!next) {
        if (
          file.nextBytes !== null ||
          !removedIds.has(file.taskId) ||
          intent.guards.some((guard) =>
            guard.relativePath.startsWith(`tasks/${file.taskId}.sync-conflict-`),
          )
        )
          conflict();
        continue;
      }
      if (
        file.nextBytes === null ||
        canonicalJson(parseCanonicalJson(Buffer.from(file.nextBytes, "base64"))) !==
          canonicalJson(next)
      )
        conflict();
      if (file.beforeBytes !== null) {
        const before = parseCanonicalJson(Buffer.from(file.beforeBytes, "base64"));
        if (canonicalJson(next) === canonicalJson(before) && file.beforeBytes !== file.nextBytes)
          conflict();
      }
    }
    return parsed;
  } catch {
    return conflict();
  }
}

export function undoRecoveryLocation(intent: BatchIntent): string | undefined {
  return intent.files.some((file) => file.nextBytes === null)
    ? path.join(localDomain(intent.root), `undo-${intent.operationId}.recovery.json`)
    : undefined;
}
function archiveBytes(intent: BatchIntent): Buffer {
  return Buffer.from(
    `${JSON.stringify({ format: "taskdb.undo-recovery", version: 1, operationId: intent.operationId, root: intent.root, files: intent.files.filter((file) => file.nextBytes === null).map(({ taskId, beforeBytes }) => ({ taskId, beforeBytes })) })}\n`,
  );
}
export function persistUndoArchive(intent: BatchIntent): void {
  const location = undoRecoveryLocation(intent);
  if (location) {
    writeDurableFile(location, archiveBytes(intent));
    syncDirectory(path.dirname(location));
    verifyArchive(intent);
  }
}
export function verifyCaptureRecovery(root: RootBinding, source: HistorySource): void {
  const origin = historyOrigin(source);
  const task = historyTasks(origin.after)[0];
  const location = path.join(localDomain(root), `undo-${source.id}.recovery.json`);
  const expected = Buffer.from(
    `${JSON.stringify({
      format: "taskdb.undo-recovery",
      version: 1,
      operationId: source.id,
      root,
      files: [
        {
          taskId: task.id,
          beforeBytes: Buffer.from(`${JSON.stringify(origin.after)}\n`).toString("base64"),
        },
      ],
    })}\n`,
  );
  if (!existsSync(location) || !readRegularFile(location).equals(expected))
    throw new CommandError(
      "OPERATION_UNAVAILABLE",
      "capture recovery evidence is missing or changed",
    );
}

function verifyArchive(intent: BatchIntent): void {
  const location = undoRecoveryLocation(intent);
  if (
    location &&
    (!existsSync(location) || !readRegularFile(location).equals(archiveBytes(intent)))
  )
    conflict();
}

export function guardBatch(intent: BatchIntent, recovery: boolean): CanonicalSnapshot {
  try {
    const snapshot = readCanonicalRoot(intent.root.rootPath);
    const fail = (code: string): never => {
      throw new CommandError(code, "batch baseline changed");
    };
    if (
      snapshot.rootPath !== intent.root.rootPath ||
      snapshot.rootIdentity !== intent.root.rootIdentity
    )
      fail("STALE_SCOPE");
    const actual = new Map(snapshot.files.map((file) => [file.relativePath, file.sha256]));
    const plans = new Map(intent.files.map((file) => [`tasks/${file.taskId}.json`, file]));
    const guardPaths = new Set(intent.guards.map((guard) => guard.relativePath));
    if (
      [...actual].some(([name, hash]) => {
        if (guardPaths.has(name)) return false;
        const added = plans.get(name);
        return !(
          recovery &&
          added?.beforeBytes === null &&
          added.nextBytes &&
          hash === exactHash(Buffer.from(added.nextBytes, "base64"))
        );
      })
    )
      fail("STALE_SCOPE");
    for (const guard of intent.guards) {
      const file = plans.get(guard.relativePath),
        hash = actual.get(guard.relativePath);
      if (hash === undefined) {
        if (recovery && file?.nextBytes === null) continue;
        fail("STALE_SCOPE");
      }
      if (
        hash !== guard.sha256 &&
        !(recovery && file?.nextBytes && hash === exactHash(Buffer.from(file.nextBytes, "base64")))
      )
        fail("STALE_FILE");
    }
    for (const [index, file] of intent.files.entries()) {
      const temporary = stagePath(intent, index);
      if (
        existsSync(temporary) &&
        (file.nextBytes === null ||
          !readRegularFile(temporary).equals(Buffer.from(file.nextBytes, "base64")))
      )
        conflict();
    }
    if (intent.files.some((file) => file.beforeBytes === null))
      verifyCaptureRecovery(intent.root, intent.sources[0]);
    if (recovery) verifyArchive(intent);
    return snapshot;
  } catch (error) {
    if (recovery) return conflict();
    throw error;
  }
}

function guardReplacement(
  tasksDirectory: string,
  expectedNames: Set<string>,
  file: BatchFile,
  target: string,
): void {
  try {
    const names = readdirSync(tasksDirectory).filter((name) => !isTransferTemporary(name));
    if (names.length !== expectedNames.size || names.some((name) => !expectedNames.has(name)))
      conflict();
    if (file.beforeBytes === null) {
      if (lstatSync(target, { throwIfNoEntry: false })) conflict();
    } else if (!readRegularFile(target).equals(Buffer.from(file.beforeBytes, "base64"))) {
      conflict();
    }
  } catch {
    conflict();
  }
}

/** `observed` is the caller's latest guard of this intent; each replacement guards its file and sibling set. */
export function applyBatchJournal(
  intent: BatchIntent,
  observed: CanonicalSnapshot,
): CanonicalSnapshot {
  const tasksDirectory = path.join(intent.root.rootPath, "tasks");
  const actualByPath = new Map(observed.files.map((file) => [file.relativePath, file.sha256]));
  const expectedNames = new Set(
    observed.files
      .filter((file) => file.relativePath.startsWith("tasks/"))
      .map((file) => file.relativePath.slice("tasks/".length)),
  );
  let wrote = false;
  for (const [index, file] of intent.files.entries()) {
    if (file.beforeBytes === file.nextBytes) continue;
    const actualHash = actualByPath.get(`tasks/${file.taskId}.json`);
    const target = path.join(tasksDirectory, `${file.taskId}.json`);
    if (
      file.nextBytes === null
        ? actualHash === undefined
        : actualHash === exactHash(Buffer.from(file.nextBytes, "base64"))
    ) {
      // Recognized effects may follow a crash before the original directory flush.
      syncDirectory(path.dirname(target));
      continue;
    }
    if (file.nextBytes === null) {
      guardReplacement(tasksDirectory, expectedNames, file, target);
      unlinkSync(target);
      expectedNames.delete(`${file.taskId}.json`);
    } else {
      const temporary = stagePath(intent, index),
        next = Buffer.from(file.nextBytes, "base64");
      if (!existsSync(temporary)) writeDurableFile(temporary, next);
      guardReplacement(tasksDirectory, expectedNames, file, target);
      renameSync(temporary, target);
      expectedNames.add(`${file.taskId}.json`);
    }
    wrote = true;
  }
  if (wrote) syncDirectory(tasksDirectory);
  const verified = guardBatch(intent, true);
  const verifiedByPath = new Map(verified.files.map((file) => [file.relativePath, file.sha256]));
  for (const file of intent.files) {
    const actualHash = verifiedByPath.get(`tasks/${file.taskId}.json`);
    if (
      file.nextBytes === null
        ? actualHash !== undefined
        : actualHash !== exactHash(Buffer.from(file.nextBytes, "base64"))
    )
      conflict();
  }
  return verified;
}

export function retireBatchStages(intent: BatchIntent): void {
  verifyArchive(intent);
  for (const [index, file] of intent.files.entries()) {
    const temporary = stagePath(intent, index);
    if (!existsSync(temporary)) continue;
    if (
      file.nextBytes === null ||
      !readRegularFile(temporary).equals(Buffer.from(file.nextBytes, "base64"))
    )
      conflict();
    unlinkSync(temporary);
    syncDirectory(path.dirname(temporary));
  }
}
