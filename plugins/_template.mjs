/**
 * Modelo de Plugin 1-Arquivo do Tattoo Ultimate.
 * Copie este arquivo para `plugins/meu_plugin.mjs` (sem o `_` no início)
 * e clique em "Recarregar Plugins" (ou reinicie o Tattoo) — a nova habilidade
 * já fica disponível automaticamente para o Cérebro e por voz!
 */

export const PLUGIN = {
  name: 'exemplo',
  description: 'Descrição curta do que este plugin faz para o Cérebro saber quando chamá-lo.',
  parameters: {
    type: 'OBJECT',
    properties: {
      texto: { type: 'STRING', description: 'Parâmetro de exemplo.' }
    },
    required: ['texto']
  }
};

export async function run(args, _ctx) {
  return {
    ok: true,
    message: `Plugin de exemplo recebeu: ${args.texto || ''}`
  };
}
