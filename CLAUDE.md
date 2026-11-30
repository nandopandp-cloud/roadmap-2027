# CLAUDE.md — Jovens Gênios Roadmap 2027

Instruções permanentes para trabalhar neste repositório. Leia o [README](README.md) para arquitetura e execução.

## Produto

- Ferramenta interna de **gestão estratégica de iniciativas**, documentação e roadmap. Não é gestão de projetos: não adicionar sprints, tarefas, kanban de execução ou dashboards de gráficos.
- Toda a interface é em **português brasileiro**.
- A sidebar tem **exatamente quatro** itens: Contexto, Iniciativas, Roadmap, Times & Squads. Não adicionar outros itens de primeiro nível; PRDs, protótipos e plataformas ficam vinculados às iniciativas ou ao contexto.
- **Times & Squads** (`/times`) é o organograma: colaboradores (`people`) e squads (`squads`). Detalhes do colaborador abrem no painel lateral (`?colaborador=<id>`); a aba fica em `?visao=`. Iniciativas relacionadas são sempre derivadas (plataformas dos squads e campo "responsável"); não cadastrar pessoas fictícias.
- Detalhes de iniciativa abrem no **drawer lateral sobreposto** com camada escura (`?iniciativa=<id>&aba=<aba>`), nunca em página própria. `/iniciativas/<id>` apenas redireciona.
- A referência visual aprovada é o layout com hero ilustrado, abas de status, cards com progresso e drawer com cabeçalho ilustrado. Mudanças visuais devem preservar essa composição.
- Progresso é sempre derivado das etapas (`lib/domain/progress.ts`); nunca aceitar percentual digitado.
- Nunca inventar métricas, metas, valores de referência, evidências ou compromissos. Hipóteses devem ser apresentadas como hipóteses. Campos ausentes recebem estados vazios explícitos.
- Não criar links fictícios nem mensagens de sucesso para arquivos inexistentes. Use `useArtifactStatus` para verificar arquivos.
- O Roadmap tem seletor de ano (`?ano=2026`). O **Roadmap 2026** nasceu da planilha do time (`data/seed/roadmap-2026.ts`, tabela `roadmap_2026`) e é **sincronizado com ela** (planilha → app, só o que mudou desde a última leitura; a planilha só é lida quando avisa que mudou — Apps Script `scripts/planilha-roadmap-2026.gs` → `POST /api/roadmap/2026/sincronizar` com `ROADMAP_SYNC_SECRET`, rota pública autenticada pelo segredo; não voltar a ler a planilha periodicamente; `lib/services/roadmap-2026-sync.ts`, estado em `roadmap_meta.roadmap_2026_sync`) e é editado no app: status calculado (`effectiveStatus`), semanas de cada fase (arrastar/redimensionar no Gantt ou pela janela), dados e remoção. Não gera iniciativas `JG-2027-NNN` e não tem criação de itens novos. Quem altera: Head de Produto, Head de Engenharia, tech leads e coordenação de design, pelo cargo em Times & Squads (`canPlanRoadmap2026For`); o perfil de editor sozinho não basta. Responsáveis (`owners`) são colaboradores de Times & Squads por frente (Design, Engenharia, QA), nunca texto livre, e só do squad da plataforma da iniciativa com a função da frente (`ownerCandidates`/`eligibleOwners`; vale também para o responsável pelo esforço do 2027; quem não tem squad aparece em todas); os textos da planilha (`design`, `engineering`, `qa`) ficam só como referência. Não há campo de onda. Andamento por frente em `trackStatus` (Design, Engenharia e QA): Não iniciado, Em andamento, Concluído e, **só em Engenharia**, Change request (texto "Change request" na coluna de Engenharia da planilha; conta como frente começada, não concluída; `TRACK_STATUSES_OF`); Design e/ou QA podem não se aplicar (`skippedTracks`: sem responsáveis, fora da conclusão; Engenharia é obrigatória). O status não é escolhido à mão: Concluída só quando todas as frentes envolvidas (com responsável ou já começadas) estão concluídas; senão Atrasada (fim projetado vencido), Em andamento (alguma frente começou) ou Planejada (`effectiveStatus`/`isDone`/`statusReason`). O campo `status` gravado só vale para itens sem nenhuma frente envolvida (situação da importação). A ordem do Gantt é a ordem da lista `roadmap2026`, alterada dentro do squad. Cada alteração entra no histórico do item.
- **Autoria**: quem criou/alterou iniciativas, documentos, versões e entradas de histórico é sempre gravado pelo servidor a partir do `viewer` (`actorOf`, `historyEntry(…, by)`); nunca aceitar autoria enviada pelo cliente nem presumir autor de registros antigos. Serviços que alteram iniciativas recebem o `viewer` da rota.
- **Criador e colaboradores**: `creatorId` (iniciativa) e `authorId`/`collaboratorIds` (documentos e protótipos) são ids de colaboradores de Times & Squads, escolhidos no formulário e validados no servidor (`assertReferences`); são diferentes da autoria do registro (`createdBy`). Não aceitar nomes em texto livre.
- **Revisão de PRDs e alertas**: PRD de quem não está em `PRD_REVIEWER_EMAILS` entra em revisão e só quem revisa aprova (`reviewedStatus`); alterações dessas pessoas em iniciativas e PRDs disparam `alertChange` (e-mail via Resend, depois da resposta). Novas ações de alteração de iniciativa/PRD devem seguir as duas regras.
- Iniciativas transversais (2+ plataformas) são **um único registro**; marcos em outros quarters aparecem no roadmap ligados ao mesmo ID.
- **Esforço estimado** (Gantt 2027 e aba Roadmap) é organizado em faixas (`effortLanes`, `lib/domain/effort.ts`): Design; Engenharia única ou, quando a iniciativa envolve 2+ squads de engenharia (squads das plataformas dela, sempre derivados), uma faixa por squad (`effort.squads`, `effortEvidence.squads`), cada uma com semanas, responsável do próprio squad e justificativa; e o **esforço de Fernando Rodrigues**, opcional por iniciativa (`fernandoEnabled`/`fernando`), incluído, estimado e justificado só por editores (`canUseLane`). Faixas de squad seguem a permissão de Engenharia. Com a engenharia dividida, a Engenharia única não aparece nem conta (`effectiveEffort`) e sai ao salvar. "Não precisa de design" (`effort.designSkipped`, marcado por quem estima Design) tira a faixa de Design da estimativa, do Gantt e do drawer; a engenharia passa a começar no início do quarter. Da mesma forma, "Não precisa de engenharia" (`effort.engineeringSkipped`, marcado por quem estima Engenharia) tira a Engenharia única e as faixas de todos os squads. As duas opções ficam bloqueadas enquanto houver anexos de justificativa na frente.

