import { useEffect, useId, useRef, useState } from 'react';
import type { PluginPermission } from '../api';
import { Button } from './button';

const scopeDetails: Record<PluginPermission, { label: string; description: string }> = {
  'mcp.read': {
    label: 'Use approved MCP read tools',
    description: 'Call only the read tools already allowed in this project’s local MCP configuration.'
  },
  'skills.read': {
    label: 'Load declared skill instructions',
    description: 'Read this plugin’s declared skill text as untrusted project guidance.'
  }
};

export type PluginScopeConfirmationProps = {
  pluginId: string;
  pluginName: string;
  requestedPermissions: readonly PluginPermission[];
  busy?: boolean;
  onConfirm: (permissions: PluginPermission[]) => void;
  onCancel: () => void;
};

export function PluginScopeConfirmation({ pluginId, pluginName, requestedPermissions, busy = false, onConfirm, onCancel }: PluginScopeConfirmationProps) {
  const id = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [selectedPermissions, setSelectedPermissions] = useState<PluginPermission[]>([]);
  const uniqueRequestedPermissions = [...new Set(requestedPermissions)];
  const headingId = `plugin-scope-heading-${id}`;
  const helpId = `plugin-scope-help-${id}`;
  const noneSelected = selectedPermissions.length === 0;

  useEffect(() => { headingRef.current?.focus(); }, []);

  return (
    <section className="plugin-scope-confirmation" role="group" aria-labelledby={headingId} aria-describedby={helpId}>
      <h4 id={headingId} ref={headingRef} tabIndex={-1}>Choose access for {pluginName}</h4>
      <p id={helpId} className="help-text">Nothing is selected by default. Choose only the access this project needs. You can disable or revoke access later.</p>
      {uniqueRequestedPermissions.length > 0 ? (
        <fieldset className="plugin-scope-options" disabled={busy}>
          <legend>Requested permissions</legend>
          {uniqueRequestedPermissions.map(permission => {
            const inputId = `plugin-scope-${id}-${permission}`;
            const details = scopeDetails[permission];
            return (
              <label className="plugin-scope-option" htmlFor={inputId} key={`${pluginId}-${permission}`}>
                <input
                  id={inputId}
                  type="checkbox"
                  checked={selectedPermissions.includes(permission)}
                  onChange={event => setSelectedPermissions(current => event.target.checked
                    ? current.includes(permission) ? current : [...current, permission]
                    : current.filter(item => item !== permission))}
                />
                <span>
                  <strong>{details.label}</strong>
                  <span className="help-text">{details.description}</span>
                </span>
              </label>
            );
          })}
        </fieldset>
      ) : (
        <p className="help-text">This plugin requests no permissions. It will be enabled without MCP or skill access.</p>
      )}
      {noneSelected && uniqueRequestedPermissions.length > 0 && <p className="help-text">No permissions selected. The plugin will be enabled without MCP or skill access.</p>}
      <div className="knowledge-actions">
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button type="button" onClick={() => onConfirm([...selectedPermissions])} disabled={busy}>
          {noneSelected ? 'Enable with no permissions' : `Enable with ${selectedPermissions.length} selected permission${selectedPermissions.length === 1 ? '' : 's'}`}
        </Button>
      </div>
    </section>
  );
}
