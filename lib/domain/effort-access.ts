import { EFFORT_TRACKS, laneTrack, type EffortLaneKey, type EffortTrack } from "@/lib/domain/effort";
import type { Person } from "@/lib/domain/types";

/**
 * Quem estima o esforço no roadmap, além dos editores (que preenchem as duas frentes):
 * - Engenharia: tech leads;
 * - Design: a coordenação de design.
 * A permissão vem do organograma (Times & Squads): o colaborador cujo e-mail é o do login
 * e cujo cargo é de tech lead ou de coordenação de design. Mudou o cargo ou saiu do
 * organograma, a permissão acompanha — sem lista de e-mails para manter.
 */

const normalize = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/** Tech lead: "Tech Lead", "TechLead", "Tech-lead", "Líder técnico(a)". */
export function isTechLead(person: Pick<Person, "role">): boolean {
  return /\btech\s*-?\s*lead\b|\blider(?:anca)?\s+tecnic[oa]\b/.test(normalize(person.role));
}

/** Coordenação de design: cargo de coordenador(a)/coordenação de design (ou na função Design). */
export function isDesignCoordinator(person: Pick<Person, "role" | "discipline">): boolean {
  const role = normalize(person.role);
  return /\bcoordena(?:dor|dora|cao)\b/.test(role) && (role.includes("design") || person.discipline === "design");
}

/** Frentes que o cargo da pessoa permite estimar (sem considerar o perfil de editor). */
export function effortTracksByRole(person: Pick<Person, "role" | "discipline">): EffortTrack[] {
  return EFFORT_TRACKS.filter((track) => (track === "design" ? isDesignCoordinator(person) : isTechLead(person)));
}

/** Frentes que a pessoa conectada pode estimar: as duas para editores; pelo cargo para os demais. */
export function effortTracksFor(viewer: { email: string; role: "editor" | "leitor" }, people: Person[]): EffortTrack[] {
  if (viewer.role === "editor") return [...EFFORT_TRACKS];
  const email = viewer.email.trim().toLowerCase();
  const matches = people.filter((p) => p.email && p.email.trim().toLowerCase() === email);
  return EFFORT_TRACKS.filter((track) => matches.some((p) => effortTracksByRole(p).includes(track)));
}

/**
 * Justificativa do esforço (anexos): cada time cuida da sua frente. Quem tem a função
 * Design no organograma anexa e remove os documentos de Design; a função Engenharia, os
 * de Engenharia. Tech leads e a coordenação de design também, pelo cargo. Todos veem tudo.
 */
export function evidenceTracksByRole(person: Pick<Person, "role" | "discipline">): EffortTrack[] {
  const byRole = effortTracksByRole(person);
  return EFFORT_TRACKS.filter(
    (track) => byRole.includes(track) || (track === "design" ? person.discipline === "design" : person.discipline === "engenharia"),
  );
}

/** Frentes cuja justificativa a pessoa conectada pode alterar: as duas para editores; pelo time para os demais. */
export function evidenceTracksFor(viewer: { email: string; role: "editor" | "leitor" }, people: Person[]): EffortTrack[] {
  if (viewer.role === "editor") return [...EFFORT_TRACKS];
  const email = viewer.email.trim().toLowerCase();
  const matches = people.filter((p) => p.email && p.email.trim().toLowerCase() === email);
  return EFFORT_TRACKS.filter((track) => matches.some((p) => evidenceTracksByRole(p).includes(track)));
}

/**
 * Faixa da estimativa que a pessoa altera: Design e Engenharia (inclusive a de cada squad) pela
 * frente permitida; o esforço de Fernando Rodrigues, só editores.
 */
export function canUseLane(key: EffortLaneKey, tracks: readonly EffortTrack[], isEditor: boolean): boolean {
  const track = laneTrack(key);
  return track ? tracks.includes(track) : isEditor;
}

/* ------------------------------ Roadmap 2026 ------------------------------ */

/** Head de Produto: "Head de Produto", "Head of Product", "Head Produto". */
export function isProductHead(person: Pick<Person, "role">): boolean {
  return /\bhead\s+(?:de\s+|of\s+)?(?:produto|product)\b/.test(normalize(person.role));
}

/** Head de Engenharia: "Head de Engenharia", "Head of Engineering". */
export function isEngineeringHead(person: Pick<Person, "role">): boolean {
  return /\bhead\s+(?:de\s+|of\s+)?(?:engenharia|engineering)\b/.test(normalize(person.role));
}

/**
 * Quem planeja o Roadmap 2026 (status, semanas, dados e remoção): Head de Produto, Head de
 * Engenharia, tech leads e a coordenação de design — pelo cargo no organograma. O perfil de
 * editor sozinho não basta: a pessoa precisa ter um desses cargos em Times & Squads.
 */
export function canPlanRoadmap2026(person: Pick<Person, "role" | "discipline">): boolean {
  return isProductHead(person) || isEngineeringHead(person) || isTechLead(person) || isDesignCoordinator(person);
}

/** A pessoa conectada pode editar o Roadmap 2026 (cargo do colaborador com o mesmo e-mail). */
export function canPlanRoadmap2026For(viewer: { email: string }, people: Person[]): boolean {
  const email = viewer.email.trim().toLowerCase();
  return people.some((p) => p.email && p.email.trim().toLowerCase() === email && canPlanRoadmap2026(p));
}
