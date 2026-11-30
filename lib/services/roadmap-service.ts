import "server-only";
import type { z } from "zod";
import type { Viewer } from "@/lib/auth/session";
import { EFFORT_TRACK_LABEL, EMPTY_EFFORT, EMPTY_EVIDENCE, engineeringEvidence, engineeringSquads, splitsEngineering, estimateKeys, estimateOf, FERNANDO_NAME, laneLabel, squadOfLane } from "@/lib/domain/effort";
import { canUseLane, effortTracksFor } from "@/lib/domain/effort-access";
import { personForEmail } from "@/lib/domain/access";
import { eligibleOwners, squadNamesOf, squadOwners } from "@/lib/domain/org";
import type { Actor, Database, DocumentDraft, DocumentRef, EffortEstimate, Initiative, InitiativeEffort, InitiativeInput, Platform, StrategyContext } from "@/lib/domain/types";
import { DOCUMENT_KIND_LABEL, DOCUMENT_STATUS_LABEL, QUARTER_LABEL } from "@/lib/domain/labels";
import { isPrdReviewer, PrdReviewError, reviewedStatus } from "@/lib/domain/prd-review";
import { nextRoadmapOrder, placeInColumn, roadmapColumn } from "@/lib/domain/roadmap-order";
import { getRepository, storageKind, type StorageKind } from "@/lib/repositories";
import { DomainError, notFound } from "@/lib/services/errors";
import { discardEvidenceFiles } from "@/lib/services/effort-attachments";
import { actorOf, describeChanges, describeEffortChanges, describeRepositoryChanges, historyEntry } from "@/lib/services/history";
import { alertChange } from "@/lib/services/notifications";
import { extractFromPrd, prdVersion, type PrdImportResult } from "@/lib/services/prd-import";
import { initiativeFolder, slugify } from "@/lib/validation/paths";
import {
  fieldErrors,
  initiativeFromPrdSchema,
  initiativeEffortSchema,
  initiativeInputSchema,
  upcomingInitiativeSchema,
  planningPatchSchema,
  prdAnalysisSchema,
  platformInputSchema,
  documentReviewSchema,
  roadmapMoveSchema,
  strategyContextSchema,
} from "@/lib/validation/schemas";

/** Snapshot exposto ao cliente. */
export type Snapshot = Omit<Database, "schemaVersion" | "roadmap2026" | "roadmap2026Sync"> & { writable: boolean; storage: StorageKind };

function parse<S extends z.ZodType>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new DomainError(422, "Revise os campos destacados.", fieldErrors(result.error));
  }
  return result.data;
}

const normalizeTitle = (title: string) => slugify(title);

function nextInitiativeId(db: Database): string {
  const max = db.initiatives.reduce((acc, i) => Math.max(acc, Number(i.id.slice(-3)) || 0), 0);
  return `JG-2027-${String(max + 1).padStart(3, "0")}`;
}

/** Garante integridade dos relacionamentos antes de gravar. */
function assertReferences(db: Database, input: InitiativeInput, selfId?: string) {
  const ids = new Set(db.initiatives.map((i) => i.id));
  const platformIds = new Set(db.platforms.map((p) => p.id));
  const fields: Record<string, string> = {};

  const badDep = input.dependsOn.find((d) => d === selfId || !ids.has(d));
  if (badDep) fields.dependsOn = badDep === selfId ? "Uma iniciativa não pode depender de si mesma." : `Iniciativa ${badDep} não existe.`;
  const badRel = input.relatedInitiativeIds.find((d) => d === selfId || !ids.has(d));
  if (badRel) fields.relatedInitiativeIds = `Relacionamento inválido: ${badRel}.`;
  const badPlatform = input.platformIds.find((p) => !platformIds.has(p));
  if (badPlatform) fields.platformIds = `Plataforma ${badPlatform} não existe.`;
  input.prototypes.forEach((p, idx) => {
    if (p.platformIds.some((id) => !platformIds.has(id))) fields[`prototypes.${idx}.platformIds`] = "Plataforma inexistente.";
  });

  // Criador e colaboradores precisam estar em Times & Squads (referências antigas a quem saiu continuam valendo).
  const people = new Set(db.people.map((p) => p.id));
  const previous = selfId ? db.initiatives.find((i) => i.id === selfId) : undefined;
  const kept = new Set<string>(
    previous
      ? [previous.creatorId, ...[...previous.documents, ...previous.prototypes].flatMap((a) => [a.authorId, ...a.collaboratorIds])].filter((x): x is string => !!x)
      : [],
  );
  const unknownPerson = (id: string | null) => !!id && !people.has(id) && !kept.has(id);
  if (unknownPerson(input.creatorId)) fields.creatorId = "Escolha um colaborador cadastrado em Times & Squads.";
  input.documents.forEach((d, idx) => {
    if (unknownPerson(d.authorId)) fields[`documents.${idx}.authorId`] = "Escolha um colaborador cadastrado em Times & Squads.";
    if (d.collaboratorIds.some(unknownPerson)) fields[`documents.${idx}.collaboratorIds`] = "Há colaboradores que não estão em Times & Squads.";
  });
  input.prototypes.forEach((p, idx) => {
    if (unknownPerson(p.authorId)) fields[`prototypes.${idx}.authorId`] = "Escolha um colaborador cadastrado em Times & Squads.";
    if (p.collaboratorIds.some(unknownPerson)) fields[`prototypes.${idx}.collaboratorIds`] = "Há colaboradores que não estão em Times & Squads.";
  });

  const duplicateDoc = input.documents.find(
    (d, idx) =>
      d.source === "repo" && d.path !== "" && input.documents.findIndex((o) => o.source === "repo" && o.path === d.path) !== idx,
  );
  if (duplicateDoc) fields.documents = `O arquivo ${duplicateDoc.path} foi associado mais de uma vez.`;

  if (Object.keys(fields).length) throw new DomainError(422, "Há relacionamentos inválidos.", fields);
}

