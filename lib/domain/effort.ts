import { EFFORT_TRACKS, QUARTERS, ROADMAP_YEAR } from "@/lib/domain/constants";
import type { EffortAttachment, EffortEstimate, EffortEvidence, InitiativeEffort, Person, Quarter, Squad } from "@/lib/domain/types";

export { EFFORT_TRACKS };
/** Frentes de permissão (quem estima/anexa pelo cargo): Design e Engenharia. */
export type EffortTrack = (typeof EFFORT_TRACKS)[number];

export const EFFORT_TRACK_LABEL: Record<EffortTrack, string> = { design: "Design", engineering: "Engenharia" };
/** Função no organograma de quem responde por cada frente. */
export const EFFORT_TRACK_DISCIPLINE = { design: "design", engineering: "engenharia" } as const;

/** Esforço opcional de Fernando Rodrigues (habilitado por iniciativa). */
export const FERNANDO_NAME = "Fernando Rodrigues";

export const EMPTY_EFFORT: InitiativeEffort = {
  design: null,
  designSkipped: false,
  engineering: null,
  engineeringSkipped: false,
  squads: {},
  fernandoEnabled: false,
  fernando: null,
};
export const EMPTY_EVIDENCE: EffortEvidence = { design: [], engineering: [], squads: {}, fernando: [] };

/* ------------------------------ Frentes da estimativa ------------------------------ */

/**
 * Frente da estimativa (uma faixa no Gantt): Design; Engenharia — única ou, quando a iniciativa
 * envolve 2+ squads de engenharia, uma por squad; e o esforço de Fernando Rodrigues, quando habilitado.
 * Chave: "design", "engineering", "squad:<id do squad>" ou "fernando".
 */
export type EffortLaneKind = "design" | "engineering" | "fernando";
export type EffortLaneKey = "design" | "engineering" | "fernando" | `squad:${string}`;
export interface EffortLane {
  key: EffortLaneKey;
  kind: EffortLaneKind;
  /** Squad da frente de engenharia dividida (null nas demais). */
  squadId: string | null;
  label: string;
}

export const squadLaneKey = (squadId: string): EffortLaneKey => `squad:${squadId}`;
export const squadOfLane = (key: string): string | null => (key.startsWith("squad:") ? key.slice(6) : null);
export const laneKind = (key: EffortLaneKey): EffortLaneKind => (squadOfLane(key) !== null ? "engineering" : (key as EffortLaneKind));
/** Frente de permissão da faixa (Fernando: só editores). */
export const laneTrack = (key: EffortLaneKey): EffortTrack | null => {
  const kind = laneKind(key);
  return kind === "fernando" ? null : kind;
};
/** Chave válida de faixa (anexos enviados pela interface). */
export const isLaneKey = (value: string): value is EffortLaneKey =>
  value === "design" || value === "engineering" || value === "fernando" || /^squad:.{1,64}$/.test(value);

/** Squads de engenharia da iniciativa: os que cuidam das plataformas dela (ordem do organograma). */
export function engineeringSquads(platformIds: readonly string[], squads: readonly Squad[]): Squad[] {
  return squads.filter((s) => s.platformIds.some((p) => platformIds.includes(p)));
}

/** A engenharia é dividida por squad quando a iniciativa envolve 2+ squads. */
export const splitsEngineering = (platformIds: readonly string[], squads: readonly Squad[]) => engineeringSquads(platformIds, squads).length >= 2;

export function estimateOf(effort: InitiativeEffort, key: EffortLaneKey): EffortEstimate | null {
  const squad = squadOfLane(key);
  if (squad !== null) return effort.squads[squad] ?? null;
  return effort[key as EffortLaneKind] ?? null;
}

export function evidenceOf(evidence: EffortEvidence, key: EffortLaneKey): EffortAttachment[] {
  const squad = squadOfLane(key);
  if (squad !== null) return evidence.squads[squad] ?? [];
  return evidence[key as EffortLaneKind] ?? [];
}

/** Copia o esforço trocando a estimativa de uma faixa (null = sem estimativa). */
export function withEstimate(effort: InitiativeEffort, key: EffortLaneKey, estimate: EffortEstimate | null): InitiativeEffort {
  const squad = squadOfLane(key);
  if (squad === null) return { ...effort, [key]: estimate };
  const squads = { ...effort.squads };
  if (estimate) squads[squad] = estimate;
  else delete squads[squad];
  return { ...effort, squads };
}

/** Copia a justificativa trocando os anexos de uma faixa. */
export function withEvidence(evidence: EffortEvidence, key: EffortLaneKey, items: EffortAttachment[]): EffortEvidence {
  const squad = squadOfLane(key);
  if (squad === null) return { ...evidence, [key]: items };
  const squads = { ...evidence.squads };
  if (items.length) squads[squad] = items;
  else delete squads[squad];
  return { ...evidence, squads };
}

