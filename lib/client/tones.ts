import type { Situation2026, Status2026, Work2026 } from "@/lib/domain/roadmap-2026";
import type { AccessLevel, Discipline, InitiativeStatus, PlatformAccent, Priority, ProblemValidation, Roadmap2026Phase } from "@/lib/domain/types";

/** Tons discretos (fundo suave, texto com contraste AA, ponto de cor). */
export interface Tone {
  bg: string;
  fg: string;
  dot: string;
}

export const STATUS_TONE: Record<InitiativeStatus, Tone> = {
  ideia: { bg: "#F1F3F8", fg: "#4B5577", dot: "#8792B0" },
  discovery: { bg: "#EAF1FE", fg: "#1F55C4", dot: "#2868E8" },
  definicao: { bg: "#E3F6F3", fg: "#00665E", dot: "#00A99D" },
  planejada: { bg: "#F1ECFB", fg: "#4A2D91", dot: "#6045D8" },
  andamento: { bg: "#FFF2E5", fg: "#934400", dot: "#F28A1F" },
  validacao: { bg: "#FFF8DB", fg: "#735600", dot: "#E0A800" },
  concluida: { bg: "#E6F6EC", fg: "#1B6B3A", dot: "#22A05A" },
  pausada: { bg: "#F3F1EE", fg: "#665947", dot: "#A8987F" },
  cancelada: { bg: "#FDECEC", fg: "#A1262B", dot: "#E25858" },
};

export const PRIORITY_TONE: Record<Priority, Tone> = {
  alta: { bg: "#FDEDEF", fg: "#A1262B", dot: "#E25858" },
  media: { bg: "#FFF4E3", fg: "#8A4B00", dot: "#F2A23A" },
  baixa: { bg: "#EEF2F8", fg: "#4B5577", dot: "#8792B0" },
};

export const VALIDATION_TONE: Record<ProblemValidation, Tone> = {
  confirmado: { bg: "#E6F6EC", fg: "#1B6B3A", dot: "#22A05A" },
  em_validacao: { bg: "#EAF1FE", fg: "#1F55C4", dot: "#2868E8" },
  hipotese: { bg: "#FFF8DB", fg: "#735600", dot: "#E0A800" },
};

export interface AccentTone {
  soft: string;
  fg: string;
  solid: string;
}

export const ACCENT_TONE: Record<PlatformAccent, AccentTone> = {
  blue: { soft: "#EAF1FE", fg: "#1F55C4", solid: "#2868E8" },
  purple: { soft: "#F1ECFB", fg: "#5938A6", solid: "#7B4FE3" },
  teal: { soft: "#E3F6F3", fg: "#00665E", solid: "#00A99D" },
  orange: { soft: "#FFF1E6", fg: "#934400", solid: "#F28A1F" },
  pink: { soft: "#FDEBF3", fg: "#A3245F", solid: "#E0508F" },
  indigo: { soft: "#ECEEFD", fg: "#3B3FB0", solid: "#5B5FE0" },
  green: { soft: "#E8F6E9", fg: "#24692C", solid: "#3DA94A" },
  red: { soft: "#FDECEC", fg: "#A42828", solid: "#E04848" },
  yellow: { soft: "#FFF7DB", fg: "#7A5A00", solid: "#E5A800" },
  cyan: { soft: "#E3F5FB", fg: "#0B6382", solid: "#1DA2D0" },
  brown: { soft: "#F5EEE8", fg: "#6E4527", solid: "#A0683F" },
  slate: { soft: "#EEF0F4", fg: "#3E4757", solid: "#64708A" },
};

/** Nome em português de cada cor de plataforma/squad (rótulos acessíveis dos seletores). */
export const ACCENT_LABEL: Record<PlatformAccent, string> = {
  blue: "Azul",
  purple: "Roxo",
  teal: "Turquesa",
  orange: "Laranja",
  pink: "Rosa",
  indigo: "Índigo",
  green: "Verde",
  red: "Vermelho",
  yellow: "Amarelo",
  cyan: "Ciano",
  brown: "Marrom",
  slate: "Cinza-azulado",
};

