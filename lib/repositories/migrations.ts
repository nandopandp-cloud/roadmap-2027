import { seedContext } from "@/data/seed/context";
import { seedRoadmap2026 } from "@/data/seed/roadmap-2026";
import { ILLUSTRATIONS } from "@/lib/domain/constants";
import { defaultAccess } from "@/lib/domain/access";
import { EMPTY_EFFORT, EMPTY_EVIDENCE } from "@/lib/domain/effort";
import { inferDiscipline } from "@/lib/domain/org";
import { importedItem, ownersFromSheet, trackStatusesFromSheet } from "@/lib/domain/roadmap-2026";
import { sheetKey } from "@/lib/domain/roadmap-2026-sheet";
import { eligibleOwners } from "@/lib/domain/org";
import { defaultRoadmapOrder } from "@/lib/domain/roadmap-order";
import type { Database, IllustrationKey, Person, PlatformStrategy, ProposalSection, RepositoryLink, Roadmap2026Item, Squad, StrategyContext } from "@/lib/domain/types";

export const SCHEMA_VERSION = 26;

/** Ilustrações removidas da biblioteca → equivalentes atuais. */
const RENAMED_ILLUSTRATIONS: Record<string, IllustrationKey | null> = { cometa: null, lua: null };

/**
 * Atualiza um banco gravado em versão anterior sem perder dados:
 * v1 → v2: objetivos, entregas e etapas de progresso; nova biblioteca de ilustrações.
 * v2 → v3: imagem própria da iniciativa (customImage).
 * v3 → v4: ordem manual dos cards no roadmap (roadmapOrder), iniciada pela ordem de prioridade.
 * v4 → v5: Times & Squads (people, squads), vazios até o time cadastrar.
 * v5 → v6: colaborador em vários squads (squadId/squadOrder → memberships) e squads com
 *          várias lideranças (leaderId → leaderIds).
 * v6 → v7: função no squad (discipline), sugerida a partir do cargo.
 * v7 → v8: contexto estratégico do Roadmap 2027 (proposta, direcionadores e indicadores por
 *          plataforma, acompanhamento). O texto e os direcionadores/princípios de demonstração
 *          são substituídos pelo conteúdo oficial; os problemas estruturais são mantidos.
 * v8 → v9: Contexto com resumos visuais (títulos e resumos curtos, etapas, ilustrações,
 *          destaques numéricos, principais resultados) e faixa de compromisso — a seção
 *          "compromisso-2027" da proposta passa a ser `commitment`. Edições são preservadas.
 * v9 → v10: repositórios do GitHub vinculados à iniciativa (repositories), vazios até o time cadastrar.
 * v10 → v11: várias branches por repositório (branchUrl → branches).
 * v11 → v12: iniciativas "em breve" (upcoming), sinalizadas só com nome e descrição.
 * v12 → v13: esforço estimado de Design e Engenharia (effort), vazio até os responsáveis estimarem.
 * v13 → v14: justificativa do esforço (effortEvidence): anexos de cada frente, vazios até serem enviados.
 * v14 → v15: Roadmap 2026 editável (roadmap2026), importado da planilha do time (data/seed/roadmap-2026.ts)
 *            com status inicial lido das cores. No Postgres a importação é feita uma vez na tabela
 *            roadmap_2026 (ver postgres-repository.ts).
 * v15 → v16: Roadmap 2026 com responsáveis por frente (owners: colaboradores de Times & Squads),
 *            preenchidos a partir dos nomes escritos na planilha quando há uma única pessoa com
 *            esse nome; o campo de onda (wave) deixa de existir.
 * v16 → v17: andamento de Design e de Engenharia (trackStatus), lido dos textos da planilha
 *            ("Concluído", "Andamento…"; o resto = não iniciado).
 * v17 → v18: andamento de QA (trackStatus.qa), lido do texto de QA da planilha.
 * v18 → v19: frentes que não se aplicam à iniciativa (skippedTracks: Design e/ou QA), vazias.
 * v19 → v20: sincronização com a planilha — cada iniciativa ganha o vínculo com a linha (sheetKey) e
 *            os últimos valores vistos nela (sheet, a importação de 10/11); estado em roadmap2026Sync.
 * v20 → v21: permissão na plataforma por colaborador (access): Administração para os e-mails que
 *            tinham edição (FOUNDING_ADMIN_EMAILS) e Consulta para os demais — o acesso de antes.
 * v21 → v22: autoria — quem criou e quem alterou (createdBy/updatedBy) iniciativas e documentos, e
 *            quem fez cada entrada do histórico e cada versão de documento (by, at). Campos opcionais:
 *            os registros anteriores ficam sem autor ("não registrado"), nada é inventado.
 * v22 → v23: quem criou a iniciativa (creatorId) e quem criou e colaborou em cada documento e
 *            protótipo (authorId, collaboratorIds) — colaboradores de Times & Squads informados no
 *            formulário. Vazios nos registros existentes até o time preencher.
 * v23 → v24: esforço de Engenharia dividido por squad (effort.squads, effortEvidence.squads) nas
 *            iniciativas com 2+ squads de engenharia, e o esforço opcional de Fernando Rodrigues
 *            (effort.fernandoEnabled/fernando, effortEvidence.fernando). Vazios até o time preencher;
 *            a estimativa única de Engenharia já gravada é mantida.
 * v24 → v25: "não precisa de design" (effort.designSkipped), desmarcado nos registros existentes.
 * v25 → v26: "não precisa de engenharia" (effort.engineeringSkipped), desmarcado nos registros existentes.
 */
