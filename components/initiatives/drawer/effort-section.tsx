"use client";

import { AlertTriangle, CheckCircle2, Paperclip, Pencil, Timer } from "lucide-react";
import { useState } from "react";
import { DrawerSection, Prose } from "@/components/initiatives/drawer/parts";
import { EFFORT_KIND_ICON, EffortDialog } from "@/components/roadmap/effort-dialog";
import { JustificationChips } from "@/components/roadmap/effort-justification";
import { Button } from "@/components/ui/button";
import { useEffortTracks, useEvidenceTracks, useRoadmap } from "@/lib/client/store";
import { EFFORT_TONE } from "@/lib/client/tones";
import { describeEffortStart, effectiveEffort, effortLanes, estimateOf, evidenceOf, formatWeeks, lastDay, planEffort } from "@/lib/domain/effort";
import { QUARTER_LABEL } from "@/lib/domain/labels";
import type { Initiative } from "@/lib/domain/types";

const fmt = (iso: string) => iso.split("-").reverse().join("/");

/** Aba Roadmap: semanas de Design, Engenharia (única ou por squad) e Fernando Rodrigues, com responsáveis e se cabem no quarter. */
export function EffortSection({ initiative: i }: { initiative: Initiative }) {
  const { data } = useRoadmap();
  const canEstimate = useEffortTracks().length > 0;
  // Os times de design e engenharia anexam a justificativa da sua frente, mesmo sem estimar.
  const canAttach = useEvidenceTracks().length > 0;
  const canEdit = canEstimate || canAttach;
  const [editing, setEditing] = useState(false);
  const plan = planEffort(effectiveEffort(i, data.squads), i.quarter);
  const lanes = effortLanes(i, data.squads);
  const any = i.effort.designSkipped || i.effort.engineeringSkipped || lanes.some((l) => estimateOf(i.effort, l.key) || evidenceOf(i.effortEvidence, l.key).length > 0);
  const ownerName = (id: string | null) => (id ? data.people.find((p) => p.id === id)?.name : undefined);

  return (
    <DrawerSection
      icon={Timer}
      color="#C2307F"
      title="Esforço estimado"
      action={
        canEdit && (
          <Button size="sm" variant="ghost" icon={canEstimate ? <Pencil size={14} /> : <Paperclip size={14} />} onClick={() => setEditing(true)}>
            {canEstimate ? (any ? "Editar" : "Estimar") : "Anexar justificativa"}
          </Button>
        )
      }
    >
      {!any ? (
        <Prose
          empty={
            canEstimate
              ? "Ainda sem estimativa. Os responsáveis de design e de engenharia informam aqui (ou no Gantt) quantas semanas cada frente deve levar."
              : canAttach
                ? "Ainda sem estimativa. Você pode anexar os documentos de justificativa do seu time."
                : "Ainda sem estimativa de design e engenharia."
          }
        />
      ) : (
        <>
          {(i.effort.designSkipped || i.effort.engineeringSkipped) && (
            <p className="mb-2 text-[13px] font-semibold text-muted">
              {i.effort.designSkipped && i.effort.engineeringSkipped
                ? "Não precisa de design nem de engenharia."
                : i.effort.designSkipped
                  ? "Não precisa de design."
                  : "Não precisa de engenharia."}
            </p>
          )}
          <ul className="mt-1 flex flex-col gap-2.5">
            {lanes.map((lane) => {
              const estimate = estimateOf(i.effort, lane.key);
              const files = evidenceOf(i.effortEvidence, lane.key);
              const tone = EFFORT_TONE[lane.kind];
              const Icon = EFFORT_KIND_ICON[lane.kind];
              const placed = plan.tracks.find((t) => t.key === lane.key);
              const owner = estimate ? ownerName(estimate.ownerId) : undefined;
              return (
                <li key={lane.key} className="flex items-start gap-3 rounded-xl border border-line px-3 py-2.5">
                  <span
                    className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                    style={estimate ? { background: tone.solid, color: "#fff" } : { background: tone.soft, color: tone.fg }}
                    aria-hidden
                  >
                    <Icon size={15} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="text-[14px] font-extrabold text-navy">{lane.label}</span>
                      <span className="text-[14px] font-extrabold" style={{ color: estimate ? tone.fg : undefined }}>
                        {estimate ? formatWeeks(estimate.weeks) : <span className="font-semibold italic text-subtle">Não estimado</span>}
                      </span>
                    </span>
                    {estimate && (
                      <span className="mt-0.5 block text-[12.5px] leading-relaxed text-muted">
                        {lane.kind !== "fernando" && (owner ? `Responsável: ${owner} · ` : "Responsável a definir · ")}
                        {placed ? `${fmt(placed.start)} a ${fmt(lastDay(placed.end))}` : `começa ${describeEffortStart(lane.kind, estimate, i.effort.designSkipped)}`}
                      </span>
                    )}
                    {(estimate || files.length > 0) && <JustificationChips items={files} />}
                  </span>
                </li>
              );
            })}
          </ul>
          {i.quarter && plan.end ? (
            plan.overflowWeeks > 0 ? (
              <p className="mt-3 flex gap-2 rounded-xl bg-[#fff4e5] px-3 py-2 text-[13px] font-semibold text-[#8a4b00]">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
                Ultrapassa o {QUARTER_LABEL[i.quarter]} em {formatWeeks(plan.overflowWeeks)} (termina em {fmt(lastDay(plan.end))}).
              </p>
            ) : (
              <p className="mt-3 flex gap-2 rounded-xl bg-[#e6f6ec] px-3 py-2 text-[13px] font-semibold text-[#1b6b3a]">
                <CheckCircle2 size={16} className="mt-0.5 shrink-0" aria-hidden />
                Cabe no {QUARTER_LABEL[i.quarter]} (termina em {fmt(lastDay(plan.end))}).
              </p>
            )
          ) : (
            !i.quarter && (
              <p className="mt-3 text-[13px] text-muted">Sem quarter definido: só frentes com data de início aparecem no Gantt.</p>
            )
          )}
        </>
      )}
      {editing && <EffortDialog initiative={i} onClose={() => setEditing(false)} />}
    </DrawerSection>
  );
}
