import { PRIORITY_LABEL, QUARTER_LABEL, STATUS_LABEL } from "@/lib/domain/labels";
import { progressOf } from "@/lib/domain/progress";
import { parseGithubBranch, parseGithubRepo } from "@/lib/domain/github";
import { describeEffortStart, estimateKeys, estimateOf, FERNANDO_NAME, formatWeeks, laneKind, type EffortLaneKey } from "@/lib/domain/effort";
import type { Actor, HistoryEntry, Initiative, InitiativeEffort, InitiativeInput, RepositoryLink } from "@/lib/domain/types";

const quarter = (q: Initiative["quarter"]) => (q ? QUARTER_LABEL[q] : "sem quarter");
const priority = (p: Initiative["priority"]) => (p ? PRIORITY_LABEL[p] : "a definir");

/**
 * Descreve as mudanças importantes entre duas versões de uma iniciativa.
 * Apenas mudanças relevantes para o planejamento são registradas no histórico.
 */
export function describeChanges(before: Initiative, after: InitiativeInput, nameOf: (personId: string) => string = () => "colaborador"): string[] {
  const changes: string[] = [];
  const who = (id: string | null) => (id ? nameOf(id) : "não informado");
  if (before.title !== after.title) changes.push(`Nome alterado de “${before.title}” para “${after.title}”.`);
  if ((before.creatorId ?? null) !== after.creatorId)
    changes.push(`Criador da iniciativa: ${who(after.creatorId)} (antes: ${who(before.creatorId ?? null)}).`);
  if (before.status !== after.status)
    changes.push(`Status alterado de ${STATUS_LABEL[before.status]} para ${STATUS_LABEL[after.status]}.`);
  if (before.quarter !== after.quarter)
    changes.push(`Quarter alterado de ${quarter(before.quarter)} para ${quarter(after.quarter)}.`);
  if (before.priority !== after.priority)
    changes.push(`Prioridade alterada de ${priority(before.priority)} para ${priority(after.priority)}.`);
  if (before.upcoming !== after.upcoming)
    changes.push(after.upcoming ? "Iniciativa marcada como em breve (cadastro incompleto)." : "Cadastro da iniciativa completado: deixou de ser “em breve”.");
  if (before.planningValidated !== after.planningValidated)
    changes.push(after.planningValidated ? "Quarter e prioridade marcados como validados." : "Planejamento voltou a ficar pendente de validação.");

  const diffIds = <T extends { id: string }>(a: T[], b: T[]) => ({
    added: b.filter((x) => !a.some((y) => y.id === x.id)),
    removed: a.filter((x) => !b.some((y) => y.id === x.id)),
  });
  const docs = diffIds(before.documents, after.documents);
  docs.added.forEach((d) => changes.push(`Documento associado: ${d.title}.`));
  docs.removed.forEach((d) => changes.push(`Documento desassociado: ${d.title}.`));
  for (const doc of after.documents) {
    const prev = before.documents.find((d) => d.id === doc.id);
    if (prev && prev.version !== doc.version && doc.version)
      changes.push(`${doc.title}: versão ${prev.version || "—"} → ${doc.version}.`);
    if (prev) changes.push(...describeCredits(doc.title, prev, doc, who));
  }
  for (const proto of after.prototypes) {
    const prev = before.prototypes.find((p) => p.id === proto.id);
    if (prev) changes.push(...describeCredits(proto.name, prev, proto, who));
  }
  const protos = diffIds(before.prototypes, after.prototypes);
  protos.added.forEach((p) => changes.push(`Protótipo associado: ${p.name}.`));
  protos.removed.forEach((p) => changes.push(`Protótipo desassociado: ${p.name}.`));

  /** Mesmos itens em outra sequência (adições e remoções já são descritas acima). */
  const reordered = <T extends { id: string }>(a: T[], b: T[]) => {
    const kept = a.filter((x) => b.some((y) => y.id === x.id)).map((x) => x.id);
    const after = b.filter((x) => a.some((y) => y.id === x.id)).map((x) => x.id);
    return kept.length > 1 && kept.join() !== after.join();
  };
  if (reordered(before.documents, after.documents)) changes.push("Ordem dos documentos alterada.");
  if (reordered(before.prototypes, after.prototypes)) changes.push("Ordem dos protótipos alterada.");

  const addedDeps = after.dependsOn.filter((d) => !before.dependsOn.includes(d));
  const removedDeps = before.dependsOn.filter((d) => !after.dependsOn.includes(d));
  if (addedDeps.length) changes.push(`Nova dependência: ${addedDeps.join(", ")}.`);
  if (removedDeps.length) changes.push(`Dependência removida: ${removedDeps.join(", ")}.`);

  const addedPlatforms = after.platformIds.filter((p) => !before.platformIds.includes(p));
  const removedPlatforms = before.platformIds.filter((p) => !after.platformIds.includes(p));
  if (addedPlatforms.length || removedPlatforms.length) changes.push("Plataformas impactadas atualizadas.");

  if (JSON.stringify(before.phases) !== JSON.stringify(after.phases)) {
    const pct = progressOf(after.phases);
    changes.push(`Etapas de progresso atualizadas${pct === null ? "" : ` (${pct}% concluído)`}.`);
  }
  if (before.customImage?.imageId !== after.customImage?.imageId)
    changes.push(after.customImage ? "Imagem da iniciativa atualizada." : "Imagem própria removida.");
  if (JSON.stringify(before.objectives) !== JSON.stringify(after.objectives)) changes.push("Objetivos principais atualizados.");
  return changes;
}