/** Nome de um colaborador de Times & Squads (para o histórico). */
const personName = (db: Database) => (id: string) => db.people.find((p) => p.id === id)?.name ?? "colaborador removido";

function assertUniqueTitle(db: Database, title: string, selfId?: string) {
  const key = normalizeTitle(title);
  const clash = db.initiatives.find((i) => i.id !== selfId && normalizeTitle(i.title) === key);
  if (clash) {
    throw new DomainError(409, `Já existe uma iniciativa com este nome (${clash.id}).`, {
      title: `Já existe uma iniciativa com este nome (${clash.id}).`,
    });
  }
}

/** Mantém apenas as anotações das plataformas selecionadas. */
function cleanPlatformNotes(input: InitiativeInput): InitiativeInput {
  const notes = Object.fromEntries(
    Object.entries(input.platformNotes).filter(([id, note]) => input.platformIds.includes(id) && note.trim()),
  );
  return { ...input, platformNotes: notes };
}

export async function getSnapshot(): Promise<Snapshot> {
  const repo = getRepository();
  // O Roadmap 2026 tem rota própria (carregado só quando o ano é aberto).
  const [{ schemaVersion: _v, roadmap2026: _r2026, roadmap2026Sync: _sync, ...rest }, writable] = await Promise.all([repo.read(), repo.isWritable()]);
  return { ...rest, writable, storage: storageKind() };
}

/** Gravação de documentos Markdown (injetada pelas rotas; ver lib/services/artifacts.ts). */
export interface DocumentFiles {
  write: (relPath: string, content: string) => Promise<unknown>;
  exists: (relPath: string) => Promise<boolean>;
}

const DOCUMENT_FILE_NAME: Record<DocumentRef["kind"], string> = {
  prd: "prd",
  decisoes: "decisions",
  contexto: "contexto",
  outro: "documento",
};

/** Status de um PRD conforme a revisão; a recusa vira erro no campo de status do documento. */
function statusAfterReview(before: DocumentRef | undefined, next: Pick<DocumentRef, "kind" | "status">, actor: Actor, changed: boolean, field?: string) {
  try {
    return reviewedStatus(before, next, actor, changed);
  } catch (error) {
    if (error instanceof PrdReviewError) throw new DomainError(403, error.message, field ? { [field]: error.message } : undefined);
    throw error;
  }
}

/** Uma alteração de PRD (ou outro documento) para o alerta por e-mail. */
interface DocumentEvent {
  documentId: string;
  description: string;
}

/**
 * Concilia os documentos enviados pelo formulário com os gravados: grava como Markdown o texto
 * escrito ou colado (sem caminho, usa um nome livre na pasta da iniciativa), aplica a revisão de
 * PRDs e registra a autoria. Autoria e histórico de versões vêm sempre do servidor (`before`):
 * o que o formulário enviar nesses campos é ignorado.
 */
