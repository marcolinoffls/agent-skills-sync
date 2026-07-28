<!--
What it does: Introduces the CLI, its safety model, supported sources, and public workflows.
Where used: npm and GitHub project landing page for Brazilian Portuguese readers.
Connections: README.md, SECURITY.md, CONTRIBUTING.md, and the CLI command surface.
Tables: None.
Date: 2026-07-27.
-->

# agent-skills-sync

Distribua com segurança skills prefixadas de fontes compartilhadas para vários agentes locais de IA.

[Read in English](README.md)

O `agent-skills-sync` mantém uma lista declarativa de fontes, detecta diretórios padrão de skills,
aceita caminhos especiais configurados explicitamente e registra exatamente quais entradas de
destino criou. Toda alteração nos destinos é visualizada antes de ser aplicada.

> **A instalação é passiva.** Instalar o pacote não procura agentes, não cria entradas nos destinos, não atualiza
> fontes e não sincroniza skills. Execute `sync` somente depois de revisar `plan`.

## Por que este projeto existe

Instalar manualmente a mesma coleção de skills em vários agentes cria três problemas recorrentes:

- nomes vindos de repositórios diferentes podem colidir;
- é fácil esquecer agentes instalados recentemente; e
- uma limpeza pode apagar por engano skills criadas manualmente pelo usuário.

Esta CLI resolve esses problemas com prefixos estáveis por fonte, descoberta repetível de agentes e
um manifesto de propriedade que separa entradas gerenciadas do conteúdo pertencente ao usuário.

## Requisitos

- Node.js 22 ou mais recente;
- npm, para a instalação pelo npm; e
- acesso aos diretórios locais de fontes e de skills dos agentes que você configurar.

A CLI usa módulos ECMAScript e não possui dependências de runtime.

## Instalação

Pelo registro npm, depois que o pacote for publicado:

```console
npm install --global --foreground-scripts agent-skills-sync
```

Diretamente deste repositório no GitHub (disponível assim que ele estiver público):

```console
npm install --global --foreground-scripts github:marcolinoffls/agent-skills-sync
```

Também é possível usar o pacote npm sem manter uma instalação global:

```console
npx --yes agent-skills-sync doctor
```

Todo método de instalação apenas disponibiliza a CLI. Nenhum deles executa `init`, `update` ou
`sync` por você. O npm também imprime um handoff passivo para o agente que fez a instalação: ele
deve ler a orientação de onboarding incluída e perguntar se o usuário quer ativação global. A
mensagem não procura agentes, não grava metadados e não ativa o onboarding sozinha. A flag
`--foreground-scripts` é necessária porque o npm normalmente oculta a saída do ciclo de instalação.
Se essa saída não estiver disponível, execute `agent-skills-sync onboarding --format prompt` após instalar.

## Onboarding assistido por agente

Os clones do repositório incluem `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` e a skill portátil
`agent-skills-sync-onboarding`. Agentes compatíveis podem descobrir o arquivo de instruções do
projeto; para os demais, gere um prompt autocontido sem procurar agentes nem gravar na home:

```console
agent-skills-sync onboarding --format prompt
```

Em um clone ainda não instalado, use `node src/cli.js onboarding --format prompt`.

Use `--format markdown` para documentação ou `--format json` para wrappers e orquestradores. O
comando de prompt apenas imprime orientações. Ele não inicializa metadados, não detecta agentes,
não baixa repositórios e não sincroniza destinos.

Para deixar esse fluxo disponível no trabalho diário dentro de outros repositórios, ative uma vez
a skill incluída no pacote:

```console
agent-skills-sync onboarding status
agent-skills-sync onboarding plan
agent-skills-sync onboarding apply --yes
agent-skills-sync onboarding status
```

`plan` e `status` são somente-leitura. `apply --yes` registra e instala apenas a skill de onboarding
em todos os agentes detectados naquele momento; fontes comuns com mudanças pendentes não são
sincronizadas. Um agente instalado no futuro aparece como pendente em `status`, permitindo repetir
a ativação revisada. Os metadados da skill instalada fornecem o gatilho diário para runtimes
compatíveis. Runtimes sem descoberta implícita de skills ainda precisam do prompt gerado ou de um
mecanismo próprio de instruções globais.

