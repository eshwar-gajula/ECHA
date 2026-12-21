import { ingestRemoteResearchSource } from '../src/remote-research-source.js';

// Explicit opt-in because the request discloses the URL to its public host.
if (!process.argv.includes('--live-public-docs')) {
  console.error('Use --live-public-docs to fetch the public Node.js HTTPS documentation.');
  process.exitCode = 2;
} else {
  try {
    const source = await ingestRemoteResearchSource('verification', 'https://nodejs.org/api/https.html', true,
      { projectPrivacy: () => 'cloud-assisted' });
    console.log(JSON.stringify({ passed: true, host: new URL(source.url).hostname, sha256: source.sha256,
      characters: source.text.length, excerpts: source.excerpts.length }));
  } catch (error) {
    console.log(JSON.stringify({ passed: false, code: error instanceof Error ? error.message : 'UNKNOWN' }));
    process.exitCode = 1;
  }
}
