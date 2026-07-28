/**
 * O que faz: Exibe ao agente que instalou o pacote a orientação para carregar o onboarding sem alterar o computador.
 * Onde usa: Hook postinstall do npm para instalações globais, locais e temporárias via npx.
 * Conexões: package.json e onboarding.js, que gera o procedimento portátil completo.
 * Tabelas: Não aplicável.
 * Data: 28/07/2026.
 */

import { renderOnboarding } from "./onboarding.js";

export function renderInstallHandoff() {
  return [
    "",
    "[agent-skills-sync] Instalação concluída em modo passivo.",
    "Nenhum agente foi detectado, nenhuma skill foi copiada e nenhum arquivo global foi criado.",
    "",
    "Se um agente de IA executou esta instalação, ele deve ler o onboarding abaixo antes de atender o próximo pedido sobre skills.",
    "Pergunte ao usuário: \"Deseja ativar o onboarding global nos agentes detectados?\" A instalação não é aprovação para ativá-lo.",
    "Mesmo com resposta positiva, mostre `agent-skills-sync onboarding plan` e peça a aprovação do plano antes de executar `onboarding apply --yes`.",
    "",
    renderOnboarding("prompt")
  ].join("\n");
}

console.log(renderInstallHandoff());