## Identidade visual

- Logo oficial: `public/brand/jovens-genios-horizontal.png` (componente `BrandLogo`). Não redesenhar, não substituir por texto/iniciais. `app/icon.png` é um recorte do mesmo arquivo.
- Tokens em `app/globals.css` (`@theme`): `navy`, `brand`, `violet`, `blue`, `teal`, `action` (turquesa com contraste AA — use para ações primárias), `ink`, `muted`, `line`, `canvas`, `surface`.
- Badges usam tons suaves de `lib/client/tones.ts`; não usar cores fortes fora desses tons.
- Ilustrações: mapa `ILLUSTRATION_SRC` (lib/domain/labels.ts) → arquivos em `public/illustrations/`. As JPGs vêm da arte oficial do Exploradores; os SVGs (astronauta, cenário do hero) seguem o mesmo estilo.
- Ao mudar o formato dos dados persistidos, incremente `SCHEMA_VERSION` e escreva a migração em `lib/repositories/migrations.ts`.
- Fonte: Nunito (via `next/font`).

## Convenções de código

- TypeScript estrito. Rodar `npm run typecheck` e `npm run build` antes de concluir.
- **Validação**: todo formato de dado nasce em `lib/validation/schemas.ts`; tipos são `z.infer` em `lib/domain/types.ts`. Não duplicar regras em componentes.
- **Camadas**: componentes → `lib/client/api.ts` → `app/api/**/route.ts` (finas, usam `handle()`) → `lib/services/*` (regras) → `lib/repositories/*` (persistência). Componentes nunca acessam o repositório ou o sistema de arquivos.
- Erros de regra de negócio: lançar `DomainError(status, mensagem, campos?)`; as rotas convertem para JSON `{ error, fields }`.
- Feedback ao usuário: `useToast()` para sucesso/erro e `useConfirm()` para ações destrutivas e descarte de alterações. Nunca `alert()`/`confirm()`.
- Componentes reutilizáveis em `components/ui/` (Button, Badge, Field, Modal, EmptyState…). Reutilize antes de criar novos.
- Acessibilidade: rótulos em todos os campos (`Field`), foco visível, `aria-*` em abas/menus/diálogos, navegação por teclado (Esc fecha camadas, setas nas abas).
- Não adicionar dependências sem necessidade clara.

## Iniciativas e arquivos

- IDs `JG-2027-NNN`, gerados no servidor. Nunca reutilizar ou renumerar.
- Pasta de artefatos: `initiatives/<ID>-<slug>/` (campo `repoFolder`, estável). Conteúdo:
  - `initiative.md` — narrativa/contexto;
  - `prd.md` — especificação (preservar o texto original fornecido pelo time; não resumir);
  - `decisions.md` — decisões com situação (Proposta/Aprovada) e justificativa;
  - `prototype/index.html` — protótipo navegável autocontido.
- Caminhos de artefatos são sempre relativos à raiz, começam com `initiatives/` e são validados por `isSafeRepoPath`.
- Protótipos são servidos por `/prototipos/...` com CSP `sandbox`; o iframe não pode receber `allow-same-origin`.
- Dados iniciais ficam em `data/seed/`. Em produção os dados vivem no Postgres (Neon "Roadmap-JG", variável `DATABASE_URL`/`POSTGRES_URL`); no desenvolvimento sem banco, em `data/local/db.json` (gitignored; `npm run db:reset` recria a partir do seed).
- Conteúdo de documentos editados pela interface fica na tabela `documents`; os `.md` do repositório são só a versão inicial.

## Critérios de qualidade

- Sem botões decorativos: toda ação tem comportamento real ou é removida.
- Estados de carregamento, vazio e erro em toda lista/painel que dependa de dados.
- Alterações relevantes de planejamento devem gerar entrada de histórico (`lib/services/history.ts`).
- Testar em 1536px (drawer lado a lado), 1024px (drawer sobreposto) e 390px (drawer em tela cheia).
- Acesso só por Google SSO do domínio `jovensgenios.com` (`proxy.ts`, `lib/auth/`). Permissão por colaborador em Times & Squads (`person.access`: Administração, Edição, Consulta; `lib/domain/access.ts`), lida do cadastro a cada requisição (`getViewer`); só administradores alteram (`useIsAdmin()` na interface, `assertAdmin` no `org-service`) e sempre sobra um administrador cadastrado. `FOUNDING_ADMIN_EMAILS` (`lib/auth/config.ts`) é só a origem/rede de segurança, não a lista de editores. Toda ação de alteração na interface deve ser escondida com `useCanEdit()`; toda rota que altera dados usa `handleEdit()` (o proxy não confere perfil). Ver README → Segurança.
