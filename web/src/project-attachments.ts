import { infiniteQueryOptions } from '@tanstack/react-query';
import type { AttachmentSummary, createApi, DocumentFormat } from './api';

export type ProjectAttachment = AttachmentSummary & { conversationId: string; conversationView: 'active' | 'archived'; messageId: string | null };
export type ProjectAttachmentPage = { attachments: ProjectAttachment[]; nextCursor: string | null };
const formats: readonly DocumentFormat[] = ['text', 'markdown', 'code', 'html', 'json', 'xml', 'csv', 'tsv', 'pdf', 'docx', 'xlsx', 'pptx', 'image'];
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/u.test(value);

export function parseProjectAttachmentPage(value: unknown): ProjectAttachmentPage {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('ECHA_INVALID_PROJECT_ATTACHMENTS');
  const { attachments, nextCursor } = value as Record<string, unknown>;
  if (!Array.isArray(attachments) || attachments.length > 100 ||
      !(nextCursor === null || typeof nextCursor === 'string' && nextCursor.length > 0 && nextCursor.length <= 1024)) throw new Error('ECHA_INVALID_PROJECT_ATTACHMENTS');
  const ids = new Set<string>();
  const rows = attachments.map((item: unknown): ProjectAttachment => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('ECHA_INVALID_PROJECT_ATTACHMENTS');
    const { id, name, format, byteLength, sha256, createdAt, conversationId, conversationView, messageId } = item as Record<string, unknown>;
    if (!identifier(id) || ids.has(id) || !identifier(conversationId) || !(messageId === null || identifier(messageId)) ||
        (conversationView !== 'active' && conversationView !== 'archived') || typeof name !== 'string' || !name.length || name.length > 255 ||
        typeof format !== 'string' || !formats.includes(format as DocumentFormat) || !Number.isSafeInteger(byteLength) || (byteLength as number) < 0 ||
        typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(sha256) || typeof createdAt !== 'string' ||
        createdAt.length > 64 || !Number.isFinite(Date.parse(createdAt))) throw new Error('ECHA_INVALID_PROJECT_ATTACHMENTS');
    ids.add(id);
    return { id, name, format: format as DocumentFormat, byteLength: byteLength as number, sha256, createdAt, conversationId, conversationView, messageId };
  });
  return { attachments: rows, nextCursor };
}

export function projectAttachmentsQueryOptions(client: ReturnType<typeof createApi> | null, projectId: string) {
  return infiniteQueryOptions({
    queryKey: ['projects', projectId, 'attachments'] as const, initialPageParam: null as string | null,
    queryFn: ({ signal, pageParam }) => {
      if (!client) throw new Error('ECHA_PROJECT_NOT_READY');
      return client.projectAttachments(projectId, pageParam, signal);
    },
    getNextPageParam: page => page.nextCursor ?? undefined, enabled: Boolean(client && projectId), retry: false,
    staleTime: 0, refetchOnMount: 'always' as const
  });
}