export function migrateDatabase(db: Database): { db: Database; changed: boolean } {
  if ((db.schemaVersion ?? 1) >= SCHEMA_VERSION) return { db, changed: false };
  const initiatives = db.initiatives.map((i) => {
    const raw = i as Partial<typeof i> & typeof i;
    const illustration =
      raw.illustration && !(ILLUSTRATIONS as readonly string[]).includes(raw.illustration)
        ? (RENAMED_ILLUSTRATIONS[raw.illustration] ?? null)
        : raw.illustration;
    return {
      ...raw,
      illustration,
      objectives: raw.objectives ?? [],
      deliverables: raw.deliverables ?? [],
      phases: raw.phases ?? [],
      customImage: raw.customImage ?? null,
      roadmapOrder: raw.roadmapOrder ?? defaultRoadmapOrder(raw),
      repositories: (raw.repositories ?? []).map(migrateRepository),
      upcoming: raw.upcoming ?? false,
      effort: { ...EMPTY_EFFORT, ...raw.effort },
      effortEvidence: { ...EMPTY_EVIDENCE, ...raw.effortEvidence },
      creatorId: raw.creatorId ?? null,
      documents: raw.documents.map((d) => ({ ...d, authorId: d.authorId ?? null, collaboratorIds: d.collaboratorIds ?? [] })),
      prototypes: raw.prototypes.map((p) => ({ ...p, authorId: p.authorId ?? null, collaboratorIds: p.collaboratorIds ?? [] })),
    };
  });
  const people = (db.people ?? []).map(migratePerson);
  const squads = (db.squads ?? []).map(migrateSquad);
  return {
    db: {
      ...db,
      schemaVersion: SCHEMA_VERSION,
      initiatives,
      context: migrateContext(db.context),
      people,
      squads,
      roadmap2026: migrateRoadmap2026(db.roadmap2026 ?? importedRoadmap2026(people, squads), people, squads),
      roadmap2026Sync: db.roadmap2026Sync ?? EMPTY_SYNC,
    },
    changed: true,
  };
}

/** Iniciativas do Roadmap 2026 como importadas da planilha (responsáveis lidos dos nomes escritos nela). */
export function importedRoadmap2026(people: Person[] = [], squads: Squad[] = []): Roadmap2026Item[] {
  return seedRoadmap2026.items.map((item) => importedItem(item, candidatesFor(item, people, squads)));
}