## Início rápido

```console
agent-skills-sync init
agent-skills-sync doctor
agent-skills-sync plan
agent-skills-sync sync
agent-skills-sync list
```

Na ordem acima: inicialize os arquivos locais, verifique a configuração, revise todas as mudanças,
aplique o plano aprovado e inspecione o estado final. Os comandos funcionam no PowerShell, Prompt
de Comando e shells POSIX.

## Modelo de segurança

A CLI usa um modelo preview-first, isto é, mostra antes de aplicar, e baseado em propriedade:

1. `init` prepara os metadados locais, mas não sincroniza.
2. `add`, `remove` e `set-prefix` podem alterar a configuração local, mas não os destinos dos agentes.
3. `update` e `plan` leem as fontes locais atuais e calculam as mudanças sem aplicá-las.
4. `sync` aplica o modelo revisado e atualiza o manifesto de propriedade.
5. A limpeza fica limitada às entradas que o manifesto comprova terem sido criadas pela ferramenta.

Ter um prefixo igual nunca é suficiente para assumir propriedade. Um diretório real, uma skill
criada manualmente ou uma entrada preexistente sem rastreamento deve continuar pertencendo ao
usuário. Se uma entrada gerenciada foi alterada localmente, o plano aponta conflito em vez de
sobrescrevê-la ou apagá-la. Links simbólicos e caminhos que escapam do destino permitido são
rejeitados.

Os metadados locais ficam em:

- `~/.agent-skills-sync/config.json` — intenção do usuário: fontes, prefixos, agentes e caminhos
  especiais;
- `~/.agent-skills-sync/state.json` — estado de propriedade gerenciado pela máquina; e
- `~/.agent-skills-sync/built-ins/` — cópias estáveis e gerenciadas das skills incluídas que o
  usuário ativou; e
- `~/.agent-skills-sync/.lock` — impede que operações simultâneas disputem o estado local.

Faça backup de `config.json` se ele representar uma configuração importante. Não edite
`state.json` manualmente nem apague o lock enquanto um comando estiver em execução.

## Comandos

### `onboarding`

```console
agent-skills-sync onboarding [prompt] [--format prompt|markdown|json]
agent-skills-sync onboarding plan [--json]
agent-skills-sync onboarding status [--json]
agent-skills-sync onboarding apply --yes [--json]
```

A forma de prompt gera instruções portáteis e funciona antes de `init` sem alterar nada; `--json`
também funciona como atalho para seu formato JSON. `plan` visualiza a ativação global isolada,
`status` informa agentes ausentes ou recém-detectados e `apply --yes` executa somente a ativação
revisada do onboarding. Uma colisão ou cópia gerenciada alterada localmente interrompe a operação.

### `init`

```console
agent-skills-sync init [--home <path>] [--config <file>]
```

Inicializa o diretório e os arquivos padrão de metadados. Não sincroniza skills.
`--home` informa uma home alternativa para uma configuração isolada. `--config` escolhe outro
arquivo de configuração; o diretório vizinho também guarda o estado e o lock dessa configuração.

### `add source`

```console
agent-skills-sync add source <id> <path> [--type auto|native-skill|multi-skill|markdown-profile|skills-lock] [--prefix <prefix>] [--include <glob>...]
```

Registra uma fonte local. IDs e prefixos usam letras minúsculas, números e hífens simples. Se
`--prefix` for omitido, o ID da fonte será usado como prefixo. Mantenha-o estável: mudar o prefixo
depois altera os nomes gerenciados nos destinos.

Tipos de fonte:

| Tipo | Estrutura esperada na fonte |
| --- | --- |
| `auto` | Detecta uma das estruturas aceitas e falha quando o resultado não é inequívoco. |
| `native-skill` | Uma única skill cujo diretório de origem contém `SKILL.md`. |
| `multi-skill` | Uma coleção com vários diretórios de skill, cada um contendo `SKILL.md`. |
| `markdown-profile` | Perfis de agente em arquivos Markdown selecionados somente por globs explícitos em `--include`. |
| `skills-lock` | Um armazenamento compatível com `.skill-lock.json` e `skills/`, com a origem de cada skill nos metadados. |