/** Chaves das faixas com estimativa. */
export const estimateKeys = (effort: InitiativeEffort): EffortLaneKey[] =>
  (["design", "engineering", ...Object.keys(effort.squads).map(squadLaneKey), "fernando"] as EffortLaneKey[]).filter((k) => !!estimateOf(effort, k));

/** Nome da faixa (histórico e mensagens). */
export function laneLabel(key: EffortLaneKey, squads: readonly Squad[]): string {
  const squad = squadOfLane(key);
  if (squad !== null) return `Engenharia · ${squads.find((s) => s.id === squad)?.name ?? "squad removido"}`;
  return key === "fernando" ? FERNANDO_NAME : EFFORT_TRACK_LABEL[key as EffortTrack];
}

/** Chaves de todas as faixas com estimativa ou anexos (sem depender do organograma). */
export function laneKeysWithData(effort: InitiativeEffort, evidence: EffortEvidence): EffortLaneKey[] {
  const squadIds = [...new Set([...Object.keys(effort.squads), ...Object.keys(evidence.squads)])];
  return ["design", "engineering", ...squadIds.map(squadLaneKey), "fernando"].filter(
    (k) => !!estimateOf(effort, k as EffortLaneKey) || evidenceOf(evidence, k as EffortLaneKey).length > 0,
  ) as EffortLaneKey[];
}

/** Todos os anexos da iniciativa (todas as faixas). */
export const allEvidence = (evidence: EffortEvidence): EffortAttachment[] => [
  ...evidence.design,
  ...evidence.engineering,
  ...Object.values(evidence.squads).flat(),
  ...evidence.fernando,
];

export const fernandoActive = (effort: InitiativeEffort, evidence: EffortEvidence) =>
  effort.fernandoEnabled || !!effort.fernando || evidence.fernando.length > 0;

/**
 * Faixas exibidas para a iniciativa: Design (some quando a iniciativa não precisa de design);
 * Engenharia única ou, com 2+ squads de engenharia, uma por squad (a única deixa de valer); squads
 * fora das plataformas (ou removidos) com dados também aparecem, para nada se perder; e o
 * esforço de Fernando Rodrigues, quando habilitado.
 */
export function effortLanes(
  i: { platformIds: readonly string[]; effort: InitiativeEffort; effortEvidence: EffortEvidence },
  squads: readonly Squad[],
): EffortLane[] {
  const lanes: EffortLane[] = i.effort.designSkipped ? [] : [{ key: "design", kind: "design", squadId: null, label: "Design" }];
  const derived = engineeringSquads(i.platformIds, squads);
  const split = derived.length >= 2;
  const engineering = !i.effort.engineeringSkipped;
  if (engineering && !split) lanes.push({ key: "engineering", kind: "engineering", squadId: null, label: "Engenharia" });
  const withData = [...new Set([...Object.keys(i.effort.squads), ...Object.keys(i.effortEvidence.squads)])];
  const squadIds = engineering ? [...(split ? derived.map((s) => s.id) : []), ...withData.filter((id) => !split || !derived.some((s) => s.id === id))] : [];
  for (const id of squadIds) {
    const name = squads.find((s) => s.id === id)?.name ?? "squad removido";
    lanes.push({ key: squadLaneKey(id), kind: "engineering", squadId: id, label: `Engenharia · ${name}` });
  }
  if (fernandoActive(i.effort, i.effortEvidence)) lanes.push({ key: "fernando", kind: "fernando", squadId: null, label: FERNANDO_NAME });
  return lanes;
}

/**
 * Esforço que vale para a iniciativa: sem Design quando não precisa de design; sem Engenharia
 * (única e por squad) quando não precisa de engenharia; e sem a Engenharia única quando a
 * engenharia é dividida por squad (estimativa anterior à divisão, que sai ao salvar).
 */
export function effectiveEffort(i: { platformIds: readonly string[]; effort: InitiativeEffort }, squads: readonly Squad[]): InitiativeEffort {
  const split = splitsEngineering(i.platformIds, squads);
  const { designSkipped, engineeringSkipped } = i.effort;
  if (!split && !designSkipped && !engineeringSkipped) return i.effort;
  return {
    ...i.effort,
    design: designSkipped ? null : i.effort.design,
    engineering: split || engineeringSkipped ? null : i.effort.engineering,
    squads: engineeringSkipped ? {} : i.effort.squads,
  };
}