async function storeDocumentTexts(
  folder: string,
  documents: DocumentDraft[],
  before: DocumentRef[],
  files: DocumentFiles,
  now: string,
  actor: Actor,
): Promise<{ documents: DocumentRef[]; notes: string[]; events: DocumentEvent[] }> {
  const taken = new Set(documents.map((d) => d.path).filter(Boolean));
  const today = now.slice(0, 10);
  const notes: string[] = [];
  const events: DocumentEvent[] = [];
  const stored: DocumentRef[] = [];
  for (const [idx, draft] of documents.entries()) {
    const { content, versions: _versions, createdAt: _ca, createdBy: _cb, updatedBy: _ub, updatedAtTime: _ut, ...doc } = draft;
    const prev = before.find((d) => d.id === doc.id);
    let relPath = doc.path;
    let replaced = false;
    if (content !== undefined) {
      if (!relPath) {
        const base = `${folder}/${DOCUMENT_FILE_NAME[doc.kind]}`;
        relPath = `${base}.md`;
        for (let n = 2; taken.has(relPath) || (await files.exists(relPath)); n++) relPath = `${base}-${n}.md`;
        taken.add(relPath);
      }
      replaced = doc.path !== "" && (await files.exists(relPath));
      await files.write(relPath, content);
      notes.push(replaced ? `Texto do documento atualizado: ${relPath}.` : `Documento gravado: ${relPath}.`);
    }
    const location = content !== undefined ? { source: "repo" as const, path: relPath, url: "" } : { source: doc.source, path: doc.path, url: doc.url };
    const metaChanged =
      !!prev &&
      (prev.title !== doc.title ||
        prev.kind !== doc.kind ||
        prev.version !== doc.version ||
        prev.status !== doc.status ||
        prev.source !== location.source ||
        prev.path !== location.path ||
        prev.url !== location.url);
    const changed = !prev || content !== undefined || metaChanged;
    const status = statusAfterReview(prev, doc, actor, content !== undefined || metaChanged, `documents.${idx}.status`);
    const sentToReview = doc.kind === "prd" && status === "em_revisao" && doc.status !== "em_revisao";

    let note = "";
    if (!prev) note = content !== undefined ? "Texto inserido pelo formulário da iniciativa." : "Documento associado à iniciativa.";
    else if (content !== undefined) note = "Texto atualizado pelo formulário da iniciativa.";
    else if (prev.status !== status) note = `Status alterado para ${DOCUMENT_STATUS_LABEL[status]}.`;
    else if (metaChanged) note = "Dados do documento atualizados.";
    if (note && sentToReview) note = `${note} Enviado para revisão.`;

    stored.push({
      ...doc,
      ...location,
      status,
      updatedAt: changed ? today : doc.updatedAt,
      versions: note ? [{ version: doc.version, date: today, note, at: now, by: actor }, ...(prev?.versions ?? [])].slice(0, 100) : (prev?.versions ?? []),
      createdAt: prev ? prev.createdAt : now,
      createdBy: prev ? prev.createdBy : actor,
      updatedBy: changed ? actor : prev?.updatedBy,
      updatedAtTime: changed ? now : prev?.updatedAtTime,
    });
    if (note) events.push({ documentId: doc.id, description: `${DOCUMENT_KIND_LABEL[doc.kind]} “${doc.title}”: ${note}` });
  }
  return { documents: stored, notes, events };
}

/** Monta e insere uma nova iniciativa no estado (dentro de uma transação). */
async function insertInitiative(db: Database, input: InitiativeInput, files: DocumentFiles, note: string, actor: Actor): Promise<Initiative> {
  assertUniqueTitle(db, input.title);
  assertReferences(db, input);
  const now = new Date().toISOString();
  const id = nextInitiativeId(db);
  const repoFolder = initiativeFolder(id, input.title);
  const { documents, notes } = await storeDocumentTexts(repoFolder, input.documents, [], files, now, actor);
  const initiative: Initiative = {
    ...input,
    // Sem criador informado, vale quem cadastrou (se estiver em Times & Squads).
    creatorId: input.creatorId ?? personForEmail(db.people, actor.email)?.id ?? null,
    documents,
    id,
    repoFolder,
    createdAt: now,
    updatedAt: now,
    createdBy: actor,
    updatedBy: actor,
    history: [...notes.map((n) => historyEntry(n, now, actor)), historyEntry(note, now, actor)],
    roadmapOrder: nextRoadmapOrder(db.initiatives, input.quarter),
    repositories: [],
    effort: EMPTY_EFFORT,
    effortEvidence: EMPTY_EVIDENCE,
  };
  db.initiatives.push(initiative);
  return initiative;
}

/** Alerta da criação de uma iniciativa (o que foi registrado no histórico, do mais antigo ao mais novo). */
function alertCreated(actor: Actor, initiative: Initiative, action = "criou a iniciativa") {
  alertChange(actor, {
    action,
    initiative,
    details: [...initiative.history].reverse().map((h) => h.description),
    at: initiative.createdAt,
  });
}

export async function createInitiative(data: unknown, files: DocumentFiles, viewer: Viewer): Promise<Initiative> {
  const input = cleanPlatformNotes(parse(initiativeInputSchema, data));
  const actor = actorOf(viewer);
  const created = await getRepository().transaction((db) => insertInitiative(db, input, files, "Iniciativa criada.", actor));
  alertCreated(actor, created);
  return created;
}

/**
 * Sinaliza uma iniciativa "em breve": só nome e descrição, para avisar que ela será considerada.
 * Problema, PRD, planejamento e métricas ficam para quando ela for detalhada.
 */
export async function createUpcomingInitiative(data: unknown, files: DocumentFiles, viewer: Viewer): Promise<Initiative> {
  const { title, summary } = parse(upcomingInitiativeSchema, data);
  const input = parse(initiativeInputSchema, { title, summary, upcoming: true, status: "ideia" });
  const actor = actorOf(viewer);
  const created = await getRepository().transaction((db) =>
    insertInitiative(db, input, files, "Iniciativa sinalizada como em breve (só nome e descrição).", actor),
  );
  alertCreated(actor, created, "sinalizou uma iniciativa em breve");
  return created;
}

/** Identifica no texto do PRD os campos da iniciativa (nada é gravado). */
export async function analyzePrd(data: unknown): Promise<PrdImportResult> {
  const { content } = parse(prdAnalysisSchema, data);
  return extractFromPrd(content, await getRepository().read());
}

/**
 * Cria a iniciativa com os campos revisados e grava o texto original do PRD, sem alterações,
 * em `<pasta>/prd.md`, já associado como documento. Se o PRD não puder ser gravado, nada é criado.
 */
