"use client";

import { AlertTriangle, CheckCircle2, Code2, Lock, Minus, PenTool, Plus, UserRound, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { EffortJustification } from "@/components/roadmap/effort-justification";
import { Modal, useConfirm } from "@/components/ui/dialog";
import { Checkbox, Field, SelectField } from "@/components/ui/fields";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/client/api";
import { useEffortTracks, useEvidenceTracks, useIsEffortEditor, useRoadmap } from "@/lib/client/store";
import { EFFORT_TONE } from "@/lib/client/tones";
import { canUseLane } from "@/lib/domain/effort-access";
import { eligibleOwners, squadOwners } from "@/lib/domain/org";
import {
  EFFORT_TRACK_DISCIPLINE,
  EFFORT_TRACK_LABEL,
  EFFORT_TRACKS,
  EMPTY_EFFORT,
  FERNANDO_NAME,
  describeEffortStart,
  effortLanes,
  engineeringEvidence,
  engineeringSquads,
  estimateKeys,
  estimateOf,
  evidenceOf,
  formatWeeks,
  lastDay,
  laneKind,
  planEffort,
  quarterEndDate,
  quarterStartDate,
  squadOfLane,
  withEstimate,
  type EffortLane,
  type EffortLaneKey,
  type EffortLaneKind,
} from "@/lib/domain/effort";
import { QUARTER_LABEL } from "@/lib/domain/labels";
import type { EffortEstimate, Initiative, InitiativeEffort } from "@/lib/domain/types";
import { effortEstimateSchema, fieldErrors, initiativeEffortSchema } from "@/lib/validation/schemas";

const MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const DAY = 86_400_000;
const fmt = (iso: string) => iso.split("-").reverse().slice(0, 2).join("/");
export const EFFORT_KIND_ICON: Record<EffortLaneKind, typeof PenTool> = { design: PenTool, engineering: Code2, fernando: UserRound };

type TrackDraft = { weeks: string; startMode: EffortEstimate["startMode"]; startDate: string; ownerId: string };
type Draft = { lanes: Record<string, TrackDraft>; fernando: boolean; noDesign: boolean; noEngineering: boolean };

function toDraft(effort: InitiativeEffort, lanes: EffortLane[]): Draft {
  const one = (e: EffortEstimate | null): TrackDraft => ({
    weeks: e ? String(e.weeks).replace(".", ",") : "",
    startMode: e?.startMode ?? "auto",
    startDate: e?.startDate ?? "",
    ownerId: e?.ownerId ?? "",
  });
  return {
    lanes: Object.fromEntries(lanes.map((l) => [l.key, one(estimateOf(effort, l.key))])),
    fernando: effort.fernandoEnabled,
    noDesign: effort.designSkipped,
    noEngineering: effort.engineeringSkipped,
  };
}

const parseWeeks = (value: string) => Number(value.trim().replace(",", "."));

/** Rascunho de uma faixa → formato salvo. Semanas vazias = sem estimativa; texto inválido segue para a validação. */
const fromTrack = (t: TrackDraft | undefined) =>
  !t || t.weeks.trim() === ""
    ? null
    : { weeks: parseWeeks(t.weeks), startMode: t.startMode, startDate: t.startMode === "date" ? t.startDate : "", ownerId: t.ownerId || null };

/** Esforço no formato salvo (valores ainda não validados), a partir de valores por faixa. */
/** O que a iniciativa dispensa: Design e/ou Engenharia. */
type Skips = { noDesign: boolean; noEngineering: boolean };
const skipped = (key: string, s: Skips) => (key === "design" && s.noDesign) || (laneKind(key as EffortLaneKey) === "engineering" && s.noEngineering);

function assemble(values: Record<string, unknown>, fernando: boolean, skips: Skips): Record<string, unknown> {
  const out: Record<string, unknown> = {
    design: null,
    designSkipped: skips.noDesign,
    engineering: null,
    engineeringSkipped: skips.noEngineering,
    squads: {},
    fernandoEnabled: fernando,
    fernando: null,
  };
  for (const [key, value] of Object.entries(values)) {
    if (value === null || skipped(key, skips)) continue;
    const squad = squadOfLane(key);
    if (squad !== null) (out.squads as Record<string, unknown>)[squad] = value;
    else out[key] = key === "fernando" && !fernando ? null : value;
  }
  return out;
}

const draftValues = (d: Draft) => Object.fromEntries(Object.entries(d.lanes).map(([k, t]) => [k, fromTrack(t)]));

/** Versão válida do rascunho para a prévia (frentes com erro ficam de fora). */
function previewEffort(d: Draft): InitiativeEffort {
  let out: InitiativeEffort = { ...EMPTY_EFFORT, fernandoEnabled: d.fernando, designSkipped: d.noDesign, engineeringSkipped: d.noEngineering };
  for (const [key, value] of Object.entries(draftValues(d))) {
    if (value === null || (key === "fernando" && !d.fernando) || skipped(key, d)) continue;
    const parsed = effortEstimateSchema.safeParse(value);
    if (parsed.success) out = withEstimate(out, key as EffortLaneKey, parsed.data);
  }
  return out;
}

/** Prefixo dos erros de validação da faixa ("design", "squads.<id>", "fernando"). */
const errorPrefix = (key: EffortLaneKey) => (squadOfLane(key) !== null ? `squads.${squadOfLane(key)}` : key);

function WeeksInput({ value, onChange, label, error }: { value: string; onChange: (v: string) => void; label: string; error?: string }) {
  const n = parseWeeks(value) || 0;
  const step = (delta: number) => {
    const next = Math.min(52, Math.max(0, delta > 0 ? Math.floor(n) + 1 : Math.ceil(n) - 1));
    onChange(next ? String(next) : "");
  };
  return (
    <Field label="Semanas de esforço" hint="Semanas inteiras ou meias (ex.: 2,5). Vazio = ainda não estimado." error={error}>
      {({ id, describedBy, invalid }) => (
        <div
          className={`flex h-11 items-stretch overflow-hidden rounded-xl border bg-surface focus-within:border-violet focus-within:ring-4 focus-within:ring-[#6045d8]/12 ${invalid ? "border-[#c42b3a]" : "border-line"}`}
        >
          <button
            type="button"
            onClick={() => step(-1)}
            disabled={n <= 0}
            aria-label={`Diminuir semanas de ${label}`}
            className="flex w-11 shrink-0 items-center justify-center text-muted hover:bg-[#f2f5fb] hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent"
          >
            <Minus size={16} />
          </button>
          <input
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            inputMode="decimal"
            value={value}
            placeholder="—"
            onChange={(e) => onChange(e.target.value.replace(/[^\d,.]/g, "").slice(0, 5))}
            className="w-full min-w-0 border-x border-line text-center text-[17px] font-extrabold text-navy outline-none placeholder:text-subtle"
          />
          <button
            type="button"
            onClick={() => step(1)}
            disabled={n >= 52}
            aria-label={`Aumentar semanas de ${label}`}
            className="flex w-11 shrink-0 items-center justify-center text-muted hover:bg-[#f2f5fb] hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent"
          >
            <Plus size={16} />
          </button>
        </div>
      )}
    </Field>
  );
}

function TrackCard({
  lane,
  children,
  weeks,
  subtitle,
  action,
}: {
  lane: EffortLane;
  children: ReactNode;
  weeks: number | null;
  subtitle?: string;
  action?: ReactNode;
}) {
  const tone = EFFORT_TONE[lane.kind];
  const Icon = EFFORT_KIND_ICON[lane.kind];
  return (
    <fieldset className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-line bg-surface">
      <legend className="sr-only">Esforço de {lane.label}</legend>
      <div className="flex items-center gap-3 border-b border-line px-4 py-3" style={{ background: tone.soft }}>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white" style={{ background: tone.solid }} aria-hidden>
          <Icon size={17} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-black" style={{ color: tone.fg }}>
            {lane.label}
          </span>
          <span className="block text-[12px] font-semibold opacity-80" style={{ color: tone.fg }}>
            {subtitle ?? TRACK_SUBTITLE[lane.kind]}
          </span>
        </span>
        <span className="shrink-0 text-[13px] font-extrabold" style={{ color: tone.fg }}>
          {weeks ? formatWeeks(weeks) : "Não estimado"}
        </span>
        {action}
      </div>
      <div className="flex flex-1 flex-col gap-4 p-4">{children}</div>
    </fieldset>
  );
}

const TRACK_SUBTITLE: Record<EffortLaneKind, string> = {
  design: "Preenchido pelo responsável de design",
  engineering: "Preenchido pelo responsável de engenharia",
  fernando: "Semanas de esforço dedicadas",
};

/** Mini linha do tempo do quarter com as frentes: mostra na hora se a estimativa cabe. */
function EffortPreview({ effort, initiative, lanes }: { effort: InitiativeEffort; initiative: Initiative; lanes: EffortLane[] }) {
  const quarter = initiative.quarter;
  const plan = planEffort(effort, quarter);
  if (!quarter) {
    return (
      <p className="rounded-xl bg-[#f7f9fd] px-4 py-3 text-[13px] leading-relaxed text-muted">
        A iniciativa ainda não tem quarter: as frentes só aparecem no Gantt com data de início informada. Defina o quarter na aba Roadmap para o
        posicionamento automático.
      </p>
    );
  }
  const qStart = quarterStartDate(quarter);
  const from = Math.min(Date.parse(qStart), ...plan.tracks.map((t) => Date.parse(t.start)));
  const to = Math.max(Date.parse(quarterEndDate(quarter)), plan.end ? Date.parse(plan.end) : 0);
  const pct = (iso: string) => ((Date.parse(iso) - from) / (to - from)) * 100;
  const months: { left: number; label: string }[] = [];
  const cursor = new Date(from);
  cursor.setUTCDate(1);
  for (; cursor.getTime() < to; cursor.setUTCMonth(cursor.getUTCMonth() + 1)) {
    if (cursor.getTime() >= from) months.push({ left: ((cursor.getTime() - from) / (to - from)) * 100, label: MONTHS[cursor.getUTCMonth()] });
  }
  const weeks = Math.ceil((to - from) / (7 * DAY));
  const quarterEndPct = pct(quarterEndDate(quarter));

  return (
    <section aria-label="Prévia no Gantt" className="rounded-2xl border border-line bg-[#fbfcff] p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-[13px] font-extrabold text-navy">Prévia no Gantt · {QUARTER_LABEL[quarter]}</span>
        {plan.start && plan.end && (
          <span className="text-[12.5px] font-semibold text-muted">
            {fmt(plan.start)} → {fmt(lastDay(plan.end))} · {formatWeeks(plan.spanWeeks)} do início ao fim
          </span>
        )}
      </div>
      <div aria-hidden>
        <div className="relative h-5 text-[11px] font-bold text-subtle">
          {months.map((m) => (
            <span key={m.left} className="absolute top-0 pl-1.5" style={{ left: `${m.left}%` }}>
              {m.label}
            </span>
          ))}
        </div>
        <div
          className="relative overflow-hidden rounded-lg border border-line bg-surface"
          style={{ height: 12 + lanes.length * 32, backgroundImage: "linear-gradient(to right, #edf1f8 1px, transparent 1px)", backgroundSize: `${100 / weeks}% 100%` }}
        >
          <span className="absolute inset-y-0 bg-[#f1ecfb]/60" style={{ left: `${pct(qStart)}%`, width: `${quarterEndPct - pct(qStart)}%` }} />
          {plan.overflowWeeks > 0 && (
            <span
              className="absolute inset-y-0 border-l-2 border-dashed border-[#e08a1e]"
              style={{ left: `${quarterEndPct}%`, right: 0, background: "repeating-linear-gradient(135deg, rgba(242,138,31,0.10) 0 6px, transparent 6px 12px)" }}
            />
          )}
          {lanes.map((lane, row) => {
            const placed = plan.tracks.find((t) => t.key === lane.key);
            const tone = EFFORT_TONE[lane.kind];
            if (!placed)
              return (
                <span
                  key={lane.key}
                  className="absolute left-2 flex h-6 items-center whitespace-nowrap rounded-md border border-dashed bg-surface/80 px-2 text-[11.5px] font-bold"
                  style={{ top: 10 + row * 32, borderColor: tone.line, color: tone.fg }}
                >
                  {lane.label} não estimado
                </span>
              );
            return (
              <span
                key={lane.key}
                className="absolute flex h-6 items-center overflow-hidden whitespace-nowrap rounded-md px-2 text-[11.5px] font-extrabold text-white shadow-[0_2px_6px_rgba(23,27,77,0.15)]"
                style={{ top: 10 + row * 32, left: `${pct(placed.start)}%`, width: `${pct(placed.end) - pct(placed.start)}%`, background: tone.solid }}
              >
                {lane.label} · {formatWeeks(placed.estimate.weeks)}
              </span>
            );
          })}
        </div>
      </div>
      {plan.end &&
        (plan.overflowWeeks > 0 ? (
          <p className="mt-3 flex items-start gap-2 rounded-xl bg-[#fff4e5] px-3 py-2 text-[12.5px] font-semibold text-[#8a4b00]">
            <AlertTriangle size={15} className="mt-px shrink-0" aria-hidden />
            Ultrapassa o {QUARTER_LABEL[quarter]} em {formatWeeks(plan.overflowWeeks)}: termina em {fmt(lastDay(plan.end))}. Considere rever o escopo ou o
            quarter.
          </p>
        ) : (
          <p className="mt-3 flex items-center gap-2 rounded-xl bg-[#e6f6ec] px-3 py-2 text-[12.5px] font-semibold text-[#1b6b3a]">
            <CheckCircle2 size={15} className="shrink-0" aria-hidden />
            Cabe no {QUARTER_LABEL[quarter]}: termina em {fmt(lastDay(plan.end))}.
          </p>
        ))}
    </section>
  );
}

/** Quem preenche cada frente, além dos editores. */
const TRACK_FILLED_BY: Record<EffortLaneKind, string> = {
  design: "Preenchido pela coordenação de design ou por editores.",
  engineering: "Preenchido por tech leads ou por editores.",
  fernando: "Preenchido por editores.",
};

/** Frente que a pessoa não pode estimar: valores atuais, sem edição. */
function ReadOnlyTrack({ kind, estimate, ownerName, noDesign }: { kind: EffortLaneKind; estimate: EffortEstimate | null; ownerName?: string; noDesign: boolean }) {
  if (!estimate) return <p className="text-[13.5px] italic text-subtle">Ainda não estimado. {TRACK_FILLED_BY[kind]}</p>;
  return (
    <div className="flex flex-col gap-2 text-[13.5px] text-muted">
      {kind !== "fernando" && (
        <p>
          <span className="font-bold text-ink">Responsável: </span>
          {ownerName ?? "a definir"}
        </p>
      )}
      <p>
        <span className="font-bold text-ink">Início: </span>
        {describeEffortStart(kind, estimate, noDesign)}
      </p>
      <p className="flex items-center gap-1.5 text-[12.5px] text-subtle">
        <Lock size={13} aria-hidden /> {TRACK_FILLED_BY[kind]}
      </p>
    </div>
  );
}

/**
 * Estimativa de esforço de uma iniciativa: Design, Engenharia (única ou, com 2+ squads de
 * engenharia, uma por squad) e, se incluído, o esforço de Fernando Rodrigues. Aberta pelo Gantt e
 * pela aba Roadmap do drawer. Editores preenchem tudo; tech leads, Engenharia; a coordenação de
 * design, Design (lib/domain/effort-access.ts).
 */
export function EffortDialog({ initiative, onClose }: { initiative: Initiative; onClose: () => void }) {
  const { data, saveEffort } = useRoadmap();
  const allowed = useEffortTracks();
  /** Frentes cuja justificativa (anexos) a pessoa altera: a do seu time. */
  const evidence = useEvidenceTracks();
  const isEditor = useIsEffortEditor();
  const confirm = useConfirm();
  const notify = useToast();
  // Todas as faixas possíveis (Fernando incluído), para o rascunho; as exibidas dependem da inclusão.
  const [allLanes] = useState(() =>
    effortLanes({ ...initiative, effort: { ...initiative.effort, fernandoEnabled: true, designSkipped: false, engineeringSkipped: false } }, data.squads),
  );
  const [initial] = useState(() => toDraft(initiative.effort, allLanes));
  const [draft, setDraft] = useState<Draft>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const canAll = EFFORT_TRACKS.every((t) => allowed.includes(t));
  const ownLabel = allowed.map((t) => EFFORT_TRACK_LABEL[t]).join(" e ");
  const fernandoFiles = evidenceOf(initiative.effortEvidence, "fernando").length;
  const fernandoOn = draft.fernando || fernandoFiles > 0;
  const designFiles = evidenceOf(initiative.effortEvidence, "design").length;
  const engineeringFiles = engineeringEvidence(initiative.effortEvidence).length;
  const lanes = allLanes.filter((l) => (l.kind !== "fernando" || fernandoOn) && !skipped(l.key, draft));
  const canUse = (key: EffortLaneKey) => canUseLane(key, allowed, isEditor);
  const canAttach = (key: EffortLaneKey) => canUseLane(key, evidence, isEditor);
  const splitSquads = engineeringSquads(initiative.platformIds, data.squads);
  const split = splitSquads.length >= 2;

  const preview = previewEffort({ ...draft, fernando: fernandoOn });
  const quarterStart = initiative.quarter ? quarterStartDate(initiative.quarter) : null;
  const designEnd = planEffort(preview, initiative.quarter).tracks.find((t) => t.key === "design")?.end;
  const personName = (id: string | null) => (id ? data.people.find((p) => p.id === id)?.name : undefined);

  const set = (key: EffortLaneKey, patch: Partial<TrackDraft>) => {
    setDraft((d) => ({ ...d, lanes: { ...d.lanes, [key]: { ...d.lanes[key], ...patch } } }));
    const prefix = `${errorPrefix(key)}.`;
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith(prefix))));
  };

  async function requestClose() {
    if (saving) return;
    if (dirty) {
      const discard = await confirm({
        title: "Descartar estimativa?",
        message: "As semanas e os responsáveis alterados não serão salvos.",
        confirmLabel: "Descartar",
        cancelLabel: "Continuar editando",
        tone: "danger",
      });
      if (!discard) return;
    }
    onClose();
  }

  async function persist(values: Record<string, unknown>, fernando: boolean, skips: Skips, message: string) {
    // Frentes fora da permissão seguem exatamente como estão salvas.
    const keys = new Set<EffortLaneKey>([...allLanes.map((l) => l.key), ...estimateKeys(initiative.effort)]);
    const merged: Record<string, unknown> = {};
    for (const key of keys) merged[key] = canUse(key) ? (values[key] ?? null) : estimateOf(initiative.effort, key);
    const payload = assemble(merged, isEditor ? fernando : initiative.effort.fernandoEnabled, {
      noDesign: canUse("design") ? skips.noDesign : initiative.effort.designSkipped,
      noEngineering: canUse("engineering") ? skips.noEngineering : initiative.effort.engineeringSkipped,
    });
    const parsed = initiativeEffortSchema.safeParse(payload);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      notify("error", "Revise os campos destacados.");
      return;
    }
    setSaving(true);
    try {
      await saveEffort(initiative.id, parsed.data);
      notify("success", message);
      onClose();
    } catch (error) {
      if (error instanceof ApiError) {
        setErrors(error.fields);
        notify("error", error.message);
      } else {
        notify("error", "Não foi possível salvar a estimativa.");
      }
    } finally {
      setSaving(false);
    }
  }

  async function clear() {
    const ok = await confirm({
      title: canAll ? "Limpar estimativa?" : `Limpar estimativa de ${ownLabel}?`,
      message: `As semanas de ${canAll ? "todas as frentes" : ownLabel} desta iniciativa saem do roadmap. A mudança fica registrada no histórico.`,
      confirmLabel: "Limpar estimativa",
      tone: "danger",
    });
    if (ok) await persist({}, fernandoOn, draft, "Estimativa de esforço removida.");
  }

  async function removeFernando() {
    const has = !!draft.lanes.fernando?.weeks.trim();
    if (has) {
      const ok = await confirm({
        title: `Retirar o esforço de ${FERNANDO_NAME}?`,
        message: "As semanas informadas saem da estimativa quando você salvar.",
        confirmLabel: "Retirar",
        tone: "danger",
      });
      if (!ok) return;
    }
    setDraft((d) => ({ ...d, fernando: false, lanes: { ...d.lanes, fernando: { weeks: "", startMode: "auto", startDate: "", ownerId: "" } } }));
  }

  const card = (lane: EffortLane) => {
    const key = lane.key;
    const saved = estimateOf(initiative.effort, key);
    const fernandoAction =
      lane.kind === "fernando" && isEditor ? (
        <button
          type="button"
          onClick={() => void removeFernando()}
          disabled={fernandoFiles > 0}
          title={fernandoFiles > 0 ? "Remova os anexos da justificativa antes de retirar este esforço." : `Retirar o esforço de ${FERNANDO_NAME}`}
          aria-label={`Retirar o esforço de ${FERNANDO_NAME}`}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#00665E] hover:bg-white/70 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <X size={16} />
        </button>
      ) : undefined;
    if (!canUse(key)) {
      return (
        <TrackCard
          key={key}
          lane={lane}
          weeks={saved?.weeks ?? null}
          subtitle={canAttach(key) ? "Você anexa a justificativa desta frente" : "Somente leitura para o seu perfil"}
        >
          <ReadOnlyTrack kind={lane.kind} estimate={saved} ownerName={personName(saved?.ownerId ?? null)} noDesign={draft.noDesign} />
          <EffortJustification initiative={initiative} lane={lane} readOnly={!canAttach(key)} />
        </TrackCard>
      );
    }
    const value = draft.lanes[key];
    const ownerId = value.ownerId;
    const missingOwner = !!ownerId && !data.people.some((p) => p.id === ownerId);
    // Só pessoas dos squads das plataformas da iniciativa (na engenharia dividida, do próprio squad) e o responsável atual.
    const pool = lane.squadId ? squadOwners(data.people, data.squads, lane.squadId) : eligibleOwners(data.people, data.squads, initiative.platformIds);
    const inSquads = new Set(pool.map((p) => p.id));
    const discipline = lane.kind === "fernando" ? null : EFFORT_TRACK_DISCIPLINE[lane.kind];
    const candidates = data.people
      .filter((p) => (p.discipline === discipline && inSquads.has(p.id)) || p.id === ownerId)
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    const afterDesign = lane.kind === "engineering" && !draft.noDesign;
    const autoLabel = afterDesign
      ? `Logo após o design${designEnd ? ` (${fmt(designEnd)})` : ""}`
      : `No início do quarter${quarterStart ? ` (${fmt(quarterStart)})` : ""}`;
    const error = (field: string) => errors[`${errorPrefix(key)}.${field}`];
    return (
      <TrackCard key={key} lane={lane} weeks={estimateOf(preview, key)?.weeks ?? null} action={fernandoAction}>
        <WeeksInput label={lane.label} value={value.weeks} onChange={(weeks) => set(key, { weeks })} error={error("weeks")} />
        {discipline && (
          <SelectField
            label="Responsável"
            value={missingOwner ? "" : ownerId}
            onChange={(e) => set(key, { ownerId: e.target.value })}
            error={error("ownerId")}
            hint={
              missingOwner
                ? "O responsável anterior não está mais no organograma."
                : candidates.length
                  ? undefined
                  : lane.squadId
                    ? `Nenhum colaborador com a função ${EFFORT_TRACK_LABEL[lane.kind as "engineering"]} neste squad.`
                    : `Nenhum colaborador com a função ${EFFORT_TRACK_LABEL[lane.kind as "design" | "engineering"]} nos squads das plataformas desta iniciativa.`
            }
          >
            <option value="">A definir</option>
            {candidates.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </SelectField>
        )}
        <SelectField label="Início" value={value.startMode} onChange={(e) => set(key, { startMode: e.target.value as TrackDraft["startMode"] })}>
          <option value="auto">{autoLabel}</option>
          {(afterDesign || value.startMode === "parallel") && <option value="parallel">Junto com o design (em paralelo)</option>}
          <option value="date">Em uma data específica</option>
        </SelectField>
        {value.startMode === "date" && (
          <Field label="Data de início" required error={error("startDate")}>
            {({ id, describedBy, invalid }) => (
              <input
                id={id}
                type="date"
                aria-describedby={describedBy}
                aria-invalid={invalid}
                aria-required
                value={value.startDate}
                onChange={(e) => set(key, { startDate: e.target.value })}
                className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14.5px] text-ink hover:border-line-strong focus:border-violet focus:outline-none focus:ring-4 focus:ring-[#6045d8]/12 aria-[invalid=true]:border-[#c42b3a]"
              />
            )}
          </Field>
        )}
        <EffortJustification initiative={initiative} lane={lane} readOnly={!canAttach(key)} />
      </TrackCard>
    );
  };

  const planned = initiative.quarter ? ` — planejada para o ${QUARTER_LABEL[initiative.quarter]}` : "";
  const ownHasValue = estimateKeys(initiative.effort).some((k) => canUse(k));
  const squadNames = splitSquads.map((s) => s.name);
  const squadList = squadNames.length > 1 ? `${squadNames.slice(0, -1).join(", ")} e ${squadNames[squadNames.length - 1]}` : squadNames[0];

  return (
    <Modal
      open
      onClose={requestClose}
      size="lg"
      title="Esforço estimado"
      description={
        canAll
          ? `${initiative.id} · ${initiative.title}${planned}. Cada responsável informa quantas semanas sua frente deve levar.`
          : allowed.length
            ? `${initiative.id} · ${initiative.title}${planned}. Você estima a frente de ${ownLabel}.`
            : `${initiative.id} · ${initiative.title}${planned}. Você anexa os documentos de justificativa de ${evidence.map((t) => EFFORT_TRACK_LABEL[t]).join(" e ")}.`
      }
      footer={
        !allowed.length ? (
          <Button variant="primary" onClick={onClose}>
            Fechar
          </Button>
        ) : (
        <>
          {ownHasValue && (
            <Button variant="ghost" className="sm:mr-auto" onClick={clear} disabled={saving}>
              {canAll ? "Limpar estimativa" : `Limpar ${ownLabel}`}
            </Button>
          )}
          <Button variant="ghost" onClick={requestClose} disabled={saving}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            icon={<CheckCircle2 size={16} />}
            loading={saving}
            disabled={!dirty}
            onClick={() => persist(draftValues(draft), fernandoOn, draft, "Estimativa de esforço salva.")}
          >
            Salvar estimativa
          </Button>
        </>
        )
      }
    >
      <div className="flex flex-col gap-4">
        {split && !draft.noEngineering && (
          <p className="flex items-start gap-2 rounded-xl bg-[#e6eefd] px-4 py-3 text-[13px] leading-relaxed text-[#1d4fb8]">
            <Code2 size={16} className="mt-0.5 shrink-0" aria-hidden />
            <span>
              A engenharia desta iniciativa é dividida entre {squadNames.length} squads ({squadList}): cada squad informa o seu esforço e a sua
              justificativa.
            </span>
          </p>
        )}
        <div className="flex flex-col gap-3 sm:flex-row sm:gap-6">
          {canUse("design") ? (
            <Checkbox
              label="Não precisa de design"
              hint={
                designFiles > 0 && !draft.noDesign
                  ? "Remova os anexos da justificativa de Design antes de marcar."
                  : "A frente de Design sai da estimativa e do Gantt; a engenharia começa no início do quarter."
              }
              checked={draft.noDesign}
              disabled={designFiles > 0 && !draft.noDesign}
              onChange={(noDesign) => {
                setDraft((d) => ({ ...d, noDesign }));
                setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith("design."))));
              }}
            />
          ) : (
            draft.noDesign && <p className="text-[13px] font-semibold text-muted">Esta iniciativa não precisa de design.</p>
          )}
          {canUse("engineering") ? (
            <Checkbox
              label="Não precisa de engenharia"
              hint={
                engineeringFiles > 0 && !draft.noEngineering
                  ? "Remova os anexos da justificativa de Engenharia antes de marcar."
                  : `A frente de Engenharia${split ? " (de todos os squads)" : ""} sai da estimativa e do Gantt.`
              }
              checked={draft.noEngineering}
              disabled={engineeringFiles > 0 && !draft.noEngineering}
              onChange={(noEngineering) => {
                setDraft((d) => ({ ...d, noEngineering }));
                setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith("engineering.") && !k.startsWith("squads."))));
              }}
            />
          ) : (
            draft.noEngineering && <p className="text-[13px] font-semibold text-muted">Esta iniciativa não precisa de engenharia.</p>
          )}
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">{lanes.map(card)}</div>
        {isEditor && !fernandoOn && (
          <button
            type="button"
            onClick={() => setDraft((d) => ({ ...d, fernando: true }))}
            className="flex items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[#8FD3CB] bg-[#f5fbfa] px-4 py-3 text-[14px] font-bold text-[#00665E] transition-colors hover:bg-[#e3f6f3]"
          >
            <Plus size={16} aria-hidden /> Adicionar esforço {FERNANDO_NAME}
          </button>
        )}
        <EffortPreview effort={preview} initiative={initiative} lanes={lanes} />
      </div>
    </Modal>
  );
}