type Credits = { authorId?: string | null; collaboratorIds?: string[] };

/** Mudanças em quem criou e quem colaborou num documento ou protótipo. */
function describeCredits(title: string, before: Credits, after: Credits, who: (id: string | null) => string): string[] {
  const changes: string[] = [];
  if ((before.authorId ?? null) !== (after.authorId ?? null))
    changes.push(`${title}: criado por ${who(after.authorId ?? null)} (antes: ${who(before.authorId ?? null)}).`);
  const prev = before.collaboratorIds ?? [];
  const next = after.collaboratorIds ?? [];
  const added = next.filter((id) => !prev.includes(id));
  const removed = prev.filter((id) => !next.includes(id));
  if (added.length) changes.push(`${title}: ${added.length > 1 ? "colaboradores incluídos" : "colaborador incluído"} — ${added.map(who).join(", ")}.`);
  if (removed.length) changes.push(`${title}: ${removed.length > 1 ? "colaboradores retirados" : "colaborador retirado"} — ${removed.map(who).join(", ")}.`);
  return changes;
}

const repoName = (r: RepositoryLink) => {
  const parsed = parseGithubRepo(r.url);
  return parsed ? `${parsed.owner}/${parsed.repo}` : r.url;
};
const branchName = (url: string) => parseGithubBranch(url)?.branch ?? url;
const branchList = (urls: string[]) => urls.map(branchName).join(", ");

/** Mudanças nos repositórios do GitHub vinculados (aba Repositório). */
export function describeRepositoryChanges(before: RepositoryLink[], after: RepositoryLink[]): string[] {
  const changes: string[] = [];
  for (const r of after) {
    const prev = before.find((x) => x.id === r.id);
    const urls = r.branches.map((b) => b.url);
    if (!prev) {
      const branches = urls.length ? ` (${urls.length > 1 ? "branches" : "branch"} ${branchList(urls)})` : "";
      changes.push(`Repositório vinculado: ${repoName(r)}${branches}.`);
      continue;
    }
    if (prev.url !== r.url) {
      changes.push(`Repositório ${repoName(prev)} substituído por ${repoName(r)}.`);
      continue;
    }
    const prevUrls = prev.branches.map((b) => b.url);
    const added = urls.filter((u) => !prevUrls.includes(u));
    const removed = prevUrls.filter((u) => !urls.includes(u));
    if (added.length) changes.push(`${added.length > 1 ? "Branches adicionadas" : "Branch adicionada"} em ${repoName(r)}: ${branchList(added)}.`);
    if (removed.length) changes.push(`${removed.length > 1 ? "Branches removidas" : "Branch removida"} de ${repoName(r)}: ${branchList(removed)}.`);
  }
  before.filter((r) => !after.some((x) => x.id === r.id)).forEach((r) => changes.push(`Repositório desvinculado: ${repoName(r)}.`));
  return changes;
}

