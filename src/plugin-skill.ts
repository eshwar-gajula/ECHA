import type { PluginConfiguration } from './plugins.js';

export function configuredSkillInstructions(pluginId: string, skillId: string, instructions: string, configuration: PluginConfiguration): string {
  const { maxSources, includeSnippets } = configuration;
  return pluginId === 'echa.sample.research-tools' && skillId === 'research-brief' &&
      typeof maxSources === 'number' && typeof includeSnippets === 'boolean'
      ? [
        instructions,
        `Use at most ${maxSources} sources in the research brief.`,
        includeSnippets ? 'Include short supporting source excerpts when available.' : 'Omit source excerpts.'
      ].join('\n')
      : instructions;
}