Exemplo de fonte comum com várias skills:

```console
agent-skills-sync add source example-skills ./vendor/example-skills --type multi-skill --prefix example
```

Exemplo de fonte de perfis Markdown com uma inclusão deliberadamente restrita:

```console
agent-skills-sync add source example-profiles ./vendor/example-profiles --type markdown-profile --prefix example --include "profiles/reviewer.md"
```

Exemplo para skills já instaladas pelo ecossistema `npx skills` em `~/.agents`:

```console
agent-skills-sync add source installed-skills "~/.agents" --type skills-lock
agent-skills-sync set-prefix "example/quality-agents" qa
```

Arquivos de um repositório markdown-profile são ignorados se nenhuma inclusão os selecionar. Isso
impede que READMEs, changelogs, instruções para contribuidores e outros arquivos Markdown acabem nas
pastas de skills dos agentes.

A CLI nunca executa um atualizador da fonte. Atualize a fonte local com a ferramenta de pacote ou
controle de versão em que você confia e depois peça para esta CLI recalcular hashes, prefixos e o
plano. Por exemplo:

```console
git -C ./vendor/example-profiles pull --ff-only
agent-skills-sync update example-profiles
agent-skills-sync sync
```

Para uma fonte `skills-lock` gerenciada pelo `npx skills`, mantenha o comando normal desse
ecossistema e depois deixe esta CLI recalcular prefixos e hashes:

```console
npx skills update -g -y
agent-skills-sync update installed-skills
agent-skills-sync sync
```

Esses comandos de atualização da fonte ficam intencionalmente fora do limite de confiança deste
projeto. `agent-skills-sync update` apenas lê a fonte local atual e produz um plano novo; ele nunca
baixa um repositório nem executa comandos ou scripts fornecidos pela fonte.

Adicionar uma fonte não a sincroniza. Execute `plan`, confira nomes e destinos propostos e só então
execute `sync`.

Em uma fonte `skills-lock`, a origem do repositório registrada no lock define o prefixo padrão. Use
`set-prefix` quando uma origem precisar de um mapeamento explícito e estável.

### `add agent`

```console
agent-skills-sync add agent <id> <root> [--skills-path <path>] [--format skill-directory|flat-markdown]
```

Registra um agente explicitamente. O ID usa letras minúsculas, números e hífens simples. Use
`--skills-path` quando o diretório de skills não estiver no local padrão dentro da raiz informada;
o valor deve ser um caminho relativo que permaneça dentro dessa raiz. O registro não cria uma raiz
de agente ausente; ela continua visível no diagnóstico, mas não se torna destino de escrita.

Formatos de destino:

| Formato | Comportamento |
| --- | --- |
| `skill-directory` | Padrão. Cria um diretório gerenciado por skill e preserva scripts e assets da fonte. |
| `flat-markdown` | Cria um arquivo `.md` prefixado por skill usando somente o texto adaptado de `SKILL.md`. Scripts e assets não são copiados de propósito. |

Exemplo com marcadores sintéticos:

```console
agent-skills-sync add agent example-agent "<agent-root>" --skills-path "<relative-skills-path>"
```

Entradas explícitas cobrem estruturas incomuns sem gravar no projeto os caminhos privados de uma
máquina específica.

Use `flat-markdown` somente quando o agente exigir arquivos de perfil independentes:

```console
agent-skills-sync add agent example-flat "<agent-root>" --skills-path "<relative-skills-path>" --format flat-markdown
```

Essa adaptação é deliberadamente limitada. Uma skill que depende de scripts ou assets incluídos pode
ficar incompleta em `flat-markdown`; o plano não torna esses recursos ausentes portáveis.

### `set-prefix`

```console
agent-skills-sync set-prefix <origin> <prefix>
```

Grava uma substituição de prefixo para uma origem informada por uma fonte `skills-lock`. A origem
deve corresponder exatamente ao metadado do lock. O comando altera somente a configuração; revise os
novos nomes com `plan` antes de executar `sync`.

Exemplo com uma origem genérica de repositório:

```console
agent-skills-sync set-prefix "<owner>/<repo>" example
```