export async function createInitiativeFromPrd(data: unknown, files: DocumentFiles, viewer: Viewer): Promise<Initiative> {
  const { initiative: raw, prd } = parse(initiativeFromPrdSchema, data);
  const input = cleanPlatformNotes(parse(initiativeInputSchema, raw));
  const actor = actorOf(viewer);
  const created = await getRepository().transaction(async (db) => {
    const initiative = await insertInitiative(db, input, files, "Iniciativa criada a partir do PRD.", actor);
    let relPath = `${initiative.repoFolder}/prd.md`;
    for (let n = 2; await files.exists(relPath); n++) relPath = `${initiative.repoFolder}/prd-${n}.md`;
    await files.write(relPath, prd);
    const today = initiative.createdAt.slice(0, 10);
    const version = prdVersion(prd);
    initiative.documents = [
      {
        id: `prd-${Date.now().toString(36)}`,
        title: initiative.title,
        kind: "prd",
        source: "repo",
        path: relPath,
        url: "",
        version,
        // Quem não revisa PRDs cria o PRD já em revisão.
        status: statusAfterReview(undefined, { kind: "prd", status: "rascunho" }, actor, true),
        updatedAt: today,
        versions: [{ version, date: today, note: "Texto original do PRD usado na criação da iniciativa.", at: initiative.createdAt, by: actor }],
        authorId: personForEmail(db.people, actor.email)?.id ?? null,
        collaboratorIds: [],
        createdAt: initiative.createdAt,
        createdBy: actor,
        updatedBy: actor,
        updatedAtTime: initiative.createdAt,
      },
      ...initiative.documents,
    ];
    initiative.history.unshift(historyEntry(`PRD associado: ${relPath}.`, initiative.createdAt, actor));
    return initiative;
  });
  alertCreated(actor, created, "criou a iniciativa e o PRD");
  return created;
}

export async function updateInitiative(id: string, data: unknown, files: DocumentFiles, viewer: Viewer): Promise<Initiative> {
  const input = cleanPlatformNotes(parse(initiativeInputSchema, data));
  const actor = actorOf(viewer);
  let details: string[] = [];
  const updated = await getRepository().transaction(async (db) => {
    const index = db.initiatives.findIndex((i) => i.id === id);
    if (index < 0) throw notFound("Iniciativa");
    assertUniqueTitle(db, input.title, id);
    assertReferences(db, input, id);
    const before = db.initiatives[index];
    const now = new Date().toISOString();
    const { documents, notes, events } = await storeDocumentTexts(before.repoFolder, input.documents, before.documents, files, now, actor);
    const changes = [...describeChanges(before, { ...input, documents }, personName(db)), ...notes];
    const descriptions = changes.length ? changes : ["Detalhes da iniciativa atualizados."];
    details = [...descriptions, ...events.map((e) => e.description)];
    const updated: Initiative = {
      ...before,
      ...input,
      documents,
      roadmapOrder: orderAfterQuarterChange(db, before, input.quarter),
      updatedAt: now,
      updatedBy: actor,
      history: [...descriptions.map((c) => historyEntry(c, now, actor)), ...before.history].slice(0, 200),
    };
    db.initiatives[index] = updated;
    return updated;
  });
  alertChange(actor, { action: "atualizou a iniciativa", initiative: updated, details, at: updated.updatedAt });
  return updated;
}

/** Alteração rápida de quarter, prioridade, status, validação do planejamento, etapas ou repositórios. */
export async function patchPlanning(id: string, data: unknown, viewer: Viewer): Promise<Initiative> {
  const patch = parse(planningPatchSchema, data);
  const actor = actorOf(viewer);
  let changes: string[] = [];
  const result = await getRepository().transaction((db) => {
    const index = db.initiatives.findIndex((i) => i.id === id);
    if (index < 0) throw notFound("Iniciativa");
    const before = db.initiatives[index];
    const next = { ...before, ...patch };
    changes = [...describeChanges(before, next), ...describeRepositoryChanges(before.repositories, next.repositories)];
    if (!changes.length) return before;
    const now = new Date().toISOString();
    const updated: Initiative = {
      ...next,
      roadmapOrder: orderAfterQuarterChange(db, before, next.quarter),
      updatedAt: now,
      updatedBy: actor,
      history: [...changes.map((c) => historyEntry(c, now, actor)), ...before.history].slice(0, 200),
    };
    db.initiatives[index] = updated;
    return updated;
  });
  if (changes.length) alertChange(actor, { action: "alterou o planejamento da iniciativa", initiative: result, details: changes, at: result.updatedAt });
  return result;
}

/**
 * Salva o esforço estimado. Editores alteram todas as frentes; tech leads, só Engenharia (a única
 * ou a de cada squad); a coordenação de design, só Design (ver lib/domain/effort-access.ts). O
 * esforço de Fernando Rodrigues (opcional) é incluído e alterado só por editores.
 */