/**
 * Mudanças no esforço estimado (Design, Engenharia — única ou por squad — e Fernando Rodrigues).
 * `nameOf` resolve o responsável; `labelOf`, o nome da faixa.
 */
export function describeEffortChanges(
  before: InitiativeEffort,
  after: InitiativeEffort,
  nameOf: (id: string) => string,
  labelOf: (key: EffortLaneKey) => string,
): string[] {
  const changes: string[] = [];
  const owner = (id: string | null) => (id ? nameOf(id) : "a definir");
  if (!before.designSkipped && after.designSkipped) changes.push("Marcado que a iniciativa não precisa de design.");
  if (before.designSkipped && !after.designSkipped) changes.push("Desmarcado: a iniciativa volta a ter a frente de Design.");
  if (!before.engineeringSkipped && after.engineeringSkipped) changes.push("Marcado que a iniciativa não precisa de engenharia.");
  if (before.engineeringSkipped && !after.engineeringSkipped) changes.push("Desmarcado: a iniciativa volta a ter a frente de Engenharia.");
  if (!before.fernandoEnabled && after.fernandoEnabled) changes.push(`Esforço de ${FERNANDO_NAME} incluído na estimativa.`);
  const keys = [...new Set([...estimateKeys(before), ...estimateKeys(after)])];
  for (const key of keys) {
    const label = labelOf(key);
    const track = laneKind(key);
    const prev = estimateOf(before, key);
    const next = estimateOf(after, key);
    if (!prev && !next) continue;
    if (!next) {
      changes.push(`Estimativa de esforço de ${label} removida (era ${formatWeeks(prev!.weeks)}).`);
      continue;
    }
    if (!prev) {
      const who = next.ownerId ? `, responsável: ${owner(next.ownerId)}` : "";
      changes.push(`Esforço de ${label} estimado em ${formatWeeks(next.weeks)}, começando ${describeEffortStart(track, next, after.designSkipped)}${who}.`);
      continue;
    }
    if (prev.weeks !== next.weeks) changes.push(`Esforço de ${label} alterado de ${formatWeeks(prev.weeks)} para ${formatWeeks(next.weeks)}.`);
    const prevStart = describeEffortStart(track, prev, before.designSkipped);
    const nextStart = describeEffortStart(track, next, after.designSkipped);
    if (prevStart !== nextStart) changes.push(`Início do esforço de ${label} alterado: ${nextStart} (antes: ${prevStart}).`);
    if (prev.ownerId !== next.ownerId) changes.push(`Responsável pelo esforço de ${label}: ${owner(next.ownerId)} (antes: ${owner(prev.ownerId)}).`);
  }
  if (before.fernandoEnabled && !after.fernandoEnabled) changes.push(`Esforço de ${FERNANDO_NAME} retirado da estimativa.`);
  return changes;
}

/** Entrada de histórico; `by` identifica quem fez a alteração (ausente nas automáticas). */
export function historyEntry(description: string, at = new Date().toISOString(), by?: Actor): HistoryEntry {
  return by ? { id: crypto.randomUUID(), at, description, by } : { id: crypto.randomUUID(), at, description };
}

/** Autor de uma alteração: a conta Google conectada. */
export const actorOf = (viewer: { email: string; name: string; picture: string }): Actor => ({
  email: viewer.email,
  name: viewer.name || viewer.email,
  picture: viewer.picture ?? "",
});