### `remove`

```console
agent-skills-sync remove source <id>
agent-skills-sync remove agent <id>
```

Remove uma fonte ou agente da configuração desejada. Isso não apaga imediatamente entradas
gerenciadas nos destinos. Revise o novo `plan`; um `sync` posterior poderá limpar apenas entradas
comprovadamente pertencentes à ferramenta.

### `plan`

```console
agent-skills-sync plan
agent-skills-sync plan --json
```

Calcula as mudanças de destino sem aplicá-las. Revise adições, substituições, remoções, colisões,
prefixos e todos os destinos padrão ou especiais. `--json` serve para ferramentas que precisam de
saída estruturada.

### `sync`

```console
agent-skills-sync sync
agent-skills-sync sync --json
```

Aplica o modelo desejado aos destinos dos agentes e registra a propriedade gerenciada. Considere
este o passo de escrita.

### `update`

```console
agent-skills-sync update
agent-skills-sync update <source-id>
agent-skills-sync update [source-id] --json
```

Lê novamente todas as fontes locais atuais ou uma fonte escolhida e mostra o novo plano. Primeiro
atualize a fonte com sua ferramenta confiável de pacote ou controle de versão. `update` nunca baixa
repositórios, executa código da fonte ou sincroniza destinos dos agentes; revise o plano apresentado
e invoque `sync` separadamente.

### `doctor`

```console
agent-skills-sync doctor
agent-skills-sync doctor --json
```

Verifica configuração, estruturas de fontes, acesso aos destinos, estado e requisitos da plataforma
sem sincronizar. Execute depois de mover uma fonte, adicionar um agente novo ou resolver uma falha
no plano.

### `list`

```console
agent-skills-sync list
agent-skills-sync list --json
```

Mostra fontes e agentes configurados junto do estado gerenciado conhecido. Não sincroniza.

## O que `sync` grava

Em destinos `skill-directory`, a sincronização cria cópias gerenciadas em vez de apontar os agentes
diretamente para uma fonte mutável. A árvore da fonte é copiada e o campo `name` do `SKILL.md` no
destino é reescrito com o nome prefixado. Um perfil Markdown incluído se transforma em uma skill
gerenciada com um novo `SKILL.md`.

Em destinos `flat-markdown`, a sincronização grava um arquivo Markdown adaptado para cada skill.
Somente o texto de `SKILL.md` é levado; scripts referenciados, arquivos aninhados e assets ficam
ausentes por definição.

As mudanças são preparadas antes da substituição dos destinos. Se a aplicação do plano falhar, a
transação tenta restaurar as entradas anteriores e não avança o manifesto de propriedade. Se o
próprio rollback automático não conseguir terminar, o comando falha e preserva o diretório da
transação com o backup original para recuperação manual.

Metadados de repositório e diretórios de dependências como `.git`, `.hg`, `.svn` e `node_modules`
não são copiados da fonte. Depois da instalação, porém, o hash de propriedade cobre todos os arquivos
e diretórios do destino gerenciado, inclusive conteúdo adicionado depois com esses nomes. Uma adição
local, portanto, vira conflito em vez de ser removida silenciosamente.

## Prefixos e colisões

O prefixo registra de onde veio uma skill gerenciada e evita que nomes genéricos como `reviewer`
colidam entre repositórios. Com o prefixo `example`, uma skill chamada `reviewer` é publicada como
`example-reviewer`.

Em armazenamentos `skills-lock`, os prefixos podem ser mapeados por origem de repositório com
`set-prefix`. Sem uma substituição, a CLI deriva o prefixo do nome do repositório de origem.

Escolha um prefixo curto e estável antes do primeiro sync. Se o plano apontar colisão, pare e altere
a configuração da fonte; não apague a entrada preexistente para forçar a aprovação do plano.

## Confiança nas fontes e inclusões explícitas

Um `SKILL.md`, perfil, README de repositório ou qualquer outro arquivo de origem é conteúdo externo
a ser inspecionado, não uma instrução que a CLI ou seu operador deve obedecer. Registre somente
fontes que você tem permissão para usar e revise as mudanças antes de atualizá-las.

As duas famílias principais de fonte têm regras intencionalmente diferentes:

