import type { ImportedPluginManifest } from '../api';

/** Editable starting manifest. The server validates all imported content. */
export const pluginImportTemplate: ImportedPluginManifest = {
  id: 'echa.user.project-review',
  name: 'Project review',
  version: '1.0.0',
  publisher: 'Project owner',
  description: 'Review project evidence and identify open questions.',
  permissions: ['skills.read'],
  mcpTools: [],
  configurationSchema: [],
  skills: [{ id: 'review', description: 'Review project evidence',
    instructions: 'Review the available project evidence. Identify supported findings, uncertainties, and next steps.' }],
  executionMode: 'declarative'
};

export function downloadPluginTemplate() {
  const url = URL.createObjectURL(new Blob([JSON.stringify(pluginImportTemplate, null, 2) + '\n'], { type: 'application/json' }));
  const link = document.createElement('a');
  try {
    link.href = url; link.download = 'echa-user-plugin-template.json';
    document.body.append(link); link.click();
  } finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