export async function patchEffort(id: string, data: unknown, viewer: Viewer): Promise<Initiative> {
  const parsed = parse(initiativeEffortSchema, data);
  // Fernando Rodrigues responde pelo próprio esforço: sem campo de responsável; retirado = sem estimativa.
  // Sem necessidade de design (ou de engenharia), a frente fica sem estimativa.
  const received: InitiativeEffort = {
    ...parsed,
    design: parsed.designSkipped ? null : parsed.design,
    engineering: parsed.engineeringSkipped ? null : parsed.engineering,
    squads: parsed.engineeringSkipped ? {} : parsed.squads,
    fernando: parsed.fernandoEnabled && parsed.fernando ? { ...parsed.fernando, ownerId: null } : null,
  };
  return getRepository().transaction((db) => {
    const index = db.initiatives.findIndex((i) => i.id === id);
    if (index < 0) throw notFound("Iniciativa");
    const allowed = effortTracksFor(viewer, db.people);
    const isEditor = viewer.role === "editor";
    if (!allowed.length) {
      throw new DomainError(403, "Só editores, tech leads e a coordenação de design estimam o esforço das iniciativas.");
    }
    const before = db.initiatives[index];
    // Engenharia dividida por squad: a estimativa única (anterior à divisão) deixa de valer.
    const effort: InitiativeEffort = splitsEngineering(before.platformIds, db.squads) ? { ...received, engineering: null } : received;
    const keys = [...new Set([...estimateKeys(before.effort), ...estimateKeys(effort)])];
    const blocked = keys.filter((k) => !canUseLane(k, allowed, isEditor) && !sameEstimate(estimateOf(before.effort, k), estimateOf(effort, k)));
    const designFlagBlocked = before.effort.designSkipped !== effort.designSkipped && !allowed.includes("design");
    const engineeringFlagBlocked = before.effort.engineeringSkipped !== effort.engineeringSkipped && !allowed.includes("engineering");
    if (blocked.length || designFlagBlocked || engineeringFlagBlocked || (!isEditor && before.effort.fernandoEnabled !== effort.fernandoEnabled)) {
      const own = allowed.map((t) => EFFORT_TRACK_LABEL[t]).join(" e ");
      throw new DomainError(403, `Seu perfil estima apenas o esforço de ${own}.`);
    }
    if (effort.designSkipped && before.effortEvidence.design.length) {
      throw new DomainError(400, "Remova os anexos da justificativa de Design antes de marcar que a iniciativa não precisa de design.");
    }
    if (effort.engineeringSkipped && engineeringEvidence(before.effortEvidence).length) {
      throw new DomainError(400, "Remova os anexos da justificativa de Engenharia antes de marcar que a iniciativa não precisa de engenharia.");
    }
    if (!effort.fernandoEnabled && before.effortEvidence.fernando.length) {
      throw new DomainError(400, `Remova os anexos do esforço de ${FERNANDO_NAME} antes de retirá-lo.`);
    }
    // Squads novos na estimativa: só os squads de engenharia das plataformas da iniciativa (2+).
    const squadsOfInitiative = engineeringSquads(before.platformIds, db.squads);
    const unknown = Object.keys(effort.squads).filter(
      (sid) => !before.effort.squads[sid] && (squadsOfInitiative.length < 2 || !squadsOfInitiative.some((s) => s.id === sid)),
    );
    if (unknown.length) throw new DomainError(400, "A engenharia só é dividida entre os squads das plataformas da iniciativa.");
    assertEffortOwners(db, effort, before);
    const nameOf = (personId: string) => db.people.find((p) => p.id === personId)?.name ?? "colaborador removido";
    const changes = describeEffortChanges(before.effort, effort, nameOf, (k) => laneLabel(k, db.squads));
    if (!changes.length) return before;
    const now = new Date().toISOString();
    const actor = actorOf(viewer);
    const updated: Initiative = {
      ...before,
      effort,
      updatedAt: now,
      updatedBy: actor,
      history: [...changes.map((c) => historyEntry(c, now, actor)), ...before.history].slice(0, 200),
    };
    db.initiatives[index] = updated;
    return updated;
  });
}

function sameEstimate(a: EffortEstimate | null, b: EffortEstimate | null): boolean {
  if (!a || !b) return a === b;
  return a.weeks === b.weeks && a.startMode === b.startMode && a.startDate === b.startDate && a.ownerId === b.ownerId;
}

/**
 * Os responsáveis pelo esforço precisam existir no organograma e, quando mudam, ser dos squads das
 * plataformas da iniciativa (na engenharia dividida, do próprio squad).
 */
function assertEffortOwners(db: Database, effort: InitiativeEffort, before: Initiative) {
  const fields: Record<string, string> = {};
  const eligible = new Set(eligibleOwners(db.people, db.squads, before.platformIds).map((p) => p.id));
  for (const key of estimateKeys(effort)) {
    const ownerId = estimateOf(effort, key)?.ownerId;
    if (!ownerId) continue;
    const field = squadOfLane(key) !== null ? `squads.${squadOfLane(key)}.ownerId` : `${key}.ownerId`;
    const squadId = squadOfLane(key);
    if (!db.people.some((p) => p.id === ownerId)) fields[field] = "O responsável escolhido não existe mais no organograma.";
    else if (ownerId === estimateOf(before.effort, key)?.ownerId) continue;
    else if (squadId !== null) {
      if (!squadOwners(db.people, db.squads, squadId).some((p) => p.id === ownerId))
        fields[field] = `Escolha alguém do squad ${db.squads.find((s) => s.id === squadId)?.name ?? ""}.`.replace(" .", ".");
    } else if (!eligible.has(ownerId)) fields[field] = `Escolha alguém de ${squadNamesOf(db.squads, before.platformIds).join(" ou ")}.`;
  }
  if (Object.keys(fields).length) throw new DomainError(400, "Revise o responsável pelo esforço.", fields);
}

