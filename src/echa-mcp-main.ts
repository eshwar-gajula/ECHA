import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createEchaMcpHttpServer, createEchaMcpServer, EchaMcpReader } from './echa-mcp-server.js';

async function main() {
  const args = process.argv.slice(2);
  const options = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i], value = args[i + 1];
    if (!key || !['--database', '--project', '--allow', '--resources', '--prompts', '--transport', '--port'].includes(key) || !value || options.has(key)) {
      throw new Error('INVALID_MCP_SERVER_CONFIGURATION');
    }
    options.set(key, value);
  }
  const transport = options.get('--transport') ?? 'stdio';
  const port = Number(options.get('--port') ?? '0');
  if (!['stdio', 'http'].includes(transport) || (transport === 'stdio' && options.has('--port')) ||
      (transport === 'http' && (!Number.isInteger(port) || port < 1 || port > 65535))) throw new Error('INVALID_MCP_SERVER_CONFIGURATION');
  const reader = new EchaMcpReader({ database: options.get('--database') ?? '', projectId: options.get('--project') ?? '',
    allowedTools: (options.get('--allow') ?? '').split(',').filter(Boolean),
    allowedResources: (options.get('--resources') ?? '').split(',').filter(Boolean),
    allowedPrompts: (options.get('--prompts') ?? '').split(',').filter(Boolean) });
  if (transport === 'stdio') {
    const server = createEchaMcpServer(reader);
    const shutdown = () => { void server.close().finally(() => { reader.close(); }); };
    process.once('SIGINT', shutdown); process.once('SIGTERM', shutdown);
    await server.connect(new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 65536 }));
    process.stdin.once('end', shutdown);
  } else {
    const token = process.env.ECHA_MCP_SERVER_TOKEN;
    if (!token) throw new Error('INVALID_MCP_HTTP_TOKEN');
    const server = createEchaMcpHttpServer(reader, token);
    server.once('error', () => { reader.close(); process.exitCode = 1; });
    const shutdown = () => { server.close(() => reader.close()); };
    process.once('SIGINT', shutdown); process.once('SIGTERM', shutdown);
    server.listen(port, '127.0.0.1');
  }
}

// stdout is reserved for MCP frames. Never echo arguments, paths or credentials on errors.
void main().catch(() => { process.stderr.write('ECHA MCP server could not start. Check its explicit configuration.\n'); process.exitCode = 1; });