/** Nome da planilha só vira responsável se a pessoa for do squad da iniciativa (ou não tiver squad). */
const candidatesFor = (item: { platformId: string | null }, people: Person[], squads: Squad[]) =>
  eligibleOwners(people, squads, item.platformId ? [item.platformId] : []);

export const EMPTY_SYNC: Database["roadmap2026Sync"] = { lastSyncAt: "", lastHash: "", removedKeys: [], lastError: "" };

/** Linha da importação de 10/11 por ID (base da sincronização das iniciativas já existentes). */
const seedRowById = new Map(seedRoadmap2026.items.map(({ id, ...row }) => [id, row]));

type LegacyRoadmap2026Item = Omit<Roadmap2026Item, "owners" | "trackStatus" | "skippedTracks" | "sheetKey" | "sheet"> & {
  sheetKey?: string;
  sheet?: Roadmap2026Item["sheet"];
  skippedTracks?: Roadmap2026Item["skippedTracks"];
  owners?: Roadmap2026Item["owners"];
  trackStatus?: Partial<Roadmap2026Item["trackStatus"]>;
  wave?: unknown;
};

/** v16–v17: responsáveis e andamento por frente (da planilha, quando ainda não definidos) e sem o campo de onda. */
function migrateRoadmap2026(items: LegacyRoadmap2026Item[], people: Person[], squads: Squad[]): Roadmap2026Item[] {
  return items.map(({ wave: _wave, ...item }) => ({
    ...item,
    owners: item.owners ?? ownersFromSheet(item, candidatesFor(item, people, squads)),
    // Frentes que ainda não têm andamento gravado (ex.: QA, desde a v18) são lidas da planilha.
    trackStatus: { ...trackStatusesFromSheet(item), ...item.trackStatus },
    skippedTracks: item.skippedTracks ?? [],
    // v20: vínculo com a linha da planilha (pelo nome e squad da importação) e os valores vistos nela.
    sheetKey: item.sheetKey ?? sheetKey(seedRowById.get(item.id)?.title ?? item.title, seedRowById.get(item.id)?.squad ?? item.squad),
    sheet: item.sheet !== undefined ? item.sheet : (seedRowById.get(item.id) ?? null),
  }));
}

type LegacyRepository = Omit<RepositoryLink, "branches"> & { branches?: RepositoryLink["branches"]; branchUrl?: string };

function migrateRepository(raw: LegacyRepository): RepositoryLink {
  const { branchUrl, ...repo } = raw;
  if (repo.branches) return repo as RepositoryLink;
  return { ...repo, branches: branchUrl ? [{ id: `${repo.id}-b1`, url: branchUrl }] : [] };
}

type LegacyPerson = Omit<Person, "access" | "accessChange"> & Partial<Pick<Person, "access" | "accessChange">> & { squadId?: string | null; squadOrder?: number };
type LegacySquad = Squad & { leaderId?: string | null };

export function migratePerson(raw: LegacyPerson): Person {
  const { squadId, squadOrder, ...rest } = raw;
  const person = { ...rest, access: rest.access ?? defaultAccess(rest.email ?? ""), accessChange: rest.accessChange ?? null };
  const discipline = person.discipline === undefined ? inferDiscipline(person.role ?? "") : person.discipline;
  if (person.memberships) return { ...person, discipline };
  return { ...person, discipline, memberships: squadId ? [{ squadId, order: squadOrder ?? 0 }] : [] };
}

function migrateSquad(raw: LegacySquad): Squad {
  const { leaderId, ...squad } = raw;
  if (squad.leaderIds) return squad;
  return { ...squad, leaderIds: leaderId ? [leaderId] : [] };
}

