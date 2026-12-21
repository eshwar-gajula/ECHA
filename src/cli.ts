import { pathToFileURL } from 'node:url';
import { CliError, cliConfig, EchaCliClient } from './cli-client.js';

const usage = `ECHA CLI
  health                       Check the local server
  projects                     List projects
  tasks PROJECT                List project tasks
  task PROJECT TASK            Inspect a task
  task-create PROJECT TEXT     Create a queued task
  task-pause PROJECT TASK      Pause a queued task
  task-resume PROJECT TASK     Resume a paused task
  task-cancel PROJECT TASK     Request cancellation of a task
  conversations PROJECT        List active conversations
  messages PROJECT SESSION     List saved messages in a conversation
  branch PROJECT SESSION TITLE Copy a conversation into an independent branch
  chat PROJECT TEXT            Stream a local-only chat in a new saved conversation
  chat PROJECT --stdin         Read the prompt from standard input
  resume PROJECT SESSION TEXT  Continue an active local-only chat
  resume PROJECT SESSION --stdin

Configuration: ECHA_API_TOKEN (required), ECHA_API_URL (loopback HTTP origin),
or ECHA_PORT (default 8766). The token is read from the environment only.
`;

async function readPrompt(signal: AbortSignal): Promise<string> {
  let text = '';
  const abort = () => process.stdin.destroy(new CliError('Input cancelled.'));
  if (signal.aborted) throw new CliError('Input cancelled.');
  signal.addEventListener('abort', abort, { once: true });
  process.stdin.setEncoding('utf8');
  try {
    for await (const chunk of process.stdin) {
      text += String(chunk);
      if (text.length > 100000) throw new CliError('Chat prompt exceeds 100000 characters.');
    }
  } finally { signal.removeEventListener('abort', abort); }
  return text.trim();
}

export async function runCli(args: string[], env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const [command, project, ...rest] = args;
  if (!command || command === '--help' || command === '-h') { process.stdout.write(usage); return; }
  if (!['health', 'projects', 'tasks', 'task', 'task-create', 'task-pause', 'task-resume', 'task-cancel', 'conversations', 'messages', 'branch', 'chat', 'resume'].includes(command) ||
      (['health', 'projects'].includes(command) && args.length !== 1) ||
      (['tasks', 'conversations'].includes(command) && args.length !== 2) ||
      (['messages', 'task', 'task-pause', 'task-resume', 'task-cancel'].includes(command) && args.length !== 3) ||
      (['branch', 'resume'].includes(command) && args.length < 4) ||
      (['task-create', 'chat'].includes(command) && (!project || !rest.length)) ||
      (!['health', 'projects'].includes(command) && !project)) {
    throw new CliError('Invalid command. Run echa --help for usage.');
  }
  const client = new EchaCliClient(cliConfig(env));
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  try {
    let result: unknown;
    if (command === 'health') result = await client.health(controller.signal);
    else if (command === 'projects') result = await client.projects(controller.signal);
    else if (command === 'tasks') result = await client.tasks(project!, controller.signal);
    else if (command === 'task') result = await client.task(project!, rest[0]!, controller.signal);
    else if (command === 'task-pause' || command === 'task-resume' || command === 'task-cancel') {
      const action = command === 'task-pause' ? 'pause' : command === 'task-resume' ? 'resume' : 'cancel';
      result = await client.taskAction(project!, rest[0]!, action, controller.signal);
    }
    else if (command === 'task-create') result = await client.createTask(project!, rest.join(' '), controller.signal);
    else if (command === 'conversations') result = await client.conversations(project!, controller.signal);
    else if (command === 'messages') result = await client.messages(project!, rest[0]!, controller.signal);
    else if (command === 'branch') result = await client.branch(project!, rest[0]!, rest.slice(1).join(' '), controller.signal);
    else {
      const promptParts = command === 'resume' ? rest.slice(1) : rest;
      const prompt = promptParts.length === 1 && promptParts[0] === '--stdin' ? await readPrompt(controller.signal) : promptParts.join(' ');
      await client.chat(project!, prompt, text => process.stdout.write(text), controller.signal, command === 'resume' ? rest[0] : undefined);
      process.stdout.write('\n');
      return;
    }
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  } finally {
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli(process.argv.slice(2)).catch(error => {
    process.stderr.write(`ECHA: ${error instanceof CliError ? error.message : 'Command failed. Check the local server and try again.'}\n`);
    process.exitCode = 1;
  });
}