/** Anexos de engenharia (única e de todos os squads). */
export const engineeringEvidence = (evidence: EffortEvidence): EffortAttachment[] => [...evidence.engineering, ...Object.values(evidence.squads).flat()];

/** Colaborador Fernando Rodrigues no organograma (avatar da faixa), se cadastrado. */
export function fernandoPerson(people: readonly Person[]): Person | undefined {
  const norm = (v: string) => v.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
  return people.find((p) => norm(p.name) === norm(FERNANDO_NAME));
}

/* ------------------------------ Calendário ------------------------------ */

const DAY = 86_400_000;
const toUtc = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
const toIso = (time: number) => new Date(time).toISOString().slice(0, 10);

export const quarterStartDate = (q: Quarter) => toIso(Date.UTC(ROADMAP_YEAR, QUARTERS.indexOf(q) * 3, 1));
/** Primeiro dia após o quarter (exclusivo). */
export const quarterEndDate = (q: Quarter) => toIso(Date.UTC(ROADMAP_YEAR, QUARTERS.indexOf(q) * 3 + 3, 1));

export interface PlacedEffort {
  key: EffortLaneKey;
  kind: EffortLaneKind;
  estimate: EffortEstimate;
  /** Início (inclusivo) e fim (exclusivo), AAAA-MM-DD. */
  start: string;
  end: string;
}

export interface EffortPlan {
  tracks: PlacedEffort[];
  /** Início da primeira frente e fim (exclusivo) da última. */
  start: string | null;
  end: string | null;
  /** Do início da primeira frente ao fim da última (frentes em paralelo não somam). */
  spanWeeks: number;
  /** Semanas além do fim do quarter planejado (0 = cabe no quarter ou não há quarter). */
  overflowWeeks: number;
}

/**
 * Posiciona as frentes no calendário. Automático: design e o esforço de Fernando Rodrigues no
 * início do quarter; engenharia (única ou de cada squad) logo após o design (ou no início do
 * quarter, sem design). Frentes com data própria ficam na data; sem quarter nem data, a frente
 * não é posicionada.
 */
export function planEffort(effort: InitiativeEffort, quarter: Quarter | null): EffortPlan {
  const anchor = quarter ? quarterStartDate(quarter) : null;
  const tracks: PlacedEffort[] = [];
  let designEnd: string | null = null;
  const keys: EffortLaneKey[] = ["design", "engineering", ...Object.keys(effort.squads).map(squadLaneKey), "fernando"];
  for (const key of keys) {
    const estimate = estimateOf(effort, key);
    if (!estimate) continue;
    const kind = laneKind(key);
    const start =
      estimate.startMode === "date" && estimate.startDate
        ? estimate.startDate
        : kind === "engineering" && estimate.startMode === "auto"
          ? (designEnd ?? anchor)
          : anchor;
    if (!start) continue;
    const end = toIso(toUtc(start) + Math.round(estimate.weeks * 7) * DAY);
    if (key === "design") designEnd = end;
    tracks.push({ key, kind, estimate, start, end });
  }
  const start = tracks.reduce<string | null>((acc, t) => (!acc || t.start < acc ? t.start : acc), null);
  const end = tracks.reduce<string | null>((acc, t) => (!acc || t.end > acc ? t.end : acc), null);
  const spanWeeks = start && end ? Math.round(((toUtc(end) - toUtc(start)) / (7 * DAY)) * 10) / 10 : 0;
  const limit = quarter ? quarterEndDate(quarter) : null;
  const overflowWeeks = end && limit && end > limit ? Math.ceil((toUtc(end) - toUtc(limit)) / (7 * DAY)) : 0;
  return { tracks, start, end, spanWeeks, overflowWeeks };
}

/** Último dia da frente (o fim é exclusivo). */
export const lastDay = (end: string) => toIso(toUtc(end) - DAY);

const number = (weeks: number) => String(weeks).replace(".", ",");
export const formatWeeks = (weeks: number) => `${number(weeks)} ${weeks === 1 ? "semana" : "semanas"}`;
export const formatWeeksShort = (weeks: number) => `${number(weeks)} sem`;

export const hasEffort = (effort: InitiativeEffort) => !!(effort.design || effort.engineering || effort.fernando || Object.keys(effort.squads).length);

/** Como o início da frente é definido, em texto (histórico e resumo). `noDesign`: a iniciativa não precisa de design. */
export function describeEffortStart(kind: EffortLaneKind, estimate: EffortEstimate, noDesign = false): string {
  if (estimate.startMode === "date" && estimate.startDate) return `em ${estimate.startDate.split("-").reverse().join("/")}`;
  if (kind === "engineering" && !noDesign) return estimate.startMode === "parallel" ? "junto com o design" : "logo após o design";
  return "no início do quarter";
}