/** Ao mudar de quarter fora do roadmap (formulário, drawer), a iniciativa vai para o fim da nova coluna. */
function orderAfterQuarterChange(db: Database, before: Initiative, quarter: Initiative["quarter"]): number {
  return before.quarter === quarter ? before.roadmapOrder : nextRoadmapOrder(db.initiatives, quarter, before.id);
}

const columnLabel = (q: Initiative["quarter"]) => (q ? `em ${QUARTER_LABEL[q]}` : "entre as iniciativas sem quarter");

/**
 * Move um card do roadmap para outro quarter e/ou posição. Renumera a coluna de destino
 * e devolve todas as iniciativas cuja ordem mudou.
 */
export async function moveInitiative(id: string, data: unknown, viewer: Viewer): Promise<Initiative[]> {
  const target = parse(roadmapMoveSchema, data);
  return getRepository().transaction((db) => {
    const index = db.initiatives.findIndex((i) => i.id === id);
    if (index < 0) throw notFound("Iniciativa");
    const placement = placeInColumn(db.initiatives, id, target);
    if (!placement) {
      throw new DomainError(409, "O roadmap mudou desde que a página foi carregada. Atualize e tente novamente.");
    }
    const before = db.initiatives[index];
    const sequence = [...placement.orders.keys()].join();
    if (before.quarter === target.quarter && roadmapColumn(db.initiatives, target.quarter).map((i) => i.id).join() === sequence) return [];

    const changed: Initiative[] = [];
    db.initiatives = db.initiatives.map((i) => {
      const order = placement.orders.get(i.id);
      if (order === undefined || i.id === id || order === i.roadmapOrder) return i;
      const updated = { ...i, roadmapOrder: order };
      changed.push(updated);
      return updated;
    });

    const now = new Date().toISOString();
    const descriptions =
      before.quarter !== target.quarter
        ? describeChanges(before, { ...before, quarter: target.quarter })
        : [`Posição no roadmap alterada ${columnLabel(target.quarter)}: ${placement.position}ª de ${placement.size}.`];
    const actor = actorOf(viewer);
    const moved: Initiative = {
      ...before,
      quarter: target.quarter,
      roadmapOrder: placement.orders.get(id) ?? 0,
      updatedAt: now,
      updatedBy: actor,
      history: [...descriptions.map((c) => historyEntry(c, now, actor)), ...before.history].slice(0, 200),
    };
    db.initiatives[index] = moved;
    return [moved, ...changed];
  });
}

/** Exclui a iniciativa e remove referências a ela, preservando a integridade. */
export async function deleteInitiative(id: string, viewer: Viewer): Promise<void> {
  const actor = actorOf(viewer);
  const removed = await getRepository().transaction((db) => {
    const target = db.initiatives.find((i) => i.id === id);
    if (!target) throw notFound("Iniciativa");
    const now = new Date().toISOString();
    db.initiatives = db.initiatives
      .filter((i) => i.id !== id)
      .map((i) => {
        if (!i.dependsOn.includes(id) && !i.relatedInitiativeIds.includes(id)) return i;
        return {
          ...i,
          dependsOn: i.dependsOn.filter((d) => d !== id),
          relatedInitiativeIds: i.relatedInitiativeIds.filter((d) => d !== id),
          updatedAt: now,
          history: [historyEntry(`Vínculo com ${id} removido porque a iniciativa foi excluída.`, now, actor), ...i.history],
        };
      });
    db.context.problems = db.context.problems.map((p) => ({
      ...p,
      relatedInitiativeIds: p.relatedInitiativeIds.filter((r) => r !== id),
    }));
    return target;
  });
  // Os arquivos da justificativa do esforço saem junto com a iniciativa.
  await discardEvidenceFiles(removed);
  alertChange(actor, {
    action: "excluiu a iniciativa",
    initiative: removed,
    details: [`Iniciativa excluída (criada em ${new Date(removed.createdAt).toLocaleDateString("pt-BR")}${removed.createdBy ? ` por ${removed.createdBy.name}` : ""}).`],
    at: new Date().toISOString(),
  });
}

export async function createPlatform(data: unknown): Promise<Platform> {
  const input = parse(platformInputSchema, data);
  return getRepository().transaction((db) => {
    const base = slugify(input.name) || "plataforma";
    if (db.platforms.some((p) => slugify(p.name) === base)) {
      throw new DomainError(409, "Já existe uma plataforma com este nome.", { name: "Já existe uma plataforma com este nome." });
    }
    let id = base;
    for (let n = 2; db.platforms.some((p) => p.id === id); n++) id = `${base}-${n}`;
    const platform: Platform = { ...input, id };
    db.platforms.push(platform);
    return platform;
  });
}

export async function updatePlatform(id: string, data: unknown): Promise<Platform> {
  const input = parse(platformInputSchema, data);
  return getRepository().transaction((db) => {
    const index = db.platforms.findIndex((p) => p.id === id);
    if (index < 0) throw notFound("Plataforma");
    if (db.platforms.some((p) => p.id !== id && slugify(p.name) === slugify(input.name))) {
      throw new DomainError(409, "Já existe uma plataforma com este nome.", { name: "Já existe uma plataforma com este nome." });
    }
    db.platforms[index] = { ...input, id };
    return db.platforms[index];
  });
}