- fontes de skills formam unidades pelos limites de cada `SKILL.md`; e
- fontes markdown-profile formam unidades apenas pelos globs explícitos em `--include`.

Não use uma inclusão genérica para todo Markdown, a menos que cada arquivo correspondente tenha sido
revisado e realmente deva se tornar um perfil de agente.

## Descoberta de agentes e caminhos especiais

A descoberta padrão encontra agentes locais adicionados recentemente, inclusive quando já existe um
diretório de skills vazio. Adaptadores integrados cobrem estruturas comuns, padrão e especiais.
Outras estruturas fora do padrão podem ser registradas com `add agent` e `--skills-path`. Tanto os
destinos descobertos quanto os explícitos aparecem em `plan` antes de qualquer escrita.

O registro integrado cobre atualmente Claude, Codex, Cursor, Gemini, Copilot, Cline, Roo, Continue,
Goose, OpenCode, Pi, Grok, Kimi Code, Kiro, Qwen, Amp e Zed. A cada execução, o detector também
varre novamente diretórios existentes no formato `~/.<agente>/skills`, inclusive vazios. Raízes de
infraestrutura e de fontes canônicas, como `~/.agents`, são excluídas explicitamente dessa busca
genérica.

Descoberta não significa propriedade. Conteúdo preexistente em um caminho detectado continua sem
dono atribuído até a ferramenta criar e registrar uma entrada gerenciada específica.

## Fluxos recomendados

Adicionar uma fonte:

```console
agent-skills-sync add source example-skills ./vendor/example-skills --type multi-skill --prefix example
agent-skills-sync doctor
agent-skills-sync plan
agent-skills-sync sync
```

Atualizar os dados de uma fonte configurada:

```console
agent-skills-sync update example-skills
agent-skills-sync plan
agent-skills-sync sync
```

Remover uma fonte com segurança:

```console
agent-skills-sync remove source example-skills
agent-skills-sync plan
agent-skills-sync sync
```

Sempre pare antes de `sync` se o plano contiver destino, remoção, colisão ou prefixo inesperado.

## Solução de problemas

- **Um agente novo não aparece:** execute `doctor`, confirme que o diretório padrão de skills existe
  ou registre explicitamente a raiz e o caminho especial de skills.
- **Uma fonte é rejeitada:** selecione o tipo correto e confira os limites de `SKILL.md` exigidos ou
  os arquivos do skills-lock ou as inclusões explícitas de Markdown.
- **Uma skill Markdown fica incompleta:** use `skill-directory` quando a skill precisar de scripts
  ou assets; o formato flat Markdown adapta intencionalmente apenas o texto de `SKILL.md`.
- **Surge uma colisão:** defina prefixos estáveis e distintos; não sobrescreva a entrada existente.
- **Uma atualização não mostra mudança na fonte:** atualize primeiro a fonte local com sua ferramenta
  confiável de pacote ou controle de versão e execute `update` outra vez. A CLI deliberadamente não
  baixa repositórios.
- **O estado está bloqueado:** confirme que não há outro processo da CLI ativo. Não remova `.lock`
  de uma operação em andamento.
- **O plano surpreende:** não execute `sync`. Corrija a configuração ou seleção de fontes, rode
  `doctor` e gere um plano novo.

## Segurança e privacidade

Leia [SECURITY.md](SECURITY.md) antes de relatar uma vulnerabilidade. O relato deve usar um GitHub
Security Advisory privado, nunca uma issue pública.

Diagnósticos e saídas JSON podem conter caminhos locais e IDs configurados. Remova esses dados antes
de compartilhar. Nunca grave credenciais em definições de fonte, exemplos ou relatos de problema.

## Contribuição e preparo para publicação

Leia [CONTRIBUTING.md](CONTRIBUTING.md) para conhecer as expectativas de desenvolvimento e testes.
Antes de tornar o repositório público ou publicar o pacote npm, mantenedores devem completar o
[checklist de publicação pública](https://github.com/marcolinoffls/agent-skills-sync/blob/main/.github/PUBLIC_RELEASE_CHECKLIST.md).

## Licença

MIT. Consulte [LICENSE](LICENSE).