type LegacyContext = Partial<StrategyContext> & { drivers?: unknown; principles?: unknown };
type LegacySection = Partial<ProposalSection> & Pick<ProposalSection, "id" | "title" | "body">;
type LegacyStrategy = Partial<PlatformStrategy> & Pick<PlatformStrategy, "id" | "platformId" | "focus">;

const COMMITMENT_SECTION_ID = "compromisso-2027";

/** Completa linhas antigas com os campos novos do seed (mesmo id), sem sobrescrever o que existe. */
function mergeRows<T extends { id: string }>(rows: Partial<T>[], seedRows: T[], defaults: Omit<T, "id">): T[] {
  return rows.map((r) => ({ ...defaults, ...seedRows.find((x) => x.id === r.id), ...r }) as T);
}

/** Detecta o formato pela presença dos campos (o Postgres normaliza a cada leitura). */
function migrateContext(raw: LegacyContext | undefined): StrategyContext {
  const { drivers: _drivers, principles: _principles, ...context } = raw ?? {};
  // Antes da v8: conteúdo de demonstração → contexto oficial (mantendo os problemas estruturais).
  if (!context.proposal) return { ...seedContext, problems: context.problems ?? seedContext.problems };
  if (context.commitment) return context as StrategyContext;

  // v8 → v9.
  const sections = context.proposal as LegacySection[];
  const legacyCommitment = sections.find((s) => s.id === COMMITMENT_SECTION_ID);
  const proposal = sections
    .filter((s) => s.id !== COMMITMENT_SECTION_ID)
    .map((s) => {
      const seed = seedContext.proposal.find((x) => x.id === s.id);
      // Título e subtítulo da seção de planejamento foram invertidos na v9; só ajusta se não foram editados.
      const swapped = s.id === "novo-modelo-de-planejamento" && s.title === "Um novo modelo de planejamento e execução" && seed ? { title: seed.title, subtitle: seed.subtitle } : {};
      return { subtitle: "", summary: "", steps: [], illustration: "" as const, highlight: "", ...seed, ...s, ...swapped };
    });
  const commitment = legacyCommitment
    ? {
        title: legacyCommitment.title,
        summary: seedContext.commitment.summary,
        body: [legacyCommitment.body, legacyCommitment.highlight ? `**${legacyCommitment.highlight}**` : ""].filter(Boolean).join("\n\n"),
      }
    : seedContext.commitment;
  const platformStrategies = ((context.platformStrategies ?? []) as LegacyStrategy[]).map((s) => {
    const seed = seedContext.platformStrategies.find((x) => x.id === s.id);
    if (s.keyOutcomes) return s as PlatformStrategy;
    const indicators = mergeRows(s.indicators ?? [], seed?.indicators ?? [], { label: "", value: "", detail: "", featured: false });
    const goals = mergeRows(s.goals ?? [], seed?.goals ?? [], { label: "", current: "", target: "", detail: "", state: "proposta", change: "", changeLabel: "", featured: false });
    const added = (seed?.indicators ?? []).filter((x) => !indicators.some((i) => i.id === x.id));
    return {
      statement: "",
      narrative: "",
      outcomes: [],
      closing: "",
      summary: seed?.summary ?? "",
      illustration: seed?.illustration ?? "",
      keyOutcomes: seed?.keyOutcomes ?? [],
      ...s,
      indicators: [...indicators.filter((i) => i.featured), ...added.filter((i) => i.featured), ...indicators.filter((i) => !i.featured), ...added.filter((i) => !i.featured)],
      goals,
    } as PlatformStrategy;
  });
  return {
    ...context,
    introTitle: context.introTitle ?? seedContext.introTitle,
    introSummary: context.introSummary ?? seedContext.introSummary,
    intro: context.intro ?? "",
    proposal,
    commitment,
    platformsSummary: context.platformsSummary ?? seedContext.platformsSummary,
    platformsIntro: context.platformsIntro ?? "",
    platformStrategies,
    measurement: context.measurement ?? "",
    problems: context.problems ?? [],
  };
}