/** Plataformas vinculadas a iniciativas não podem ser excluídas (preserva relacionamentos). */
export async function deletePlatform(id: string): Promise<void> {
  await getRepository().transaction((db) => {
    if (!db.platforms.some((p) => p.id === id)) throw notFound("Plataforma");
    const usedBy = db.initiatives.filter(
      (i) => i.platformIds.includes(id) || i.prototypes.some((p) => p.platformIds.includes(id)),
    );
    if (usedBy.length) {
      throw new DomainError(
        409,
        `Esta plataforma está vinculada a ${usedBy.length === 1 ? "1 iniciativa" : `${usedBy.length} iniciativas`} (${usedBy
          .map((i) => i.id)
          .join(", ")}). Remova os vínculos antes de excluí-la.`,
      );
    }
    if (db.context.platformStrategies.some((s) => s.platformId === id)) {
      throw new DomainError(409, "Esta plataforma tem um direcionador estratégico no Contexto. Remova o direcionador antes de excluí-la.");
    }
    db.platforms = db.platforms.filter((p) => p.id !== id);
  });
}

export async function updateContext(data: unknown): Promise<StrategyContext> {
  const context = parse(strategyContextSchema, data);
  return getRepository().transaction((db) => {
    const platformIds = new Set(db.platforms.map((p) => p.id));
    const unknown = context.platformStrategies.find((s) => !platformIds.has(s.platformId));
    if (unknown) throw new DomainError(422, `A plataforma do direcionador “${unknown.focus}” não existe no catálogo.`);
    const duplicate = context.platformStrategies.find((s, idx) => context.platformStrategies.findIndex((o) => o.platformId === s.platformId) !== idx);
    if (duplicate) throw new DomainError(422, "Cada plataforma pode ter apenas um direcionador.");
    const ids = new Set(db.initiatives.map((i) => i.id));
    context.problems = context.problems.map((p) => ({
      ...p,
      relatedInitiativeIds: p.relatedInitiativeIds.filter((r) => ids.has(r)),
    }));
    db.context = context;
    return context;
  });
}

const DOCUMENT_TEMPLATES: Record<"prd" | "decisoes", (i: Initiative) => string> = {
  prd: (i) => `# PRD — ${i.title}

> Rascunho criado em ${new Date().toLocaleDateString("pt-BR")}. Substitua cada seção pelo conteúdo validado.

## 1. Resumo executivo

## 2. Contexto e problema

${i.problem}

## 3. Objetivos do produto

### 3.1 Objetivo principal

### 3.2 Não objetivos

## 4. Público-alvo e cenários de utilização

## 5. Solução proposta

## 6. Requisitos funcionais

| ID | Requisito | Descrição |
| --- | --- | --- |
| RF01 | | |

## 7. Regras de negócio

## 8. Métricas e instrumentação

## 9. Critérios de aceite

## 10. Dependências

## 11. Riscos e mitigações

## 12. Decisões pendentes
`,
  decisoes: (i) => `# Decisões — ${i.id} ${i.title}

Registro de decisões relevantes e suas justificativas.

| # | Decisão | Situação | Justificativa | Fonte |
| --- | --- | --- | --- | --- |
| D1 | | Proposta | | |
`,
};

/**
 * Cria um documento Markdown na pasta da iniciativa a partir de um modelo e o
 * associa à iniciativa. Não sobrescreve arquivos existentes.
 */
export async function createRepoDocument(
  initiativeId: string,
  kind: "prd" | "decisoes",
  writer: (relPath: string, content: string) => Promise<unknown>,
  exists: (relPath: string) => Promise<boolean>,
  viewer: Viewer,
): Promise<Initiative> {
  const db = await getRepository().read();
  const initiative = db.initiatives.find((i) => i.id === initiativeId);
  if (!initiative) throw notFound("Iniciativa");
  if (initiative.documents.some((d) => d.kind === kind)) {
    throw new DomainError(409, "Esta iniciativa já possui um documento deste tipo associado.");
  }
  const relPath = `${initiative.repoFolder}/${kind === "prd" ? "prd" : "decisions"}.md`;
  if (await exists(relPath)) {
    throw new DomainError(409, `O arquivo ${relPath} já existe. Associe-o pela edição da iniciativa.`);
  }
  await writer(relPath, DOCUMENT_TEMPLATES[kind](initiative));
  const today = new Date().toISOString().slice(0, 10);
  const actor = actorOf(viewer);
  const documentId = `${kind}-${Date.now().toString(36)}`;
  const status = statusAfterReview(undefined, { kind, status: "rascunho" }, actor, true);
  const note = `Documento criado a partir do modelo.${status === "em_revisao" ? " Enviado para revisão." : ""}`;
  const updated = await getRepository().transaction((current) => {
    const index = current.initiatives.findIndex((i) => i.id === initiativeId);
    if (index < 0) throw notFound("Iniciativa");
    const target = current.initiatives[index];
    const title = kind === "prd" ? target.title : "Decisões e dependências";
    const now = new Date().toISOString();
    const updated: Initiative = {
      ...target,
      documents: [
        ...target.documents,
        {
          id: documentId,
          title,
          kind,
          source: "repo",
          path: relPath,
          url: "",
          version: "0.1",
          status,
          authorId: personForEmail(current.people, actor.email)?.id ?? null,
          collaboratorIds: [],
          updatedAt: today,
          versions: [{ version: "0.1", date: today, note, at: now, by: actor }],
          createdAt: now,
          createdBy: actor,
          updatedBy: actor,
          updatedAtTime: now,
        },
      ],
      updatedAt: now,
      updatedBy: actor,
      history: [historyEntry(`Documento criado: ${relPath}.`, now, actor), ...target.history],
    };
    current.initiatives[index] = updated;
    return updated;
  });
  alertChange(actor, {
    action: kind === "prd" ? "criou o PRD" : "criou o documento de decisões",
    initiative: updated,
    details: [`${DOCUMENT_KIND_LABEL[kind]} criado a partir do modelo: ${relPath}.`, ...(status === "em_revisao" ? ["O PRD entrou em revisão."] : [])],
    documentId,
    at: updated.updatedAt,
  });
  return updated;
}