export const TRANSVERSAL_TONE: Tone = { bg: "#E3F6F3", fg: "#00665E", dot: "#00A99D" };
/** Iniciativa "em breve" (sinalizada, cadastro incompleto). */
export const UPCOMING_TONE: Tone = { bg: "#FFF1F8", fg: "#9C1F62", dot: "#E0559E" };
export const QUARTER_TONE: Tone = { bg: "#EFEBFC", fg: "#4A2D91", dot: "#6045D8" };

/** Permissão na plataforma (Times & Squads): Administração, Edição, Consulta. */
export const ACCESS_TONE: Record<AccessLevel, Tone> = {
  admin: { bg: "#EFEBFC", fg: "#4A2D91", dot: "#6045D8" },
  editor: { bg: "#E3F6F3", fg: "#00665E", dot: "#00A99D" },
  consulta: { bg: "#EEF0F5", fg: "#4A557F", dot: "#8A93B2" },
};

/** Funções no squad: tons suaves distintos entre si. */
export const DISCIPLINE_TONE: Record<Discipline, Tone> = {
  produto: { bg: "#EFEBFC", fg: "#4A2D91", dot: "#6045D8" },
  design: { bg: "#FCE9F3", fg: "#9B1F5F", dot: "#D63B8A" },
  engenharia: { bg: "#E6EEFD", fg: "#1D4FB8", dot: "#2868E8" },
  qa: { bg: "#E3F6F3", fg: "#00665E", dot: "#00A99D" },
};

/**
 * Esforço estimado no Gantt: mesmas cores de Design e Engenharia do organograma, em versão
 * sólida (texto branco, contraste AA) para não se confundir com a barra suave do status.
 */
export const EFFORT_TONE = {
  design: { soft: "#FCE9F3", fg: "#9B1F5F", solid: "#C2307F", line: "#E7A3C6" },
  engineering: { soft: "#E6EEFD", fg: "#1D4FB8", solid: "#2160D9", line: "#A6C0F2" },
  fernando: { soft: "#E3F6F3", fg: "#00665E", solid: "#00796F", line: "#8FD3CB" },
} as const;

/**
 * Fases do Roadmap 2026 no Gantt: Design e Engenharia com as cores do esforço; as demais
 * seguem os tons de status. Sólidos com texto branco (contraste AA).
 */
export const PHASE_2026_TONE: Record<Roadmap2026Phase, { soft: string; fg: string; solid: string }> = {
  design: { soft: EFFORT_TONE.design.soft, fg: EFFORT_TONE.design.fg, solid: EFFORT_TONE.design.solid },
  engenharia: { soft: EFFORT_TONE.engineering.soft, fg: EFFORT_TONE.engineering.fg, solid: EFFORT_TONE.engineering.solid },
  andamento: { soft: "#FFF2E5", fg: "#934400", solid: "#B35C00" },
  concluido: { soft: "#E6F6EC", fg: "#1B6B3A", solid: "#1E8A4C" },
  revisao: { soft: "#FDECEC", fg: "#A1262B", solid: "#C9363B" },
  indefinido: { soft: "#EEF0F4", fg: "#3E4757", solid: "#64708A" },
};

export const SITUATION_2026_TONE: Record<Situation2026, Tone> = {
  concluido: STATUS_TONE.concluida,
  revisao: { bg: "#FDECEC", fg: "#A1262B", dot: "#E25858" },
  andamento: STATUS_TONE.andamento,
  projetado: STATUS_TONE.planejada,
  sem_semanas: { bg: "#F4F6FA", fg: "#5F6C8F", dot: "#B4BCD3" },
};

export const STATUS_2026_TONE: Record<Status2026, Tone> = {
  planejada: STATUS_TONE.planejada,
  andamento: STATUS_TONE.andamento,
  qa: { bg: "#E3F6F3", fg: "#00665E", dot: "#00A99D" },
  atrasada: { bg: "#FDECEC", fg: "#A1262B", dot: "#E25858" },
  concluida: STATUS_TONE.concluida,
};

/** Tipo de trabalho das barras do Roadmap 2026 (sólidos com texto branco, contraste AA). */
export const WORK_2026_TONE: Record<Work2026, { soft: string; fg: string; solid: string }> = {
  design: PHASE_2026_TONE.design,
  engenharia: PHASE_2026_TONE.engenharia,
  qa: { soft: "#E3F6F3", fg: "#00665E", solid: "#0B776F" },
  indefinido: PHASE_2026_TONE.indefinido,
};