/**
 * Registra uma revisão de documento (data, versão, nota e autor) após salvar seu conteúdo.
 * Um PRD aprovado alterado por quem não revisa volta para revisão.
 */
export async function recordDocumentRevision(
  initiativeId: string,
  documentId: string,
  revision: { version?: string; note?: string },
  viewer: Viewer,
): Promise<Initiative> {
  const actor = actorOf(viewer);
  let summary = "";
  let reopened = false;
  const updated = await getRepository().transaction((db) => {
    const index = db.initiatives.findIndex((i) => i.id === initiativeId);
    if (index < 0) throw notFound("Iniciativa");
    const initiative = db.initiatives[index];
    const doc = initiative.documents.find((d) => d.id === documentId);
    if (!doc) throw notFound("Documento");
    const today = new Date().toISOString().slice(0, 10);
    const version = revision.version?.trim().slice(0, 20) || doc.version;
    const status = statusAfterReview(doc, doc, actor, true);
    reopened = status !== doc.status;
    const written = revision.note?.trim().slice(0, 480) || "Conteúdo atualizado.";
    const note = reopened ? `${/[.!?]$/.test(written) ? written : `${written}.`} Enviado para revisão.` : written;
    const now = new Date().toISOString();
    const updatedDoc: DocumentRef = {
      ...doc,
      version,
      status,
      updatedAt: today,
      updatedAtTime: now,
      updatedBy: actor,
      versions: [{ version, date: today, note, at: now, by: actor }, ...doc.versions].slice(0, 100),
    };
    summary = `${doc.title} atualizado${version !== doc.version ? ` para a versão ${version}` : ""}: ${note}`;
    const updated: Initiative = {
      ...initiative,
      documents: initiative.documents.map((d) => (d.id === documentId ? updatedDoc : d)),
      updatedAt: now,
      updatedBy: actor,
      history: [historyEntry(summary, now, actor), ...initiative.history].slice(0, 200),
    };
    db.initiatives[index] = updated;
    return updated;
  });
  const doc = updated.documents.find((d) => d.id === documentId);
  alertChange(actor, {
    action: doc?.kind === "prd" ? "atualizou o PRD" : "atualizou um documento",
    initiative: updated,
    details: [summary, ...(reopened ? ["O PRD estava aprovado e voltou para revisão."] : [])],
    documentId,
    at: updated.updatedAt,
  });
  return updated;
}

/** Aprovação de um PRD em revisão: só quem revisa PRDs (PRD_REVIEWER_EMAILS). */
export async function reviewDocument(initiativeId: string, data: unknown, viewer: Viewer): Promise<Initiative> {
  const { documentId } = parse(documentReviewSchema, data);
  if (!isPrdReviewer(viewer.email)) throw new DomainError(403, "Só quem revisa PRDs pode aprová-los.");
  const actor = actorOf(viewer);
  return getRepository().transaction((db) => {
    const index = db.initiatives.findIndex((i) => i.id === initiativeId);
    if (index < 0) throw notFound("Iniciativa");
    const initiative = db.initiatives[index];
    const doc = initiative.documents.find((d) => d.id === documentId);
    if (!doc) throw notFound("Documento");
    if (doc.kind !== "prd") throw new DomainError(400, "Só PRDs passam por revisão.");
    if (doc.status === "aprovado") return initiative;
    const now = new Date().toISOString();
    const today = now.slice(0, 10);
    const updatedDoc: DocumentRef = {
      ...doc,
      status: "aprovado",
      updatedAt: today,
      updatedAtTime: now,
      updatedBy: actor,
      versions: [{ version: doc.version, date: today, note: "PRD aprovado na revisão.", at: now, by: actor }, ...doc.versions].slice(0, 100),
    };
    const updated: Initiative = {
      ...initiative,
      documents: initiative.documents.map((d) => (d.id === documentId ? updatedDoc : d)),
      updatedAt: now,
      updatedBy: actor,
      history: [historyEntry(`${doc.title}: PRD aprovado na revisão.`, now, actor), ...initiative.history].slice(0, 200),
    };
    db.initiatives[index] = updated;
    return updated;
  });
}
